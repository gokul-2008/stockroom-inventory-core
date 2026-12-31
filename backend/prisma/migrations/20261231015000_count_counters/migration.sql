-- Rc2 Kakui
-- BRD R24: remember who counted, so that person cannot review the count.
ALTER TABLE "StockCount" ADD COLUMN "counterIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
