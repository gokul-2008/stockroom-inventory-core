-- Rc2 Kakui
-- BRD: model master fields, second IMEI, adjustment reasons and part counts.
-- CreateEnum
CREATE TYPE "ProductCategory" AS ENUM ('MOBILE', 'LAPTOP', 'TV', 'ACCESSORY');

-- CreateEnum
CREATE TYPE "AdjustmentReason" AS ENUM ('DAMAGED', 'THEFT_SUSPECTED', 'MISCOUNT', 'FOUND', 'WRONG_UNIT_RECEIVED', 'OTHER');

-- AlterTable
ALTER TABLE "CountLine" ADD COLUMN     "reason" "AdjustmentReason",
ADD COLUMN     "reasonNote" TEXT;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "brand" TEXT,
ADD COLUMN     "category" "ProductCategory",
ADD COLUMN     "discontinued" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "hsn" TEXT,
ADD COLUMN     "mrp" DECIMAL(12,2),
ADD COLUMN     "serialTracked" BOOLEAN;

-- AlterTable
ALTER TABLE "Serial" ADD COLUMN     "imei2" TEXT,
ADD COLUMN     "makerSerial" TEXT;

-- AlterTable
ALTER TABLE "StockCount" ADD COLUMN     "scopeBrand" TEXT,
ADD COLUMN     "scopeCategory" "ProductCategory";

-- CreateIndex
CREATE UNIQUE INDEX "Serial_tenantId_imei2_key" ON "Serial"("tenantId", "imei2");

