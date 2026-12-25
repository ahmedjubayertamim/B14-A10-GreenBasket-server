
import { getDatabase } from "../../config/database.js";

import { storeRepository } from "./store.repository.js";

import type {
  CreateStoreDTO,
  UpdateStoreDTO,
} from "./store.validation.js";

import type { StoreQuery } from "./store.types.js";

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
  async createStore(data: CreateStoreDTO) {
    const existingStore = await storeRepository.findBySlug(data.slug);

    if (existingStore) {
      throw createServiceError(
        "A store with this slug already exists",
        409
      );
    }

    return storeRepository.create(data);
  }

  async getStoreById(id: string) {
    const store = await storeRepository.findById(id);

    if (!store) {
      throw createServiceError("Store not found", 404);
    }

    return store;
  }

  async getAllStores(query: StoreQuery) {
    return storeRepository.findAll(query);
  }

  async updateStore(id: string, data: UpdateStoreDTO) {
    await this.getStoreById(id);

    if (data.slug) {
      const existingStore = await storeRepository.findBySlug(data.slug);

      if (existingStore && existingStore._id !== id) {
        throw createServiceError(
          "A store with this slug already exists",
          409
        );
      }
    }

    const updatedStore = await storeRepository.update(id, data);

    if (!updatedStore) {
      throw createServiceError("Unable to update store", 500);
    }

    return updatedStore;
  }

  async deleteStore(id: string) {
    await this.getStoreById(id);

    const assignedManagers = await getDatabase()
      .collection("user")
      .countDocuments({
        storeId: id,
        role: "store_manager",
      });

    if (assignedManagers > 0) {
      throw createServiceError(
        "Cannot delete store while store managers are assigned",
        409
      );
    }

    const deleted = await storeRepository.delete(id);

    if (!deleted) {
      throw createServiceError("Unable to delete store", 500);
    }

    return {
      message: "Store deleted successfully",
    };
  }
}

export const storeService = new StoreService();
