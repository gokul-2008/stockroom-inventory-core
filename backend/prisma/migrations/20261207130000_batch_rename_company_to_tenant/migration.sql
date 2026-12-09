-- Rename Batch.companyId to tenantId so every table uses the same company column name.
-- Written by hand (instead of a drop and add) so that existing rows keep their data.
-- PENDING TEAM REVIEW.
ALTER TABLE "Batch" RENAME COLUMN "companyId" TO "tenantId";
ALTER TABLE "Batch" RENAME CONSTRAINT "Batch_companyId_fkey" TO "Batch_tenantId_fkey";
ALTER INDEX "Batch_companyId_variantId_batchNumber_key" RENAME TO "Batch_tenantId_variantId_batchNumber_key";
ALTER INDEX "Batch_companyId_variantId_expiresAt_idx" RENAME TO "Batch_tenantId_variantId_expiresAt_idx";
