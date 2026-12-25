
import {
  ObjectId,
  type Collection,
  type Document,
  type Filter,
} from "mongodb";

import { getDatabase } from "../../config/database.js";

import type {
  ManagerQuery,
  ManagerRecord,
  ManagerRecordListResult,
} from "./store-manager.types.js";

/**
 * Raw projection of Better Auth's `user` collection.
 * `_id` is a MongoDB ObjectId managed by @better-auth/mongo-adapter.
 */
interface ManagerDocument {
  _id: ObjectId;
  name: string;
  email: string;
  role: string;
  storeId?: string;
  banned?: boolean;
  banReason?: string | null;
  banExpires?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const MANAGER_PROJECTION: Document = {
  _id: 1,
  name: 1,
  email: 1,
  role: 1,
  storeId: 1,
  banned: 1,
  banReason: 1,
  banExpires: 1,
  createdAt: 1,
  updatedAt: 1,
};

const MANAGER_ROLE = "store_manager";

const isValidObjectId = (value: string): boolean =>
  /^[a-fA-F0-9]{24}$/.test(value);

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const toManagerRecord = (doc: ManagerDocument): ManagerRecord => ({
  _id: doc._id.toHexString(),
  name: doc.name,
  email: doc.email,
  role: doc.role,
  storeId: doc.storeId,
  banned: doc.banned,
  banReason: doc.banReason,
  banExpires: doc.banExpires,
  createdAt: doc.createdAt,
  updatedAt: doc.updatedAt,
});

const getCollection = (): Collection<ManagerDocument> => {
  return getDatabase().collection<ManagerDocument>("user");
};

export class StoreManagerRepository {
  async findById(id: string): Promise<ManagerRecord | null> {
    if (!isValidObjectId(id)) {
      return null;
    }

    const doc = await getCollection().findOne(
      { _id: new ObjectId(id), role: MANAGER_ROLE } as Filter<ManagerDocument>,
      { projection: MANAGER_PROJECTION }
    );

    return doc ? toManagerRecord(doc) : null;
  }

  async findByEmail(email: string): Promise<ManagerRecord | null> {
    const doc = await getCollection().findOne(
      {
        email: email.trim().toLowerCase(),
        role: MANAGER_ROLE,
      } as Filter<ManagerDocument>,
      { projection: MANAGER_PROJECTION }
    );

    return doc ? toManagerRecord(doc) : null;
  }

  private buildFilter(query: {
    storeId?: string;
    search?: string;
  }): Filter<ManagerDocument> {
    const filter: Filter<ManagerDocument> = {
      role: MANAGER_ROLE,
    };

    if (query.storeId) {
      filter.storeId = query.storeId;
    }

    if (query.search) {
      const escapedSearch = escapeRegex(query.search);

      filter.$or = [
        { name: { $regex: escapedSearch, $options: "i" } },
        { email: { $regex: escapedSearch, $options: "i" } },
      ];
    }

    return filter;
  }

  async count(
    query: { storeId?: string; search?: string } = {}
  ): Promise<number> {
    return getCollection().countDocuments(this.buildFilter(query));
  }

  async countByStoreId(storeId: string): Promise<number> {
    return this.count({ storeId });
  }

  async findAll(query: ManagerQuery): Promise<ManagerRecordListResult> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 10));

    const filter = this.buildFilter({
      storeId: query.storeId,
      search: query.search,
    });

    const collection = getCollection();

    const [docs, total] = await Promise.all([
      collection
        .find(filter, { projection: MANAGER_PROJECTION })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      collection.countDocuments(filter),
    ]);

    return {
      managers: docs.map(toManagerRecord),
      total,
      page,
      limit,
    };
  }

  async updateStoreAssignment(
    id: string,
    storeId: string
  ): Promise<ManagerRecord | null> {
    if (!isValidObjectId(id)) {
      return null;
    }

    const doc = await getCollection().findOneAndUpdate(
      { _id: new ObjectId(id), role: MANAGER_ROLE } as Filter<ManagerDocument>,
      {
        $set: {
          storeId,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after", projection: MANAGER_PROJECTION }
    );

    return doc ? toManagerRecord(doc) : null;
  }

  /**
   * Manager status (`banned` / `banReason` / `banExpires`) is intentionally not
   * written here: activation and deactivation go through Better Auth's
   * `banUser` / `unbanUser` APIs so Better Auth revokes active sessions and
   * enforces the ban on future sign-ins.
   */
}

export const storeManagerRepository = new StoreManagerRepository();
