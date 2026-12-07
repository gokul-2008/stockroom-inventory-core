-- StockMovement.variantId must belong to the same company as the movement. PENDING TEAM REVIEW.
-- DropForeignKey
ALTER TABLE "StockMovement" DROP CONSTRAINT "StockMovement_variantId_fkey";

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_tenantId_variantId_fkey" FOREIGN KEY ("tenantId", "variantId") REFERENCES "Variant"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

