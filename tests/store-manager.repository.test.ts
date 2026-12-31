import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ObjectId } from "mongodb";

import * as database from "../src/config/database.js";
import { StoreManagerRepository } from "../src/modules/store-managers/store-manager.repository.js";

const MANAGER_ID = "507f1f77bcf86cd799439012";
const STORE_ID = "507f1f77bcf86cd799439011";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const sampleDoc = {
  _id: new ObjectId(MANAGER_ID),
  name: "Alice Manager",
  email: "alice@example.com",
  role: "store_manager",
  storeId: STORE_ID,
  banned: false,
  banReason: null,
  banExpires: null,
  createdAt: NOW,
  updatedAt: NOW,
};

describe("StoreManagerRepository", () => {
  let collection: {
    findOne: ReturnType<typeof vi.fn>;
    find: ReturnType<typeof vi.fn>;
    countDocuments: ReturnType<typeof vi.fn>;
    findOneAndUpdate: ReturnType<typeof vi.fn>;
  };
  let repo: StoreManagerRepository;

  beforeEach(() => {
    collection = {
      findOne: vi.fn().mockResolvedValue(sampleDoc),
      find: vi.fn(),
      countDocuments: vi.fn().mockResolvedValue(3),
      findOneAndUpdate: vi.fn(),
    };

    vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: vi.fn().mockReturnValue(collection),
    } as never);

    repo = new StoreManagerRepository();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("findById validates ObjectId, filters by role, projects safe fields, and maps _id to hex", async () => {
    const record = await repo.findById(MANAGER_ID);

    expect(record).toEqual({
      _id: MANAGER_ID,
      name: "Alice Manager",
      email: "alice@example.com",
      role: "store_manager",
      storeId: STORE_ID,
      banned: false,
      banReason: null,
      banExpires: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(collection.findOne).toHaveBeenCalledWith(
      { _id: new ObjectId(MANAGER_ID), role: "store_manager" },
      {
        projection: {
          _id: 1,
          name: 1,
          email: 1,
          role: 1,
          storeId: 1,
          approvalStatus: 1,
          banned: 1,
          banReason: 1,
          banExpires: 1,
          createdAt: 1,
          updatedAt: 1,
        },
      }
    );
  });

  it("findById returns null for malformed IDs without querying the database", async () => {
    expect(await repo.findById("not-an-id")).toBeNull();
    expect(await repo.findById("twelvebytes!")).toBeNull();
    expect(collection.findOne).not.toHaveBeenCalled();
  });

  it("findByEmail normalizes email and filters by manager role", async () => {
    collection.findOne.mockResolvedValueOnce(null);

    expect(await repo.findByEmail("  ALICE@Example.COM ")).toBeNull();
    expect(collection.findOne).toHaveBeenCalledWith(
      { email: "alice@example.com", role: "store_manager" },
      expect.objectContaining({ projection: expect.any(Object) })
    );
  });

  it("count and countByStoreId apply the manager role and storeId filters", async () => {
    expect(await repo.count()).toBe(3);
    expect(collection.countDocuments).toHaveBeenLastCalledWith({
      role: "store_manager",
    });

    expect(await repo.countByStoreId(STORE_ID)).toBe(3);
    expect(collection.countDocuments).toHaveBeenLastCalledWith({
      role: "store_manager",
      storeId: STORE_ID,
    });
  });

  it("findAll clamps pagination, sorts newest first, and returns mapped records", async () => {
    const toArray = vi.fn().mockResolvedValue([sampleDoc]);
    const limit = vi.fn().mockReturnValue({ toArray });
    const skip = vi.fn().mockReturnValue({ limit });
    const sort = vi.fn().mockReturnValue({ skip });
    collection.find.mockReturnValue({ sort });

    const result = await repo.findAll({
      storeId: STORE_ID,
      search: "a+b(c)",
      page: 0,
      limit: 500,
    });

    expect(collection.find).toHaveBeenCalledWith(
      {
        role: "store_manager",
        storeId: STORE_ID,
        $or: [
          { name: { $regex: "a\\+b\\(c\\)", $options: "i" } },
          { email: { $regex: "a\\+b\\(c\\)", $options: "i" } },
        ],
      },
      expect.objectContaining({ projection: expect.any(Object) })
    );
    expect(sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(skip).toHaveBeenCalledWith(0);
    expect(limit).toHaveBeenCalledWith(100);
    expect(result).toEqual({
      managers: [expect.objectContaining({ _id: MANAGER_ID })],
      total: 3,
      page: 1,
      limit: 100,
    });
  });

  it("does not expose a direct storeId write path that bypasses Better Auth", () => {
    expect(
      (repo as unknown as Record<string, unknown>).updateStoreAssignment
    ).toBeUndefined();
  });
});
