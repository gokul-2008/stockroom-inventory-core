# StockRoom Phase 1 — Design Document

**Project:** StockRoom Phase 1: Inventory Core, for Zenmark Digital (simulated client)
**Author:** Roberto C Kakui
**Status:** Draft for approval (due 10 Dec 2026)
**Covers:** the company-scoped schema and the append-only (immutable) stock movement ledger

The schema described here is the one in `backend/prisma/schema.prisma` on the open pull requests (#1 to #6). Items
marked **pending review** are proposals that the team has not agreed yet.

---

## 1. Client rules this design must satisfy

From the brief:

1. Phones, laptops and televisions are tracked **unit by unit**, by serial number or IMEI.
2. A unit can be in **only one place and one state** at a time.
3. **Demo units cannot be sold as new.**
4. **Faulty units are followed to the service centre and back.**
5. The client knows how many of each phone they have, but not **which ones or where**. The system must answer both.

How each rule is met is listed in section 7.

---

## 2. Main tables

One line each. Every table belongs to a company, directly (`tenantId`) or through its parent.

| Table | Purpose |
|---|---|
| `Tenant` | A company using StockRoom (for example Zenmark Digital). The root of all data. |
| `Location` | A site or a place inside a site: `WAREHOUSE`, `STORE`, `BIN` (inside a warehouse) or `SERVICE_CENTRE`. Self-referencing tree through `parentId`. |
| `User` | A staff member of one company. Email is unique across the platform. |
| `UserRole` | A role of a user (`ADMIN`, `WAREHOUSE_MANAGER`, `PICKER`, `STORE_STAFF`, `READ_ONLY`), for the whole company (`locationId` null) or one location. |
| `Product` | An item in the catalogue (name, unit of measure, perishable flag, default country of origin). |
| `Variant` | A sellable version of a product (size, colour) with SKU and barcode, both unique per company. |
| `Serial` | One physical unit (serial number or IMEI), unique per company, with its status and current location. |
| `Batch` | A lot of a variant with batch number, expiry and receipt dates, and its actual country of origin. Used for FEFO. |
| `StockMovement` | **The ledger.** One row per change of stock: where, what, how many, why, who, when. Insert only. |
| `Transfer` / `TransferLine` | A two-step move of stock between locations (dispatched, then received), with the serials moved. |
| `StockCount` / `CountLine` | A physical count of a location, with expected and counted quantity and the variance decision. |
| `ServiceOrder` / `ServiceOrderEvent` | Repair tracking for one unit sent to a service centre, with its status history. **Pending review.** |

### Relationships

```mermaid
erDiagram
    Tenant ||--o{ Location : owns
    Tenant ||--o{ User : employs
    Tenant ||--o{ Product : sells
    Tenant ||--o{ StockMovement : records
    Location ||--o{ Location : contains
    User ||--o{ UserRole : has
    Location |o--o{ UserRole : limits
    Product ||--|{ Variant : has
    Variant ||--o{ Serial : "tracked as"
    Variant ||--o{ Batch : "received in"
    Variant ||--o{ StockMovement : moves
    Location ||--o{ StockMovement : at
    Batch |o--o{ StockMovement : "of lot"
    User ||--o{ StockMovement : "made by"
    Transfer ||--|{ TransferLine : contains
    Location ||--o{ Transfer : "from / to"
    StockCount ||--|{ CountLine : contains
    Serial ||--o{ ServiceOrder : "repaired in"
    ServiceOrder ||--o{ ServiceOrderEvent : history
```

---

## 3. Company-scoped schema

StockRoom is multi-company: one database serves several companies, and a company must never see or change another
company's data.

**Rules**

- Every top-level table has a `tenantId` column. The company column has one name everywhere (decided by the team: `tenantId`).
- Child rows (`TransferLine`, `CountLine`, `UserRole`, `ServiceOrderEvent`) have no `tenantId`; they are reached only
  through their parent, which is company-scoped.
- Codes are unique **per company**, not globally: location code, SKU, barcode, serial number, batch number and
  idempotency key. Two companies can use the same SKU without conflict.
- The company is never taken from the request body. It comes from the authenticated user (JWT `sub` → `User.tenantId`).
- Every query filters by that company. A record of another company answers **404**, not 403, so the API does not
  reveal that the record exists.
- Platform administration (create companies and their stores) is limited to `User.isPlatformAdmin` (**pending review**).

**Composite foreign keys (Gokul's review).** A foreign key on the id alone does not stop a row from pointing at a record of
another company. So the links that carry stock are composite: the pair `(tenantId, id)` must match.

| Link | Guarantees |
|---|---|
| `Batch (tenantId, variantId)` → `Variant (tenantId, id)` | A batch's variant belongs to the same company |
| `StockMovement (tenantId, variantId)` → `Variant (tenantId, id)` | A movement's variant belongs to the same company |
| `StockMovement (tenantId, batchId)` → `Batch (tenantId, id)` | A movement's batch belongs to the same company |
| `StockMovement (batchId, variantId)` → `Batch (id, variantId)` | A movement uses its batch's own variant |

Each link was shown to fail when removed from the database: without it, a cross-company movement was accepted. The
`TransferLine`, `CountLine` and `ServiceOrder` links are still on single keys and rely on the application code; they
are listed as open work in section 9.

**Verified by integration tests** against PostgreSQL 16: another company cannot list, read, dispatch from, receive,
count or change roles in a company's data, and its own data is unchanged after every attempt.

---

## 4. The immutable movement ledger

### 4.1 Principle

Stock is **never stored as a number that gets edited**. The quantity of a variant at a location is the **sum of its
movements**:

```
on hand (variant, location) = SUM(StockMovement.qty) WHERE tenantId, variantId, locationId
```

Every change of stock adds a row. A wrong movement is corrected with a new compensating movement (for example an
`ADJUSTMENT` from an approved count), never by editing or deleting the old one. This gives a complete audit trail:
who changed what, when, and why (`reference` points to the transfer, count or receipt).

### 4.2 `StockMovement`

| Column | Meaning |
|---|---|
| `tenantId` | Company |
| `variantId`, `locationId` | What and where |
| `batchId` | Optional lot, so the ledger can give stock per batch and location (FEFO) |
| `type` | `RECEIPT`, `TRANSFER_OUT`, `TRANSFER_IN`, `ADJUSTMENT`, `SALE`, `RETURN` |
| `qty` | Signed: positive adds stock, negative removes it |
| `reference` | The document that caused it (transfer, count, receipt id) |
| `idempotencyKey` | Optional, unique per company: the same request cannot create the movement twice |
| `actorId`, `createdAt` | Who and when |

### 4.3 How "append-only" is enforced

Not only by convention in the code:

1. **Database triggers** block `UPDATE`, `DELETE` and `TRUNCATE` on `StockMovement` (migration
   `20261206120000_batch_idempotency_ledger_guard`). Tested on PostgreSQL: all three are refused.
2. **One write path.** Modules never write movements directly; they call `stock-ledger-bridge`
   (`recordMovement`). When the shared ledger service is ready (owned by Gokul), only that module changes.
3. **No deletion through foreign keys.** A batch used by a movement cannot be deleted (`ON DELETE RESTRICT`).

### 4.4 Correctness under concurrency and retries

| Risk | Protection | Tested |
|---|---|---|
| Concurrent dispatch requests compete for limited stock | The variant row is locked (`SELECT … FOR UPDATE`) before the balance is checked | [Integration test](https://github.com/gokul-2008/stockroom-inventory-core/blob/dbc32fbcf5d611896be11aaaed58351808bf62ba/backend/src/test/integration/concurrency.integration.test.ts#L117-L132): 50 concurrent requests for one unit each, with 30 units in stock. Exactly 30 succeed, 20 are rejected, and the source balance ends at zero. |
| 50 stock movements written at the same time on one item | Each write goes through the same ledger path; the database serialises the rows | 50 parallel movements: all 50 stored, balance exact |
| The same transfer is received twice at once | The transfer row is locked; the state machine refuses a second receipt (409) | 10 parallel receipts: 1 recorded |
| A client retries a request after a timeout | `Idempotency-Key` header → unique `(tenantId, idempotencyKey)`; the whole request is rolled back and answered `409 DUPLICATE_REQUEST` | 5 parallel copies: 1 passes |

The dispatch and receipt tests were also run with their lock removed, and the tenant isolation test with its
company filter removed: each one failed, which proves the tests catch the problem. The idempotency test has enough
stock for every copy to pass, so it would fail without the key.

### 4.5 Balances: per variant and location, and per batch

Two balances are derived from the same rows:

```
on hand (variant, location)          = SUM(qty) WHERE tenantId, variantId, locationId
on hand (variant, location, batch)   = SUM(qty) WHERE tenantId, variantId, locationId, batchId
```

The second one feeds FEFO: the ledger allocates from the batch with the earliest `expiresAt` that still has stock at
the location. Movements with no batch count only in the first balance. The batch-level balance must always add up to
the variant-level balance (movements without a batch are the difference).

### 4.6 How the ledger checks batch, company and variant

The checks are done by the database, not only by code (composite foreign keys, migrations `20261207130000` to
`20261207150000`):

- A movement's variant belongs to the movement's company: `(tenantId, variantId)` → `Variant (tenantId, id)`.
- A movement's batch belongs to the movement's company: `(tenantId, batchId)` → `Batch (tenantId, id)`.
- A movement's variant is the batch's variant: `(batchId, variantId)` → `Batch (id, variantId)`.
- A batch's variant belongs to the batch's company: `(tenantId, variantId)` → `Variant (tenantId, id)`.

A write that breaks any of these is refused by PostgreSQL, whatever the application code does. Each one was tested by
removing the constraint and seeing the bad write go through.

### 4.7 Ownership

The ledger service and its business rules (receiving, FEFO allocation, second-user approval of receipts) belong to
Gokul. This document fixes the **table and the guarantees**; the service will be connected through the bridge.

---

## 5. Unit tracking (serials)

- `Serial` has exactly **one** `status` (`IN_STOCK`, `IN_TRANSIT`, `AT_SERVICE_CENTRE`, `SOLD`) and **one**
  `locationId` at a time, so a unit cannot be in two places or two states.
- A unit can only be dispatched from the location where it is, and only when it is available there
  (`IN_STOCK`, or `AT_SERVICE_CENTRE` when it leaves a service centre).
- While a transfer is on the way, the unit is `IN_TRANSIT` with no location; on receipt it takes the destination.
- "Which ones and where" (rule 5) is answered by `Serial` (status and location per IMEI); "how many" by the ledger.

---

## 6. Main flows

**Transfer (two steps).** Dispatch: `TRANSFER_OUT` at the source, serials `IN_TRANSIT`. Receipt: `TRANSFER_IN` at the
destination, serials at the new location. Receiving twice or going back a state is refused (409). The received
quantity must equal the dispatched quantity; any difference is handled through a count.

**Stock count.** The expected quantity is the ledger balance when the line is counted. Zero variance is approved
automatically; any other variance waits for a manager. Approval writes one `ADJUSTMENT` movement.

**Service centre.** Faulty units travel with the two-step transfer. Each unit gets a `ServiceOrder`
(**pending review**): `SENT → AT_SERVICE_CENTRE → IN_REPAIR → REPAIRED / UNREPAIRABLE → RETURN_SENT → CLOSED`.
Statuses that follow the transfers are written in the same transaction as the movement. A unit can only be sent back
once it has a repair outcome. Every status change is kept with who made it and when.

**Receiving (owned by Gokul; requirements agreed in review).** Models: `PurchaseOrder`, `PurchaseOrderLine`,
`GoodsReceipt`, `GoodsReceiptLine`. The exact models will be agreed in a separate proposal.

Requirements:

1. **Second-user approval before stock is added.** A receipt is created by one user and approved by a different user.
   No `RECEIPT` movement is written until the approval exists. **Decided (Gokul, 07/12/2026):** the approving user must
   be different from the receiving user. The receiving service enforces it, and the database has a CHECK constraint that
   forbids the same user on both sides of one receipt.
2. **Both users are recorded.** `GoodsReceipt` keeps the receiving user and the approving user, with timestamps for each.
3. **No duplicate movements.** Each receipt submission carries an idempotency key (the same mechanism as section 4.4).
   A repeated submission is refused and creates no movement.
4. **Approval and movements in one transaction.** Marking the receipt approved and writing its `RECEIPT` movements happen
   in the same database transaction: either both are stored or neither is.
5. **Partial receipts allowed; over-receipt refused.** Accepted and rejected quantities are recorded per line; the accepted
   quantity can never exceed the ordered quantity.
6. Each accepted line writes a `RECEIPT` movement with its `batchId` and the same company and variant (section 4.6).
7. **Serials are created in the approval transaction.** Serial records for serialised products are created as part of
   receipt approval, in the same database transaction as the approval and the ledger movements.
8. **Received quantities come from approved lines.** Received quantities are calculated from the accepted quantities on
   approved `GoodsReceiptLine` records, never from the receipt header or the purchase order.
9. **Over-receipt is checked cumulatively.** For each purchase order line, approval is rejected if the total already
   accepted across approved receipts, plus the quantity being approved, would exceed the ordered quantity.

---

## 7. Client rules: how they are met

| Rule | Status |
|---|---|
| 1. Tracked unit by unit by serial / IMEI | **Met.** `Serial`, unique per company; transfers carry the serial numbers. |
| 2. One place and one state | **Met for status.** One `status` and one `locationId` per unit. Gap: `locationId` has no foreign key yet (Q3). |
| 3. Demo units cannot be sold as new | **Not met yet.** There is no unit condition. Proposal in Q2. |
| 4. Faulty units followed to the service centre and back | **Met** with `ServiceOrder` and its history (pending review). |
| 5. Know which units and where | **Met.** `Serial` status and location; quantities from the ledger. |

---

## 8. Decisions

| Decision | Reason |
|---|---|
| Ledger as the only source of stock quantities | Full audit trail; no lost updates; corrections are visible |
| Triggers in the database, not only code | Protects the ledger even from scripts or manual SQL |
| Two-step transfers with an `IN_TRANSIT` state | Stock on the way is visible and belongs to no store |
| Company id from the authenticated user, never from the body | A client cannot ask for another company's data |
| 404 for other companies' records | Does not reveal that the record exists |
| Prisma 6.19.3 | Agreed by the team; version 7 requires driver adapters |

---

## 9. Open questions

- **Q1.** Resolved: `Batch` now uses `tenantId`, like every other table (Gokul's review, 07/12/2026).
- **Q2.** Demo units: add `Serial.condition` (`NEW`, `DEMO`, `REFURBISHED`) and refuse a sale as new when the unit is not `NEW`. Needs a schema change and agreement with the sales flow owner.
- **Q3.** Add a foreign key from `Serial.locationId` to `Location`.
- **Q4.** The platform administrator still belongs to a company, because every user needs one.
- **Q6.** Composite company keys on `TransferLine`, `CountLine` and `ServiceOrder` (same pattern as section 3).
- **Q5.** Pending schema reviews: `User.passwordHash`, `User.isPlatformAdmin`, country of origin, service orders.

---

## 10. Approval

| Role | Name | Decision | Date |
|---|---|---|---|
| Mentor | Shaurya Pandey | | |
| Ledger owner | Gokul B | | |
| Author | Roberto C Kakui | Submitted | |

Approval must also be confirmed in writing in the Team Workspace.
