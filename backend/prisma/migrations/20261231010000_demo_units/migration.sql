-- Rc2 Kakui
-- BRD R31-R33: demo and open-box units, with the history of who changed them and why.
CREATE TYPE "SerialCondition" AS ENUM ('SEALED', 'DEMO', 'OPEN_BOX');
CREATE TYPE "SerialEventType" AS ENUM ('MARKED_DEMO', 'CONVERTED_OPEN_BOX', 'SOLD');

ALTER TABLE "Serial" ADD COLUMN "condition" "SerialCondition" NOT NULL DEFAULT 'SEALED';

-- A demo unit cannot be sold by any route, including a direct write (acceptance point 2).
ALTER TABLE "Serial" ADD CONSTRAINT "Serial_demo_not_sold_check"
  CHECK (NOT ("status" = 'SOLD' AND "condition" = 'DEMO'));

CREATE UNIQUE INDEX IF NOT EXISTS "Serial_tenantId_id_key" ON "Serial"("tenantId", "id");

CREATE TABLE "SerialEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "serialId" TEXT NOT NULL,
    "type" "SerialEventType" NOT NULL,
    "reason" TEXT,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SerialEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SerialEvent_serialId_idx" ON "SerialEvent"("serialId");

ALTER TABLE "SerialEvent" ADD CONSTRAINT "SerialEvent_tenantId_serialId_fkey"
  FOREIGN KEY ("tenantId", "serialId") REFERENCES "Serial"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SerialEvent" ADD CONSTRAINT "SerialEvent_tenantId_actorId_fkey"
  FOREIGN KEY ("tenantId", "actorId") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
