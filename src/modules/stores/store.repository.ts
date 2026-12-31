
import { ObjectId, type Collection, type Filter } from "mongodb";

import { getDatabase } from "../../config/database.js";
import { isValidObjectId } from "../../utils/object-id.js";

import type {
  Store,
  PublicStore,
  PublicStoreQuery,
  CreateStoreInput,
  UpdateStoreInput,
  StoreQuery,
} from "./store.types.js";

const PUBLIC_STORE_PROJECTION = {
  _id: 1,
  name: 1,
  slug: 1,
  description: 1,
  address: 1,
  logo: 1,
  coverImageUrl: 1,
  status: 1,
  createdAt: 1,
  updatedAt: 1,
} as const;

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getCollection = (): Collection<Store> => {
  return getDatabase().collection<Store>("stores");
};

export class StoreRepository {
  async create(data: CreateStoreInput): Promise<Store> {
    const store: Store = {
      _id: new ObjectId().toHexString(),
      ...data,
      status: "active",
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await getCollection().insertOne(store);

    return store;
  }

  async findById(id: string): Promise<Store | null> {
    if (!isValidObjectId(id)) {
      return null;
    }

    return getCollection().findOne({ _id: id } as Filter<Store>);
  }

  async findBySlug(slug: string): Promise<Store | null> {
    return getCollection().findOne({ slug } as Filter<Store>);
  }

  async findAll(query: StoreQuery): Promise<{
    stores: Store[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 10));

    const filter: Filter<Store> = {};

    if (query.status) {
      filter.status = query.status;
    }

    if (query.search) {
      const escapedSearch = escapeRegex(query.search);

      filter.$or = [
        { name: { $regex: escapedSearch, $options: "i" } },
        { email: { $regex: escapedSearch, $options: "i" } },
        { phone: { $regex: escapedSearch, $options: "i" } },
      ];
    }

    const collection = getCollection();

    const [stores, total] = await Promise.all([
      collection
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),

      collection.countDocuments(filter),
    ]);

    return {
      stores,
      total,
      page,
      limit,
    };
  }

  /**
   * Lists only active stores with a strict customer-safe projection
   * (excludes email and phone).
   */
  async findAllPublic(query: PublicStoreQuery = {}): Promise<{
    stores: PublicStore[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 10));

    const filter: Filter<Store> = {
      status: "active",
    };

    if (query.search) {
      const escapedSearch = escapeRegex(query.search.trim());
      filter.$or = [
        { name: { $regex: escapedSearch, $options: "i" } },
        { slug: { $regex: escapedSearch, $options: "i" } },
        { "address.city": { $regex: escapedSearch, $options: "i" } },
      ];
    }

    const collection = getCollection();

    const [stores, total] = await Promise.all([
      collection
        .find(filter, { projection: PUBLIC_STORE_PROJECTION })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      collection.countDocuments(filter),
    ]);

    return {
      stores: stores as PublicStore[],
      total,
      page,
      limit,
    };
  }

  async findPublicById(id: string): Promise<PublicStore | null> {
    if (!isValidObjectId(id)) {
      return null;
    }

    const store = await getCollection().findOne(
      { _id: id, status: "active" } as Filter<Store>,
      { projection: PUBLIC_STORE_PROJECTION }
    );

    return store as PublicStore | null;
  }

  async update(
    id: string,
    data: UpdateStoreInput
  ): Promise<Store | null> {
    if (!isValidObjectId(id)) {
      return null;
    }

    const result = await getCollection().findOneAndUpdate(
      { _id: id } as Filter<Store>,
      {
        $set: {
          ...data,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    );

    return result;
  }

  async delete(id: string): Promise<boolean> {
    if (!isValidObjectId(id)) {
      return false;
    }

    const result = await getCollection().deleteOne({
      _id: id,
    } as Filter<Store>);

    return result.deletedCount === 1;
  }

  async existsBySlug(
    slug: string,
    excludeId?: string
  ): Promise<boolean> {
    const filter: Filter<Store> = { slug };

    if (excludeId && isValidObjectId(excludeId)) {
      filter._id = { $ne: excludeId } as never;
    }

    return (await getCollection().countDocuments(filter)) > 0;
  }
}

export const storeRepository = new StoreRepository();
