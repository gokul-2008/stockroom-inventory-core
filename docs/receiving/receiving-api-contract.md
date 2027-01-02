# Receiving Module – Proposed Prisma Schema & API Contract

**Author:** Gokul  
**Branch:** `feature/ledger-receiving`  
**Status:** UPDATED WITH ROBERTO'S REVIEW — Ready for final schema migration sign-off (see [docs/receiving/receiving-prisma-schema-diff.md](receiving-prisma-schema-diff.md)).

---

## 1. Alignment with Existing Architecture

This contract follows the existing conventions in `backend/`:
- **Authentication & Tenant Isolation (`src/middleware/auth.ts`):** All `/api/v1/*` routes sit behind `authenticate`. `tenantId` is always derived from `req.user!.tenantId` (never from request bodies or query parameters). Cross-tenant records return `404 NOT_FOUND`.
- **Location Authorization:** `canAccessLocation(req.user!, locationId)` is enforced on all location-scoped operations.
- **Role Authorization (`requireRole`):** Uses existing Prisma `Role` enum (`ADMIN`, `WAREHOUSE_MANAGER`, `PICKER`, `STORE_STAFF`, `READ_ONLY`).
- **Error Format (`src/utils/errors.ts`):**
  ```json
  { "error": { "code": "ERROR_CODE", "message": "Human-readable message", "details": null } }
  ```
- **Idempotency (`src/utils/idempotency.ts`):** Uses the `Idempotency-Key` header (`8–100` chars matching `/^[A-Za-z0-9_.:-]{8,100}$/`). A repeated `Idempotency-Key` returns **HTTP `409 DUPLICATE_REQUEST`**, consistent with the Transfers module. Multi-line ledger writes use `movementKey(opts, 'receiving', index)`.
- **Stock Ledger Integration (`src/modules/stock-ledger-bridge/index.ts`):** All stock additions go through `recordMovement(tx, ...)` with `type: 'RECEIPT'`. No direct stock balance mutations exist.

---

## 2. Confirmed Data Model Design (Proposal Summary)

> [!IMPORTANT]
> Exact Prisma diffs and migration SQL are detailed in [docs/receiving/receiving-prisma-schema-diff.md](receiving-prisma-schema-diff.md). `schema.prisma` is not modified yet, and the future migration must be ordered after `20261207150000_movement_variant_company`.

### 2.1 Enums & `Variant.requiresSerial`
- `PurchaseOrderStatus`: `OPEN | PARTIALLY_RECEIVED | RECEIVED | CANCELLED` *(PO cancellation endpoint is Phase Two)*.
- `GoodsReceiptStatus`: `DRAFT | SUBMITTED | APPROVED | REJECTED`.
- `Variant.requiresSerial`: `Boolean @default(false)` (belongs to **`Variant`**, not `Product`).
  - If `variant.requiresSerial === true` and `qtyAccepted > 0`, `serialNumbers.length === qtyAccepted` is required (`422 UNPROCESSABLE_ENTITY` otherwise).
  - If `variant.requiresSerial === false`, `serialNumbers` must be empty (`422 UNPROCESSABLE_ENTITY` if provided).

### 2.2 Models & Composite Foreign Keys
- **`PurchaseOrder`:** `id`, `tenantId`, `locationId`, `poNumber`, `supplierName`, `reference?`, `status`, `createdById`, `createdAt`, `updatedAt`.
  - Composite FK: `(tenantId, locationId)` → `Location(tenantId, id)`.
  - Unique: `@@unique([tenantId, poNumber])`, `@@unique([tenantId, id])`, `@@unique([id, locationId])`.
- **`PurchaseOrderLine`:** `id`, `purchaseOrderId`, `tenantId`, `variantId`, `qtyOrdered` (`CHECK > 0`), `notes?`.
  - Composite FKs: `(tenantId, purchaseOrderId)` → `PurchaseOrder(tenantId, id)` (`onDelete: Restrict`), `(tenantId, variantId)` → `Variant(tenantId, id)`.
  - Unique: `@@unique([purchaseOrderId, variantId])`, `@@unique([tenantId, purchaseOrderId, id])`, `@@unique([tenantId, id, variantId])`.
  - **Derived Received Quantity:** No mutable `qtyReceived` column exists. Received quantity is always `SUM(GoodsReceiptLine.qtyAccepted)` across `GoodsReceipt` records with `status = 'APPROVED'`.
- **`GoodsReceipt`:** `id`, `tenantId`, `purchaseOrderId`, `locationId`, `status` (`@default(DRAFT)`), `idempotencyKey?` (`@@unique([tenantId, idempotencyKey])`), `receivedById`, `receivedAt`, `submittedById?`, `submittedAt?`, `approvedById?`, `approvedAt?`, `rejectedById?`, `rejectedAt?`, `rejectionReason?`.
  - Composite FKs: `(tenantId, purchaseOrderId)` → `PurchaseOrder(tenantId, id)`, `(purchaseOrderId, locationId)` → `PurchaseOrder(id, locationId)`, `(tenantId, locationId)` → `Location(tenantId, id)`, `(tenantId, submittedById)` → `User(tenantId, id)` (`onDelete: Restrict`).
  - Unique: `@@unique([tenantId, idempotencyKey])`, `@@unique([id, tenantId, purchaseOrderId])`.
  - `CHECK ("approvedById" IS NULL OR "approvedById" <> "receivedById")`.
  - `CHECK ("approvedById" IS NULL OR "submittedById" IS NULL OR "approvedById" <> "submittedById")`.
  - `CHECK ("status" <> 'APPROVED' OR ("approvedById" IS NOT NULL AND "approvedAt" IS NOT NULL))`.
- **`GoodsReceiptLine`:** `id`, `receiptId`, `purchaseOrderId`, `purchaseOrderLineId`, `tenantId`, `variantId`, `batchId?`, `qtyAccepted` (`CHECK >= 0`), `qtyRejected` (`CHECK >= 0`), `serials GoodsReceiptSerial[]`.
  - Composite FKs: `(receiptId, tenantId, purchaseOrderId)` → `GoodsReceipt(id, tenantId, purchaseOrderId)` (`onDelete: Restrict`), `(tenantId, purchaseOrderId, purchaseOrderLineId)` → `PurchaseOrderLine(tenantId, purchaseOrderId, id)` (`onDelete: Restrict`), `(tenantId, purchaseOrderLineId, variantId)` → `PurchaseOrderLine(tenantId, id, variantId)` (`onDelete: Restrict`), `(tenantId, variantId)` → `Variant(tenantId, id)`, `(tenantId, batchId)` → `Batch(tenantId, id)` (`onDelete: Restrict`), `(batchId, variantId)` → `Batch(id, variantId)` (`onDelete: Restrict`).
  - Unique: `@@unique([tenantId, id, variantId])`.
  - `CHECK ("qtyAccepted" + "qtyRejected" > 0)`.
- **`GoodsReceiptSerial`:** `id`, `tenantId`, `receiptLineId`, `variantId`, `serialNumber`, `serialId?`, `createdAt`, `releasedAt?`.
  - Composite FKs: `(tenantId, receiptLineId, variantId)` → `GoodsReceiptLine(tenantId, id, variantId)` (`onDelete: Restrict`), `(tenantId, variantId)` → `Variant(tenantId, id)`, `(tenantId, serialId, variantId)` → `Serial(tenantId, id, variantId)` (`onDelete: Restrict`).
  - Partial Unique Index: `CREATE UNIQUE INDEX "GoodsReceiptSerial_tenantId_active_serialNumber_key" ON "GoodsReceiptSerial"("tenantId", "serialNumber") WHERE "releasedAt" IS NULL` (enforces tenant-scoped uniqueness across active/unreleased staged records while allowing serials from `REJECTED` receipts to be re-received on a new receipt after `releasedAt` is set). Also `@@unique([tenantId, serialId, variantId])`.

### 2.3 Relationship with Existing `Serial` Model
- The existing `Serial` model is reused for all live inventory units (no duplicate `Unit` model). `Serial.locationId` tenant-location FK handling belongs to the separate Serial module and is **excluded** from migration `20261214190500_receiving_models`.
- During `DRAFT` and `SUBMITTED`, staged serials are stored in `GoodsReceiptSerial` (`serialId = null`), enforcing tenant-scoped uniqueness across staged records (`@@unique([tenantId, serialNumber])`) and checked against existing `Serial` rows for `tenantId`. **Live `Serial` records are created only after receipt approval.**
- On `APPROVED` (when `qtyAccepted > 0` and staged `GoodsReceiptSerial` rows exist), inside the same `prisma.$transaction` as `recordMovement`:
  1. Existing `Serial` records for `tenantId` are checked so duplicates are rejected before creation.
  2. Live `Serial` rows are created with `{ tenantId, variantId: line.variantId, serialNumber, status: 'IN_STOCK', locationId: receipt.locationId }`.
  3. Each `GoodsReceiptSerial.serialId` is linked to its created `Serial.id` via the tenant-aware `(tenantId, serialId)` relation.
- Concurrent approvals cannot create duplicate live serials because the `GoodsReceipt` row is locked (`FOR UPDATE`), `Serial` enforces `@@unique([tenantId, serialNumber])` (`P2002` rolls back the entire transaction), and `GoodsReceiptSerial` enforces `@@unique([tenantId, serialNumber])`.

---

## 3. Business Rules & Edge Cases

1. **Second-User Approval (`403 FORBIDDEN`):** `approvedById !== receivedById` and (when `submittedById` is present) `approvedById !== submittedById` are enforced in the service (returning **HTTP `403 FORBIDDEN`**) and by PostgreSQL `CHECK` constraints. This separation-of-duties restriction (approver must differ from both draft creator and submitter) is a **project-specific rule, not an explicit BRD requirement**; `submittedById` remains nullable for backward compatibility with legacy receipts.
   - **Location-Specific Authorization:** All Receiving operations enforce `hasRoleAtLocation()` so a role held at one location does not grant privileges at another location.
2. **Atomic Approval Transaction:** Inside one `prisma.$transaction`, locks `GoodsReceipt` (`FOR UPDATE`), locks referenced `PurchaseOrderLine` rows in deterministic sorted `id` order (`SELECT id FROM "PurchaseOrderLine" ... FOR UPDATE`), locks `Variant` rows in sorted `id` order (`FOR UPDATE`), verifies `status === 'SUBMITTED'` and cumulative non-over-receipt (`alreadyApprovedQty + line.qtyAccepted <= poLine.qtyOrdered`), enforces `Variant.requiresSerial` (every accepted unit has exactly one staged `GoodsReceiptSerial` when `requiresSerial === true`, and zero when `false`), sets `APPROVED` (`approvedById`, `approvedAt`), checks existing `Serial` rows and creates live `Serial` records linked via `GoodsReceiptSerial.serialId`, calls `recordMovement(tx, { ..., type: 'RECEIPT', qty: line.qtyAccepted, batchId: line.batchId, reference: receipt.id, idempotencyKey: movementKey(opts, 'receiving', index), actorId: user.id })` via `stock-ledger-bridge`, and updates `PurchaseOrder.status`.
3. **Partial Receiving & Cumulative Over-Receipt:** `alreadyApprovedQty + line.qtyAccepted <= poLine.qtyOrdered` is checked on creation, submission, and inside the locked approval transaction (`422 UNPROCESSABLE_ENTITY`).
4. **All-Lines-Rejected Scenario (`qtyAccepted = 0`, `qtyRejected > 0` on all lines):**
   - Receipt status becomes **`APPROVED`** (`approvedById` and `approvedAt` are recorded).
   - `qtyAccepted = 0` on every line; **`qtyRejected` remains recorded** on `GoodsReceiptLine` for audit.
   - **No `Serial` records** are created and **no `StockMovement`** is created.
   - **Approval does not imply stock was added:** an all-rejected approval records the verified inspection outcome without adding inventory (`createdSerialCount: 0`, `movementIds: []`).
   - **Resulting `PurchaseOrder.status`:** Remains **`OPEN`** if no earlier approved quantities exist for the PO (or `PARTIALLY_RECEIVED` if an earlier approved receipt already accepted some units).
   - **Idempotency & Retries:** The transaction-level `FOR UPDATE` lock on `GoodsReceipt` plus the `status === 'SUBMITTED'` check reliably prevents duplicate execution or duplicate stock movements; repeated approval requests return **`409 CONFLICT`** (or **`409 DUPLICATE_REQUEST`** when `StockMovement.idempotencyKey` rejects a duplicate movement key).
5. **Idempotency (`409 DUPLICATE_REQUEST` / `409 CONFLICT`):**
   - `POST /api/v1/receipts` stores `GoodsReceipt.idempotencyKey` (`@@unique([tenantId, idempotencyKey])`); a repeated key returns **`409 DUPLICATE_REQUEST`**.
   - `POST /api/v1/receipts/:id/approve` accepts the optional `Idempotency-Key` HTTP header and passes `movementKey(opts, 'receiving', index)` to `recordMovement` (without a persisted `approvalIdempotencyKey` column on `GoodsReceipt`); the `FOR UPDATE` receipt lock + `SUBMITTED` state check prevents duplicate approvals (`409 CONFLICT`), and a repeated `StockMovement.idempotencyKey` returns **`409 DUPLICATE_REQUEST`**.

---

## 4. Proposed API Endpoints (Phase One)

*(Note: `GET /api/v1/purchase-orders`, `GET /api/v1/receipts`, and PO cancellation are deferred to **Phase Two**.)*

### 4.1 `POST /api/v1/purchase-orders`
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
- **Response (`201 Created`):**
  ```json
  {
    "id": "po_123",
    "tenantId": "ten_zenmark",
    "locationId": "loc_wh_lko",
    "poNumber": "PO-2026-0042",
    "supplierName": "Zenmark Central Distribution",
    "reference": "INV-8831",
    "status": "OPEN",
    "createdById": "usr_mgr_1",
    "createdAt": "2026-12-10T10:00:00.000Z",
    "updatedAt": "2026-12-10T10:00:00.000Z",
    "lines": [
      { "id": "pol_1", "variantId": "var_iphone16_128", "qtyOrdered": 20, "notes": "IMEI tracked" },
      { "id": "pol_2", "variantId": "var_usbc_cable", "qtyOrdered": 100, "notes": null }
    ]
  }
  ```
- **Errors:** `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 DUPLICATE_RECORD`.

### 4.2 `GET /api/v1/purchase-orders/:id`
- **Roles:** Any authenticated user with `canAccessLocation(req.user!, po.locationId)`
- **Response (`200 OK`):**
  ```json
  {
    "id": "po_123",
    "tenantId": "ten_zenmark",
    "locationId": "loc_wh_lko",
    "poNumber": "PO-2026-0042",
    "supplierName": "Zenmark Central Distribution",
    "reference": "INV-8831",
    "status": "PARTIALLY_RECEIVED",
    "createdById": "usr_mgr_1",
    "createdAt": "2026-12-10T10:00:00.000Z",
    "lines": [
      { "id": "pol_1", "variantId": "var_iphone16_128", "qtyOrdered": 20, "qtyReceived": 5, "qtyRemaining": 15, "notes": "IMEI tracked" },
      { "id": "pol_2", "variantId": "var_usbc_cable", "qtyOrdered": 100, "qtyReceived": 0, "qtyRemaining": 100, "notes": null }
    ],
    "receipts": [
      { "id": "gr_101", "status": "APPROVED", "receivedById": "usr_staff_1", "approvedById": "usr_mgr_1", "receivedAt": "2026-12-10T11:00:00.000Z" }
    ]
  }
  ```
- **Errors:** `403 FORBIDDEN`, `404 NOT_FOUND`.

### 4.3 `POST /api/v1/receipts`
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
- **Response (`201 Created`):**
  ```json
  {
    "id": "gr_101",
    "tenantId": "ten_zenmark",
    "purchaseOrderId": "po_123",
    "locationId": "loc_wh_lko",
    "status": "DRAFT",
    "receivedById": "usr_staff_1",
    "receivedAt": "2026-12-10T11:00:00.000Z",
    "submittedAt": null,
    "approvedById": null,
    "approvedAt": null,
    "lines": [
      {
        "id": "grl_1",
        "purchaseOrderLineId": "pol_1",
        "variantId": "var_iphone16_128",
        "batchId": "batch_dec_01",
        "qtyAccepted": 5,
        "qtyRejected": 0,
        "serialNumbers": ["356938035643801", "356938035643802", "356938035643803", "356938035643804", "356938035643805"]
      }
    ]
  }
  ```
- **Errors:** `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT` (PO `RECEIVED`/`CANCELLED`), `409 DUPLICATE_REQUEST` (`Idempotency-Key` repeated), `422 UNPROCESSABLE_ENTITY` (over-receipt or `Variant.requiresSerial` mismatch).

### 4.4 `GET /api/v1/receipts/:id`
- **Roles:** Any authenticated user with `canAccessLocation(req.user!, receipt.locationId)`
- **Response (`200 OK`):**
  ```json
  {
    "id": "gr_101",
    "tenantId": "ten_zenmark",
    "purchaseOrderId": "po_123",
    "locationId": "loc_wh_lko",
    "status": "APPROVED",
    "receivedById": "usr_staff_1",
    "receivedAt": "2026-12-10T11:00:00.000Z",
    "submittedAt": "2026-12-10T11:05:00.000Z",
    "approvedById": "usr_mgr_1",
    "approvedAt": "2026-12-10T11:10:00.000Z",
    "rejectedById": null,
    "rejectedAt": null,
    "rejectionReason": null,
    "lines": [
      {
        "id": "grl_1",
        "purchaseOrderLineId": "pol_1",
        "variantId": "var_iphone16_128",
        "batchId": "batch_dec_01",
        "qtyAccepted": 5,
        "qtyRejected": 0,
        "serialNumbers": ["356938035643801", "356938035643802", "356938035643803", "356938035643804", "356938035643805"]
      }
    ]
  }
  ```
- **Errors:** `403 FORBIDDEN`, `404 NOT_FOUND`.

### 4.5 `DELETE /api/v1/receipts/:id` *(DRAFT only)*
- **Roles:** `ADMIN`, `WAREHOUSE_MANAGER`, `PICKER`, `STORE_STAFF` (`canAccessLocation`)
- **Behavior:** Deletes a `DRAFT` receipt (`status === 'DRAFT'`). Because `GoodsReceiptLine.receipt` and `GoodsReceiptSerial.receiptLine` use `onDelete: Restrict`, `GoodsReceiptSerial` and `GoodsReceiptLine` records must be explicitly deleted (in that order) before deleting the `GoodsReceipt` within the same database transaction. Refuses `SUBMITTED`, `APPROVED`, or `REJECTED` receipts with `409 CONFLICT`.
- **Response (`200 OK`):**
  ```json
  { "deleted": true, "id": "gr_101" }
  ```
- **Errors:** `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT`.

### 4.6 `POST /api/v1/receipts/:id/submit`
- **Roles:** `ADMIN`, `WAREHOUSE_MANAGER`, `PICKER`, `STORE_STAFF`
- **Location Check:** `canAccessLocation(req.user!, receipt.locationId)`
- **Request Body:** Empty (`{}` or no body).
- **Response (`200 OK`):**
  ```json
  {
    "id": "gr_101",
    "status": "SUBMITTED",
    "submittedAt": "2026-12-10T11:05:00.000Z"
  }
  ```
- **Errors:** `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT` (not `DRAFT`), `422 UNPROCESSABLE_ENTITY` (over-receipt).

### 4.7 `POST /api/v1/receipts/:id/approve`
- **Roles:** `ADMIN`, `WAREHOUSE_MANAGER`
- **Headers:** Optional `Idempotency-Key`
- **Location Check:** `canAccessLocation(req.user!, receipt.locationId)`
- **Request Body:** Empty (`{}` or no body).
- **Behavior:** Atomic approval transaction (Section 3.2). Self-approval (`req.user.id === receipt.receivedById`) returns **`403 FORBIDDEN`**.
- **Response (`200 OK` — standard approval):**
  ```json
  {
    "id": "gr_101",
    "tenantId": "ten_zenmark",
    "purchaseOrderId": "po_123",
    "locationId": "loc_wh_lko",
    "status": "APPROVED",
    "receivedById": "usr_staff_1",
    "receivedAt": "2026-12-10T11:00:00.000Z",
    "submittedAt": "2026-12-10T11:05:00.000Z",
    "approvedById": "usr_mgr_1",
    "approvedAt": "2026-12-10T11:10:00.000Z",
    "purchaseOrderStatus": "PARTIALLY_RECEIVED",
    "createdSerialCount": 5,
    "movementIds": ["mov_901"]
  }
  ```
- **Response (`200 OK` — all-rejected receipt, `qtyAccepted = 0`):**
  ```json
  {
    "id": "gr_102",
    "tenantId": "ten_zenmark",
    "purchaseOrderId": "po_123",
    "locationId": "loc_wh_lko",
    "status": "APPROVED",
    "receivedById": "usr_staff_1",
    "receivedAt": "2026-12-10T11:20:00.000Z",
    "submittedAt": "2026-12-10T11:22:00.000Z",
    "approvedById": "usr_mgr_1",
    "approvedAt": "2026-12-10T11:25:00.000Z",
    "purchaseOrderStatus": "OPEN",
    "createdSerialCount": 0,
    "movementIds": []
  }
  ```
- **Error Examples:**
  - `403 FORBIDDEN` (self-approval):
    ```json
    { "error": { "code": "FORBIDDEN", "message": "Approver must be different from the receiver", "details": null } }
    ```
  - `409 DUPLICATE_REQUEST` (repeated `Idempotency-Key` when a duplicate `StockMovement.idempotencyKey` is detected for an accepted quantity `qtyAccepted > 0`; for an all-rejected receipt with `qtyAccepted = 0`, a retry returns `409 CONFLICT` through the `SUBMITTED` state check):
    ```json
    { "error": { "code": "DUPLICATE_REQUEST", "message": "A request with this Idempotency-Key has already been processed", "details": null } }
    ```
- **Errors:** `403 FORBIDDEN` (role, location, or self-approval), `404 NOT_FOUND`, `409 CONFLICT` (not `SUBMITTED`), `409 DUPLICATE_REQUEST`, `422 UNPROCESSABLE_ENTITY` (over-receipt).

### 4.8 `POST /api/v1/receipts/:id/reject`
- **Roles:** `ADMIN`, `WAREHOUSE_MANAGER`
- **Location Check:** `canAccessLocation(req.user!, receipt.locationId)`
- **Request:**
  ```json
  { "reason": "Damaged outer packaging; wrong batch" }
  ```
- **Response (`200 OK`):**
  ```json
  {
    "id": "gr_101",
    "tenantId": "ten_zenmark",
    "purchaseOrderId": "po_123",
    "locationId": "loc_wh_lko",
    "status": "REJECTED",
    "receivedById": "usr_staff_1",
    "receivedAt": "2026-12-10T11:00:00.000Z",
    "submittedAt": "2026-12-10T11:05:00.000Z",
    "rejectedById": "usr_mgr_1",
    "rejectedAt": "2026-12-10T11:12:00.000Z",
    "rejectionReason": "Damaged outer packaging; wrong batch"
  }
  ```
- **Error Example (`409 CONFLICT`):**
  ```json
  { "error": { "code": "CONFLICT", "message": "Receipt must be SUBMITTED before it can be rejected", "details": null } }
  ```
- **Errors:** `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT` (not `SUBMITTED`).

---

## 5. Remaining Open Decisions

1. **Demo / Faulty Units (`Serial.condition`):** Q2 in `design-document.md` remains open; accepted serials currently default to `SerialStatus.IN_STOCK`.
