# GreenBasket REST API Backend — Development Progress Report

**Project:** `C:\Projects\Assignment10\GreenBasket\server`  
**Report date:** 2026-12-29
**Scope:** Current implementation, Store Manager hardening phase, executed verification results, and remaining risks.
**Status labels used:** `Completed` · `Partially Completed` · `Pending` · `Not Verified at Runtime`

> This report reflects direct inspection of the current source tree, installed dependency code, Git history, and executed verification commands. No secrets or credentials are included.

---

## 1. Completed Work

| # | Module / Feature | Status | Evidence / Notes |
|---|---|---|---|
| 1 | Backend initialization | **Completed** | `package.json`, `tsconfig.json`, `.gitignore`, `.env.example`, `README.md`; ESM `"type": "module"`, strict TypeScript NodeNext |
| 2 | Express and TypeScript configuration | **Completed** | `src/app.ts`, `src/server.ts`; Express 5, Helmet, CORS, cookie-parser, JSON 1MB limit |
| 3 | MongoDB connection and indexes | **Completed (implementation)** | `src/config/database.ts` singleton connection, ping, `initializeIndexes` (unique `stores.slug`, unique `categories.slug` after read-only validation, `store_status_createdAt_idx`, `user_role_storeId_idx`, `user_role_createdAt_idx`, `user_role_banned_createdAt_idx`, `customer_profile_address_id_idx`); **live DB connection/index creation Not Verified at Runtime** |
| 4 | Better Auth authentication | **Completed (configuration)** | `src/config/auth.ts`, `src/auth.ts`, `/api/auth/*splat` handler in `src/app.ts`; Better Auth 1.7.32 + `@better-auth/mongo-adapter` + admin plugin; `user.additionalFields.storeId` with `input: false`; **runtime sign-up/sign-in flows Not Verified at Runtime** |
| 5 | Access control / RBAC | **Completed (unified role-string enforcement)** | `src/config/permissions.ts` defines AC statements and 3 roles for Better Auth admin plugin; `src/utils/roles.ts` parses comma-separated roles like Better Auth; `requireRole`, services, and controllers use the same role parser. Store ownership and active-store checks are enforced in product/order services, not AC `hasPermission` |
| 6 | Global error handling | **Completed** | `src/middleware/error.middleware.ts`: `ZodError` → 400 with field errors, Mongo `11000` → 409, numeric `statusCode`/`status` → 4xx/5xx, 500 messages masked |
| 7 | Health API | **Completed & Verified** | `GET /api/health` returns 200/503 based on `isDatabaseConnected()`; 503 path asserted in tests |
| 8 | Stores module | **Completed** | Admin CRUD (`/api/stores`), public store discovery/catalogue, Zod validation, duplicate slug 409, pagination/search, delete blocked (409) while managers are assigned |
| 9 | Categories module | **Completed** | Admin CRUD, public catalogue, category reference guard for delete safety, unique slug index |
| 10 | Products & store products module | **Completed** | Admin global product catalogue, store-product assignment/management for admin + owning store manager, public store catalogue, category guards |
| 11 | Cart & customers modules | **Completed** | Customer cart operations, customer self-service profiles/addresses, admin customer management |
| 12 | Orders module | **Completed** | Atomic multi-store checkout, idempotency key, CAS status transitions, customer/manager/admin order scopes |
| 13 | Store Manager module | **Completed & Hardened** | Full lifecycle: create, list/filter, own profile, get by ID, reassign store, activate/deactivate, delete; 7 endpoints registered at `/api/store-managers` in `src/app.ts`; see §1.1 |

### 1.1 Store Manager Assignment — Actual Completion State

| Layer | File(s) | Status | Detail |
|---|---|---|---|
| Types / DTOs | `src/modules/store-managers/store-manager.types.ts` | **Completed** | Safe `Manager` DTO excludes `password`, `passwordHash`, `banReason`, `banExpires` |
| Validation | `src/modules/store-managers/store-manager.validation.ts` | **Completed** | 5 strict Zod schemas; 24-hex ObjectId; password 8–128; lowercase email; status enum and `banReason` bounds |
| Repository | `src/modules/store-managers/store-manager.repository.ts` | **Completed** | Reads Better Auth `user` collection with `role: "store_manager"` filter, include-only projection, escaped regex search, ObjectId validation/conversion. Unused direct-write `updateStoreAssignment` **removed**; all `storeId` writes go through Better Auth |
| Service | `src/modules/store-managers/store-manager.service.ts` | **Completed & Hardened** | Server-set `role`/`storeId` via `auth.api.createUser`; `adminUpdateUser` reassignment; `banUser`/`unbanUser`; `removeUser`; unified role parsing; case-insensitive self-ID checks; per-store serialization and post-write rollback on concurrent store deletion/deactivation |
| Controller / Routes | `store-manager.controller.ts`, `store-manager.routes.ts` | **Completed** | 7 endpoints, `requireAuth` + `requireRole`, standardized `{ success, message, data, pagination? }` responses; `/me` registered before `/:id` |
| Store-status enforcement | `src/utils/store-status.ts`, `product.service.ts`, `order.service.ts` | **Completed** | Managers can only perform product and order operations on active stores (403); admins remain unrestricted |
| Store concurrency guard | `src/modules/stores/store.service.ts` | **Completed** | `updateStore` and `deleteStore` share the per-store `runExclusive` key with manager assignment |

---

## 2. Store Manager Hardening Phase (2026-12-29)

Issues from the 2026-12-29 read-only audit were addressed without breaking existing APIs or modifying dependencies:

1. **Store status restrictions for managers:** `assertActiveManagerStore` (`src/utils/store-status.ts`) is enforced for all store-manager product operations (`assignProductToStore`, `getStoreProduct`, `getStoreProducts`, `getStoreProductByIdForActor` and all update/availability/featured/remove flows) and all store-manager order operations (`getStoreOrders`, `getStoreOrderById`, `updateStoreOrderStatus`). Missing or inactive/suspended store → 403. Admins are unaffected.
2. **Unified role parsing:** `src/utils/roles.ts` (`parseRoles`, `hasRole`, `isSingleRole`) matches Better Auth's comma-separated role semantics. Applied in `requireRole`, Store Manager, Product, Order, Cart, Customer, and Category services. Manager directory/lifecycle endpoints still require a single-role `store_manager` account (`isSingleRole`).
3. **ObjectId case normalization:** self-access comparison in `getManagerById` and self-deletion check in `deleteManager` now compare lowercased IDs.
4. **Removed unsafe dead code:** `StoreManagerRepository.updateStoreAssignment` (zero callers, bypassed Better Auth) deleted.
5. **Concurrency hardening:** `storeLockKey` + `runExclusive` serialize `StoreService.updateStore`, `StoreService.deleteStore`, `StoreManagerService.createManager`, and `StoreManagerService.reassignManager` per store within a process. `createManager` and `reassignManager` re-verify the destination store after the Better Auth write and roll back (`removeUser` / restore prior `storeId`) if the store disappeared or became inactive.

---

## 3. Git History

- **Current branch:** `main`, tracking `origin/main`.
- **Recent commits:** `43a0a83 feat(backend): add public store and product catalogue APIs`, `7dac87d feat(backend): implement multi-store order management`, `b77f0f9 feat(backend): implement category, cart and customer management`, `324e58f docs: update GreenBasket backend progress`, `3f5e0c8 feat(product): integrate controllers and REST routes`.
- Store Manager implementation commits: `deada1f`, `d498f9f`, `66218ec`, `c891d21`, `44e49fa`, `efdf441`.
- **Hardening phase changes are uncommitted** (no commit or push was made).

---

## 4. Testing & Verification Status

| Check | Command | Result |
|---|---|---|
| TypeScript typecheck | `npm run typecheck` | **Pass** — 0 errors |
| Production build | `npm run build` | **Pass** — 0 errors |
| Full test suite | `npm test` | **Pass** — Vitest 5.1.2, **38 test files / 566 tests passed** |
| Diff whitespace check | `git diff --check` | **Pass** — no output |
| Working tree | `git status` | Modified/untracked hardening changes only; no commits |

**Key test files:** `tests/store-manager.service.test.ts` (53), `tests/app.test.ts` (37, including 401/403 matrix and route-level regressions), `tests/store-manager.hardening.test.ts` (role/ObjectId/store-status/concurrency), `tests/store-manager.repository.test.ts`, `tests/store-manager.validation.test.ts`, `tests/store-manager.controller.test.ts`, `tests/roles.util.test.ts`, `tests/auth.middleware.test.ts`, `tests/product.service.test.ts`, `tests/order.service.test.ts`, `tests/store.service.test.ts`, `tests/database.indexes.test.ts`.

**Runtime boundary:** All tests mock `getSession`, repositories, and `auth.api.*`; no test connects to a real MongoDB instance or executes real Better Auth flows. Installed dependency behavior (`input: false`, admin API return shapes, `banUser` session revocation, unique `user.email` index) was confirmed by source review, not live execution.

---

## 5. Remaining Risks / Pending Work

- **Cross-process concurrency:** `runExclusive` is process-local. Multi-instance deployments still need a cross-process mechanism (MongoDB transaction on a replica set or a distributed lock) for strict store deletion vs. manager assignment atomicity; the post-write rollback narrows but does not eliminate this window.
- **No live integration tests:** an isolated test MongoDB + real `createAuth` integration suite is still needed to verify `input: false`, `storeId` persistence, `banUser` session revocation, and unique index enforcement end to end.
- **Rate limiting & audit trail:** `express-rate-limit` is installed but not wired; manager lifecycle actions have no audit log.
- **First-admin bootstrap:** no documented/scripted procedure; `.env.example` leaves `BETTER_AUTH_SECRET` blank.
- **Timed bans:** `toManager` derives `status` from `banned`; expired timed bans set outside this API display as `inactive` until Better Auth's session hook clears them.
- **Expected 4xx noise:** `globalErrorHandler` calls `console.error` for all non-11000 errors, including expected 403s.
- **Documentation:** `README.md` remains a single-line title; full API documentation is pending.
- **Phase 13:** not started.

---

## 6. Technical Architecture

- **Middleware pipeline:** `helmet()` → `cors()` → `/api/auth/*splat` (Better Auth node handler before body parsers) → `express.json`/`urlencoded`/`cookieParser` → public routes → `requireAuth` + `requireRole` → `notFound` → `globalErrorHandler`.
- **Role model:** `admin`, `store_manager` (single-role account required for manager lifecycle/profile), `customer`. `src/utils/roles.ts` aligns Express/service checks with Better Auth's comma-separated role representation.
- **Database:** one MongoDB database via singleton `MongoClient`; `stores`/`categories`/`products`/`orders` use string `_id`; Better Auth collections use `ObjectId`. `StoreManagerRepository` reads `user` with `role: "store_manager"` and an explicit include-only projection.
- **Repository–Service–Controller pattern:** types → strict Zod validation → MongoDB repository → service business rules (`Error & { statusCode }`) → thin controller emitting `{ success, message, data, pagination? }` → `createXRoutes(auth)` mounted conditionally in `src/app.ts`.
- **Store Manager write path:** all privileged account mutations (`createUser`, `adminUpdateUser`, `banUser`, `unbanUser`, `removeUser`) go through Better Auth admin APIs; `user.storeId` is `input: false` on public endpoints; manager store-status checks are enforced in product and order services.
