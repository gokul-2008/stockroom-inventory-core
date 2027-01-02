# Receiving Module – Proposed Prisma Schema Diff

**Author:** Gokul  
**Branch:** `feature/ledger-receiving`  
**Status:** Synchronized with `backend/prisma/schema.prisma` and migration `20261214190500_receiving_models` (pending Roberto's review before applying to shared DB).

> [!IMPORTANT]
> **Migration Ordering:** Migration `20261214190500_receiving_models` is ordered after `20261207150000_movement_variant_company`.

---

## 1. Summary of Changes in `backend/prisma/schema.prisma`

1. Add `PurchaseOrderStatus` and `GoodsReceiptStatus` enums.
2. Add `requiresSerial Boolean @default(false)` to **`Variant`** (not `Product`).
3. Add `@@unique([tenantId, id])` to `Location` (composite FK target for `PurchaseOrder` and `GoodsReceipt`).
4. Add models `PurchaseOrder`, `PurchaseOrderLine`, `GoodsReceipt`, and `GoodsReceiptLine` with composite foreign keys, unique constraints, and `onDelete: Restrict` where agreed. (`Serial.locationId` composite FK is excluded from this migration and handled separately by the Serial module.)
5. Add PostgreSQL `CHECK` constraints in the migration SQL for quantities and second-user approval.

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
  purchaseOrders      PurchaseOrder[]
  poLines             PurchaseOrderLine[]
  goodsReceipts       GoodsReceipt[]
  receiptLines        GoodsReceiptLine[]
  goodsReceiptSerials GoodsReceiptSerial[]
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
  requiresSerial Boolean @default(false) // NEW: belongs to Variant, not Product

  purchaseOrderLines  PurchaseOrderLine[]
  goodsReceiptLines   GoodsReceiptLine[]
  goodsReceiptSerials GoodsReceiptSerial[]
}

// Serial adds @@unique([tenantId, id]) and goodsReceiptSerial back-relation for tenant-aware
// GoodsReceiptSerial linking. Serial.locationId composite FK is handled separately.
model Serial {
  // ...existing fields...
  goodsReceiptSerial GoodsReceiptSerial?

  @@unique([tenantId, serialNumber])
  @@unique([tenantId, id])
  @@unique([tenantId, id, variantId])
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

  lines            PurchaseOrderLine[]
  receipts         GoodsReceipt[]
  receiptLocations GoodsReceipt[]      @relation("ReceiptLocationMatch")

  @@unique([tenantId, poNumber])
  @@unique([tenantId, id])
  @@unique([id, locationId])
  @@index([tenantId, status])
  @@index([tenantId, locationId])
}

model PurchaseOrderLine {
  id              String        @id @default(cuid())
  purchaseOrderId String
  tenantId        String
  tenant          Tenant        @relation(fields: [tenantId], references: [id])
  // Composite FK: PO line must belong to the same tenant as its PurchaseOrder.
  purchaseOrder   PurchaseOrder @relation(fields: [tenantId, purchaseOrderId], references: [tenantId, id], onDelete: Restrict)
  variantId       String
  // Composite FK: Variant must belong to the same tenant.
  variant         Variant       @relation(fields: [tenantId, variantId], references: [tenantId, id])
  qtyOrdered      Int
  notes           String?

  receiptLines        GoodsReceiptLine[] @relation("ReceiptLinePO")
  receiptVariantLines GoodsReceiptLine[] @relation("ReceiptLinePOVariant")

  @@unique([purchaseOrderId, variantId])
  @@unique([tenantId, purchaseOrderId, id])
  @@unique([tenantId, id, variantId])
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
  receivedBy      User               @relation("Receipt_ReceivedBy", fields: [tenantId, receivedById], references: [tenantId, id], onDelete: Restrict)
  receivedAt      DateTime           @default(now())
  submittedById   String?
  submittedBy     User?              @relation("Receipt_SubmittedBy", fields: [tenantId, submittedById], references: [tenantId, id], onDelete: Restrict)
  submittedAt     DateTime?
  approvedById    String?
  approvedBy      User?              @relation("Receipt_ApprovedBy", fields: [tenantId, approvedById], references: [tenantId, id], onDelete: Restrict)
  approvedAt      DateTime?
  rejectedById    String?
  rejectedBy      User?              @relation("Receipt_RejectedBy", fields: [tenantId, rejectedById], references: [tenantId, id], onDelete: Restrict)
  rejectedAt      DateTime?
  rejectionReason String?

  lines GoodsReceiptLine[]

  @@unique([tenantId, idempotencyKey])
  @@unique([id, tenantId, purchaseOrderId])
  @@index([tenantId, purchaseOrderId])
  @@index([tenantId, status])
}

model GoodsReceiptLine {
  id                  String            @id @default(cuid())
  receiptId           String
  tenantId            String
  tenant              Tenant            @relation(fields: [tenantId], references: [id])
  purchaseOrderId     String
  receipt             GoodsReceipt      @relation(fields: [receiptId, tenantId, purchaseOrderId], references: [id, tenantId, purchaseOrderId], onDelete: Restrict)
  purchaseOrderLineId String
  poLine              PurchaseOrderLine    @relation("ReceiptLinePO", fields: [tenantId, purchaseOrderId, purchaseOrderLineId], references: [tenantId, purchaseOrderId, id], onDelete: Restrict)
  variantId           String
  poLineVariant       PurchaseOrderLine    @relation("ReceiptLinePOVariant", fields: [tenantId, purchaseOrderLineId, variantId], references: [tenantId, id, variantId], onDelete: Restrict)
  variant             Variant              @relation(fields: [tenantId, variantId], references: [tenantId, id])
  batchId             String?
  batch               Batch?               @relation("ReceiptBatch", fields: [tenantId, batchId], references: [tenantId, id], onDelete: Restrict)
  batchOfVariant      Batch?               @relation("ReceiptBatchVariant", fields: [batchId, variantId], references: [id, variantId], onDelete: Restrict)
  qtyAccepted         Int
  qtyRejected         Int                  @default(0)
  serials             GoodsReceiptSerial[]

  @@unique([tenantId, id, variantId])
  @@index([receiptId])
  @@index([purchaseOrderLineId])
  @@index([batchId])
}

model GoodsReceiptSerial {
  id            String           @id @default(cuid())
  tenantId      String
  tenant        Tenant           @relation(fields: [tenantId], references: [id])
  receiptLineId String
  variantId     String
  receiptLine   GoodsReceiptLine @relation(fields: [tenantId, receiptLineId, variantId], references: [tenantId, id, variantId], onDelete: Restrict)
  variant       Variant          @relation(fields: [tenantId, variantId], references: [tenantId, id])
  serialNumber  String
  serialId      String?
  serial        Serial?          @relation(fields: [tenantId, serialId, variantId], references: [tenantId, id, variantId], onDelete: Restrict)
  createdAt     DateTime         @default(now())
  releasedAt    DateTime?

  @@index([tenantId, serialNumber])
  @@unique([tenantId, serialId, variantId])
  @@index([receiptLineId])
  @@index([tenantId, receiptLineId])
}
```

---

## 3. Required PostgreSQL `CHECK` Constraints (Custom Migration SQL)

```sql
ALTER TABLE "PurchaseOrderLine"
  ADD CONSTRAINT "PurchaseOrderLine_qtyOrdered_positive"
  CHECK ("qtyOrdered" > 0);

ALTER TABLE "GoodsReceipt"
  ADD CONSTRAINT "GoodsReceipt_approver_differs_from_receiver"
  CHECK ("approvedById" IS NULL OR "approvedById" <> "receivedById");

-- Project-specific separation-of-duties rule (not an explicit BRD requirement); NULL submittedById preserves legacy receipts.
ALTER TABLE "GoodsReceipt"
  ADD CONSTRAINT "GoodsReceipt_approver_differs_from_submitter"
  CHECK ("approvedById" IS NULL OR "submittedById" IS NULL OR "approvedById" <> "submittedById");

CREATE UNIQUE INDEX "GoodsReceiptSerial_tenantId_active_serialNumber_key"
  ON "GoodsReceiptSerial"("tenantId", "serialNumber")
  WHERE "releasedAt" IS NULL;

ALTER TABLE "GoodsReceipt"
  ADD CONSTRAINT "GoodsReceipt_approved_requires_approver"
  CHECK ("status" <> 'APPROVED' OR ("approvedById" IS NOT NULL AND "approvedAt" IS NOT NULL));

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
