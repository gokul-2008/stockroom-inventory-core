# StockRoom Inventory Management – Phase 1 Module Ownership

**Status:** Proposed Allocation (Effective only after team confirmation)  
**Branch:** `feature/ledger-receiving`

---

## 1. Project Title

**StockRoom Inventory Management** (`stockroom-inventory-core`)  
Multi-company inventory and stock control platform for Zenmark Digital.

---

## 2. Phase 1 Scope

Phase 1 delivers the core multi-company inventory platform, covering:
- Organisation, location, user, and role-based access management
- Product, variant, serial/IMEI, and batch/expiry item master
- Immutable, transaction-safe Stock Ledger
- Purchase Order Receiving with partial/over-receipt controls and second-user approval
- Two-stage Stock Transfers (dispatch and receipt)
- Physical Stock Counts with variance approval
- Background Data Loader (Excel stock import)
- Live Updates via BullMQ and Socket.io
- React + TypeScript Frontend UI and Backend API integration

> [!IMPORTANT]
> This ownership allocation takes effect **only after formal confirmation** by all listed team members.

---

## 3. Phase 1 Module Ownership Matrix (8 Modules)

Each of the eight core modules has **exactly one primary owner**:

| # | Module | Primary Owner |
|---|---|---|
| 1 | **Stock Ledger** | Gokul B |
| 2 | **Receiving** | Gokul B |
| 3 | **Data Loader** | Gokul B |
| 4 | **Live Updates (BullMQ / Socket.io)** | Gokul B |
| 5 | **Organisation** | Roberto |
| 6 | **Item Master** | Roberto |
| 7 | **Transfers** | Roberto |
| 8 | **Counts** | Roberto |

---

## 4. Team Members, Roles & Responsibilities

### Gokul B – Backend Developer
- **Stock Ledger:** Immutable `StockMovement` business logic, deterministic `Variant` row locking, tenant/location/batch validation, negative-stock prevention, on-hand calculations, read-only ledger APIs, and `stock-ledger-bridge` delegation.
- **Receiving:** Purchase orders, goods receipts, partial receiving, cumulative over-receipt prevention, idempotency, second-user approval (`approver !== receiver`), serial creation on approval, and ledger integration.
- **Data Loader:** Background Excel/stock import processing, row-by-row validation, idempotent re-imports, and loaded/corrected/omitted reporting.
- **Live Updates (BullMQ / Socket.io):** Redis/BullMQ queue & worker integration, idempotent background job execution, and real-time Socket.io stock-level updates.

### Roberto – Backend Developer
- **Organisation:** Companies (`Tenant`), locations (`WAREHOUSE`, `STORE`, `BIN`, `SERVICE_CENTRE`), users, JWT authentication, roles, and location-level permissions.
- **Item Master:** Products, variants, SKUs/barcodes, serial/IMEI tracking, batches, expiry dates, and country of origin.
- **Transfers:** Two-stage inter-location transfers (dispatch and receive), in-transit tracking, and state-transition enforcement via `stock-ledger-bridge`.
- **Counts:** Physical stock count sessions, expected vs. counted variance calculation, manager variance approval, and ledger adjustments via `stock-ledger-bridge`.

### Vedant – Frontend Developer
- **Frontend UI Development:** React + TypeScript application, role-based dashboards, navigation, forms, loading/empty/error states, and responsive layouts.
- **Backend API Integration:** Connecting frontend services to live backend REST endpoints, aligning role names and `{ error: { code, message, details } }` error handling, and consuming live Socket.io updates.

---

## 5. Collaboration & Integration Responsibilities

- **Shared Prisma Schema & Migrations:** All schema changes must be reviewed and agreed with Roberto before generating migrations. No developer should independently overwrite shared models.
- **Single Stock Write Path (`stock-ledger-bridge`):** Transfers, Counts, Receiving, and Data Loader must all record stock changes exclusively through `stock-ledger-bridge` (`recordMovement` / `onHand`) inside PostgreSQL transactions—never by mutating stock balances directly.
- **API Contracts & Error Format:** Backend and Frontend must follow agreed REST contracts, JWT authentication (`Authorization: Bearer <token>`), server-side `tenantId` isolation, and the standard `{ error: { code, message, details } }` error format.
- **Git Workflow:** Work on assigned feature branches; do not push directly to `main` or modify another member's module without coordination.

---

## 6. Team Approval

| Team Member | Role | Approval Status | Notes |
|---|---|---|---|
| **Gokul B** | Backend Developer | Pending Team Confirmation | Proposed owner of Modules 1–4 |
| **Roberto** | Backend Developer | Pending Team Confirmation | Proposed owner of Modules 5–8 |
| **Vedant** | Frontend Developer | Pending Team Confirmation | Frontend UI & Backend API integration |
