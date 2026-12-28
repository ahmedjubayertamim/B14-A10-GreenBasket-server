import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Request, Response, NextFunction } from "express";

import * as database from "../src/config/database.js";
import { globalErrorHandler } from "../src/middleware/error.middleware.js";

import { StoreService } from "../src/modules/stores/store.service.js";
import { StoreRepository } from "../src/modules/stores/store.repository.js";
import {
  createStoreSchema,
  storeIdParamSchema,
  storeQuerySchema,
  updateStoreSchema,
} from "../src/modules/stores/store.validation.js";
import type { Store } from "../src/modules/stores/store.types.js";

import { StoreManagerRepository } from "../src/modules/store-managers/store-manager.repository.js";

const STORE_ID = "507f1f77bcf86cd799439011";
const OTHER_STORE_ID = "507f1f77bcf86cd799439012";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const sampleStore: Store = {
  _id: STORE_ID,
  name: "Fresh Market",
  slug: "fresh-market",
  email: "market@example.com",
  phone: "1234567",
  address: {
    street: "1 Main St",
    city: "Dhaka",
    district: "Dhaka",
    country: "Bangladesh",
  },
  status: "active",
  createdAt: NOW,
  updatedAt: NOW,
};

const createInput = {
  name: "Fresh Market",
  slug: "fresh-market",
  email: "market@example.com",
  phone: "1234567",
  address: {
    street: "1 Main St",
    city: "Dhaka",
    district: "Dhaka",
    country: "Bangladesh",
  },
};

type StatusError = Error & { statusCode: number };

const getStatusCode = (error: unknown): number | undefined =>
  (error as StatusError | undefined)?.statusCode;

describe("StoreService", () => {
  let storeRepo: {
    create: ReturnType<typeof vi.fn>;
    findById: ReturnType<typeof vi.fn>;
    findBySlug: ReturnType<typeof vi.fn>;
    findAll: ReturnType<typeof vi.fn>;
    findAllPublic: ReturnType<typeof vi.fn>;
    findPublicById: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
  };
  let managerRepo: {
    countByStoreId: ReturnType<typeof vi.fn>;
  };
  let service: StoreService;

  beforeEach(() => {
    storeRepo = {
      create: vi.fn().mockResolvedValue(sampleStore),
      findById: vi.fn().mockResolvedValue(sampleStore),
      findBySlug: vi.fn().mockResolvedValue(null),
      findAll: vi.fn().mockResolvedValue({
        stores: [sampleStore],
        total: 1,
        page: 1,
        limit: 10,
      }),
      findAllPublic: vi.fn().mockResolvedValue({
        stores: [],
        total: 0,
        page: 1,
        limit: 10,
      }),
      findPublicById: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue({ ...sampleStore, name: "Updated" }),
      delete: vi.fn().mockResolvedValue(true),
    };
    managerRepo = {
      countByStoreId: vi.fn().mockResolvedValue(0),
    };

    service = new StoreService(
      storeRepo as unknown as StoreRepository,
      managerRepo as unknown as StoreManagerRepository
    );
  });

  it("creates a store when slug is unique", async () => {
    const result = await service.createStore(createInput);

    expect(storeRepo.findBySlug).toHaveBeenCalledWith("fresh-market");
    expect(storeRepo.create).toHaveBeenCalledWith(createInput);
    expect(result).toEqual(sampleStore);
  });

  it("rejects duplicate slug on create with 409", async () => {
    storeRepo.findBySlug.mockResolvedValue(sampleStore);

    await expect(service.createStore(createInput)).rejects.toMatchObject({
      statusCode: 409,
      message: "A store with this slug already exists",
    });
    expect(storeRepo.create).not.toHaveBeenCalled();
  });

  it("returns store by ID and throws 404 when missing", async () => {
    expect(await service.getStoreById(STORE_ID)).toEqual(sampleStore);

    storeRepo.findById.mockResolvedValue(null);
    await expect(service.getStoreById(STORE_ID)).rejects.toMatchObject({
      statusCode: 404,
      message: "Store not found",
    });
  });

  it("lists stores through repository", async () => {
    const query = { status: "active" as const, search: "fresh", page: 2, limit: 5 };
    const result = await service.getAllStores(query);

    expect(storeRepo.findAll).toHaveBeenCalledWith(query);
    expect(result.total).toBe(1);
  });

  it("updates a store and allows keeping the same slug", async () => {
    storeRepo.findBySlug.mockResolvedValue(sampleStore);

    const updated = await service.updateStore(STORE_ID, {
      slug: "fresh-market",
      name: "Updated",
    });

    expect(storeRepo.update).toHaveBeenCalledWith(STORE_ID, {
      slug: "fresh-market",
      name: "Updated",
    });
    expect(updated.name).toBe("Updated");
  });

  it("rejects conflicting slug on update with 409", async () => {
    storeRepo.findBySlug.mockResolvedValue({
      ...sampleStore,
      _id: OTHER_STORE_ID,
    });

    await expect(
      service.updateStore(STORE_ID, { slug: "fresh-market" })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "A store with this slug already exists",
    });
    expect(storeRepo.update).not.toHaveBeenCalled();
  });

  it("throws 500 if update returns null", async () => {
    storeRepo.update.mockResolvedValue(null);

    const error = await service
      .updateStore(STORE_ID, { name: "Updated" })
      .catch((err) => err);

    expect(getStatusCode(error)).toBe(500);
  });

  it("blocks deleting a store when managers are assigned (409)", async () => {
    managerRepo.countByStoreId.mockResolvedValue(2);

    await expect(service.deleteStore(STORE_ID)).rejects.toMatchObject({
      statusCode: 409,
      message: "Cannot delete store while store managers are assigned",
    });
    expect(managerRepo.countByStoreId).toHaveBeenCalledWith(STORE_ID);
    expect(storeRepo.delete).not.toHaveBeenCalled();
  });

  it("deletes a store when no managers are assigned", async () => {
    const result = await service.deleteStore(STORE_ID);

    expect(managerRepo.countByStoreId).toHaveBeenCalledWith(STORE_ID);
    expect(storeRepo.delete).toHaveBeenCalledWith(STORE_ID);
    expect(result).toEqual({ message: "Store deleted successfully" });
  });

  it("throws 500 when repository delete returns false", async () => {
    storeRepo.delete.mockResolvedValue(false);

    await expect(service.deleteStore(STORE_ID)).rejects.toMatchObject({
      statusCode: 500,
      message: "Unable to delete store",
    });
  });
});

describe("Store & Store Manager Repositories", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("StoreRepository.findAll clamps pagination and escapes regex search", async () => {
    const toArray = vi.fn().mockResolvedValue([sampleStore]);
    const limit = vi.fn().mockReturnValue({ toArray });
    const skip = vi.fn().mockReturnValue({ limit });
    const sort = vi.fn().mockReturnValue({ skip });
    const find = vi.fn().mockReturnValue({ sort });
    const countDocuments = vi.fn().mockResolvedValue(1);

    vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: vi.fn().mockReturnValue({ find, countDocuments }),
    } as never);

    const repo = new StoreRepository();
    const result = await repo.findAll({
      status: "active",
      search: "a+b(c)?",
      page: 0,
      limit: 500,
    });

    expect(find).toHaveBeenCalledWith({
      status: "active",
      $or: [
        { name: { $regex: "a\\+b\\(c\\)\\?", $options: "i" } },
        { email: { $regex: "a\\+b\\(c\\)\\?", $options: "i" } },
        { phone: { $regex: "a\\+b\\(c\\)\\?", $options: "i" } },
      ],
    });
    expect(skip).toHaveBeenCalledWith(0);
    expect(limit).toHaveBeenCalledWith(100);
    expect(result.page).toBe(1);
    expect(result.limit).toBe(100);
  });

  it("StoreManagerRepository.findAll filters by role, projects safe fields, and escapes regex", async () => {
    const toArray = vi.fn().mockResolvedValue([]);
    const limit = vi.fn().mockReturnValue({ toArray });
    const skip = vi.fn().mockReturnValue({ limit });
    const sort = vi.fn().mockReturnValue({ skip });
    const find = vi.fn().mockReturnValue({ sort });
    const countDocuments = vi.fn().mockResolvedValue(0);

    vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: vi.fn().mockReturnValue({ find, countDocuments }),
    } as never);

    const repo = new StoreManagerRepository();
    await repo.findAll({
      storeId: STORE_ID,
      search: "alice.*$",
      page: 2,
      limit: 20,
    });

    const [filterArg, optionsArg] = find.mock.calls[0] as [
      Record<string, unknown>,
      { projection: Record<string, number> }
    ];

    expect(filterArg).toEqual({
      role: "store_manager",
      storeId: STORE_ID,
      $or: [
        { name: { $regex: "alice\\.\\*\\$", $options: "i" } },
        { email: { $regex: "alice\\.\\*\\$", $options: "i" } },
      ],
    });
    expect(optionsArg.projection.password).toBeUndefined();
    expect(optionsArg.projection.email).toBe(1);
    expect(skip).toHaveBeenCalledWith(20);
    expect(limit).toHaveBeenCalledWith(20);
  });

  it("StoreManagerRepository.findById rejects malformed and 12-byte strings without querying DB", async () => {
    const getDbSpy = vi.spyOn(database, "getDatabase");
    const repo = new StoreManagerRepository();

    expect(await repo.findById("not-an-id")).toBeNull();
    expect(await repo.findById("twelvebytes!")).toBeNull();
    expect(getDbSpy).not.toHaveBeenCalled();
  });

  it("StoreRepository rejects malformed and 12-byte strings without querying DB", async () => {
    const getDbSpy = vi.spyOn(database, "getDatabase");
    const repo = new StoreRepository();

    expect(await repo.findById("not-an-id")).toBeNull();
    expect(await repo.findById("twelvebytes!")).toBeNull();
    expect(await repo.update("twelvebytes!", { name: "X" })).toBeNull();
    expect(await repo.delete("twelvebytes!")).toBe(false);
    expect(getDbSpy).not.toHaveBeenCalled();
  });
});

describe("Store Validation Schemas", () => {
  it("normalizes email, enforces strict keys, and restricts logo URL protocol", () => {
    const parsed = createStoreSchema.parse({
      ...createInput,
      email: "  MARKET@Example.COM ",
      logo: "https://example.com/logo.png",
    });
    expect(parsed.email).toBe("market@example.com");

    expect(
      createStoreSchema.safeParse({ ...createInput, extra: true }).success
    ).toBe(false);
    expect(
      createStoreSchema.safeParse({
        ...createInput,
        logo: "javascript:alert(1)",
      }).success
    ).toBe(false);
    expect(updateStoreSchema.safeParse({}).success).toBe(false);
    expect(storeIdParamSchema.safeParse({ id: "twelvebytes!" }).success).toBe(
      false
    );
    expect(storeQuerySchema.safeParse({ status: "invalid" }).success).toBe(
      false
    );
    expect(storeQuerySchema.safeParse({ page: "0" }).success).toBe(false);
    expect(storeQuerySchema.safeParse({ extra: "1" }).success).toBe(false);
  });
});

describe("globalErrorHandler", () => {
  const makeRes = () => {
    const res = {
      headersSent: false,
      statusCode: 200,
      body: undefined as unknown,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(payload: unknown) {
        this.body = payload;
        return this;
      },
    };
    return res;
  };

  it("maps MongoDB 11000 duplicate slug error to 409", () => {
    const res = makeRes();
    globalErrorHandler(
      { code: 11000, keyPattern: { slug: 1 } },
      {} as Request,
      res as unknown as Response,
      vi.fn() as NextFunction
    );

    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual({
      success: false,
      message: "A store with this slug already exists.",
    });
  });

  it("maps generic MongoDB 11000 error to 409", () => {
    const res = makeRes();
    globalErrorHandler(
      { code: 11000, keyPattern: { email: 1 } },
      {} as Request,
      res as unknown as Response,
      vi.fn() as NextFunction
    );

    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual({
      success: false,
      message: "A record with this unique value already exists.",
    });
  });

  it("masks unexpected 500 error messages", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = makeRes();
    globalErrorHandler(
      new Error("sensitive internal detail"),
      {} as Request,
      res as unknown as Response,
      vi.fn() as NextFunction
    );

    expect(res.statusCode).toBe(500);
    expect((res.body as { message: string }).message).toBe(
      "Internal server error"
    );
    errSpy.mockRestore();
  });
});
