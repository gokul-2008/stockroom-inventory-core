-- Rc2 Kakui
-- BRD R20 and rule 5: a shortfall on receipt keeps its reason until a manager closes it with a note.
ALTER TABLE "Transfer"
  ADD COLUMN "shortfallReason" TEXT,
  ADD COLUMN "shortfallNote" TEXT,
  ADD COLUMN "shortfallClosedById" TEXT,
  ADD COLUMN "shortfallClosedAt" TIMESTAMP(3);

ALTER TABLE "Transfer" ADD CONSTRAINT "Transfer_shortfallClosedById_fkey"
  FOREIGN KEY ("shortfallClosedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
