-- CreateEnum
CREATE TYPE "ImportJobStatus" AS ENUM ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateIndex
CREATE UNIQUE INDEX "User_tenantId_id_key" ON "User"("tenantId", "id");

-- CreateTable
CREATE TABLE "ImportJob" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "fileHash" TEXT NOT NULL,
    "originalFilename" TEXT NOT NULL,
    "status" "ImportJobStatus" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "dispatchGeneration" INTEGER NOT NULL DEFAULT 1,
    "dispatchedAt" TIMESTAMP(3),
    "dispatchAttempts" INTEGER NOT NULL DEFAULT 0,
    "lastDispatchError" TEXT,
    "workerId" TEXT,
    "leaseToken" TEXT,
    "heartbeatAt" TIMESTAMP(3),
    "leaseExpiresAt" TIMESTAMP(3),
    "reimportOfJobId" TEXT,
    "workbookData" BYTEA,
    "locationMap" JSONB NOT NULL,
    "reportVersion" INTEGER NOT NULL DEFAULT 1,
    "totalRows" INTEGER NOT NULL DEFAULT 0,
    "loadedCount" INTEGER NOT NULL DEFAULT 0,
    "correctedCount" INTEGER NOT NULL DEFAULT 0,
    "leftOutCount" INTEGER NOT NULL DEFAULT 0,
    "unprocessedCount" INTEGER NOT NULL DEFAULT 0,
    "movementsCreatedCount" INTEGER NOT NULL DEFAULT 0,
    "movementsSkippedCount" INTEGER NOT NULL DEFAULT 0,
    "errorSummary" TEXT,
    "reportRows" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ImportJob_tenantId_id_key" ON "ImportJob"("tenantId", "id");
CREATE INDEX "ImportJob_tenantId_status_idx" ON "ImportJob"("tenantId", "status");
CREATE INDEX "ImportJob_tenantId_fileHash_idx" ON "ImportJob"("tenantId", "fileHash");
CREATE INDEX "ImportJob_status_dispatchedAt_idx" ON "ImportJob"("status", "dispatchedAt");
CREATE INDEX "ImportJob_status_leaseExpiresAt_idx" ON "ImportJob"("status", "leaseExpiresAt");

-- Partial unique index: at most one active (QUEUED or PROCESSING) import per tenant and fileHash
CREATE UNIQUE INDEX "ImportJob_tenantId_active_fileHash_key"
  ON "ImportJob"("tenantId", "fileHash")
  WHERE "status" IN ('QUEUED', 'PROCESSING');

-- AddForeignKey
ALTER TABLE "ImportJob" ADD CONSTRAINT "ImportJob_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ImportJob" ADD CONSTRAINT "ImportJob_tenantId_uploadedById_fkey"
  FOREIGN KEY ("tenantId", "uploadedById") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ImportJob" ADD CONSTRAINT "ImportJob_tenantId_reimportOfJobId_fkey"
  FOREIGN KEY ("tenantId", "reimportOfJobId") REFERENCES "ImportJob"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CHECK constraints
ALTER TABLE "ImportJob"
  ADD CONSTRAINT "ImportJob_fileHash_sha256_hex"
  CHECK ("fileHash" ~ '^[0-9a-f]{64}$');

ALTER TABLE "ImportJob"
  ADD CONSTRAINT "ImportJob_no_self_reimport"
  CHECK ("reimportOfJobId" IS NULL OR "reimportOfJobId" <> "id");

ALTER TABLE "ImportJob"
  ADD CONSTRAINT "ImportJob_counts_non_negative"
  CHECK (
    "attempts" >= 0
    AND "dispatchGeneration" >= 1
    AND "dispatchAttempts" >= 0
    AND "reportVersion" >= 1
    AND "totalRows" >= 0
    AND "loadedCount" >= 0
    AND "correctedCount" >= 0
    AND "leftOutCount" >= 0
    AND "unprocessedCount" >= 0
    AND "movementsCreatedCount" >= 0
    AND "movementsSkippedCount" >= 0
  );

ALTER TABLE "ImportJob"
  ADD CONSTRAINT "ImportJob_totalRows_reconciles"
  CHECK ("totalRows" = "loadedCount" + "correctedCount" + "leftOutCount" + "unprocessedCount");

ALTER TABLE "ImportJob"
  ADD CONSTRAINT "ImportJob_completed_zero_unprocessed"
  CHECK ("status" <> 'COMPLETED' OR "unprocessedCount" = 0);
