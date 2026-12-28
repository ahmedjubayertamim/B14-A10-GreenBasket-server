import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";

import { createApp } from "../src/app.js";
import type { createAuth } from "../src/config/auth.js";
import * as database from "../src/config/database.js";
import { StoreRepository, storeRepository } from "../src/modules/stores/store.repository.js";
import { StoreService } from "../src/modules/stores/store.service.js";
import type { PublicStore, Store } from "../src/modules/stores/store.types.js";
import { publicStoreQuerySchema } from "../src/modules/stores/store.validation.js";
import type { StoreManagerRepository } from "../src/modules/store-managers/store-manager.repository.js";

type AuthInstance = ReturnType<typeof createAuth>;

const STORE_ID = "507f1f77bcf86cd799439011";
const INACTIVE_STORE_ID = "507f1f77bcf86cd799439012";
const SUSPENDED_STORE_ID = "507f1f77bcf86cd799439013";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const publicStoreSample: PublicStore = {
  _id: STORE_ID,
  name: "Fresh Market",
  slug: "fresh-market",
  description: "Neighborhood grocery store",
  address: {
    street: "1 Main St",
    city: "Dhaka",
    district: "Dhaka",
    country: "Bangladesh",
  },
  logo: "https://example.com/logo.png",
  status: "active",
  createdAt: NOW,
  updatedAt: NOW,
};

const fullStoreSample: Store = {
  ...publicStoreSample,
  email: "secret-owner@example.com",
  phone: "+8801700000000",
};

const createMockAuth = () => {
  const getSession = vi.fn().mockResolvedValue(null);
  const auth = {
    handler: vi.fn(),
    options: {},
    api: { getSession },
  } as unknown as AuthInstance;
  return { auth, getSession };
};

describe("publicStoreQuerySchema", () => {
  it("accepts valid search, page, and limit and applies defaults", () => {
    expect(publicStoreQuerySchema.parse({})).toEqual({ page: 1, limit: 10 });
    expect(
      publicStoreQuerySchema.parse({ search: "  fresh  ", page: "2", limit: "25" })
    ).toEqual({ search: "fresh", page: 2, limit: 25 });
  });

  it("accepts empty and whitespace-only search as an optional trimmed value", () => {
    expect(publicStoreQuerySchema.parse({ search: "" })).toEqual({
      search: "",
      page: 1,
      limit: 10,
    });
    expect(publicStoreQuerySchema.parse({ search: "   " })).toEqual({
      search: "",
      page: 1,
      limit: 10,
    });
  });

  it("rejects status tampering, unknown keys, and invalid pagination bounds", () => {
    expect(publicStoreQuerySchema.safeParse({ status: "inactive" }).success).toBe(
      false
    );
    expect(publicStoreQuerySchema.safeParse({ status: "active" }).success).toBe(
      false
    );
    expect(publicStoreQuerySchema.safeParse({ extra: "1" }).success).toBe(false);
    expect(publicStoreQuerySchema.safeParse({ page: "0" }).success).toBe(false);
    expect(publicStoreQuerySchema.safeParse({ limit: "101" }).success).toBe(false);
    expect(
      publicStoreQuerySchema.safeParse({ search: "a".repeat(101) }).success
    ).toBe(false);
  });
});

describe("StoreRepository public queries", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("findAllPublic enforces status=active, projects out email/phone, and escapes search regex", async () => {
    const toArray = vi.fn().mockResolvedValue([publicStoreSample]);
    const limit = vi.fn().mockReturnValue({ toArray });
    const skip = vi.fn().mockReturnValue({ limit });
    const sort = vi.fn().mockReturnValue({ skip });
    const find = vi.fn().mockReturnValue({ sort });
    const countDocuments = vi.fn().mockResolvedValue(1);

    vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: vi.fn().mockReturnValue({ find, countDocuments }),
    } as never);

    const repo = new StoreRepository();
    const result = await repo.findAllPublic({
      search: "  d+h(a)?  ",
      page: 0,
      limit: 500,
    });

    const [filterArg, optionsArg] = find.mock.calls[0] as [
      Record<string, unknown>,
      { projection: Record<string, number> },
    ];

    expect(filterArg).toEqual({
      status: "active",
      $or: [
        { name: { $regex: "d\\+h\\(a\\)\\?", $options: "i" } },
        { slug: { $regex: "d\\+h\\(a\\)\\?", $options: "i" } },
        { "address.city": { $regex: "d\\+h\\(a\\)\\?", $options: "i" } },
      ],
    });
    // Search must never query email or phone.
    expect(JSON.stringify(filterArg)).not.toContain("email");
    expect(JSON.stringify(filterArg)).not.toContain("phone");

    expect(optionsArg.projection.email).toBeUndefined();
    expect(optionsArg.projection.phone).toBeUndefined();
    expect(optionsArg.projection._id).toBe(1);
    expect(optionsArg.projection.name).toBe(1);
    expect(optionsArg.projection.slug).toBe(1);
    expect(optionsArg.projection.address).toBe(1);
    expect(optionsArg.projection.status).toBe(1);

    expect(countDocuments).toHaveBeenCalledWith(filterArg);
    expect(skip).toHaveBeenCalledWith(0);
    expect(limit).toHaveBeenCalledWith(100);
    expect(result).toEqual({
      stores: [publicStoreSample],
      total: 1,
      page: 1,
      limit: 100,
    });
  });

  it("findAllPublic does not add a search filter for an empty search string (schema-normalized whitespace case)", async () => {
    const toArray = vi.fn().mockResolvedValue([publicStoreSample]);
    const limit = vi.fn().mockReturnValue({ toArray });
    const skip = vi.fn().mockReturnValue({ limit });
    const sort = vi.fn().mockReturnValue({ skip });
    const find = vi.fn().mockReturnValue({ sort });
    const countDocuments = vi.fn().mockResolvedValue(1);

    vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: vi.fn().mockReturnValue({ find, countDocuments }),
    } as never);

    const repo = new StoreRepository();
    // publicStoreQuerySchema trims whitespace-only input to "", so the repository
    // receives an empty string in the real request path.
    await repo.findAllPublic({ search: "" });

    const filterArg = find.mock.calls[0]?.[0] as Record<string, unknown>;

    expect(filterArg).toEqual({ status: "active" });
    expect(filterArg.$or).toBeUndefined();
  });

  it("findPublicById guards invalid ObjectIds and queries only active stores without email/phone", async () => {
    const findOne = vi.fn().mockResolvedValue(publicStoreSample);
    const getDbSpy = vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: vi.fn().mockReturnValue({ findOne }),
    } as never);

    const repo = new StoreRepository();
    expect(await repo.findPublicById("invalid-id")).toBeNull();
    expect(await repo.findPublicById("twelvebytes!")).toBeNull();
    expect(getDbSpy).not.toHaveBeenCalled();

    const store = await repo.findPublicById(STORE_ID);
    expect(store).toEqual(publicStoreSample);
    expect(findOne).toHaveBeenCalledWith(
      { _id: STORE_ID, status: "active" },
      {
        projection: expect.objectContaining({
          _id: 1,
          name: 1,
          slug: 1,
          description: 1,
          address: 1,
          logo: 1,
          status: 1,
          createdAt: 1,
          updatedAt: 1,
        }),
      }
    );
    const projection = findOne.mock.calls[0]?.[1]?.projection as Record<
      string,
      number
    >;
    expect(projection.email).toBeUndefined();
    expect(projection.phone).toBeUndefined();
  });
});

describe("StoreService public methods", () => {
  const makeService = (overrides?: {
    findAllPublic?: ReturnType<typeof vi.fn>;
    findPublicById?: ReturnType<typeof vi.fn>;
  }) => {
    const storeRepo = {
      create: vi.fn(),
      findById: vi.fn(),
      findBySlug: vi.fn(),
      findAll: vi.fn(),
      findAllPublic:
        overrides?.findAllPublic ??
        vi.fn().mockResolvedValue({
          stores: [publicStoreSample],
          total: 1,
          page: 1,
          limit: 10,
        }),
      findPublicById:
        overrides?.findPublicById ?? vi.fn().mockResolvedValue(publicStoreSample),
      update: vi.fn(),
      delete: vi.fn(),
    };
    const managerRepo = { countByStoreId: vi.fn().mockResolvedValue(0) };
    return {
      storeRepo,
      service: new StoreService(
        storeRepo as unknown as StoreRepository,
        managerRepo as unknown as StoreManagerRepository
      ),
    };
  };

  it("getPublicStores delegates to findAllPublic", async () => {
    const { storeRepo, service } = makeService();
    const res = await service.getPublicStores({
      search: "fresh",
      page: 2,
      limit: 5,
    });
    expect(storeRepo.findAllPublic).toHaveBeenCalledWith({
      search: "fresh",
      page: 2,
      limit: 5,
    });
    expect(res.total).toBe(1);
  });

  it("getPublicStoreById returns active store, throws 400 on invalid id, and 404 when missing/inactive", async () => {
    const findPublicById = vi.fn().mockResolvedValue(publicStoreSample);
    const { service } = makeService({ findPublicById });

    expect(await service.getPublicStoreById(STORE_ID)).toEqual(publicStoreSample);

    await expect(service.getPublicStoreById("bad-id")).rejects.toMatchObject({
      statusCode: 400,
    });

    findPublicById.mockResolvedValueOnce(null);
    await expect(
      service.getPublicStoreById(INACTIVE_STORE_ID)
    ).rejects.toMatchObject({
      statusCode: 404,
      message: "Store not found",
    });
  });
});

describe("Public store routes (/api/stores/public)", () => {
  let mock: ReturnType<typeof createMockAuth>;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    mock = createMockAuth();
    app = createApp(mock.auth);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("GET /api/stores/public lists active stores publicly without email or phone and takes precedence over /:id", async () => {
    const findAllPublicSpy = vi
      .spyOn(storeRepository, "findAllPublic")
      .mockResolvedValue({
        stores: [publicStoreSample],
        total: 1,
        page: 1,
        limit: 10,
      });
    const findByIdSpy = vi.spyOn(storeRepository, "findById");

    const res = await request(app).get(
      "/api/stores/public?search=fresh&page=1&limit=10"
    );

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]._id).toBe(STORE_ID);
    expect(res.body.data[0]).not.toHaveProperty("email");
    expect(res.body.data[0]).not.toHaveProperty("phone");
    for (const store of res.body.data) {
      expect(store.status).toBe("active");
    }
    expect(res.body.pagination).toEqual({
      total: 1,
      page: 1,
      limit: 10,
      totalPages: 1,
    });
    expect(findAllPublicSpy).toHaveBeenCalledWith({
      search: "fresh",
      page: 1,
      limit: 10,
    });
    expect(findByIdSpy).not.toHaveBeenCalled();
  });

  it("GET /api/stores/public accepts empty and whitespace-only search", async () => {
    const findAllPublicSpy = vi
      .spyOn(storeRepository, "findAllPublic")
      .mockResolvedValue({
        stores: [publicStoreSample],
        total: 1,
        page: 1,
        limit: 10,
      });

    const emptyRes = await request(app).get("/api/stores/public?search=");
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body.success).toBe(true);

    const whitespaceRes = await request(app).get(
      "/api/stores/public?search=%20%20%20"
    );
    expect(whitespaceRes.status).toBe(200);
    expect(whitespaceRes.body.success).toBe(true);

    expect(findAllPublicSpy).toHaveBeenNthCalledWith(1, {
      search: "",
      page: 1,
      limit: 10,
    });
    expect(findAllPublicSpy).toHaveBeenNthCalledWith(2, {
      search: "",
      page: 1,
      limit: 10,
    });
  });

  it("GET /api/stores/public/:id returns active store details without email or phone", async () => {
    vi.spyOn(storeRepository, "findPublicById").mockResolvedValue(
      publicStoreSample
    );

    const res = await request(app).get(`/api/stores/public/${STORE_ID}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data._id).toBe(STORE_ID);
    expect(res.body.data.status).toBe("active");
    expect(res.body.data).not.toHaveProperty("email");
    expect(res.body.data).not.toHaveProperty("phone");
  });

  it("GET /api/stores/public/:id returns 404 for inactive/missing store and 400 for invalid ID", async () => {
    vi.spyOn(storeRepository, "findPublicById").mockResolvedValue(null);

    const missing = await request(app).get(
      `/api/stores/public/${INACTIVE_STORE_ID}`
    );
    expect(missing.status).toBe(404);
    expect(missing.body.success).toBe(false);

    const invalid = await request(app).get("/api/stores/public/not-an-id");
    expect(invalid.status).toBe(400);
    expect(invalid.body.success).toBe(false);
  });

  it("GET /api/stores/public/:id returns 404 for a suspended store", async () => {
    const findPublicById = vi
      .spyOn(storeRepository, "findPublicById")
      .mockResolvedValue(null);

    const res = await request(app).get(`/api/stores/public/${SUSPENDED_STORE_ID}`);

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toBe("Store not found");
    expect(findPublicById).toHaveBeenCalledWith(SUSPENDED_STORE_ID);
  });

  it("GET /api/stores/public rejects status tampering and invalid pagination with 400", async () => {
    const spy = vi.spyOn(storeRepository, "findAllPublic");

    const statusRes = await request(app).get(
      "/api/stores/public?status=inactive"
    );
    expect(statusRes.status).toBe(400);

    const limitRes = await request(app).get("/api/stores/public?limit=101");
    expect(limitRes.status).toBe(400);

    expect(spy).not.toHaveBeenCalled();
  });

  it("keeps admin GET /api/stores and GET /api/stores/:id protected (401/403)", async () => {
    expect((await request(app).get("/api/stores")).status).toBe(401);
    expect((await request(app).get(`/api/stores/${STORE_ID}`)).status).toBe(401);

    mock.getSession.mockResolvedValue({
      user: { id: "cust-1", role: "customer", storeId: null },
      session: { id: "sess-1" },
    });
    expect((await request(app).get("/api/stores")).status).toBe(403);
    expect((await request(app).get(`/api/stores/${STORE_ID}`)).status).toBe(403);

    // Admin still gets full store records on protected endpoints.
    mock.getSession.mockResolvedValue({
      user: { id: "admin-1", role: "admin", storeId: null },
      session: { id: "sess-2" },
    });
    vi.spyOn(storeRepository, "findById").mockResolvedValue(fullStoreSample);
    const adminRes = await request(app).get(`/api/stores/${STORE_ID}`);
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.data.email).toBe(fullStoreSample.email);
    expect(adminRes.body.data.phone).toBe(fullStoreSample.phone);
  });
});
