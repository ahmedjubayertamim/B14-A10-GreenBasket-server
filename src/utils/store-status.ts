import type { StoreStatus } from "../modules/stores/store.types.js";

export const MANAGER_INACTIVE_STORE_MESSAGE =
  "Store manager access is restricted to active stores";

/**
 * Shared in-process serialization key for store lifecycle and manager
 * assignment operations on the same store.
 */
export const storeLockKey = (storeId: string): string =>
  `store:${storeId.toLowerCase()}`;

type ServiceError = Error & { statusCode: number };

/**
 * Managers may only act on an active store, even if they were assigned before
 * the store was deactivated or suspended. Admin operations are not restricted.
 */
export const assertActiveManagerStore = (
  store: { status: StoreStatus } | null | undefined
): void => {
  if (!store || store.status !== "active") {
    const error = new Error(MANAGER_INACTIVE_STORE_MESSAGE) as ServiceError;
    error.statusCode = 403;
    throw error;
  }
};
