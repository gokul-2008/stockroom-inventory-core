# API documentation — Organisation, Items, Transfers, Counts, Service Centre (Roberto C Kakui)

Modules owned by Roberto C Kakui: organisation, items (catalogue), transfers, stock counts and service centre flows.
Stack: Node.js 22, Express 5, TypeScript, Prisma 6, PostgreSQL, zod.

## Getting started

```bash
cd backend
npm install
# copy the example environment file and adjust DATABASE_URL
npx prisma migrate dev      # creates the database from prisma/schema.prisma
npm run dev                 # http://localhost:4000
npm test                    # unit tests
npm run typecheck
```

## Authentication (temporary)

The agreed authentication is JWT (in progress). Until it is ready, the user is identified by the
`x-user-id: <user id>` header. **Local testing only, never in production.**

## Error format

Every error uses the team-wide format:

```json
{ "error": { "code": "CONFLICT", "message": "Transfer is already in state RECEIVED", "details": null } }
```

| HTTP | `code` |
|------|--------|
| 400 | `VALIDATION_ERROR` (zod details in `details`), `BAD_REQUEST` |
| 401 | `UNAUTHORIZED` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND` |
| 409 | `CONFLICT`, `DUPLICATE_RECORD` |
| 422 | `UNPROCESSABLE_ENTITY` |
| 500 | `INTERNAL_ERROR` |

## Endpoints

| Method | Route | Roles | Description |
|---|---|---|---|
| GET | `/api/organisation/locations` | any | List locations of the tenant |
| POST | `/api/organisation/locations` | ADMIN | Create a warehouse, store, bin or service centre (a bin needs a parent warehouse) |
| GET | `/api/organisation/users` | ADMIN, WAREHOUSE_MANAGER | List staff with their roles |
| POST | `/api/organisation/users` | ADMIN | Create a user |
| POST | `/api/organisation/users/:id/roles` | ADMIN | Assign a role, with or without a work location |
| GET | `/api/items/products` | any | List products with their variants |
| POST | `/api/items/products` | ADMIN, WAREHOUSE_MANAGER | Create a product with variants (SKU and barcode unique per tenant) |
| GET | `/api/items/products/:id` | any | Product details |
| PATCH | `/api/items/products/:id` | ADMIN, WAREHOUSE_MANAGER | Update a product |
| POST | `/api/items/products/:id/variants` | ADMIN, WAREHOUSE_MANAGER | Add a variant |
| GET | `/api/items/variants/by-barcode/:barcode` | any | Find a variant by barcode |
| POST | `/api/items/variants/:id/serials` | ADMIN, WAREHOUSE_MANAGER | Register serials/IMEI (unique per tenant) |
| GET | `/api/transfers?status=DISPATCHED` | any | List transfers (stock in transit) |
| POST | `/api/transfers` | ADMIN, WAREHOUSE_MANAGER, PICKER | Dispatch a transfer (state DISPATCHED) |
| POST | `/api/transfers/:id/receive` | ADMIN, WAREHOUSE_MANAGER, STORE_STAFF | Receive a transfer (state RECEIVED) |
| POST | `/api/counts` | ADMIN, WAREHOUSE_MANAGER, PICKER | Open a count for a location |
| POST | `/api/counts/:id/lines` | ADMIN, WAREHOUSE_MANAGER, PICKER | Record a counted quantity |
| POST | `/api/counts/:id/submit` | ADMIN, WAREHOUSE_MANAGER, PICKER | Submit the count for review |
| POST | `/api/counts/:id/lines/:lineId/decision` | ADMIN, WAREHOUSE_MANAGER | Approve or reject a variance (approval creates an adjustment) |
| POST | `/api/counts/:id/close` | ADMIN, WAREHOUSE_MANAGER | Close a count with no pending variances |
| POST | `/api/service-returns/dispatch` | ADMIN, WAREHOUSE_MANAGER, STORE_STAFF | Send serials to a service centre |
| POST | `/api/service-returns/returns` | ADMIN, WAREHOUSE_MANAGER, STORE_STAFF | Return serials from a service centre |
| POST | `/api/service-returns/:transferId/receive` | ADMIN, WAREHOUSE_MANAGER, STORE_STAFF | Receive a shipment or return |

## Implemented rules

- **Stock is never edited directly.** The balance of a location is the sum of its `StockMovement` rows. All stock writes from these modules go through `src/modules/stock-ledger-bridge/`, which will delegate to Gokul's common ledger service.
- **Transfers:** dispatch creates `TRANSFER_OUT` at the source; receive creates `TRANSFER_IN` at the destination.
  An illegal transition (receiving twice, going back a state) returns 409. Receiving only accepts the dispatched quantities; any discrepancy must be handled through a count.
- **Concurrency:** dispatch locks the `Variant` rows (`SELECT ... FOR UPDATE`) before checking stock; receive locks the `Transfer` row.
- **Counts:** the expected quantity is the balance at the time the line is recorded. Zero variance is approved automatically; other variances stay `PENDING` until a manager decides. Approval creates an `ADJUSTMENT`.
- **Tenant isolation:** every query filters by the `tenantId` of the authenticated user.

## Open items (outside this module)

- Gokul owns the stock ledger. The final `StockMovement` structure must be agreed with him before merging; once his ledger service is ready, it becomes the only write path (only the bridge module changes).
- JWT authentication, users, roles, permissions, protected admin APIs for companies and stores, and a seed script for the development super admin.
- Batch and expiry tracking, and country of origin (FEFO itself belongs to Gokul's module).
- Service centre: separate service tracking and statuses, integrated with the ledger.
- Integration tests against a real PostgreSQL instance (Docker Compose by Sai). Only unit tests of the state machine and variance logic exist today.
- The initial migration exists but has not been applied to a real database. Schema changes are reviewed with the team before being committed.
