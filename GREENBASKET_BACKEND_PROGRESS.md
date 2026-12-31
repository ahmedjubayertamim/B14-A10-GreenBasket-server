Phase 12 — Final Independent Code Review.

Perform a READ-ONLY security and architecture audit of the completed Category Management implementation.

Inspect:
1. All newly created category module files.
2. All modified product module files.
3. src/utils/keyed-lock.ts.
4. MongoDB indexes.
5. App route integration.
6. All new and modified tests.

Verify particularly:
- Category deletion protection.
- Product assignment to inactive categories.
- Keyed-lock correctness and race conditions.
- Admin/public authorization.
- Duplicate slug handling.
- Product API backward compatibility.
- MongoDB index definitions.
- No accidental changes to Decimal128 handling.
- No sensitive field exposure.
- No regression in existing modules.

Run:
npm run typecheck
npm run build
npm test
git diff --check
git status
git log --oneline -5

Do not modify any files.
Do not commit or push.
Do not start Phase 13.

Provide a list of confirmed issues, potential risks, and recommendations.# GreenBasket REST API Backend — Development Progress Report

**Project:** `C:\Projects\Assignment10\GreenBasket\server`  
**Report date:** 2026-12-25  
**Scope:** All implemented code, committed history, current uncommitted work, verification results, and remaining work.  
**Status labels used:** `Completed` · `Partially Completed` · `Pending` · `Not Verified`

> This report is based on direct inspection of source files, installed dependency type definitions, Git history, and executed verification commands. No application source code was modified, and no commits/pushes were made while producing this report. No secrets or credentials are included.

---

## 1. Completed Work

| # | Module / Feature | Status | Evidence / Notes |
|---|---|---|---|
| 1 | Backend initialization | **Completed** | `package.json`, `tsconfig.json`, `.gitignore`, `README.md`; ESM `"type": "module"`, Node 24 engine, TypeScript 7 strict NodeNext |
| 2 | Express and TypeScript configuration | **Completed** | `src/app.ts`, `src/server.ts`, `tsconfig.json`; Express 5, strict TS with `.js` ESM extensions, `noEmitOnError`, source maps |
| 3 | MongoDB connection | **Completed** | `src/config/database.ts` singleton client/Db, `ping`, index initialization, graceful disconnect; **live DB connection Not Verified** |
| 4 | Better Auth authentication | **Completed (configuration)** | `src/config/auth.ts`, `src/auth.ts`, `/api/auth/*splat` handler in `src/app.ts`; admin plugin + mongo adapter; **runtime auth flows Not Verified** |
| 5 | Role-based access control (RBAC) | **Partially Completed** | `src/config/permissions.ts` defines AC statements and 3 roles; `requireRole` enforces role strings only, not `hasPermission` AC checks or store ownership |
| 6 | Authentication middleware | **Completed** | `src/middleware/auth.middleware.ts` (`requireAuth`, `requireRole`); **Not Verified by tests** |
| 7 | Admin authentication | **Partially Completed** | Admin role exists in Better Auth config and `/api/protected/admin` guard exists; bootstrapping the first admin and admin login are external/unverified |
| 8 | Customer authentication | **Partially Completed** | `defaultRole: "customer"` on Better Auth admin plugin; sign-up/sign-in handled by Better Auth; no customer-specific business endpoints yet; **Not Verified** |
| 9 | Store Management CRUD | **Completed (implementation)** | `POST/GET /api/stores`, `GET/PATCH/DELETE /api/stores/:id`, admin-only; **not covered by automated tests or live DB verification** |
| 10 | Store validation | **Completed** | `src/modules/stores/store.validation.ts` using Zod 4 (`createStoreSchema`, `updateStoreSchema`) |
| 11 | Store repository and service | **Completed** | `src/modules/stores/store.repository.ts`, `store.service.ts` |
| 12 | Store pagination and search | **Completed** | `StoreRepository.findAll` with `page`, `limit`, `status`, escaped `$or` regex on `name`/`email`/`phone`; response `pagination` object |
| 13 | Duplicate slug validation | **Completed** | `StoreService.createStore` / `updateStore` return 409; `StoreRepository.existsBySlug` available |
| 14 | MongoDB unique indexes | **Completed** | `initializeIndexes` creates unique `unique_store_slug` on `stores.slug`; **index creation against live DB Not Verified** |
| 15 | Global error handling | **Completed (partial)** | `src/middleware/error.middleware.ts` handles 404, MongoDB `11000` → 409, `statusCode`/`status`; **ZodError currently maps to 500** (see §5) |
| 16 | Security configuration | **Partially Completed** | Helmet, CORS (`CLIENT_URL` + credentials), cookie-parser, JSON 1MB limit, `input: false` on `storeId`/`role`; `express-rate-limit` installed but unused |
| 17 | Health API | **Completed & Verified** | `GET /api/health` returns 200/503 based on `isDatabaseConnected()`; 503 path asserted in Vitest |
| 18 | Store Manager Management | **Partially Completed** | Phases 1–2 done (types, Zod validation, repository); service/controller/routes/registration/tests pending (see §1.1) |

### 1.1 Store Manager Management — Exact Completion State

| Phase | Deliverable | Status | Detail |
|---|---|---|---|
| Phase 1 | `store-manager.types.ts`, `store-manager.validation.ts` | **Completed & committed** (`efdf441`) | Safe DTOs, `ManagerRecord`, `ManagerRecordListResult` (additive Phase 2 edit is **uncommitted**), strict Zod schemas refusing client-supplied `role`/`banned` fields; 24-hex ObjectId format; password bounds 8–128 matching Better Auth |
| Phase 2 | `store-manager.repository.ts` | **Completed (uncommitted)** | Queries Better Auth `user` collection with `role: "store_manager"` filter and include-only projection; `findById`, `findByEmail`, `findAll`, `count`, `countByStoreId`, `updateStoreAssignment`; ObjectId coercion for `user._id`; escaped `$or` name/email search; status writes intentionally delegated to Better Auth |
| Phase 3 | Service: Better Auth `createUser` + active-store validation | **Pending** | Verified installed API: `auth.api.createUser({ body: { name, email, password, role: "store_manager", data: { storeId } }, headers })` |
| Phase 4 | Service: retrieval, filtering, safe DTO mapping | **Pending** | — |
| Phase 5 | Service: reassignment, ban/unban, deletion | **Pending** | Verified APIs: `adminUpdateUser`, `banUser`, `unbanUser`, `removeUser` |
| Phase 6 | `store-manager.controller.ts`, `store-manager.routes.ts` | **Pending** | — |
| Phase 7 | Route registration in `src/app.ts` | **Pending** | — |
| Phase 8 | Vitest security suite + security review | **Pending** | — |

**Important design notes for Phase 3–5:**
- `auth.api.createUser` passes `data` directly to Better Auth's internal adapter, so `storeId` (`input: false`) can be server-assigned while public `/api/auth/sign-up/email` and `/api/auth/update-user` remain blocked from setting `storeId` or `role`.
- `StoreManagerRepository.findByEmail` filters by `role: "store_manager"`; the service must also handle Better Auth's global duplicate-email check (`USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL`) so non-manager collisions are rejected.
- `StoreManagerRepository.updateStoreAssignment` currently writes `storeId` directly via MongoDB `findOneAndUpdate`. For Phase 5, prefer `auth.api.adminUpdateUser` so Better Auth hooks/validation are not bypassed, or explicitly document/adjust the repository method.

---

## 2. File-by-File Analysis

### 2.1 Root / Configuration

| File | Purpose | Important Functions / Exports | Dependencies | Status |
|---|---|---|---|---|
| `package.json` | Package metadata, scripts (`dev`, `build`, `start`, `test`, `test:watch`, `typecheck`), dependency manifest | — | Express 5, Better Auth 1.7.32, `@better-auth/mongo-adapter` 1.7.32, MongoDB 7, Zod 4, Vitest 5, Supertest, Helmet, CORS, cookie-parser, `express-rate-limit` | **Completed**; uncommitted adapter addition matches `src/config/auth.ts` |
| `package-lock.json` | Locked dependency tree | — | Synced with `greenbasket-server` name, adapter, Node 24 engine | **Completed** (uncommitted) |
| `tsconfig.json` | Strict TS 7, `NodeNext`, `rootDir: ./src`, `outDir: ./dist`, `types: ["node"]`, excludes `tests` | — | TypeScript | **Completed** |
| `.env.example` | Template with 9 env keys and blank secrets | — | `src/config/env.ts` | **Completed** (uncommitted; previously empty in Git; contains no secrets) |
| `.gitignore` | Ignores `node_modules/`, `dist/`, `.env`, `.env.*` except `.env.example`, `coverage/` | — | — | **Completed** |
| `README.md` | Single-line project title | — | — | **Placeholder / Partially Completed** |

### 2.2 Config (`src/config/`)

| File | Purpose | Important Functions / Exports | Dependencies | Status |
|---|---|---|---|---|
| `src/config/env.ts` | Zod validation of `process.env` (`NODE_ENV`, `PORT`, `CLIENT_URL`, `MONGODB_URI` optional, `MONGODB_DB_NAME`, `BETTER_AUTH_SECRET` ≥32 chars, `BETTER_AUTH_URL`, optional Google OAuth keys) | `env` | `dotenv/config`, Zod | **Completed** |
| `src/config/database.ts` | MongoDB singleton connection, ping, index setup, lifecycle helpers | `connectDatabase`, `getDatabase`, `getMongoClient`, `isDatabaseConnected`, `disconnectDatabase`, `initializeIndexes` (unique `stores.slug`) | `mongodb`, `env` | **Completed**; **live index/connection Not Verified** |
| `src/config/auth.ts` | Better Auth instance factory with Mongo adapter, email/password, `storeId` additional field (`input: false`), admin plugin | `createAuth(db, client)` | `better-auth`, `@better-auth/mongo-adapter`, `env`, `permissions` | **Completed**; **runtime Not Verified** |
| `src/config/permissions.ts` | Access-control statement and 3 roles | `ac`, `adminRole` (`adminAc.statements` + full CRUD), `storeManagerRole`, `customerRole` | `better-auth/plugins/access`, `better-auth/plugins/admin/access` | **Partially Completed** (AC statements defined, not enforced through `hasPermission`) |
| `src/auth.ts` | Standalone Better Auth instance from `env.MONGODB_URI` (used by scripts/external tooling) | `auth` (default + named) | `mongodb`, `env`, `createAuth` | **Completed**; bypasses `connectDatabase()` index init |

### 2.3 Middleware & App Entry

| File | Purpose | Important Functions / Exports | Dependencies | Status |
|---|---|---|---|---|
| `src/middleware/auth.middleware.ts` | Session verification + role guard; stores session in `res.locals.authSession` | `requireAuth(auth)`, `requireRole(...allowedRoles)` | `better-auth/node` (`fromNodeHeaders`), `createAuth` type | **Completed**; **Not Verified by tests** |
| `src/middleware/error.middleware.ts` | 404 handler, Mongo `11000` → 409, numeric `statusCode`/`status` mapping, dev stack | `notFound`, `globalErrorHandler` | `env` | **Completed (partial)**: Zod `ZodError` → 500 |
| `src/app.ts` | Express app factory; security middleware; Better Auth handler before body parsers; health, stores, protected sample routes; 404 + error handler; default `createApp()` with no auth for isolated tests | `createApp(auth?)` | Express, Helmet, CORS, cookie-parser, `toNodeHandler`, `createStoreRoutes`, `requireAuth`, `requireRole` | **Completed**; store-manager routes not registered yet |
| `src/server.ts` | Startup orchestration: DB → auth → app → listen, SIGINT/SIGTERM graceful shutdown with 10s timeout | `startServer` | `env`, `database`, `createAuth`, `createApp` | **Completed** |
| `src/routes/health.route.ts` | `GET /api/health` with DB status, timestamp, uptime | default `router` | `isDatabaseConnected` | **Completed & Verified (503 path)** |
| `src/scripts/inspect-auth-collections.ts` | Diagnostic script listing collection names and document counts | — | `connectDatabase`, `disconnectDatabase` | **Completed** |

### 2.4 Store Module (`src/modules/stores/`)

| File | Purpose | Important Functions / Exports | Dependencies | Status |
|---|---|---|---|---|
| `store.types.ts` | `StoreStatus`, `StoreAddress`, `Store`, `CreateStoreInput`, `UpdateStoreInput`, `StoreQuery` | type exports | — | **Completed** |
| `store.validation.ts` | Zod create/update schemas (slug regex, email, phone, address, status enum, non-empty update) | `storeAddressSchema`, `createStoreSchema`, `updateStoreSchema`, DTO types | Zod | **Completed** |
| `store.repository.ts` | MongoDB `stores` collection CRUD, string `_id`, `$or` escaped search, `existsBySlug` | `StoreRepository`: `create`, `findById`, `findBySlug`, `findAll`, `update`, `delete`, `existsBySlug`; singleton `storeRepository` | `mongodb`, `getDatabase` | **Completed** |
| `store.service.ts` | Business rules: slug uniqueness (409), store lookup (404), blocked deletion when managers assigned | `StoreService`: `createStore`, `getStoreById`, `getAllStores`, `updateStore`, `deleteStore`; `createServiceError` | `storeRepository`, `getDatabase` | **Completed** |
| `store.controller.ts` | Thin handlers; parse Zod; `{ success, message, data, pagination }` responses | `StoreController`: `createStore`, `getAllStores`, `getStoreById`, `updateStore`, `deleteStore`; `storeController` | `storeService`, validation schemas | **Completed** |
| `store.routes.ts` | Admin-only router mounted at `/api/stores` | `createStoreRoutes(auth)` | `requireAuth`, `requireRole("admin")`, `storeController` | **Completed** |

**Store endpoints:** `POST /api/stores` (201), `GET /api/stores` (200), `GET /api/stores/:id` (200), `PATCH /api/stores/:id` (200), `DELETE /api/stores/:id` (200).

### 2.5 Store Manager Module (`src/modules/store-managers/`)

| File | Purpose | Important Functions / Exports | Dependencies | Status |
|---|---|---|---|---|
| `store-manager.types.ts` | `ManagerStatus`, `ManagerRole`, `ManagerRecord`, safe `Manager`, inputs/queries/list results | type exports | — | **Completed** (committed; `ManagerRecordListResult` added uncommitted) |
| `store-manager.validation.ts` | Strict Zod schemas: `managerIdParamSchema`, `createManagerSchema`, `managerQuerySchema`, `reassignManagerSchema`, `updateManagerStatusSchema` + DTO types | schema/DTO exports | Zod 4 (`z.strictObject`) | **Completed** (committed) |
| `store-manager.repository.ts` | Reads/writes Better Auth `user` collection restricted to `role: "store_manager"` with explicit projection | `StoreManagerRepository`: `findById`, `findByEmail`, `count`, `countByStoreId`, `findAll`, `updateStoreAssignment`; `storeManagerRepository` | `mongodb` (`ObjectId`), `getDatabase` | **Completed (uncommitted)**; no live DB verification |
| `store-manager.service.ts` | — | — | — | **Pending** |
| `store-manager.controller.ts` | — | — | — | **Pending** |
| `store-manager.routes.ts` | — | — | — | **Pending** |

### 2.6 Tests

| File | Purpose | Important Functions / Exports | Dependencies | Status |
|---|---|---|---|---|
| `tests/app.test.ts` | Isolated API smoke tests using default `createApp()` (no auth/DB) | 5 Vitest cases: root welcome, health 503, unknown route 404, Helmet headers, CORS headers | Vitest, Supertest, `src/app.js` | **Completed & Passing** |

---

## 3. Git History

- **Current branch:** `main`, tracking `origin/main` (`## main...origin/main`, **0 ahead / 0 behind**).
- **Remote:** GitHub `ahmedjubayertamim/B14-A10-GreenBasket-server` (public HTTPS URL; no credentials).
- **Latest commit (pushed):** `efdf441 feat(store): complete store management module` — despite its message, this commit adds only `store-manager.types.ts` and `store-manager.validation.ts` (Phase 1 of the Store Manager module).
- **All commits are pushed** (`HEAD === origin/main === efdf441`):

| Commit | Message | Main contents |
|---|---|---|
| `efdf441` | `feat(store): complete store management module` | Store Manager Phase 1 types & validation |
| `96cb702` | `feat(store): implement store management and unique slug constraint` | Full Store module, Better Auth config, RBAC, middleware, error handler, `src/auth.ts`, server wiring, inspect script |
| `5a6ac5f` | `feat(server): integrate MongoDB Atlas database connection` | `database.ts`, env updates, health DB state, server startup/shutdown, test updates |
| `88f7bdd` | `chore(server): initialize backend and configure API testing` | `package.json`/lock, `.gitignore`, empty `.env.example`, `tsconfig.json`, initial `app.ts`, env, error middleware, health route, `tests/app.test.ts` |
| `6bc9e21` | `Initial commit` | `README.md` |

**Uncommitted changes at report time:**
- Modified: `.env.example`, `package.json`, `package-lock.json`, `src/modules/store-managers/store-manager.types.ts`
- Untracked: `src/modules/store-managers/store-manager.repository.ts`

**Workspace cleanup performed earlier in this session:** an accidental 1,203-byte root artifact named `tore)? implement store management and unique slug constraint?` (malformed terminal redirect containing `git show --stat` output) was removed; no other files were deleted, and no Git reset or destructive cleanup was used.

---

## 4. Testing Status

| Check | Command | Result | Status |
|---|---|---|---|
| TypeScript typecheck | `npm run typecheck` | 0 errors | **Verified: Pass** |
| Production build | `npm run build` | 0 errors; emitted `dist/` (gitignored) | **Verified: Pass** |
| Unit / API smoke tests | `npm test` (Vitest 5.1.2) | 1 test file, 5/5 passed | **Verified: Pass** |

**What the 5 passing tests actually cover:** root welcome message, `/api/health` returning 503 when DB is disconnected, 404 for unknown routes, Helmet security headers on `/`, and CORS headers for `http://localhost:3000`.

| Area | Status | Explanation |
|---|---|---|
| API endpoint testing | **Partially Completed** | Only root/health/404 are exercised; store and protected endpoints have no tests |
| Authentication testing | **Not Verified** | No tests instantiate `createAuth`, call `/api/auth/*`, sign up/in, or validate password hashing |
| Authorization testing | **Not Verified** | `requireAuth` / `requireRole` have no test coverage; no 401/403 assertions |
| MongoDB integration testing | **Not Verified** | No test DB or mongodb-memory-server; `connectDatabase`, unique slug index, and `user` collection queries are never executed in tests |
| Store module runtime behavior | **Not Verified** | CRUD, pagination/search, duplicate slug 409, and manager-assignment guard are implemented but untested |
| Store Manager module runtime behavior | **Not Verified** | Only static typecheck passed; no service/controller/routes yet and no DB tests for repository |

---

## 5. Pending Work

### 5.1 Store Manager Module (Phases 3–8)
- **Service (`store-manager.service.ts`):** create manager via `auth.api.createUser` (server-set `role: "store_manager"`, `data: { storeId }`, admin `headers`), active-store verification via `StoreRepository.findById`, duplicate-email handling, safe `Manager` DTO mapping, admin listing/self-profile rules, reassign via `auth.api.adminUpdateUser`, status via `banUser`/`unbanUser`, deletion via `removeUser`.
- **Controller & Routes:** thin handlers, `requireAuth` + `requireRole`, separate store ownership checks; `POST /`, `GET /`, `GET /me`, `GET /:id`, `PATCH /:id/reassign`, `PATCH /:id/status`, `DELETE /:id`.
- **Route registration:** `createStoreManagerRoutes(auth)` at `/api/store-managers` in `src/app.ts`.
- **Tests:** admin create, duplicate email, invalid store, inactive store, customer/manager forbidden, manager cannot change own `storeId`, admin reassign, manager cannot read another manager's private info, banned/deleted manager blocked from protected APIs.
- **Security review:** confirm public sign-up cannot set `role` or `storeId`; confirm no sensitive auth records leak in responses.

### 5.2 Missing Validations & Error Handling
- **Zod validation errors currently return HTTP 500** because `globalErrorHandler` does not map `ZodError` (or `BetterAuth` `APIError` body shape) to 400 with structured issues. Store and manager controllers call `.parse()` directly.
- `StoreController.getAllStores` casts `req.query.status` and `req.query.search` without Zod validation (unbounded `limit`, invalid status strings silently ignored).
- `src/config/env.ts` requires `BETTER_AUTH_SECRET` ≥32 chars; `.env.example` leaves it blank — onboarding documentation is needed (do not commit secrets).
- `StoreManagerRepository.findByEmail` only matches `store_manager` role; service must handle global email collisions through Better Auth.

### 5.3 Security Gaps / Architectural Improvements
- **Store ownership checks are not implemented** (`permissions.ts` comment says middleware will handle this separately); a `store_manager` role currently has `store: ["read", "update"]` with no store-scope enforcement.
- AC statements (`product`, `inventory`, `order`, etc.) are declared but **not consumed** by any `hasPermission` check; `requireRole` only compares role strings.
- `express-rate-limit` is installed but **not wired** to auth or API routes (brute-force protection gap).
- `src/auth.ts` creates a `MongoClient` without calling `connectDatabase()`; index initialization (unique `stores.slug`) only runs through `server.ts` startup.
- `StoreManagerRepository.updateStoreAssignment` writes `storeId` directly to MongoDB; using Better Auth `adminUpdateUser` in the service avoids bypassing Better Auth hooks and keeps a single write path.
- Add indexes on `user` for `role`, `storeId`, and `email` (Better Auth already indexes `email` unique) once manager queries are live.
- No request logging, audit trail for manager creation/reassignment/ban, or first-admin bootstrap procedure.
- `README.md` is only a title; API documentation is missing.

### 5.4 Tests Still Needed
- Store CRUD, pagination/search/status filter, duplicate slug 409, and delete-blocked-by-managers 409.
- Auth sign-up/sign-in, session cookies, and banned-user rejection.
- RBAC 401/403 checks for admin, store_manager, customer, and unauthenticated callers.
- Full Store Manager security suite (§5.1).
- MongoDB integration tests (unique index enforcement, `user` projection, ObjectId lookup).

---

## 6. Technical Architecture

### 6.1 Project Folder Structure (current)

```text
server/
├── .env                     # local secrets (gitignored, never committed)
├── .env.example             # env template (uncommitted, no secrets)
├── .gitignore
├── GREENBASKET_BACKEND_PROGRESS.md
├── package.json / package-lock.json
├── tsconfig.json
├── README.md
├── dist/                    # compiled JS (gitignored)
├── src/
│   ├── app.ts
│   ├── server.ts
│   ├── auth.ts
│   ├── config/
│   │   ├── auth.ts
│   │   ├── database.ts
│   │   ├── env.ts
│   │   └── permissions.ts
│   ├── middleware/
│   │   ├── auth.middleware.ts
│   │   └── error.middleware.ts
│   ├── modules/
│   │   ├── stores/
│   │   │   ├── store.types.ts
│   │   │   ├── store.validation.ts
│   │   │   ├── store.repository.ts
│   │   │   ├── store.service.ts
│   │   │   ├── store.controller.ts
│   │   │   └── store.routes.ts
│   │   └── store-managers/
│   │       ├── store-manager.types.ts          # committed (Phase 1 + additive edit)
│   │       ├── store-manager.validation.ts     # committed (Phase 1)
│   │       └── store-manager.repository.ts     # uncommitted (Phase 2)
│   ├── routes/
│   │   └── health.route.ts
│   └── scripts/
│       └── inspect-auth-collections.ts
└── tests/
    └── app.test.ts
```

### 6.2 Authentication Architecture
- Single authentication system: **Better Auth 1.7.32** with `admin` plugin and `@better-auth/mongo-adapter`.
- Express mounts `toNodeHandler(auth)` at `/api/auth/*splat` **before** `express.json()` so Better Auth handles its own request parsing and cookie/session logic.
- Email/password auth enabled (8–128 char password), password hashing performed internally by Better Auth (credential records stored in `account` collection).
- Admin plugin adds `role`, `banned`, `banReason`, `banExpires` to `user`; `defaultRole: "customer"`, `adminRoles: ["admin"]`.
- Custom field `storeId` declared via `user.additionalFields` with `input: false` — blocked on public sign-up and user self-update, available to server-side admin APIs.
- `requireAuth` resolves the session with `auth.api.getSession({ headers: fromNodeHeaders(req.headers) })` and attaches it to `res.locals.authSession`; `requireRole` checks `session.user.role`.

### 6.3 Database Architecture
- Single MongoDB database (`env.MONGODB_DB_NAME`, default `greenbasket`) via `MongoClient` singleton.
- `stores` collection uses **string `_id`** (`ObjectId().toHexString()`) with unique index `unique_store_slug` on `slug`.
- Better Auth collections (`user`, `session`, `account`, `verification`) use **`ObjectId` `_id`** managed by `@better-auth/mongo-adapter`; `user` holds profile/role/`storeId`/ban fields, credential hashes live in `account`.
- `StoreManagerRepository` reads `user` with strict `role: "store_manager"` and an explicit include-only projection; converts `ObjectId` to hex string in returned `ManagerRecord`.

### 6.4 Middleware Pipeline
1. `helmet()` → security headers
2. `cors({ origin: env.CLIENT_URL, credentials: true })`
3. `/api/auth/*splat` → Better Auth node handler (when `auth` provided)
4. `express.json({ limit: "1mb" })`, `express.urlencoded({ extended: true })`, `cookieParser()`
5. Route guards: `requireAuth(auth)` → `requireRole(...)` (and future store ownership middleware)
6. `notFound` → `globalErrorHandler`

### 6.5 Repository–Service–Controller Pattern
- **Types:** domain interfaces and DTOs in `*.types.ts`.
- **Validation:** Zod schemas in `*.validation.ts`; controller parses request body/query.
- **Repository:** owns MongoDB collection access, projections, filters, pagination; returns raw/typed persistence records; exported singleton.
- **Service:** owns business rules (uniqueness, existence/active checks, authorization-sensitive decisions), throws `Error & { statusCode }` handled by `globalErrorHandler`; delegates user lifecycle writes to Better Auth server APIs.
- **Controller:** thin Express handlers returning `{ success, message, data, pagination? }` and forwarding errors via `next(error)`.
- **Routes:** `createXRoutes(auth)` factories apply `requireAuth`/`requireRole` and bind controller methods; registered conditionally in `src/app.ts` when `auth` is supplied.

### 6.6 Role and Permission Structure

| Role | Defined AC statements (`permissions.ts`) | Current runtime enforcement |
|---|---|---|
| `admin` | `adminAc.statements` (`user` create/read/update/delete/ban/set-role/list, `session`, etc.) + full `store`, `product`, `category`, `inventory`, `order` | `requireRole("admin")` on all `/api/stores` routes and sample `/api/protected/admin` |
| `store_manager` | `store: ["read","update"]`, `product: ["create","read","update"]`, `category: ["read"]`, `inventory: ["read","update"]`, `order: ["read","update"]` | `requireRole("store_manager")` on sample `/api/protected/store-manager` only; no store-ownership scope check yet |
| `customer` | `product: ["read"]`, `category: ["read"]`, `order: ["create","read","cancel"]` | Default role for new users; no customer-only endpoints yet |

`createAccessControl` / `ac.newRole` statements are configured for Better Admin plugin permission evaluation (`hasPermission`), but application middleware currently uses string role checks only.

---

## 7. Summary of Status Labels

- **Completed & Verified:** TypeScript typecheck, production build, 5 smoke tests, Health API 503 response, Helmet/CORS headers, 404 handling, accidental workspace artifact cleanup.
- **Completed (implementation, Not Verified at runtime):** MongoDB connection/index setup, Better Auth configuration, auth/error middleware, full Store Management CRUD + validation + pagination/search + duplicate slug handling, Store Manager Phases 1–2 (types, Zod schemas, repository).
- **Partially Completed:** RBAC (roles declared, AC/ownership checks not enforced), admin/customer authentication flows (config only, no tests/bootstrap), error handling (ZodError → 500), security config (rate limiter unused), `.env.example`/README.
- **Pending:** Store Manager Phases 3–8 (service, controller, routes, app registration, tests, security review), store ownership middleware, Zod 400 mapping, rate limiting, API documentation, integration tests.
- **Not Verified:** All authentication, authorization, store, store-manager, and MongoDB runtime behaviors.
