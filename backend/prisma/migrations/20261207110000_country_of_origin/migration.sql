-- Country of origin on Product (default) and Batch (actual lot). PENDING TEAM REVIEW: not agreed yet.
-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "countryOfOrigin" TEXT;

-- AlterTable
ALTER TABLE "Batch" ADD COLUMN     "countryOfOrigin" TEXT;

