# API documentation — Organisation, Items, Transfers, Counts, Service Centre (Roberto C Kakui)

Modules owned by Roberto C Kakui: authentication, platform administration, organisation (locations, users, roles),
items (catalogue, serials, batches, country of origin), transfers, stock counts and the service centre.
Stack: Node.js 22, Express 5, TypeScript, Prisma 6.19.3, PostgreSQL, zod. No authentication library: JWT and
password hashing use `node:crypto`.

## Getting started

```bash
cd backend
npm install
cp .env.example .env            # then set DATABASE_URL and JWT_SECRET
npx prisma migrate deploy       # applies the existing migrations (do not use migrate dev on the shared schema)
npm run dev                     # http://localhost:4000
```

Create the development platform administrator (refuses to run in production):

```bash
DEV_ADMIN_EMAIL=you@example.com DEV_ADMIN_PASSWORD='choose-a-password' npm run seed:dev-admin
```

### Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `JWT_SECRET` | yes | Secret used to sign tokens, at least 32 characters |
| `AUTH_DEV_HEADER` | no | `true` lets local requests use the `x-user-id` header. Ignored when `NODE_ENV=production` |
| `PORT` | no | HTTP port, default 4000 |
| `DEV_ADMIN_EMAIL`, `DEV_ADMIN_PASSWORD`, `DEV_TENANT_NAME` | seed only | Used by `npm run seed:dev-admin` |

### Tests

```bash
npm test                    # unit tests, no database needed
npm run test:integration    # integration tests, need DATABASE_URL pointing to a disposable database
npm run typecheck
```

Integration tests never delete data (the stock ledger is immutable), so use a database you can throw away.

## Authentication

1. `POST /api/auth/login` with `{ "email": "...", "password": "..." }`.
2. The answer is `{ "token": "...", "tokenType": "Bearer", "expiresIn": 28800 }` (8 hours).
3. Send `Authorization: Bearer <token>` on every other request.

A wrong password and an unknown email get the same `401` message, so the API does not reveal which accounts exist.
Inactive users and users without a password cannot log in. Passwords have at least 8 characters.

For local testing only, `AUTH_DEV_HEADER=true` also accepts `x-user-id: <user id>`. This never works in production.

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
| 404 | `NOT_FOUND` (also used for records of another company) |
| 409 | `CONFLICT`, `DUPLICATE_RECORD`, `DUPLICATE_REQUEST` |
| 422 | `UNPROCESSABLE_ENTITY` |
| 500 | `INTERNAL_ERROR` |

## Idempotency

Routes that change stock accept an optional `Idempotency-Key` header (8 to 100 characters: letters, numbers,
`_ . : -`): transfer dispatch and receipt, count variance decisions, and service centre dispatch, return and receipt.

- Send a new key for each operation and the **same** key when retrying the same operation (for example after a timeout).
- A repeated key is rejected with `409 DUPLICATE_REQUEST` and nothing is written a second time.
- Keys are scoped per company. Requests without a key work as before.

## Endpoints

"any" means any authenticated user of the company.

### Authentication

| Method | Route | Roles | Description |
|---|---|---|---|
| POST | `/api/auth/login` | public | Email and password, returns a token |

### Platform administration (platform administrators only)

| Method | Route | Description |
|---|---|---|
| GET | `/api/admin/companies` | List companies |
| POST | `/api/admin/companies` | Create a company `{ name }` |
| GET | `/api/admin/companies/:id/stores` | List stores and warehouses of a company |
| POST | `/api/admin/companies/:id/stores` | Create a store or warehouse `{ name, code, type: STORE \| WAREHOUSE }` |

### Organisation

| Method | Route | Roles | Description |
|---|---|---|---|
| GET | `/api/organisation/locations` | any | List locations of the company |
| POST | `/api/organisation/locations` | ADMIN | Create a warehouse, store, bin or service centre. A parent must belong to the same company; a bin needs a parent warehouse |
| GET | `/api/organisation/users` | ADMIN, WAREHOUSE_MANAGER | List staff with their roles |
| POST | `/api/organisation/users` | ADMIN | Create a user |
| POST | `/api/organisation/users/:id/roles` | ADMIN | Grant a role, company-wide or limited to one location. The same role twice returns 409 |
| DELETE | `/api/organisation/users/:id/roles/:roleId` | ADMIN | Remove a role. Nobody can remove their own ADMIN role |

### Items

| Method | Route | Roles | Description |
|---|---|---|---|
| GET | `/api/items/products` | any | List products with their variants |
| POST | `/api/items/products` | ADMIN, WAREHOUSE_MANAGER | Create a product with variants (SKU and barcode unique per company), optional `countryOfOrigin` |
| GET | `/api/items/products/:id` | any | Product details |
| PATCH | `/api/items/products/:id` | ADMIN, WAREHOUSE_MANAGER | Update a product, including `countryOfOrigin` |
| POST | `/api/items/products/:id/variants` | ADMIN, WAREHOUSE_MANAGER | Add a variant |
| GET | `/api/items/variants/by-barcode/:barcode` | any | Find a variant by barcode |
| POST | `/api/items/variants/:id/serials` | ADMIN, WAREHOUSE_MANAGER | Register serials/IMEI (unique per company) `{ serialNumbers, locationId? }`. With `locationId` the devices can be dispatched at once; without it they wait for a receipt to place them |
| POST | `/api/items/batches` | ADMIN, WAREHOUSE_MANAGER | Create a batch `{ variantId, batchNumber, expiresAt?, receivedAt?, countryOfOrigin? }` |
| GET | `/api/items/batches?variantId=` | any | List batches, earliest expiry first (FEFO order), batches without expiry last |
| GET | `/api/items/batches/:id` | any | Batch details |

`countryOfOrigin` is an ISO 3166-1 alpha-2 code (`CN`, `BR`, `IN`…). Lower case is accepted and stored in upper
case. Reserved and non-country codes (`ZZ`, `EU`, `UN`, `X*`) are refused. The product holds the default origin; each
batch holds the actual origin of that lot.

### Transfers

| Method | Route | Roles | Description |
|---|---|---|---|
| GET | `/api/transfers?status=DISPATCHED` | any | List transfers (stock in transit) |
| POST | `/api/transfers` | ADMIN, WAREHOUSE_MANAGER, PICKER | Dispatch a transfer (state DISPATCHED) |
| POST | `/api/transfers/:id/receive` | ADMIN, WAREHOUSE_MANAGER, STORE_STAFF | Receive a transfer (state RECEIVED) |

### Stock counts

| Method | Route | Roles | Description |
|---|---|---|---|
| POST | `/api/counts` | ADMIN, WAREHOUSE_MANAGER, PICKER | Open a count for a location |
| POST | `/api/counts/:id/lines` | ADMIN, WAREHOUSE_MANAGER, PICKER | Record a counted quantity |
| POST | `/api/counts/:id/submit` | ADMIN, WAREHOUSE_MANAGER, PICKER | Submit the count for review |
| POST | `/api/counts/:id/lines/:lineId/decision` | ADMIN, WAREHOUSE_MANAGER | Approve or reject a variance (approval creates an adjustment) |
| POST | `/api/counts/:id/close` | ADMIN, WAREHOUSE_MANAGER | Close a count with no pending variances |

### Service centre

| Method | Route | Roles | Description |
|---|---|---|---|
| POST | `/api/service-returns/dispatch` | ADMIN, WAREHOUSE_MANAGER, STORE_STAFF | Send devices to a service centre `{ fromLocationId, serviceCentreId, issue?, serials }`. Opens one service order per device |
| POST | `/api/service-returns/:transferId/receive` | ADMIN, WAREHOUSE_MANAGER, STORE_STAFF | Receive a shipment (order AT_SERVICE_CENTRE) or a return (order CLOSED) |
| POST | `/api/service-returns/orders/:id/status` | ADMIN, WAREHOUSE_MANAGER, STORE_STAFF | Repair progress: `IN_REPAIR`, `REPAIRED` or `UNREPAIRABLE` |
| POST | `/api/service-returns/returns` | ADMIN, WAREHOUSE_MANAGER, STORE_STAFF | Send devices back. Each device needs a repair outcome (REPAIRED or UNREPAIRABLE) |
| GET | `/api/service-returns/orders?status=` | any | List service orders |
| GET | `/api/service-returns/orders/:id` | any | Service order with device, locations and status history |

Service order life cycle:

```
SENT -> AT_SERVICE_CENTRE -> IN_REPAIR -> REPAIRED ------> RETURN_SENT -> CLOSED
               |                  |                         ^
               |                  +-----> UNREPAIRABLE -----+
               +--------------------------^
```

`SENT`, `AT_SERVICE_CENTRE`, `RETURN_SENT` and `CLOSED` follow the transfers automatically. `UNREPAIRABLE` can be
set from `AT_SERVICE_CENTRE` or `IN_REPAIR`. Skipped or backward steps return 409. Every change is kept in the order
history with who made it and when.

## Implemented rules

- **Stock is never edited directly.** The balance of a location is the sum of its `StockMovement` rows. All stock
  writes from these modules go through `src/modules/stock-ledger-bridge/`, which will delegate to Gokul's common ledger service.
- **Immutable ledger.** Database triggers block `UPDATE`, `DELETE` and `TRUNCATE` on `StockMovement`.
- **Transfers:** dispatch creates `TRANSFER_OUT` at the source; receipt creates `TRANSFER_IN` at the destination.
  An illegal transition (receiving twice, going back a state) returns 409. Receiving only accepts the dispatched
  quantities; any discrepancy must be handled through a count. A serial listed more than once in one dispatch
  returns 422.
- **Concurrency:** dispatch locks the `Variant` rows (`SELECT ... FOR UPDATE`) before checking stock; receipt locks
  the `Transfer` row; a variance decision locks the count line, so simultaneous approvals adjust stock once;
  manual service order changes lock the order row.
- **Counts:** the expected quantity is the balance at the time the line is recorded. Zero variance is approved
  automatically; other variances stay `PENDING` until a manager decides. Approval creates an `ADJUSTMENT`.
  Submitting, deciding and closing require access to the count's location.
- **Service centre:** repair statuses are written in the same transaction as the stock movement, so the two never disagree.
- **Company isolation:** every query filters by the company of the authenticated user. Records of another company answer 404.

## Schema changes pending team review

Each has its own migration and commit. None should be merged before the team agrees.

| Migration | Change |
|---|---|
| `20261206140000_user_password_hash` | `User.passwordHash` |
| `20261207100000_user_platform_admin` | `User.isPlatformAdmin` |
| `20261207110000_country_of_origin` | `Product.countryOfOrigin`, `Batch.countryOfOrigin` |
| `20261207120000_service_orders` | `ServiceOrder`, `ServiceOrderEvent`, enum `ServiceOrderStatus` |

## Open items (depend on other team members)

- Gokul: connect the ledger bridge to the common ledger service; Receiving models; FEFO allocation.
- Team decision: `Batch.companyId` (as requested) or `tenantId` (as the rest of the schema).
- Sai: shared Docker Compose with PostgreSQL and Redis. Integration tests currently run on a local PostgreSQL 16 container.
- The platform administrator still belongs to a company, because every user needs one. To be discussed.
