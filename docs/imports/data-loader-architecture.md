# StockRoom Data Loader – Architecture, Setup & Operations

**Module:** `backend/src/modules/imports/`
**Worker Entrypoint:** `backend/src/workers/importWorker.ts`

---

## 1. Architecture Overview

1. **Upload & Synchronous Pre-Validation (`POST /api/imports`):**
   - Authenticated users (`ADMIN`, `WAREHOUSE_MANAGER`) upload an `.xlsx` file (`<= 10 MB`, `STOCK` worksheet) with `locationMap` (mapping `Q_HZ`, `Q_AM`, `Q_AL`, `Q_GN`, `Q_IN`, `Q_MH`, `Q_KN1`, `Q_KN2`, `Q_CS` to verified tenant `Location` IDs).
   - Computes deterministic SHA-256 `fileHash` and validates workbook structure synchronously.
   - Persists an `ImportJob` row in PostgreSQL (`status = 'QUEUED'`, `dispatchGeneration = 1`, `workbookData`, `locationMap`) **before** enqueueing to Redis/BullMQ.
   - Attempts immediate BullMQ dispatch using deterministic `jobId = "${importJobId}-${dispatchGeneration}"`. If Redis is temporarily unavailable, the job remains safely `QUEUED` in PostgreSQL and is picked up by the outbox dispatcher once Redis recovers.

2. **Chunked, Idempotent Processing & Worker Reliability:**
   - The BullMQ worker (`concurrency: 1`) claims a `QUEUED` job atomically with a unique `leaseToken` and `leaseExpiresAt`.
   - Rows are processed in bounded chunks (`50` rows / `150` movements max per transaction, `30s` timeout, `5s` maxWait) via `stock-ledger-bridge.recordMovements`.
   - Every movement uses deterministic key `import:${tenantId}:${fileHash}:${rowNumber}:${column}`. Existing exact-match movements are skipped idempotently; conflicting keys fail safely (`409 CONFLICT`).
   - Inside each chunk transaction, `ImportJob` is locked (`FOR UPDATE`), `leaseToken` is verified (`StaleLeaseError` aborts stale workers), `heartbeatAt`/`leaseExpiresAt` are extended, and `reportRows` + reconciled counts (`totalRows = loadedCount + correctedCount + leftOutCount + unprocessedCount`) are persisted atomically.
   - Expired leases (`leaseExpiresAt < NOW()`) are recovered via `FOR UPDATE SKIP LOCKED`, incrementing `dispatchGeneration` and resetting to `QUEUED` (up to `3` attempts) or marking `FAILED`.

3. **Duplicate-File & Re-Import Policy:**
   - A PostgreSQL partial unique index (`ImportJob_tenantId_active_fileHash_key`) prevents concurrent `QUEUED` or `PROCESSING` jobs for the same `(tenantId, fileHash)`.
   - Re-uploading an already-`COMPLETED` file returns `409 DUPLICATE_REQUEST` unless `allowReimport=true` is explicitly passed (creating a new `ImportJob` linked via `reimportOfJobId`, preserving the prior report, and skipping already-committed movements idempotently).

---

## 2. Environment Variables (`backend/.env`)

```env
DATABASE_URL="postgresql://stockroom:stockroom@localhost:5432/stockroom?schema=public"
PORT=4000
JWT_SECRET="replace-with-a-local-random-string-of-32-plus-chars"
AUTH_DEV_HEADER=false
REDIS_HOST=127.0.0.1
REDIS_PORT=6379
# Or full URL (e.g., Render Redis with TLS):
# REDIS_URL="rediss://:password@host:6380"
```

---

## 3. Local Setup & Run Commands

1. **Start PostgreSQL 16 & Redis 7 (with AOF & `noeviction`):**
   ```powershell
   docker compose up -d
   ```
2. **Apply Database Migrations (only after Receiving migration `20261214190500_receiving_models` is approved):**
   ```powershell
   cd backend
   npx prisma migrate deploy
   ```
3. **Start Backend API & Separate BullMQ Worker:**
   ```powershell
   # Terminal 1 – API server
   cd backend
   npm run dev

   # Terminal 2 – BullMQ import worker (handles SIGINT/SIGTERM graceful shutdown)
   cd backend
   npm run worker:imports
   ```
   *(Production build: `npm run build`, then `npm start` and `npm run worker:imports:prod`.)*

---

## 4. API Contract (`POST /api/imports`, `GET /api/imports/:id`)

- **`POST /api/imports`** (`ADMIN`, `WAREHOUSE_MANAGER`, `multipart/form-data`: `file`, `locationMap`, optional `allowReimport`, optional `reimportOfJobId`)
  - Returns **`202 Accepted`**: `{ id, status: "QUEUED", fileHash, originalFilename, reimportOfJobId, totalRows, createdAt }`.
  - Errors: `400 VALIDATION_ERROR`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT` (active import in progress), `409 DUPLICATE_REQUEST` (already completed without `allowReimport=true`).
- **`GET /api/imports/:id`** (`ADMIN`, `WAREHOUSE_MANAGER`, `READ_ONLY`)
  - Returns **`200 OK`**: tenant-scoped job metadata, reconciled counts (`totalRows`, `loadedCount`, `correctedCount`, `leftOutCount`, `unprocessedCount`, `movementsCreatedCount`, `movementsSkippedCount`), `errorSummary`, and row-level `reportRows` (`LOADED | CORRECTED | LEFT_OUT | UNPROCESSED`).
  - Errors: `404 NOT_FOUND` (missing or belongs to another tenant).
