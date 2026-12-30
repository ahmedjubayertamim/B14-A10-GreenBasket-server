
import {
  StoreRepository,
  storeRepository as defaultStoreRepository,
} from "./store.repository.js";

import {
  StoreManagerRepository,
  storeManagerRepository as defaultStoreManagerRepository,
} from "../store-managers/store-manager.repository.js";

import type {
  CreateStoreDTO,
  UpdateStoreDTO,
} from "./store.validation.js";

import { runExclusive } from "../../utils/keyed-lock.js";
import { isValidObjectId } from "../../utils/object-id.js";
import { storeLockKey } from "../../utils/store-status.js";

import type { PublicStoreQuery, StoreQuery } from "./store.types.js";

const createServiceError = (
  message: string,
  statusCode: number
): Error & { statusCode: number } => {
  const error = new Error(message) as Error & {
    statusCode: number;
  };

  error.statusCode = statusCode;

  return error;
};

export class StoreService {
  constructor(
    private readonly storeRepository: Pick<
      StoreRepository,
      | "create"
      | "findById"
      | "findBySlug"
      | "findAll"
      | "findAllPublic"
      | "findPublicById"
      | "update"
      | "delete"
    > = defaultStoreRepository,
    private readonly managerRepository: Pick<
      StoreManagerRepository,
      "countByStoreId"
    > = defaultStoreManagerRepository
  ) {}

  async createStore(data: CreateStoreDTO) {
    const existingStore = await this.storeRepository.findBySlug(data.slug);

    if (existingStore) {
      throw createServiceError(
        "A store with this slug already exists",
        409
      );
    }

    return this.storeRepository.create(data);
  }

  async getStoreById(id: string) {
    const store = await this.storeRepository.findById(id);

    if (!store) {
      throw createServiceError("Store not found", 404);
    }

    return store;
  }

  async getAllStores(query: StoreQuery) {
    return this.storeRepository.findAll(query);
  }

  async getPublicStores(query: PublicStoreQuery = {}) {
    return this.storeRepository.findAllPublic(query);
  }

  async getPublicStoreById(id: string) {
    if (!isValidObjectId(id)) {
      throw createServiceError("Invalid store id format", 400);
    }

    const store = await this.storeRepository.findPublicById(id);

    if (!store) {
      throw createServiceError("Store not found", 404);
    }

    return store;
  }

  async updateStore(id: string, data: UpdateStoreDTO) {
    // Serialize status changes with manager assignment on the same store.
    return runExclusive(storeLockKey(id), async () => {
      await this.getStoreById(id);

      if (data.slug) {
        const existingStore = await this.storeRepository.findBySlug(data.slug);

        if (existingStore && existingStore._id !== id) {
          throw createServiceError(
            "A store with this slug already exists",
            409
          );
        }
      }

      const updatedStore = await this.storeRepository.update(id, data);

      if (!updatedStore) {
        throw createServiceError("Unable to update store", 500);
      }

      return updatedStore;
    });
  }

  async deleteStore(id: string) {
    // Hold the same per-store lock as manager creation/reassignment so an
    // assignment cannot slip between the manager count check and the delete.
    return runExclusive(storeLockKey(id), async () => {
      await this.getStoreById(id);

      const assignedManagers = await this.managerRepository.countByStoreId(id);

      if (assignedManagers > 0) {
        throw createServiceError(
          "Cannot delete store while store managers are assigned",
          409
        );
      }

      const deleted = await this.storeRepository.delete(id);

      if (!deleted) {
        throw createServiceError("Unable to delete store", 500);
      }

      return {
        message: "Store deleted successfully",
      };
    });
  }
}

export const storeService = new StoreService();
