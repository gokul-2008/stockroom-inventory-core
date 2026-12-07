-- Composite foreign keys: Batch belongs to the same company and variant, and StockMovement uses a batch of the same company and variant. PENDING TEAM REVIEW.
-- DropForeignKey
ALTER TABLE "Batch" DROP CONSTRAINT "Batch_variantId_fkey";

-- DropForeignKey
ALTER TABLE "StockMovement" DROP CONSTRAINT "StockMovement_batchId_fkey";

-- CreateIndex
CREATE UNIQUE INDEX "Variant_tenantId_id_key" ON "Variant"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Batch_tenantId_id_key" ON "Batch"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Batch_id_variantId_key" ON "Batch"("id", "variantId");

-- AddForeignKey
ALTER TABLE "Batch" ADD CONSTRAINT "Batch_tenantId_variantId_fkey" FOREIGN KEY ("tenantId", "variantId") REFERENCES "Variant"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_tenantId_batchId_fkey" FOREIGN KEY ("tenantId", "batchId") REFERENCES "Batch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_batchId_variantId_fkey" FOREIGN KEY ("batchId", "variantId") REFERENCES "Batch"("id", "variantId") ON DELETE RESTRICT ON UPDATE CASCADE;

