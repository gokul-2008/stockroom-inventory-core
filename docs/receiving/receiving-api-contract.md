# Receiving Module – Proposed Prisma Schema & API Contract

**Author:** Gokul  
**Branch:** `feature/ledger-receiving`  
**Status:** UPDATED WITH ROBERTO'S CONFIRMED DECISIONS — Ready for final schema migration sign-off (see `docs/receiving/receiving-prisma-schema-diff.md`).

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

## 2. Confirmed Data Model Design (Proposal Summary)

> [!IMPORTANT]
> Exact Prisma diffs and migration SQL are detailed in [docs/receiving/receiving-prisma-schema-diff.md](receiving-prisma-schema-diff.md). `schema.prisma` is not modified yet.

### 2.1 Enums & `Variant.requiresSerial`
- `PurchaseOrderStatus`: `OPEN | PARTIALLY_RECEIVED | RECEIVED | CANCELLED` *(PO cancellation endpoint is Phase Two)*.
- `GoodsReceiptStatus`: `DRAFT | SUBMITTED | APPROVED | REJECTED`.
- `Variant.requiresSerial`: `Boolean @default(false)` (added to `Variant`, not `Product`).
  - If `variant.requiresSerial === true` and `qtyAccepted > 0`, `serialNumbers.length === qtyAccepted` is required (`422 UNPROCESSABLE_ENTITY` otherwise).
  - If `variant.requiresSerial === false`, `serialNumbers` must be empty (`422 UNPROCESSABLE_ENTITY` if provided).

### 2.2 Models & Composite Foreign Keys
- **`PurchaseOrder`:** `id`, `tenantId`, `locationId`, `poNumber`, `supplierName`, `reference?`, `status`, `createdById`, `createdAt`, `updatedAt`.
  - Composite FK `(tenantId, locationId)` → `Location(tenantId, id)`.
  - Unique: `@@unique([tenantId, poNumber])`, `@@unique([tenantId, id])`, `@@unique([id, locationId])`.
- **`PurchaseOrderLine`:** `id`, `purchaseOrderId`, `tenantId`, `variantId`, `qtyOrdered` (`CHECK > 0`), `notes?`.
  - Composite FK `(tenantId, variantId)` → `Variant(tenantId, id)`.
  - Unique: `@@unique([purchaseOrderId, variantId])`, `@@unique([purchaseOrderId, id])`, `@@unique([id, variantId])`.
  - **Derived Received Quantity:** No mutable `qtyReceived` column exists. Received quantity is always `SUM(GoodsReceiptLine.qtyAccepted)` across `GoodsReceipt` records with `status = 'APPROVED'`.
- **`GoodsReceipt`:** `id`, `tenantId`, `purchaseOrderId`, `locationId`, `status` (`@default(DRAFT)`), `idempotencyKey?` (`@@unique([tenantId, idempotencyKey])`), `receivedById`, `receivedAt`, `submittedAt?`, `approvedById?`, `approvedAt?`, `rejectedById?`, `rejectedAt?`, `rejectionReason?`.
  - Composite FKs: `(tenantId, purchaseOrderId)` → `PurchaseOrder(tenantId, id)`, `(purchaseOrderId, locationId)` → `PurchaseOrder(id, locationId)`, `(tenantId, locationId)` → `Location(tenantId, id)`.
  - `CHECK ("approvedById" IS NULL OR "approvedById" <> "receivedById")`.
- **`GoodsReceiptLine`:** `id`, `receiptId`, `purchaseOrderId`, `purchaseOrderLineId`, `tenantId`, `variantId`, `batchId?`, `qtyAccepted` (`CHECK >= 0`), `qtyRejected` (`CHECK >= 0`), `serialNumbers String[]`.
  - Composite FKs: `(purchaseOrderId, purchaseOrderLineId)` → `PurchaseOrderLine(purchaseOrderId, id)`, `(purchaseOrderLineId, variantId)` → `PurchaseOrderLine(id, variantId)`, `(tenantId, variantId)` → `Variant(tenantId, id)`, `(tenantId, batchId)` → `Batch(tenantId, id)`, `(batchId, variantId)` → `Batch(id, variantId)`.
  - `CHECK ("qtyAccepted" + "qtyRejected" > 0)`.

### 2.3 Relationship with Existing `Serial` Model
- During `DRAFT` and `SUBMITTED`, `serialNumbers` are stored on `GoodsReceiptLine.serialNumbers` and checked for uniqueness and non-existence in `Serial` for `tenantId`. **No `Serial` rows are created yet.**
- On `APPROVED`, inside the same `prisma.$transaction` as `recordMovement`, `Serial` rows are created with `{ tenantId, variantId: line.variantId, serialNumber, status: 'IN_STOCK', locationId: receipt.locationId }`.
- If any `serialNumber` violates `@@unique([tenantId, serialNumber])` (`P2002`), the entire approval transaction rolls back.

---

## 3. Business Rules & Edge Cases

1. **Second-User Approval (`403 FORBIDDEN`):** `approvedById !== receivedById` is enforced in the service (returning `403 FORBIDDEN`) and by PostgreSQL `CHECK` constraint.
2. **Atomic Approval Transaction:** Locks `PurchaseOrder`, `GoodsReceipt`, and `Variant` rows (sorted order) via `FOR UPDATE`, verifies `status === 'SUBMITTED'` and cumulative non-over-receipt, sets `APPROVED`, creates `Serial` rows, calls `recordMovement(tx, { ..., type: 'RECEIPT', qty: line.qtyAccepted, batchId: line.batchId, reference: receipt.id, idempotencyKey: movementKey(opts, 'receiving', index), actorId: user.id })` via `stock-ledger-bridge`, and updates `PurchaseOrder.status`.
3. **Partial Receiving & Cumulative Over-Receipt:** `alreadyApprovedQty + line.qtyAccepted <= poLine.qtyOrdered` is checked on creation, submission, and approval (`422 UNPROCESSABLE_ENTITY`).
4. **All-Rejected Receipt Scenario (`qtyAccepted = 0`, `qtyRejected > 0` on all lines):**
   - A receipt where all lines have `qtyAccepted = 0` and `qtyRejected > 0` **can be approved** (`status: 'APPROVED'`, recording `approvedById` and `approvedAt`).
   - **No `Serial` records** and **no `StockMovement` records** are created.
   - Rejected quantities remain persisted on `GoodsReceiptLine.qtyRejected` for audit.
   - **Resulting `PurchaseOrder.status`:** Remains `OPEN` if no prior approved receipt accepted units for the PO, or `PARTIALLY_RECEIVED` if an earlier approved receipt already accepted some units (it never becomes `RECEIVED` from rejected units alone).
   - **Repeated approval & `Idempotency-Key` behavior:** Because `GoodsReceipt.status` transitions `SUBMITTED → APPROVED`, a repeated `POST /approve` fails the state check with **`409 CONFLICT`**. However, because no `StockMovement` row is written when `qtyAccepted === 0`, `StockMovement.idempotencyKey` does not record the key—see Section 5 for the unresolved decision on whether `GoodsReceipt` should also store `approvalIdempotencyKey`.

---

## 4. Proposed API Endpoints (Phase One)

*(Note: `GET /api/receiving/purchase-orders`, `GET /api/receiving/receipts`, and PO cancellation are deferred to **Phase Two**.)*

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

### 4.2 `GET /api/receiving/purchase-orders/:id`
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
- **Errors:** `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT` (PO `RECEIVED`/`CANCELLED`), `409 DUPLICATE_RECORD` (`idempotencyKey`), `422 UNPROCESSABLE_ENTITY` (over-receipt or `requiresSerial` mismatch).

### 4.4 `GET /api/receiving/receipts/:id`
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

### 4.5 `DELETE /api/receiving/receipts/:id` *(DRAFT only)*
- **Roles:** `ADMIN`, `WAREHOUSE_MANAGER`, `PICKER`, `STORE_STAFF` (must pass `canAccessLocation(req.user!, receipt.locationId)`)
- **Behavior:** Deletes a `DRAFT` receipt (`status === 'DRAFT'`). Refuses `SUBMITTED`, `APPROVED`, or `REJECTED` receipts with `409 CONFLICT`.
- **Response (`200 OK`):**
  ```json
  { "deleted": true, "id": "gr_101" }
  ```
- **Errors:** `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT`.

### 4.6 `POST /api/receiving/receipts/:id/submit`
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

### 4.7 `POST /api/receiving/receipts/:id/approve`
- **Roles:** `ADMIN`, `WAREHOUSE_MANAGER`
- **Headers:** Optional `Idempotency-Key`
- **Location Check:** `canAccessLocation(req.user!, receipt.locationId)`
- **Request Body:** Empty (`{}` or no body).
- **Behavior:** Atomic approval transaction (Section 3.2). Self-approval (`req.user.id === receipt.receivedById`) returns **`403 FORBIDDEN`**.
- **Response (`200 OK`):**
  ```json
  {
    "id": "gr_101",
    "status": "APPROVED",
    "approvedById": "usr_mgr_1",
    "approvedAt": "2026-12-10T11:10:00.000Z",
    "purchaseOrderStatus": "PARTIALLY_RECEIVED",
    "createdSerialCount": 5,
    "movementIds": ["mov_901"]
  }
  ```
  *(For an all-rejected receipt where `qtyAccepted = 0`, `createdSerialCount` is `0` and `movementIds` is `[]`.)*
- **Errors:** `403 FORBIDDEN` (role, location, or self-approval), `404 NOT_FOUND`, `409 CONFLICT` (not `SUBMITTED`), `409 DUPLICATE_RECORD` / `409 DUPLICATE_REQUEST`, `422 UNPROCESSABLE_ENTITY` (over-receipt).

### 4.8 `POST /api/receiving/receipts/:id/reject`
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
    "status": "REJECTED",
    "rejectedById": "usr_mgr_1",
    "rejectedAt": "2026-12-10T11:12:00.000Z",
    "rejectionReason": "Damaged outer packaging; wrong batch"
  }
  ```
- **Errors:** `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT` (not `SUBMITTED`).

---

## 5. Remaining Unresolved Decisions

1. **`Idempotency-Key` on All-Rejected Approvals:** When `qtyAccepted = 0` on all lines, no `StockMovement` is created to persist `Idempotency-Key`. Should `GoodsReceipt` add an optional `approvalIdempotencyKey` (`@@unique([tenantId, approvalIdempotencyKey])`) so retries return `409 DUPLICATE_RECORD` instead of `409 CONFLICT`?
2. **Demo / Faulty Units (`Serial.condition`):** Q2 in `design-document.md` remains open; accepted serials currently default to `SerialStatus.IN_STOCK`.
