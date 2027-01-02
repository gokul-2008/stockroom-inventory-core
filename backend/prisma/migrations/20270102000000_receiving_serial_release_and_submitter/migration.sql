-- AlterTable
ALTER TABLE "GoodsReceipt" ADD COLUMN "submittedById" TEXT;

-- AlterTable
ALTER TABLE "GoodsReceiptSerial" ADD COLUMN "releasedAt" TIMESTAMP(3);

-- DropIndex
DROP INDEX "GoodsReceiptSerial_tenantId_serialNumber_key";

-- CreateIndex
CREATE INDEX "GoodsReceiptSerial_tenantId_serialNumber_idx" ON "GoodsReceiptSerial"("tenantId", "serialNumber");

-- Partial unique index: a serial number can only be actively staged/held by one unreleased receipt line per tenant.
-- Rejected receipts set releasedAt so serials can be re-received on a new receipt while preserving history.
CREATE UNIQUE INDEX "GoodsReceiptSerial_tenantId_active_serialNumber_key"
  ON "GoodsReceiptSerial"("tenantId", "serialNumber")
  WHERE "releasedAt" IS NULL;

-- AddForeignKey
ALTER TABLE "GoodsReceipt" ADD CONSTRAINT "GoodsReceipt_tenantId_submittedById_fkey"
  FOREIGN KEY ("tenantId", "submittedById") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CHECK constraint: approver must differ from submitter when both are recorded (NULL submittedById allowed for legacy rows).
ALTER TABLE "GoodsReceipt"
  ADD CONSTRAINT "GoodsReceipt_approver_differs_from_submitter"
  CHECK ("approvedById" IS NULL OR "submittedById" IS NULL OR "approvedById" <> "submittedById");
