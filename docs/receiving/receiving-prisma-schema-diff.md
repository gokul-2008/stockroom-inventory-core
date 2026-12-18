# Receiving Module – Proposed Prisma Schema Diff

**Author:** Gokul  
**Branch:** `feature/ledger-receiving`  
**Status:** PROPOSAL ONLY — Do not apply until Roberto approves the migration diff.

---

## 1. Summary of Proposed Changes to `backend/prisma/schema.prisma`

1. Add `PurchaseOrderStatus` and `GoodsReceiptStatus` enums.
2. Add `requiresSerial Boolean @default(false)` to `Variant`.
3. Add `@@unique([tenantId, id])` to `Location` (target for composite FKs from `PurchaseOrder` and `GoodsReceipt`).
4. Add relations on `Tenant`, `Location`, `User`, `Variant`, and `Batch`.
5. Add models `PurchaseOrder`, `PurchaseOrderLine`, `GoodsReceipt`, and `GoodsReceiptLine` with composite foreign keys and unique constraints.
6. Add PostgreSQL `CHECK` constraints in the migration SQL for quantities and second-user approval.

---

## 2. Proposed Schema Diff (`backend/prisma/schema.prisma`)

### 2.1 New Enums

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

### 2.2 Updates to Existing Models

```prisma
model Tenant {
  // ...existing fields...
  purchaseOrders PurchaseOrder[]
  poLines        PurchaseOrderLine[]
  goodsReceipts  GoodsReceipt[]
  receiptLines   GoodsReceiptLine[]
}

model Location {
  // ...existing fields...
  purchaseOrders PurchaseOrder[]
  goodsReceipts  GoodsReceipt[]

  @@unique([tenantId, code])
  @@unique([tenantId, id]) // NEW: composite FK target for PurchaseOrder and GoodsReceipt
  @@index([tenantId, type])
}

model User {
  // ...existing fields...
  purchaseOrdersCreated PurchaseOrder[] @relation("PO_CreatedBy")
  receiptsReceived      GoodsReceipt[]  @relation("Receipt_ReceivedBy")
  receiptsApproved      GoodsReceipt[]  @relation("Receipt_ApprovedBy")
  receiptsRejected      GoodsReceipt[]  @relation("Receipt_RejectedBy")
}

model Variant {
  // ...existing fields...
  requiresSerial Boolean @default(false) // NEW: enforces IMEI/serial capture on receipt

  purchaseOrderLines PurchaseOrderLine[]
  goodsReceiptLines  GoodsReceiptLine[]
}

model Batch {
  // ...existing fields...
  goodsReceiptLines     GoodsReceiptLine[] @relation("ReceiptBatch")
  receiptLinesOfVariant GoodsReceiptLine[] @relation("ReceiptBatchVariant")
}
```

### 2.3 New Models

```prisma
model PurchaseOrder {
  id           String              @id @default(cuid())
  tenantId     String
  tenant       Tenant              @relation(fields: [tenantId], references: [id])
  locationId   String
  location     Location            @relation(fields: [tenantId, locationId], references: [tenantId, id])
  poNumber     String
  supplierName String
  reference    String?
  status       PurchaseOrderStatus @default(OPEN)
  createdById  String
  createdBy    User                @relation("PO_CreatedBy", fields: [createdById], references: [id])
  createdAt    DateTime            @default(now())
  updatedAt    DateTime            @updatedAt

  lines    PurchaseOrderLine[]
  receipts GoodsReceipt[]

  @@unique([tenantId, poNumber])
  @@unique([tenantId, id])
  @@unique([id, locationId])
  @@index([tenantId, status])
  @@index([tenantId, locationId])
}

model PurchaseOrderLine {
  id              String        @id @default(cuid())
  purchaseOrderId String
  purchaseOrder   PurchaseOrder @relation(fields: [purchaseOrderId], references: [id], onDelete: Cascade)
  tenantId        String
  tenant          Tenant        @relation(fields: [tenantId], references: [id])
  variantId       String
  variant         Variant       @relation(fields: [tenantId, variantId], references: [tenantId, id])
  qtyOrdered      Int
  notes           String?

  receiptLines GoodsReceiptLine[] @relation("ReceiptLinePO")
  receiptVariantLines GoodsReceiptLine[] @relation("ReceiptLinePOVariant")

  @@unique([purchaseOrderId, variantId])
  @@unique([purchaseOrderId, id])
  @@unique([id, variantId])
}

model GoodsReceipt {
  id              String             @id @default(cuid())
  tenantId        String
  tenant          Tenant             @relation(fields: [tenantId], references: [id])
  purchaseOrderId String
  purchaseOrder   PurchaseOrder      @relation(fields: [tenantId, purchaseOrderId], references: [tenantId, id])
  locationId      String
  location        Location           @relation(fields: [tenantId, locationId], references: [tenantId, id])
  poLocation      PurchaseOrder      @relation("ReceiptLocationMatch", fields: [purchaseOrderId, locationId], references: [id, locationId])
  status          GoodsReceiptStatus @default(DRAFT)
  idempotencyKey  String?
  receivedById    String
  receivedBy      User               @relation("Receipt_ReceivedBy", fields: [receivedById], references: [id])
  receivedAt      DateTime           @default(now())
  submittedAt     DateTime?
  approvedById    String?
  approvedBy      User?              @relation("Receipt_ApprovedBy", fields: [approvedById], references: [id])
  approvedAt      DateTime?
  rejectedById    String?
  rejectedBy      User?              @relation("Receipt_RejectedBy", fields: [rejectedById], references: [id])
  rejectedAt      DateTime?
  rejectionReason String?

  lines GoodsReceiptLine[]

  @@unique([tenantId, idempotencyKey])
  @@index([tenantId, purchaseOrderId])
  @@index([tenantId, status])
}

model GoodsReceiptLine {
  id                  String            @id @default(cuid())
  receiptId           String
  receipt             GoodsReceipt      @relation(fields: [receiptId], references: [id], onDelete: Cascade)
  purchaseOrderId     String
  purchaseOrderLineId String
  poLine              PurchaseOrderLine @relation("ReceiptLinePO", fields: [purchaseOrderId, purchaseOrderLineId], references: [purchaseOrderId, id])
  poLineVariant       PurchaseOrderLine @relation("ReceiptLinePOVariant", fields: [purchaseOrderLineId, variantId], references: [id, variantId])
  tenantId            String
  tenant              Tenant            @relation(fields: [tenantId], references: [id])
  variantId           String
  variant             Variant           @relation(fields: [tenantId, variantId], references: [tenantId, id])
  batchId             String?
  batch               Batch?            @relation("ReceiptBatch", fields: [tenantId, batchId], references: [tenantId, id], onDelete: Restrict)
  batchOfVariant      Batch?            @relation("ReceiptBatchVariant", fields: [batchId, variantId], references: [id, variantId], onDelete: Restrict)
  qtyAccepted         Int
  qtyRejected         Int               @default(0)
  serialNumbers       String[]          @default([])

  @@index([receiptId])
  @@index([purchaseOrderLineId])
  @@index([batchId])
}
```

*(Note: In `PurchaseOrder`, add `receiptLocations GoodsReceipt[] @relation("ReceiptLocationMatch")` to pair with `poLocation`.)*

---

## 3. Required PostgreSQL `CHECK` Constraints (Custom Migration SQL)

Prisma does not emit `CHECK` constraints automatically, so the migration SQL must append:

```sql
ALTER TABLE "PurchaseOrderLine"
  ADD CONSTRAINT "PurchaseOrderLine_qtyOrdered_positive"
  CHECK ("qtyOrdered" > 0);

ALTER TABLE "GoodsReceipt"
  ADD CONSTRAINT "GoodsReceipt_approver_differs_from_receiver"
  CHECK ("approvedById" IS NULL OR "approvedById" <> "receivedById");

ALTER TABLE "GoodsReceiptLine"
  ADD CONSTRAINT "GoodsReceiptLine_qtyAccepted_non_negative"
  CHECK ("qtyAccepted" >= 0);

ALTER TABLE "GoodsReceiptLine"
  ADD CONSTRAINT "GoodsReceiptLine_qtyRejected_non_negative"
  CHECK ("qtyRejected" >= 0);

ALTER TABLE "GoodsReceiptLine"
  ADD CONSTRAINT "GoodsReceiptLine_total_qty_positive"
  CHECK ("qtyAccepted" + "qtyRejected" > 0);
```

---

## 4. Compatibility & Unresolved Notes

- Follows `StockMovement` and `Batch` composite FK patterns (`(tenantId, variantId)`, `(tenantId, batchId)`, `(batchId, variantId)`), plus `(tenantId, locationId)` and `(purchaseOrderLineId, variantId)`.
- **Unresolved decision:** Whether `GoodsReceipt` should also include `approvalIdempotencyKey String?` (`@@unique([tenantId, approvalIdempotencyKey])`) for retries of all-rejected approvals (`qtyAccepted = 0`) where no `StockMovement` row is created.
