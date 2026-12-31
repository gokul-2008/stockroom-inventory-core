-- Rc2 Kakui
-- BRD R20 and rule 5: a shortfall on receipt keeps its reason until a manager closes it with a note.
ALTER TABLE "Transfer"
  ADD COLUMN "shortfallReason" TEXT,
  ADD COLUMN "shortfallNote" TEXT,
  ADD COLUMN "shortfallClosedById" TEXT,
  ADD COLUMN "shortfallClosedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX IF NOT EXISTS "User_tenantId_id_key" ON "User"("tenantId", "id");

ALTER TABLE "Transfer" ADD CONSTRAINT "Transfer_tenantId_shortfallClosedById_fkey"
  FOREIGN KEY ("tenantId", "shortfallClosedById") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
