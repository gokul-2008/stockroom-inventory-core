# Receiving Module – Proposed Prisma Schema & API Contract

**Author:** Gokul  
**Branch:** `feature/ledger-receiving`  
**Status:** DRAFT PROPOSAL — Pending Roberto's schema/API approval before creating migrations or implementing routes.

---

## 1. Alignment with Existing Architecture

This contract follows the existing conventions in `backend/`:
- **Authentication & Tenant Isolation (`src/middleware/auth.ts`):** All `/api/receiving/*` routes sit behind `authenticate`. `tenantId` is always derived from `req.user!.tenantId` (never from request bodies or query parameters). Cross-tenant records return `404 NOT_FOUND`.
- **Location Authorization:** `canAccessLocation(req.user!, locationId)` is enforced on all location-scoped operations.
- **Role Authorization (`requireRole`):** Uses existing Prisma `Role` enum (`ADMIN`, `WAREHOUSE_MANAGER`, `PICKER`, `STORE_STAFF`, `READ_ONLY`).
- **Error Format (`src/utils/errors.ts`):**
  ```json
  { "error": { "code": "ERROR_CODE", "message": "Human-readable message", "details": null } }
  ```
- **Idempotency (`src/utils/idempotency.ts`):** Uses the `Idempotency-Key` header (`8–100` chars matching `/^[A-Za-z0-9_.:-]{8,100}$/`). Multi-line ledger writes use `movementKey(opts, 'receiving', index)`.
- **Stock Ledger Integration (`src/modules/stock-ledger-bridge/index.ts`):** All stock additions go through `recordMovement(tx, ...)` with `type: 'RECEIPT'`. No direct stock balance mutations exist.

---

## 2. Proposed Prisma Data Models

> [!IMPORTANT]
> These models are **proposed** and have not yet been added to `backend/prisma/schema.prisma`.

### 2.1 Proposed Enums

```prisma
enum PurchaseOrderStatus {
  OPEN
  PARTIALLY_RECEIVED
  RECEIVED
  CANCELLED
}

enum GoodsReceiptStatus {
  DRAFT
  SUBMITTED
  APPROVED
  REJECTED
}
```

### 2.2 `PurchaseOrder`

Represents an expected inbound delivery to a specific `Location` within a `Tenant`.

| Field | Type | Constraints / Relations |
|---|---|---|
| `id` | `String` | `@id @default(cuid())` |
| `tenantId` | `String` | FK → `Tenant(id)` |
| `locationId` | `String` | FK → `Location(id)` |
| `poNumber` | `String` | Unique per tenant: `@@unique([tenantId, poNumber])` |
| `supplierName` | `String` | Required |
| `reference` | `String?` | Optional external supplier/invoice reference |
| `status` | `PurchaseOrderStatus` | `@default(OPEN)` |
| `createdById` | `String` | FK → `User(id)` |
| `createdAt` | `DateTime` | `@default(now())` |
| `updatedAt` | `DateTime` | `@updatedAt` |

**Indexes & Unique Constraints:**
- `@@unique([tenantId, poNumber])`
- `@@unique([tenantId, id])` *(target for composite FK from `GoodsReceipt`)*
- `@@index([tenantId, status])`
- `@@index([tenantId, locationId])`

### 2.3 `PurchaseOrderLine`

| Field | Type | Constraints / Relations |
|---|---|---|
| `id` | `String` | `@id @default(cuid())` |
| `purchaseOrderId` | `String` | FK → `PurchaseOrder(id)` (`onDelete: Cascade`) |
| `tenantId` | `String` | FK → `Tenant(id)` *(enables composite FK to `Variant`)* |
| `variantId` | `String` | Composite FK `(tenantId, variantId)` → `Variant(tenantId, id)` |
| `qtyOrdered` | `Int` | Positive integer (`CHECK ("qtyOrdered" > 0)`) |
| `notes` | `String?` | Optional |

**Indexes & Unique Constraints:**
- `@@unique([purchaseOrderId, variantId])`
- `@@unique([purchaseOrderId, id])` *(target for composite FK from `GoodsReceiptLine`)*

> [!NOTE]
> **Derived Received Quantity:** `PurchaseOrderLine` intentionally has **no** mutable `qtyReceived` column. The received quantity for a line is always calculated dynamically as `SUM(GoodsReceiptLine.qtyAccepted)` across `GoodsReceipt` records with `status = 'APPROVED'`.

### 2.4 `GoodsReceipt`

| Field | Type | Constraints / Relations |
|---|---|---|
| `id` | `String` | `@id @default(cuid())` |
| `tenantId` | `String` | FK → `Tenant(id)` |
| `purchaseOrderId` | `String` | Composite FK `(tenantId, purchaseOrderId)` → `PurchaseOrder(tenantId, id)` |
| `locationId` | `String` | FK → `Location(id)` *(must match `PurchaseOrder.locationId`)* |
| `status` | `GoodsReceiptStatus` | `@default(DRAFT)` |
| `idempotencyKey` | `String?` | `@@unique([tenantId, idempotencyKey])` |
| `receivedById` | `String` | FK → `User(id)` |
| `receivedAt` | `DateTime` | `@default(now())` |
| `submittedAt` | `DateTime?` | Set when transitioned `DRAFT → SUBMITTED` |
| `approvedById` | `String?` | FK → `User(id)` |
| `approvedAt` | `DateTime?` | Set on `APPROVED` |
| `rejectedById` | `String?` | FK → `User(id)` |
| `rejectedAt` | `DateTime?` | Set on `REJECTED` |
| `rejectionReason` | `String?` | Optional reason when rejected |

**PostgreSQL `CHECK` Constraints (in migration SQL):**
```sql
ALTER TABLE "GoodsReceipt"
  ADD CONSTRAINT "GoodsReceipt_approver_differs_from_receiver"
  CHECK ("approvedById" IS NULL OR "approvedById" <> "receivedById");
```

**Indexes & Unique Constraints:**
- `@@unique([tenantId, idempotencyKey])`
- `@@index([tenantId, purchaseOrderId])`
- `@@index([tenantId, status])`

### 2.5 `GoodsReceiptLine`

| Field | Type | Constraints / Relations |
|---|---|---|
| `id` | `String` | `@id @default(cuid())` |
| `receiptId` | `String` | FK → `GoodsReceipt(id)` (`onDelete: Cascade`) |
| `purchaseOrderId` | `String` | Matches parent `GoodsReceipt.purchaseOrderId` |
| `purchaseOrderLineId` | `String` | Composite FK `(purchaseOrderId, purchaseOrderLineId)` → `PurchaseOrderLine(purchaseOrderId, id)` |
| `tenantId` | `String` | Matches parent `GoodsReceipt.tenantId` |
| `variantId` | `String` | Composite FK `(tenantId, variantId)` → `Variant(tenantId, id)` |
| `batchId` | `String?` | Composite FK `(tenantId, batchId)` → `Batch(tenantId, id)` and `(batchId, variantId)` → `Batch(id, variantId)` |
| `qtyAccepted` | `Int` | Non-negative integer (`CHECK ("qtyAccepted" >= 0)`) |
| `qtyRejected` | `Int` | `@default(0)` Non-negative integer (`CHECK ("qtyRejected" >= 0)`) |
| `serialNumbers` | `String[]` | `@default([])` |

**PostgreSQL `CHECK` Constraint:**
- `CHECK ("qtyAccepted" + "qtyRejected" > 0)` (every line must record at least 1 accepted or rejected unit).

### 2.6 Relationship with Existing `Serial` Model

The existing `Serial` model in `backend/prisma/schema.prisma` has:
- `id`, `tenantId`, `variantId`, `serialNumber` (`@@unique([tenantId, serialNumber])`), `status` (`SerialStatus`, default `IN_STOCK`), `locationId String?`, `createdAt`.

**How Receiving interacts with `Serial`:**
- When a `GoodsReceipt` is **drafted or submitted**, `serialNumbers` are stored on `GoodsReceiptLine.serialNumbers` and validated for uniqueness within the receipt and non-existence in `Serial` for that `tenantId`. **No `Serial` rows are created yet.**
- Only when the receipt is **approved** (inside the same `prisma.$transaction` as `APPROVED` status update and `recordMovement`), `Serial` rows are created with:
  ```ts
  {
    tenantId,
    variantId: line.variantId,
    serialNumber,
    status: 'IN_STOCK',
    locationId: receipt.locationId,
  }
  ```
- If any `serialNumber` already exists in `Serial` for `tenantId` (unique violation `P2002`), the entire approval transaction rolls back—no `GoodsReceipt` approval and no `StockMovement` rows are persisted.

---

## 3. Required Business Rules & Concurrency Guarantees

1. **Second-User Approval:** `approvedById !== receivedById` is enforced in both the service layer (`403 FORBIDDEN` or `409 CONFLICT`) and PostgreSQL `CHECK` constraint.
2. **Atomic Approval Transaction:** Inside one `prisma.$transaction`:
   - Lock `PurchaseOrder` row (`SELECT id FROM "PurchaseOrder" WHERE id = $1 FOR UPDATE`) and `GoodsReceipt` row (`SELECT id FROM "GoodsReceipt" WHERE id = $1 FOR UPDATE`).
   - Lock all affected `Variant` rows in deterministic sorted order.
   - Re-verify `receipt.status === 'SUBMITTED'` (`409 CONFLICT` otherwise).
   - Re-verify cumulative `approvedAccepted + line.qtyAccepted <= poLine.qtyOrdered` (`422 UNPROCESSABLE_ENTITY` otherwise).
   - Update `GoodsReceipt` → `APPROVED` (`approvedById`, `approvedAt`).
   - Create `Serial` rows (if `serialNumbers.length > 0`).
   - Call `recordMovement(tx, { tenantId, variantId, locationId, type: 'RECEIPT', qty: line.qtyAccepted, batchId, reference: receipt.id, idempotencyKey: movementKey(opts, 'receiving', index), actorId: user.id })` via `stock-ledger-bridge/index.ts` for every line with `qtyAccepted > 0`.
   - Recompute and update `PurchaseOrder.status` (`PARTIALLY_RECEIVED` or `RECEIVED`).
   - Any failure rolls back the entire transaction.
3. **Partial Receiving & Over-Receipt Prevention:**
   - Multiple `GoodsReceipt` records can reference the same `PurchaseOrder`.
   - On submission and approval, `alreadyApprovedQty` (sum of `qtyAccepted` on `APPROVED` receipts for that `purchaseOrderLineId`) + `line.qtyAccepted` must be `<= poLine.qtyOrdered`. Excess throws `422 UNPROCESSABLE_ENTITY`.
4. **Idempotency:**
   - `POST /api/receiving/receipts` and `POST /api/receiving/receipts/:id/approve` accept `Idempotency-Key`. Repeated keys return `409 DUPLICATE_REQUEST` / `409 DUPLICATE_RECORD`.

---

## 4. Proposed API Endpoints

### 4.1 `POST /api/receiving/purchase-orders`
- **Roles:** `ADMIN`, `WAREHOUSE_MANAGER`
- **Location Check:** `canAccessLocation(req.user!, body.locationId)`
- **Request:**
  ```json
  {
    "locationId": "loc_wh_lko",
    "poNumber": "PO-2026-0042",
    "supplierName": "Zenmark Central Distribution",
    "reference": "INV-8831",
    "lines": [
      { "variantId": "var_iphone16_128", "qtyOrdered": 20, "notes": "IMEI tracked" },
      { "variantId": "var_usbc_cable", "qtyOrdered": 100 }
    ]
  }
  ```
- **Response (`201 Created`):** Returns the created `PurchaseOrder` with `lines` and `status: "OPEN"`.
- **Errors:** `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND` (location/variant), `409 DUPLICATE_RECORD` (`poNumber` exists).

### 4.2 `GET /api/receiving/purchase-orders/:id`
- **Roles:** Any authenticated user with `canAccessLocation(req.user!, po.locationId)`
- **Response (`200 OK`):** Returns PO details, `lines` with computed `qtyReceived` (sum of approved `GoodsReceiptLine.qtyAccepted`) and `qtyRemaining` (`qtyOrdered - qtyReceived`), and associated `receipts` summary.
- **Errors:** `403 FORBIDDEN`, `404 NOT_FOUND`.

### 4.3 `POST /api/receiving/receipts`
- **Roles:** `ADMIN`, `WAREHOUSE_MANAGER`, `PICKER`, `STORE_STAFF`
- **Headers:** Optional `Idempotency-Key`
- **Location Check:** `canAccessLocation(req.user!, po.locationId)`
- **Request:**
  ```json
  {
    "purchaseOrderId": "po_123",
    "lines": [
      {
        "purchaseOrderLineId": "pol_1",
        "batchId": "batch_dec_01",
        "qtyAccepted": 5,
        "qtyRejected": 0,
        "serialNumbers": ["356938035643801", "356938035643802", "356938035643803", "356938035643804", "356938035643805"]
      }
    ]
  }
  ```
- **Response (`201 Created`):** Returns `GoodsReceipt` with `status: "DRAFT"`, `receivedById: req.user.id`, `lines`. No `StockMovement` or `Serial` records are created.
- **Errors:** `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND` (PO/line/batch), `409 CONFLICT` (PO is `RECEIVED` or `CANCELLED`), `409 DUPLICATE_RECORD` (`idempotencyKey`), `422 UNPROCESSABLE_ENTITY` (over-receipt or serial count mismatch).

### 4.4 `GET /api/receiving/receipts/:id`
- **Roles:** Any authenticated user with `canAccessLocation(req.user!, receipt.locationId)`
- **Response (`200 OK`):** Full `GoodsReceipt` with `lines`, `receivedBy`, `approvedBy`, `rejectedBy`, and `purchaseOrder` summary.
- **Errors:** `403 FORBIDDEN`, `404 NOT_FOUND`.

### 4.5 `POST /api/receiving/receipts/:id/submit`
- **Roles:** `ADMIN`, `WAREHOUSE_MANAGER`, `PICKER`, `STORE_STAFF`
- **Location Check:** `canAccessLocation(req.user!, receipt.locationId)`
- **Behavior:** Transitions `DRAFT → SUBMITTED`, re-validates cumulative over-receipt against `PurchaseOrderLine`, sets `submittedAt`.
- **Response (`200 OK`):** Updated `GoodsReceipt` (`status: "SUBMITTED"`).
- **Errors:** `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT` (not `DRAFT`), `422 UNPROCESSABLE_ENTITY` (over-receipt).

### 4.6 `POST /api/receiving/receipts/:id/approve`
- **Roles:** `ADMIN`, `WAREHOUSE_MANAGER`
- **Headers:** Optional `Idempotency-Key`
- **Location Check:** `canAccessLocation(req.user!, receipt.locationId)`
- **Behavior:** Executes the atomic approval transaction (Section 3.2). Rejects if `req.user.id === receipt.receivedById`.
- **Response (`200 OK`):** Updated `GoodsReceipt` (`status: "APPROVED"`, `approvedById`, `approvedAt`) and created `movementIds` / `serialCount`.
- **Errors:** `403 FORBIDDEN` (wrong role/location or self-approval), `404 NOT_FOUND`, `409 CONFLICT` (not `SUBMITTED` or already approved/rejected), `409 DUPLICATE_REQUEST` / `409 DUPLICATE_RECORD`, `422 UNPROCESSABLE_ENTITY` (over-receipt).

### 4.7 `POST /api/receiving/receipts/:id/reject`
- **Roles:** `ADMIN`, `WAREHOUSE_MANAGER`
- **Location Check:** `canAccessLocation(req.user!, receipt.locationId)`
- **Request:** `{ "reason": "Damaged outer packaging; wrong batch" }`
- **Behavior:** Transitions `SUBMITTED → REJECTED`, records `rejectedById`, `rejectedAt`, `rejectionReason`. Writes **no** `StockMovement` or `Serial` records.
- **Response (`200 OK`):** Updated `GoodsReceipt` (`status: "REJECTED"`).
- **Errors:** `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT` (not `SUBMITTED`).

---

## 5. Unresolved Design Decisions & Assumptions (For Roberto's Review)

1. **Serialized vs Quantity-Tracked Enforcement:**
   - The current `Product` / `Variant` models do **not** have a `requiresSerial: Boolean` (or `trackingType`) flag.
   - **Assumption in this contract:** If `line.serialNumbers.length > 0`, its length must equal `line.qtyAccepted` (and `Serial` records are created on approval). Should `Product` add a `requiresSerial` flag so the API can strictly reject serialized products submitted without serial numbers?
2. **Self-Approval Error Code:**
   - Should `approvedById === receivedById` return `403 FORBIDDEN` (permission rule) or `409 CONFLICT` / `422 UNPROCESSABLE_ENTITY`? Proposal uses `403 FORBIDDEN`.
3. **Draft vs Direct Submit:**
   - Since both `POST /api/receiving/receipts` and `POST /api/receiving/receipts/:id/submit` are listed, receipts start as `DRAFT` and transition via `/submit` → `/approve` | `/reject`. Confirm whether `DRAFT` is desired or if `/receipts` should create `SUBMITTED` directly.
4. **Demo / Faulty Units on Receipt:**
   - `Serial.condition` (Q2 in `design-document.md`) is still open. Receiving currently creates all accepted serials as `SerialStatus.IN_STOCK` at `receipt.locationId`.
5. **List Endpoints:**
   - Should `GET /api/receiving/purchase-orders` and `GET /api/receiving/receipts` (list/filter endpoints) also be included in Phase 2 for Vedant's Receiving UI?
