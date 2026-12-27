import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";

import { createApp } from "../src/app.js";
import type { createAuth } from "../src/config/auth.js";
import { categoryRepository } from "../src/modules/categories/category.repository.js";
import { categoryGuardRepository } from "../src/modules/categories/category-guard.repository.js";
import { categoryService } from "../src/modules/categories/category.service.js";
import { productRepository } from "../src/modules/products/product.repository.js";

type AuthInstance = ReturnType<typeof createAuth>;

const ADMIN_ID = "507f1f77bcf86cd799439099";
const MANAGER_ID = "507f1f77bcf86cd799439012";
const CUSTOMER_ID = "507f1f77bcf86cd799439098";
const CATEGORY_ID = "507f1f77bcf86cd799439011";
const PRODUCT_ID = "507f1f77bcf86cd799439013";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const makeSession = (id: string, role: string) => ({
  user: { id, role, storeId: null },
  session: { id: `session-${id}` },
});

const createMockAuth = () => {
  const getSession = vi.fn().mockResolvedValue(null);
  const auth = {
    handler: vi.fn(),
    options: {},
    api: { getSession },
  } as unknown as AuthInstance;
  return { auth, getSession };
};

const activeCategory = {
  _id: CATEGORY_ID,
  name: "Fresh Produce",
  slug: "fresh-produce",
  description: "Fruits and vegetables",
  status: "active" as const,
  createdAt: NOW,
  updatedAt: NOW,
};

const inactiveCategory = { ...activeCategory, status: "inactive" as const };

/** JSON-serialized fixtures (HTTP responses encode Date as ISO strings). */
const publicCategoryJSON = JSON.parse(JSON.stringify(activeCategory));
const inactiveCategoryJSON = JSON.parse(JSON.stringify(inactiveCategory));

const sampleProduct = {
  _id: PRODUCT_ID,
  name: "Fresh Apples",
  slug: "fresh-apples",
  sku: "APP-001",
  categoryId: CATEGORY_ID,
  unit: "kg",
  images: [],
  tags: [],
  status: "active" as const,
  createdAt: NOW,
  updatedAt: NOW,
};

const createCategoryBody = {
  name: "Fresh Produce",
  slug: "fresh-produce",
};

describe("Category public routes (/api/categories)", () => {
  let mock: ReturnType<typeof createMockAuth>;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    mock = createMockAuth();
    app = createApp(mock.auth);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lists active categories without auth", async () => {
    const findAll = vi
      .spyOn(categoryRepository, "findAll")
      .mockResolvedValue({
        categories: [activeCategory],
        total: 1,
        page: 1,
        limit: 10,
      });

    const res = await request(app).get("/api/categories?page=1&limit=10");

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toEqual([publicCategoryJSON]);
    expect(res.body.pagination).toEqual({
      total: 1,
      page: 1,
      limit: 10,
      totalPages: 1,
    });
    expect(findAll).toHaveBeenCalledWith({
      status: "active",
      page: 1,
      limit: 10,
    });
  });

  it("never returns inactive categories in public listing (even if status=inactive is requested)", async () => {
    const findAll = vi
      .spyOn(categoryRepository, "findAll")
      .mockImplementation(async (query) => ({
        categories: query.status === "active" ? [activeCategory] : [],
        total: query.status === "active" ? 1 : 0,
        page: 1,
        limit: 10,
      }));

    const res = await request(app).get("/api/categories?status=inactive");

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([publicCategoryJSON]);
    expect(findAll).toHaveBeenCalledWith(
      expect.objectContaining({ status: "active" })
    );
  });

  it("gets an active category by id without auth", async () => {
    vi.spyOn(categoryRepository, "findById").mockResolvedValue(activeCategory);

    const res = await request(app).get(`/api/categories/${CATEGORY_ID}`);

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe("active");
  });

  it("returns 404 for inactive or missing category on public get", async () => {
    vi.spyOn(categoryRepository, "findById").mockResolvedValue(inactiveCategory);
    const inactive = await request(app).get(`/api/categories/${CATEGORY_ID}`);
    expect(inactive.status).toBe(404);
    expect(inactive.body.success).toBe(false);

    vi.spyOn(categoryRepository, "findById").mockResolvedValue(null);
    const missing = await request(app).get(`/api/categories/${CATEGORY_ID}`);
    expect(missing.status).toBe(404);
  });

  it("rejects invalid public id and query parameters with 400", async () => {
    expect((await request(app).get("/api/categories/bad-id")).status).toBe(400);
    expect((await request(app).get("/api/categories?page=0")).status).toBe(400);
    expect((await request(app).get("/api/categories?limit=101")).status).toBe(400);
    expect(
      (await request(app).get("/api/categories?unknown=value")).status
    ).toBe(400);
  });
});

describe("Category admin routes", () => {
  let mock: ReturnType<typeof createMockAuth>;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    mock = createMockAuth();
    app = createApp(mock.auth);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("requires auth for all admin category endpoints", async () => {
    const responses = await Promise.all([
      request(app).get("/api/admin/categories"),
      request(app).get(`/api/admin/categories/${CATEGORY_ID}`),
      request(app).post("/api/categories").send(createCategoryBody),
      request(app).patch(`/api/categories/${CATEGORY_ID}`).send({ name: "New" }),
      request(app).delete(`/api/categories/${CATEGORY_ID}`),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(401);
    }
  });

  it("blocks non-admin roles from all admin category endpoints", async () => {
    for (const role of ["store_manager", "customer"]) {
      mock.getSession.mockResolvedValue(makeSession("u1", role));

      const responses = await Promise.all([
        request(app).get("/api/admin/categories"),
        request(app).get(`/api/admin/categories/${CATEGORY_ID}`),
        request(app).post("/api/categories").send(createCategoryBody),
        request(app).patch(`/api/categories/${CATEGORY_ID}`).send({ name: "New" }),
        request(app).delete(`/api/categories/${CATEGORY_ID}`),
      ]);

      for (const res of responses) {
        expect(res.status).toBe(403);
      }
    }
  });

  it("allows admin to list (including inactive) and get categories", async () => {
    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    vi.spyOn(categoryRepository, "findAll").mockResolvedValue({
      categories: [activeCategory, inactiveCategory],
      total: 2,
      page: 1,
      limit: 10,
    });
    vi.spyOn(categoryRepository, "findById").mockResolvedValue(inactiveCategory);

    const list = await request(app).get("/api/admin/categories?status=inactive");
    expect(list.status).toBe(200);
    expect(list.body.data).toEqual([publicCategoryJSON, inactiveCategoryJSON]);
    expect(list.body.pagination.total).toBe(2);

    const get = await request(app).get(`/api/admin/categories/${CATEGORY_ID}`);
    expect(get.status).toBe(200);
    expect(get.body.data.status).toBe("inactive");
  });

  it("creates a category for admin and validates body", async () => {
    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    vi.spyOn(categoryRepository, "findBySlug").mockResolvedValue(null);
    vi.spyOn(categoryRepository, "create").mockResolvedValue(activeCategory);
    vi.spyOn(categoryGuardRepository, "ensureActiveGuard").mockResolvedValue({
      _id: CATEGORY_ID,
      refCount: 0,
      state: "active",
      updatedAt: NOW,
    });

    const created = await request(app)
      .post("/api/categories")
      .send(createCategoryBody);
    expect(created.status).toBe(201);
    expect(created.body.data).toEqual(publicCategoryJSON);

    const invalid = await request(app)
      .post("/api/categories")
      .send({ name: "A", slug: "BAD SLUG", parentId: CATEGORY_ID });
    expect(invalid.status).toBe(400);
    expect(invalid.body.message).toBe("Validation failed");
  });

  it("maps duplicate category slug (service error and Mongo 11000) to 409", async () => {
    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    vi.spyOn(categoryService, "createCategory").mockRejectedValueOnce(
      Object.assign(new Error("A category with this slug already exists"), {
        statusCode: 409,
      })
    );
    const first = await request(app)
      .post("/api/categories")
      .send(createCategoryBody);
    expect(first.status).toBe(409);

    vi.spyOn(categoryService, "createCategory").mockRejectedValueOnce({
      code: 11000,
      keyPattern: { slug: 1 },
    });
    const second = await request(app)
      .post("/api/categories")
      .send(createCategoryBody);
    expect(second.status).toBe(409);
    expect(second.body.message).toBe("A category with this slug already exists.");
  });

  it("updates a category (status, name, slug) with validation", async () => {
    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    vi.spyOn(categoryRepository, "findById").mockResolvedValue(activeCategory);
    vi.spyOn(categoryRepository, "findBySlug").mockResolvedValue(null);
    const update = vi
      .spyOn(categoryRepository, "update")
      .mockResolvedValue(inactiveCategory);

    const patch = await request(app)
      .patch(`/api/categories/${CATEGORY_ID}`)
      .send({ status: "inactive" });
    expect(patch.status).toBe(200);
    expect(patch.body.data.status).toBe("inactive");
    expect(update).toHaveBeenCalledWith(CATEGORY_ID, { status: "inactive" });

    expect(
      (await request(app).patch(`/api/categories/${CATEGORY_ID}`).send({})).status
    ).toBe(400);
    expect(
      (await request(app).patch("/api/categories/bad-id").send({ name: "X" }))
        .status
    ).toBe(400);
    expect(
      (await request(app).patch(`/api/categories/${CATEGORY_ID}`).send({ _id: CATEGORY_ID }))
        .status
    ).toBe(400);
  });

  it("blocks deletion when products reference the category (409), allows otherwise", async () => {
    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    vi.spyOn(categoryRepository, "findById").mockResolvedValue(inactiveCategory);
    vi.spyOn(categoryGuardRepository, "beginDelete").mockResolvedValue({
      _id: CATEGORY_ID,
      refCount: 0,
      state: "deleting",
      updatedAt: NOW,
    });
    vi.spyOn(categoryGuardRepository, "abortDelete").mockResolvedValue({
      _id: CATEGORY_ID,
      refCount: 0,
      state: "active",
      updatedAt: NOW,
    });
    vi.spyOn(categoryGuardRepository, "completeDelete").mockResolvedValue({
      _id: CATEGORY_ID,
      refCount: 0,
      state: "deleted",
      updatedAt: NOW,
    });
    const countByCategoryId = vi
      .spyOn(productRepository, "countByCategoryId")
      .mockResolvedValue(2);
    const deleteSpy = vi
      .spyOn(categoryRepository, "delete")
      .mockResolvedValue(true);

    const blocked = await request(app).delete(`/api/categories/${CATEGORY_ID}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toBe(
      "Cannot delete this category because products are assigned to it. Reassign or delete those products first."
    );
    expect(deleteSpy).not.toHaveBeenCalled();

    countByCategoryId.mockResolvedValue(0);
    const allowed = await request(app).delete(`/api/categories/${CATEGORY_ID}`);
    expect(allowed.status).toBe(200);
    expect(allowed.body.message).toBe("Category deleted successfully");
    expect(deleteSpy).toHaveBeenCalledWith(CATEGORY_ID);
  });

  it("returns 404 for unknown category paths", async () => {
    expect((await request(app).get("/api/does-not-exist")).status).toBe(404);
  });
});

describe("Product integration with categories (real CategoryService + ProductService)", () => {
  let mock: ReturnType<typeof createMockAuth>;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    mock = createMockAuth();
    app = createApp(mock.auth);
    vi.spyOn(categoryRepository, "findById").mockResolvedValue(activeCategory);
    vi.spyOn(categoryGuardRepository, "acquire").mockResolvedValue({
      _id: CATEGORY_ID,
      refCount: 1,
      state: "active",
      updatedAt: NOW,
    });
    vi.spyOn(categoryGuardRepository, "release").mockResolvedValue({
      _id: CATEGORY_ID,
      refCount: 0,
      state: "active",
      updatedAt: NOW,
    });
    vi.spyOn(categoryRepository, "findAll").mockResolvedValue({
      categories: [activeCategory],
      total: 1,
      page: 1,
      limit: 10,
    });
    vi.spyOn(productRepository, "findBySlug").mockResolvedValue(null);
    vi.spyOn(productRepository, "findBySku").mockResolvedValue(null);
    vi.spyOn(productRepository, "findById").mockResolvedValue(sampleProduct);
    vi.spyOn(productRepository, "create").mockResolvedValue(sampleProduct);
    vi.spyOn(productRepository, "update").mockResolvedValue(sampleProduct);
    vi.spyOn(productRepository, "countByCategoryId").mockResolvedValue(1);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("creates product when category is active", async () => {
    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    const create = await request(app).post("/api/products").send({
      name: "Fresh Apples",
      slug: "fresh-apples",
      sku: "APP-001",
      categoryId: CATEGORY_ID,
      unit: "kg",
    });

    expect(create.status).toBe(201);
    expect(categoryRepository.findById).toHaveBeenCalledWith(CATEGORY_ID);
  });

  it("rejects product creation with an inactive category", async () => {
    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    vi.spyOn(categoryRepository, "findById").mockResolvedValue(inactiveCategory);

    const create = await request(app).post("/api/products").send({
      name: "Fresh Apples",
      slug: "fresh-apples",
      sku: "APP-001",
      categoryId: CATEGORY_ID,
      unit: "kg",
    });

    expect(create.status).toBe(400);
    expect(create.body.message).toContain("Only active categories");
    expect(productRepository.create).not.toHaveBeenCalled();
  });

  it("allows unrelated product updates when existing category is inactive", async () => {
    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    vi.spyOn(categoryRepository, "findById").mockResolvedValue(inactiveCategory);

    const patch = await request(app)
      .patch(`/api/products/${PRODUCT_ID}`)
      .send({ name: "Renamed Apples" });

    expect(patch.status).toBe(200);
    expect(categoryRepository.findById).not.toHaveBeenCalled();
    expect(productRepository.update).toHaveBeenCalledWith(PRODUCT_ID, {
      name: "Renamed Apples",
    });
  });

  it("rejects changing categoryId to an inactive category", async () => {
    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    vi.spyOn(categoryRepository, "findById").mockResolvedValue(inactiveCategory);

    const patch = await request(app)
      .patch(`/api/products/${PRODUCT_ID}`)
      .send({ categoryId: CATEGORY_ID });

    expect(patch.status).toBe(400);
    expect(patch.body.message).toContain("Only active categories");
    expect(productRepository.update).not.toHaveBeenCalled();
  });

  it("keeps admin category service decoupled from public category service", async () => {
    mock.getSession.mockResolvedValue(makeSession(MANAGER_ID, "store_manager"));
    expect((await request(app).get("/api/admin/categories")).status).toBe(403);
    expect((await request(app).get("/api/categories")).status).toBe(200);
  });
});
