import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";

import { createApp } from "../src/app.js";
import type { createAuth } from "../src/config/auth.js";
import { categoryRepository } from "../src/modules/categories/category.repository.js";
import { categoryGuardRepository } from "../src/modules/categories/category-guard.repository.js";
import { productService } from "../src/modules/products/product.service.js";
import { productRepository } from "../src/modules/products/product.repository.js";
import { storeProductRepository } from "../src/modules/products/store-product.repository.js";
import { storeRepository } from "../src/modules/stores/store.repository.js";

type AuthInstance = ReturnType<typeof createAuth>;

const ADMIN_ID = "507f1f77bcf86cd799439099";
const MANAGER_ID = "507f1f77bcf86cd799439012";
const CUSTOMER_ID = "507f1f77bcf86cd799439098";
const STORE_ID = "507f1f77bcf86cd799439014";
const STORE_ID_2 = "507f1f77bcf86cd799439015";
const PRODUCT_ID = "507f1f77bcf86cd799439011";
const PRODUCT_ID_2 = "507f1f77bcf86cd799439017";
const CATEGORY_ID = "507f1f77bcf86cd799439013";
const ASSIGNMENT_ID = "507f1f77bcf86cd799439016";
const OTHER_ASSIGNMENT_ID = "507f1f77bcf86cd799439018";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const makeSession = (id: string, role: string, storeId?: string) => ({
  user: { id, role, storeId: storeId ?? null },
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

const activeStore = {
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
  status: "active" as const,
  createdAt: NOW,
  updatedAt: NOW,
};

const otherStore = {
  ...activeStore,
  _id: STORE_ID_2,
  name: "Other Market",
  slug: "other-market",
};

const inactiveStore = { ...activeStore, status: "inactive" as const };
const suspendedStore = { ...activeStore, status: "suspended" as const };

const sampleProduct = {
  _id: PRODUCT_ID,
  name: "Fresh Apples",
  slug: "fresh-apples",
  sku: "APP-001",
  description: "Crisp apples",
  brand: "GreenBasket Farms",
  categoryId: CATEGORY_ID,
  unit: "kg",
  images: [],
  tags: ["fruit"],
  status: "active",
  createdAt: NOW,
  updatedAt: NOW,
};

const inactiveProduct = { ...sampleProduct, status: "inactive" as const };
const archivedProduct = { ...sampleProduct, status: "archived" as const };

/** Management-facing record: includes costPrice and inventory fields. */
const sampleAssignment = {
  _id: ASSIGNMENT_ID,
  storeId: STORE_ID,
  productId: PRODUCT_ID,
  sellingPrice: "120.50",
  costPrice: "90.00",
  stockQuantity: "10.000",
  lowStockThreshold: "2.000",
  availability: "available",
  isFeatured: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const otherStoreAssignment = {
  ...sampleAssignment,
  _id: OTHER_ASSIGNMENT_ID,
  storeId: STORE_ID_2,
  productId: PRODUCT_ID_2,
};

/** Customer-safe record (Phase 11.3.1 + Option A enriched response shape). */
const publicAssignment = {
  _id: ASSIGNMENT_ID,
  storeId: STORE_ID,
  productId: PRODUCT_ID,
  sellingPrice: "120.50",
  availability: "available",
  inStock: true,
  isFeatured: true,
  product: {
    _id: PRODUCT_ID,
    name: "Fresh Apples",
    slug: "fresh-apples",
    description: "Crisp apples",
    brand: "GreenBasket Farms",
    unit: "kg",
    images: [],
    categoryId: CATEGORY_ID,
  },
  category: {
    _id: CATEGORY_ID,
    name: "Fruit",
    slug: "fruit",
  },
  createdAt: NOW,
  updatedAt: NOW,
};

const createProductBody = {
  name: "Fresh Apples",
  slug: "fresh-apples",
  sku: "APP-001",
  categoryId: CATEGORY_ID,
  unit: "kg",
};

const createAssignmentBody = (storeId: string = STORE_ID) => ({
  storeId,
  productId: PRODUCT_ID,
  sellingPrice: "120.50",
  costPrice: "90.00",
  stockQuantity: "10.000",
  lowStockThreshold: "2.000",
});

const assertPublicAssignment = (item: any) => {
  expect(item).not.toHaveProperty("costPrice");
  expect(item).not.toHaveProperty("stockQuantity");
  expect(item).not.toHaveProperty("lowStockThreshold");
  expect(item.sellingPrice).toBe("120.50");
  expect(item.availability).toBe("available");
  expect(typeof item.inStock).toBe("boolean");
  expect(item.isFeatured).toBe(true);
  expect(item.product).toBeDefined();
  expect(item.product).not.toHaveProperty("sku");
  expect(item.product).not.toHaveProperty("status");
  expect(item.category).toEqual({
    _id: CATEGORY_ID,
    name: "Fruit",
    slug: "fruit",
  });
};

/**
 * Spies on singleton repositories used by `productService` so route-level
 * tests exercise the real controller -> service -> repository boundary.
 */
const setupRealServiceMocks = () => {
  const categoryFindById = vi
    .spyOn(categoryRepository, "findById")
    .mockResolvedValue({
      _id: CATEGORY_ID,
      name: "Fruit",
      slug: "fruit",
      status: "active",
    } as any);

  return {
    categoryFindById,
    guardAcquire: vi
      .spyOn(categoryGuardRepository, "acquire")
      .mockResolvedValue({
        _id: CATEGORY_ID,
        refCount: 1,
        state: "active",
        updatedAt: NOW,
      }),
    guardRelease: vi
      .spyOn(categoryGuardRepository, "release")
      .mockResolvedValue({
        _id: CATEGORY_ID,
        refCount: 0,
        state: "active",
        updatedAt: NOW,
      }),
    storeFindById: vi
      .spyOn(storeRepository, "findById")
      .mockResolvedValue(activeStore as any),
    productFindById: vi
      .spyOn(productRepository, "findById")
      .mockResolvedValue(sampleProduct as any),
    productFindBySlug: vi
      .spyOn(productRepository, "findBySlug")
      .mockResolvedValue(null),
    productFindBySku: vi
      .spyOn(productRepository, "findBySku")
      .mockResolvedValue(null),
    productFindAll: vi.spyOn(productRepository, "findAll").mockResolvedValue({
      products: [sampleProduct],
      total: 1,
      page: 1,
      limit: 10,
    } as any),
    productCreate: vi
      .spyOn(productRepository, "create")
      .mockResolvedValue(sampleProduct as any),
    productUpdate: vi
      .spyOn(productRepository, "update")
      .mockResolvedValue({ ...sampleProduct, name: "Updated" } as any),
    productArchive: vi.spyOn(productRepository, "archive").mockResolvedValue({
      ...sampleProduct,
      status: "archived",
    } as any),
    productDelete: vi.spyOn(productRepository, "delete").mockResolvedValue(true),
    spFindById: vi
      .spyOn(storeProductRepository, "findById")
      .mockResolvedValue(sampleAssignment as any),
    spFindByStoreAndProduct: vi
      .spyOn(storeProductRepository, "findByStoreAndProduct")
      .mockResolvedValue(sampleAssignment as any),
    spFindAll: vi
      .spyOn(storeProductRepository, "findAll")
      .mockResolvedValue({
        storeProducts: [sampleAssignment],
        total: 1,
        page: 1,
        limit: 10,
      } as any),
    spFindCustomerCatalogue: vi
      .spyOn(storeProductRepository, "findCustomerCatalogue")
      .mockResolvedValue({
        storeProducts: [publicAssignment],
        total: 1,
        page: 1,
        limit: 10,
      } as any),
    spExistsByStoreAndProduct: vi
      .spyOn(storeProductRepository, "existsByStoreAndProduct")
      .mockResolvedValue(false),
    spCreate: vi
      .spyOn(storeProductRepository, "create")
      .mockResolvedValue(sampleAssignment as any),
    spUpdate: vi
      .spyOn(storeProductRepository, "update")
      .mockResolvedValue({ ...sampleAssignment, isFeatured: true } as any),
    spUpdatePricing: vi
      .spyOn(storeProductRepository, "updatePricing")
      .mockResolvedValue({ ...sampleAssignment, sellingPrice: "130.00" } as any),
    spUpdateInventory: vi
      .spyOn(storeProductRepository, "updateInventory")
      .mockResolvedValue({ ...sampleAssignment, stockQuantity: "20.000" } as any),
    spUpdateAvailability: vi
      .spyOn(storeProductRepository, "updateAvailability")
      .mockResolvedValue({
        ...sampleAssignment,
        availability: "out_of_stock",
      } as any),
    spUpdateFeatured: vi
      .spyOn(storeProductRepository, "updateFeatured")
      .mockResolvedValue({ ...sampleAssignment, isFeatured: true } as any),
    spDelete: vi.spyOn(storeProductRepository, "delete").mockResolvedValue(true),
    spCountByProductId: vi
      .spyOn(storeProductRepository, "countByProductId")
      .mockResolvedValue(0),
  };
};

describe("Product routes (/api/products)", () => {
  let mock: ReturnType<typeof createMockAuth>;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    mock = createMockAuth();
    app = createApp(mock.auth);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("rejects unauthenticated product create", async () => {
    const res = await request(app).post("/api/products").send({});
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it("rejects non-admin product create (store manager)", async () => {
    mock.getSession.mockResolvedValue(
      makeSession(MANAGER_ID, "store_manager", STORE_ID)
    );
    const res = await request(app).post("/api/products").send(createProductBody);
    expect(res.status).toBe(403);
  });

  it("creates product for admin", async () => {
    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    vi.spyOn(productService, "createProduct").mockResolvedValue(
      sampleProduct as any
    );

    const res = await request(app).post("/api/products").send(createProductBody);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data._id).toBe(PRODUCT_ID);
    expect(productService.createProduct).toHaveBeenCalled();
    expect((productService.createProduct as any).mock.calls[0][0]).toMatchObject({
      id: ADMIN_ID,
      role: "admin",
    });
  });

  it("returns 400 for invalid product create body", async () => {
    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    const res = await request(app).post("/api/products").send({ name: "A" });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toBe("Validation failed");
  });

  it("maps duplicate slug conflict from service", async () => {
    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    vi.spyOn(productService, "createProduct").mockRejectedValue(
      Object.assign(new Error("A product with this slug already exists"), {
        statusCode: 409,
      })
    );

    const res = await request(app).post("/api/products").send(createProductBody);

    expect(res.status).toBe(409);
    expect(res.body.message).toContain("slug");
  });

  it("lists products for admin with pagination shape", async () => {
    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    vi.spyOn(productService, "getAllProducts").mockResolvedValue({
      products: [sampleProduct],
      total: 1,
      page: 1,
      limit: 10,
    } as any);

    const res = await request(app).get("/api/products?page=1&limit=10");
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.pagination.total).toBe(1);
  });

  it("rejects invalid product id param", async () => {
    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    const res = await request(app).get("/api/products/bad-id");
    expect(res.status).toBe(400);
  });

  it("gets, updates, archives, deletes product (admin)", async () => {
    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    vi.spyOn(productService, "getProductById").mockResolvedValue(
      sampleProduct as any
    );
    vi.spyOn(productService, "updateProduct").mockResolvedValue({
      ...sampleProduct,
      name: "Updated",
    } as any);
    vi.spyOn(productService, "archiveProduct").mockResolvedValue({
      ...sampleProduct,
      status: "archived",
    } as any);
    vi.spyOn(productService, "deleteProduct").mockResolvedValue({
      message: "Product deleted successfully",
    } as any);

    const getRes = await request(app).get(`/api/products/${PRODUCT_ID}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.data._id).toBe(PRODUCT_ID);

    const patchRes = await request(app)
      .patch(`/api/products/${PRODUCT_ID}`)
      .send({ name: "Updated" });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.name).toBe("Updated");

    const archiveRes = await request(app)
      .patch(`/api/products/${PRODUCT_ID}/archive`)
      .send();
    expect(archiveRes.status).toBe(200);
    expect(archiveRes.body.data.status).toBe("archived");

    const delRes = await request(app).delete(`/api/products/${PRODUCT_ID}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.message).toMatch(/deleted/i);
  });
});

describe("Store product routes (/api/store-products)", () => {
  let mock: ReturnType<typeof createMockAuth>;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    mock = createMockAuth();
    app = createApp(mock.auth);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("rejects unauthenticated store-product create", async () => {
    const res = await request(app).post("/api/store-products").send({});
    expect(res.status).toBe(401);
  });

  it("rejects customer from store-product management", async () => {
    mock.getSession.mockResolvedValue(makeSession(CUSTOMER_ID, "customer"));
    const res = await request(app).get(
      `/api/store-products?storeId=${STORE_ID}`
    );
    expect(res.status).toBe(403);
  });

  it("allows store manager to create assignment (ownership enforced by service)", async () => {
    mock.getSession.mockResolvedValue(
      makeSession(MANAGER_ID, "store_manager", STORE_ID)
    );
    vi.spyOn(productService, "assignProductToStore").mockResolvedValue(
      sampleAssignment as any
    );

    const res = await request(app)
      .post("/api/store-products")
      .send(createAssignmentBody());

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.storeId).toBe(STORE_ID);
  });

  it("returns 400 for invalid store-product create body", async () => {
    mock.getSession.mockResolvedValue(
      makeSession(MANAGER_ID, "store_manager", STORE_ID)
    );
    const res = await request(app)
      .post("/api/store-products")
      .send({ storeId: STORE_ID });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Validation failed");
  });

  it("returns 409 duplicate assignment from service", async () => {
    mock.getSession.mockResolvedValue(
      makeSession(MANAGER_ID, "store_manager", STORE_ID)
    );
    vi.spyOn(productService, "assignProductToStore").mockRejectedValue(
      Object.assign(
        new Error("This product is already assigned to the store"),
        { statusCode: 409 }
      )
    );

    const res = await request(app)
      .post("/api/store-products")
      .send({
        storeId: STORE_ID,
        productId: PRODUCT_ID,
        sellingPrice: "10.00",
        stockQuantity: "1",
      });

    expect(res.status).toBe(409);
  });

  it("returns 403 when manager tries to access another store (service)", async () => {
    mock.getSession.mockResolvedValue(
      makeSession(MANAGER_ID, "store_manager", STORE_ID)
    );
    vi.spyOn(productService, "assignProductToStore").mockRejectedValue(
      Object.assign(
        new Error("You do not have permission to access another store's products"),
        { statusCode: 403 }
      )
    );

    const res = await request(app)
      .post("/api/store-products")
      .send({
        storeId: STORE_ID_2,
        productId: PRODUCT_ID,
        sellingPrice: "10.00",
        stockQuantity: "1",
      });

    expect(res.status).toBe(403);
  });

  it("lists/gets/updates/deletes store products", async () => {
    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    vi.spyOn(productService, "getStoreProducts").mockResolvedValue({
      storeProducts: [sampleAssignment],
      total: 1,
      page: 1,
      limit: 10,
    } as any);
    vi.spyOn(productService, "getStoreProductByIdForActor").mockResolvedValue(
      sampleAssignment as any
    );
    vi.spyOn(productService, "updateStoreProduct").mockResolvedValue({
      ...sampleAssignment,
      isFeatured: true,
    } as any);
    vi.spyOn(productService, "updateStoreProductPricing").mockResolvedValue({
      ...sampleAssignment,
      sellingPrice: "130.00",
    } as any);
    vi.spyOn(productService, "updateStoreProductInventory").mockResolvedValue({
      ...sampleAssignment,
      stockQuantity: "20.000",
    } as any);
    vi.spyOn(productService, "updateStoreProductAvailability").mockResolvedValue({
      ...sampleAssignment,
      availability: "out_of_stock",
    } as any);
    vi.spyOn(productService, "updateStoreProductFeatured").mockResolvedValue({
      ...sampleAssignment,
      isFeatured: true,
    } as any);
    vi.spyOn(productService, "removeStoreProduct").mockResolvedValue({
      message: "Store product assignment removed successfully",
    } as any);

    const list = await request(app).get(
      `/api/store-products?storeId=${STORE_ID}&isFeatured=false&minPrice=10.00&maxPrice=200.00`
    );
    expect(list.status).toBe(200);
    expect(list.body.pagination.total).toBe(1);

    const get = await request(app).get(`/api/store-products/${ASSIGNMENT_ID}`);
    expect(get.status).toBe(200);

    const patch = await request(app)
      .patch(`/api/store-products/${ASSIGNMENT_ID}`)
      .send({ isFeatured: true });
    expect(patch.status).toBe(200);

    const price = await request(app)
      .patch(`/api/store-products/${ASSIGNMENT_ID}/pricing`)
      .send({ sellingPrice: "130.00" });
    expect(price.status).toBe(200);

    const inv = await request(app)
      .patch(`/api/store-products/${ASSIGNMENT_ID}/inventory`)
      .send({ stockQuantity: "20.000" });
    expect(inv.status).toBe(200);

    const avail = await request(app)
      .patch(`/api/store-products/${ASSIGNMENT_ID}/availability`)
      .send({ availability: "out_of_stock" });
    expect(avail.status).toBe(200);

    const feat = await request(app)
      .patch(`/api/store-products/${ASSIGNMENT_ID}/featured`)
      .send({ isFeatured: true });
    expect(feat.status).toBe(200);

    const del = await request(app).delete(
      `/api/store-products/${ASSIGNMENT_ID}`
    );
    expect(del.status).toBe(200);
    expect(del.body.message).toMatch(/removed/i);
  });
});

describe("Public store catalogue routes (/api/stores/:storeId/products)", () => {
  let mock: ReturnType<typeof createMockAuth>;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    mock = createMockAuth();
    app = createApp(mock.auth);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns public store products without internal fields (no auth required)", async () => {
    vi.spyOn(productService, "getStoreProductsForCustomer").mockResolvedValue({
      storeProducts: [publicAssignment],
      total: 1,
      page: 1,
      limit: 10,
    } as any);

    const res = await request(app).get(
      `/api/stores/${STORE_ID}/products?page=1&limit=10&isFeatured=false&minPrice=10.00&maxPrice=200.00`
    );

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(1);
    assertPublicAssignment(res.body.data[0]);
    expect(productService.getStoreProductsForCustomer).toHaveBeenCalled();
  });

  it("returns single public store product without internal fields", async () => {
    vi.spyOn(productService, "getStoreProductForCustomer").mockResolvedValue({
      ...publicAssignment,
      isFeatured: true,
    } as any);

    const res = await request(app).get(
      `/api/stores/${STORE_ID}/products/${PRODUCT_ID}`
    );
    expect(res.status).toBe(200);
    assertPublicAssignment(res.body.data);
  });

  it("returns 404 for unknown route (regression)", async () => {
    const res = await request(app).get("/api/does-not-exist");
    expect(res.status).toBe(404);
  });

  it("keeps existing store admin route protected (regression)", async () => {
    const res = await request(app).get("/api/stores");
    expect(res.status).toBe(401);
  });
});

describe("Route-level authorization and customer security (real ProductService)", () => {
  let mock: ReturnType<typeof createMockAuth>;
  let app: ReturnType<typeof createApp>;
  let spies: ReturnType<typeof setupRealServiceMocks>;

  beforeEach(() => {
    mock = createMockAuth();
    app = createApp(mock.auth);
    spies = setupRealServiceMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("Global products: role enforcement", () => {
    it("blocks store manager from all global product management endpoints", async () => {
      mock.getSession.mockResolvedValue(
        makeSession(MANAGER_ID, "store_manager", STORE_ID)
      );

      const calls = [
        request(app).post("/api/products").send(createProductBody),
        request(app).get("/api/products"),
        request(app).get(`/api/products/${PRODUCT_ID}`),
        request(app).patch(`/api/products/${PRODUCT_ID}`).send({ name: "New" }),
        request(app).patch(`/api/products/${PRODUCT_ID}/archive`),
        request(app).delete(`/api/products/${PRODUCT_ID}`),
      ];

      const responses = await Promise.all(calls);
      for (const res of responses) {
        expect(res.status).toBe(403);
        expect(res.body.success).toBe(false);
      }
      expect(spies.productCreate).not.toHaveBeenCalled();
      expect(spies.productUpdate).not.toHaveBeenCalled();
      expect(spies.productArchive).not.toHaveBeenCalled();
      expect(spies.productDelete).not.toHaveBeenCalled();
    });

    it("blocks customer from all global product management endpoints", async () => {
      mock.getSession.mockResolvedValue(makeSession(CUSTOMER_ID, "customer"));

      const responses = await Promise.all([
        request(app).post("/api/products").send(createProductBody),
        request(app).get("/api/products"),
        request(app).get(`/api/products/${PRODUCT_ID}`),
        request(app).patch(`/api/products/${PRODUCT_ID}`).send({ name: "New" }),
        request(app).patch(`/api/products/${PRODUCT_ID}/archive`),
        request(app).delete(`/api/products/${PRODUCT_ID}`),
      ]);

      for (const res of responses) {
        expect(res.status).toBe(403);
      }
    });

    it("requires authentication for all global product endpoints", async () => {
      const responses = await Promise.all([
        request(app).get("/api/products"),
        request(app).get(`/api/products/${PRODUCT_ID}`),
        request(app).patch(`/api/products/${PRODUCT_ID}`).send({ name: "New" }),
        request(app).patch(`/api/products/${PRODUCT_ID}/archive`),
        request(app).delete(`/api/products/${PRODUCT_ID}`),
      ]);

      for (const res of responses) {
        expect(res.status).toBe(401);
      }
    });

    it("allows admin to create, update, archive and delete global products", async () => {
      mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));

      const create = await request(app)
        .post("/api/products")
        .send(createProductBody);
      expect(create.status).toBe(201);

      const update = await request(app)
        .patch(`/api/products/${PRODUCT_ID}`)
        .send({ name: "Updated" });
      expect(update.status).toBe(200);

      const archive = await request(app).patch(
        `/api/products/${PRODUCT_ID}/archive`
      );
      expect(archive.status).toBe(200);
      expect(archive.body.data.status).toBe("archived");

      const del = await request(app).delete(`/api/products/${PRODUCT_ID}`);
      expect(del.status).toBe(200);
      expect(spies.productCreate).toHaveBeenCalledTimes(1);
      expect(spies.productUpdate).toHaveBeenCalledTimes(1);
      expect(spies.productArchive).toHaveBeenCalledTimes(1);
      expect(spies.productDelete).toHaveBeenCalledTimes(1);
    });

    it("returns 409 when deleting a product with store assignments", async () => {
      mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
      spies.spCountByProductId.mockResolvedValue(2);

      const res = await request(app).delete(`/api/products/${PRODUCT_ID}`);
      expect(res.status).toBe(409);
      expect(res.body.message).toContain("Archive it instead");
      expect(spies.productDelete).not.toHaveBeenCalled();
    });
  });

  describe("Store products: ownership and role enforcement", () => {
    it("blocks customers from POST, PATCH and DELETE on store products", async () => {
      mock.getSession.mockResolvedValue(makeSession(CUSTOMER_ID, "customer"));

      const responses = await Promise.all([
        request(app)
          .post("/api/store-products")
          .send(createAssignmentBody()),
        request(app)
          .patch(`/api/store-products/${ASSIGNMENT_ID}`)
          .send({ isFeatured: true }),
        request(app)
          .patch(`/api/store-products/${ASSIGNMENT_ID}/pricing`)
          .send({ sellingPrice: "130.00" }),
        request(app)
          .patch(`/api/store-products/${ASSIGNMENT_ID}/inventory`)
          .send({ stockQuantity: "20.000" }),
        request(app)
          .patch(`/api/store-products/${ASSIGNMENT_ID}/availability`)
          .send({ availability: "out_of_stock" }),
        request(app)
          .patch(`/api/store-products/${ASSIGNMENT_ID}/featured`)
          .send({ isFeatured: true }),
        request(app).delete(`/api/store-products/${ASSIGNMENT_ID}`),
      ]);

      for (const res of responses) {
        expect(res.status).toBe(403);
      }
      expect(spies.spCreate).not.toHaveBeenCalled();
      expect(spies.spUpdate).not.toHaveBeenCalled();
      expect(spies.spDelete).not.toHaveBeenCalled();
    });

    it("blocks store manager from accessing another store's assignments", async () => {
      mock.getSession.mockResolvedValue(
        makeSession(MANAGER_ID, "store_manager", STORE_ID)
      );
      spies.spFindById.mockResolvedValue(otherStoreAssignment as any);
      spies.storeFindById.mockImplementation(async (id: string) =>
        id === STORE_ID_2 ? (otherStore as any) : (activeStore as any)
      );

      const create = await request(app)
        .post("/api/store-products")
        .send(createAssignmentBody(STORE_ID_2));
      expect(create.status).toBe(403);
      expect(spies.spCreate).not.toHaveBeenCalled();

      const list = await request(app).get(
        `/api/store-products?storeId=${STORE_ID_2}`
      );
      expect(list.status).toBe(403);
      expect(spies.spFindAll).not.toHaveBeenCalled();

      // ID-based probes on another store's assignments return 404 (anti-enumeration).
      const getById = await request(app).get(
        `/api/store-products/${OTHER_ASSIGNMENT_ID}`
      );
      expect(getById.status).toBe(404);

      const patch = await request(app)
        .patch(`/api/store-products/${OTHER_ASSIGNMENT_ID}`)
        .send({ isFeatured: true });
      expect(patch.status).toBe(404);

      const pricing = await request(app)
        .patch(`/api/store-products/${OTHER_ASSIGNMENT_ID}/pricing`)
        .send({ sellingPrice: "130.00" });
      expect(pricing.status).toBe(404);

      const remove = await request(app).delete(
        `/api/store-products/${OTHER_ASSIGNMENT_ID}`
      );
      expect(remove.status).toBe(404);

      expect(spies.spUpdate).not.toHaveBeenCalled();
      expect(spies.spUpdatePricing).not.toHaveBeenCalled();
      expect(spies.spDelete).not.toHaveBeenCalled();
    });

    it("allows store manager to manage own store assignments (and retains cost/inventory)", async () => {
      mock.getSession.mockResolvedValue(
        makeSession(MANAGER_ID, "store_manager", STORE_ID)
      );

      const create = await request(app)
        .post("/api/store-products")
        .send(createAssignmentBody());
      expect(create.status).toBe(201);
      expect(spies.spCreate).toHaveBeenCalledWith(
        expect.objectContaining({ storeId: STORE_ID })
      );
      expect(create.body.data.costPrice).toBe("90.00");
      expect(create.body.data.stockQuantity).toBe("10.000");

      const list = await request(app).get(
        `/api/store-products?storeId=${STORE_ID}`
      );
      expect(list.status).toBe(200);
      expect(spies.spFindAll).toHaveBeenCalledWith(
        expect.objectContaining({ storeId: STORE_ID })
      );

      const get = await request(app).get(`/api/store-products/${ASSIGNMENT_ID}`);
      expect(get.status).toBe(200);
      expect(get.body.data.lowStockThreshold).toBe("2.000");

      const patch = await request(app)
        .patch(`/api/store-products/${ASSIGNMENT_ID}`)
        .send({ isFeatured: true });
      expect(patch.status).toBe(200);

      const pricing = await request(app)
        .patch(`/api/store-products/${ASSIGNMENT_ID}/pricing`)
        .send({ sellingPrice: "130.00" });
      expect(pricing.status).toBe(200);

      const inventory = await request(app)
        .patch(`/api/store-products/${ASSIGNMENT_ID}/inventory`)
        .send({ stockQuantity: "20.000" });
      expect(inventory.status).toBe(200);

      const availability = await request(app)
        .patch(`/api/store-products/${ASSIGNMENT_ID}/availability`)
        .send({ availability: "out_of_stock" });
      expect(availability.status).toBe(200);

      const featured = await request(app)
        .patch(`/api/store-products/${ASSIGNMENT_ID}/featured`)
        .send({ isFeatured: true });
      expect(featured.status).toBe(200);

      const remove = await request(app).delete(
        `/api/store-products/${ASSIGNMENT_ID}`
      );
      expect(remove.status).toBe(200);
      expect(spies.spDelete).toHaveBeenCalledTimes(1);
    });

    it("allows admin to manage assignments across stores", async () => {
      mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
      spies.storeFindById.mockImplementation(async (id: string) =>
        id === STORE_ID_2 ? (otherStore as any) : (activeStore as any)
      );
      spies.spFindById.mockResolvedValue(otherStoreAssignment as any);

      const create = await request(app)
        .post("/api/store-products")
        .send(createAssignmentBody(STORE_ID_2));
      expect(create.status).toBe(201);
      expect(spies.spCreate).toHaveBeenCalledWith(
        expect.objectContaining({ storeId: STORE_ID_2 })
      );

      const list = await request(app).get(
        `/api/store-products?storeId=${STORE_ID_2}`
      );
      expect(list.status).toBe(200);
      expect(spies.spFindAll).toHaveBeenCalledWith(
        expect.objectContaining({ storeId: STORE_ID_2 })
      );

      const get = await request(app).get(
        `/api/store-products/${OTHER_ASSIGNMENT_ID}`
      );
      expect(get.status).toBe(200);

      const patch = await request(app)
        .patch(`/api/store-products/${OTHER_ASSIGNMENT_ID}`)
        .send({ isFeatured: true });
      expect(patch.status).toBe(200);

      const remove = await request(app).delete(
        `/api/store-products/${OTHER_ASSIGNMENT_ID}`
      );
      expect(remove.status).toBe(200);
    });
  });

  describe("Customer catalogue protection and visibility", () => {
    it("strips costPrice, stockQuantity and lowStockThreshold from listing and single responses", async () => {
      // Even if the repository returned internal fields, the service mapper must
      // never forward them to a customer response.
      spies.spFindCustomerCatalogue.mockResolvedValue({
        storeProducts: [
          { ...publicAssignment, ...sampleAssignment, isFeatured: true },
        ],
        total: 1,
        page: 1,
        limit: 10,
      } as any);
      spies.spFindByStoreAndProduct.mockResolvedValue({
        ...sampleAssignment,
        isFeatured: true,
      } as any);

      const list = await request(app).get(
        `/api/stores/${STORE_ID}/products?page=1&limit=10`
      );
      expect(list.status).toBe(200);
      expect(spies.storeFindById).toHaveBeenCalledWith(STORE_ID);
      expect(list.body.data).toHaveLength(1);
      assertPublicAssignment(list.body.data[0]);
      expect(list.body.pagination).toEqual({
        total: 1,
        page: 1,
        limit: 10,
        totalPages: 1,
      });

      const single = await request(app).get(
        `/api/stores/${STORE_ID}/products/${PRODUCT_ID}`
      );
      expect(single.status).toBe(200);
      assertPublicAssignment(single.body.data);
    });

    it("returns 404 for inactive or suspended stores on listing and single lookup", async () => {
      spies.storeFindById.mockResolvedValue(inactiveStore as any);
      const inactiveList = await request(app).get(
        `/api/stores/${STORE_ID}/products`
      );
      expect(inactiveList.status).toBe(404);
      const inactiveSingle = await request(app).get(
        `/api/stores/${STORE_ID}/products/${PRODUCT_ID}`
      );
      expect(inactiveSingle.status).toBe(404);

      spies.storeFindById.mockResolvedValue(suspendedStore as any);
      const suspendedList = await request(app).get(
        `/api/stores/${STORE_ID}/products`
      );
      expect(suspendedList.status).toBe(404);
      const suspendedSingle = await request(app).get(
        `/api/stores/${STORE_ID}/products/${PRODUCT_ID}`
      );
      expect(suspendedSingle.status).toBe(404);

      expect(spies.spFindCustomerCatalogue).not.toHaveBeenCalled();
    });

    it("hides inactive and archived global products from customer catalogue", async () => {
      spies.productFindById.mockResolvedValue(inactiveProduct as any);
      spies.spFindCustomerCatalogue.mockResolvedValue({
        storeProducts: [],
        total: 0,
        page: 1,
        limit: 10,
      } as any);

      const list = await request(app).get(
        `/api/stores/${STORE_ID}/products?productId=${PRODUCT_ID}`
      );
      expect(list.status).toBe(200);
      expect(list.body.data).toEqual([]);
      expect(list.body.pagination.total).toBe(0);

      const single = await request(app).get(
        `/api/stores/${STORE_ID}/products/${PRODUCT_ID}`
      );
      expect(single.status).toBe(404);
      expect(spies.spFindByStoreAndProduct).not.toHaveBeenCalled();

      spies.productFindById.mockResolvedValue(archivedProduct as any);
      const archivedSingle = await request(app).get(
        `/api/stores/${STORE_ID}/products/${PRODUCT_ID}`
      );
      expect(archivedSingle.status).toBe(404);
    });

    it("hides products in inactive or missing categories from customer catalogue", async () => {
      spies.categoryFindById.mockResolvedValue({
        _id: CATEGORY_ID,
        name: "Fruit",
        slug: "fruit",
        status: "inactive",
      } as any);
      spies.spFindCustomerCatalogue.mockResolvedValue({
        storeProducts: [],
        total: 0,
        page: 1,
        limit: 10,
      } as any);

      const list = await request(app).get(
        `/api/stores/${STORE_ID}/products?productId=${PRODUCT_ID}`
      );
      expect(list.status).toBe(200);
      expect(list.body.data).toEqual([]);
      expect(list.body.pagination.total).toBe(0);
      expect(spies.categoryFindById).not.toHaveBeenCalled();

      const single = await request(app).get(
        `/api/stores/${STORE_ID}/products/${PRODUCT_ID}`
      );
      expect(single.status).toBe(404);
      expect(spies.categoryFindById).toHaveBeenCalledWith(CATEGORY_ID);
      expect(spies.spFindByStoreAndProduct).not.toHaveBeenCalled();
      expect(spies.productUpdate).not.toHaveBeenCalled();
      expect(spies.productArchive).not.toHaveBeenCalled();
      expect(spies.productDelete).not.toHaveBeenCalled();

      spies.categoryFindById.mockResolvedValue(null);
      const missingCategory = await request(app).get(
        `/api/stores/${STORE_ID}/products/${PRODUCT_ID}`
      );
      expect(missingCategory.status).toBe(404);
    });

    it("hides unavailable assignments from customer catalogue", async () => {
      spies.spFindByStoreAndProduct.mockResolvedValue({
        ...sampleAssignment,
        availability: "out_of_stock",
      } as any);
      spies.spFindCustomerCatalogue.mockResolvedValue({
        storeProducts: [],
        total: 0,
        page: 1,
        limit: 10,
      } as any);

      const list = await request(app).get(
        `/api/stores/${STORE_ID}/products`
      );
      expect(list.status).toBe(200);
      expect(list.body.data).toEqual([]);
      expect(list.body.pagination.total).toBe(0);

      const single = await request(app).get(
        `/api/stores/${STORE_ID}/products/${PRODUCT_ID}`
      );
      expect(single.status).toBe(404);
    });

    it("preserves customer pagination totals and approved filters", async () => {
      spies.spFindCustomerCatalogue.mockResolvedValue({
        storeProducts: [publicAssignment],
        total: 3,
        page: 2,
        limit: 1,
      } as any);

      const res = await request(app).get(
        `/api/stores/${STORE_ID}/products?page=2&limit=1&isFeatured=true&minPrice=10.00&maxPrice=200.00&search=apples&categoryId=${CATEGORY_ID}&sort=name_asc`
      );
      expect(res.status).toBe(200);
      expect(res.body.pagination).toEqual({
        total: 3,
        page: 2,
        limit: 1,
        totalPages: 3,
      });
      expect(spies.spFindCustomerCatalogue).toHaveBeenCalledWith(
        expect.objectContaining({
          storeId: STORE_ID,
          page: 2,
          limit: 1,
          isFeatured: true,
          minPrice: "10.00",
          maxPrice: "200.00",
          search: "apples",
          categoryId: CATEGORY_ID,
          sort: "name_asc",
        })
      );
      assertPublicAssignment(res.body.data[0]);
      expect(res.body.data[0].inStock).toBe(true);
    });
  });

  describe("Validation (HTTP 400)", () => {
    it("rejects invalid pricing payloads", async () => {
      mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));

      const responses = await Promise.all([
        request(app)
          .patch(`/api/store-products/${ASSIGNMENT_ID}/pricing`)
          .send({}),
        request(app)
          .patch(`/api/store-products/${ASSIGNMENT_ID}/pricing`)
          .send({ sellingPrice: 130 }),
        request(app)
          .patch(`/api/store-products/${ASSIGNMENT_ID}/pricing`)
          .send({ sellingPrice: "-1.00" }),
        request(app)
          .patch(`/api/store-products/${ASSIGNMENT_ID}/pricing`)
          .send({ costPrice: "10.123" }),
        request(app)
          .patch(`/api/store-products/${ASSIGNMENT_ID}/pricing`)
          .send({ sellingPrice: "10.00", costPrice: "20.00", extra: true }),
      ]);

      for (const res of responses) {
        expect(res.status).toBe(400);
        expect(res.body.message).toBe("Validation failed");
      }
      expect(spies.spUpdatePricing).not.toHaveBeenCalled();
    });

    it("rejects invalid inventory payloads", async () => {
      mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));

      const responses = await Promise.all([
        request(app)
          .patch(`/api/store-products/${ASSIGNMENT_ID}/inventory`)
          .send({}),
        request(app)
          .patch(`/api/store-products/${ASSIGNMENT_ID}/inventory`)
          .send({ stockQuantity: 10 }),
        request(app)
          .patch(`/api/store-products/${ASSIGNMENT_ID}/inventory`)
          .send({ stockQuantity: "-5.000" }),
        request(app)
          .patch(`/api/store-products/${ASSIGNMENT_ID}/inventory`)
          .send({ lowStockThreshold: "1.1234" }),
      ]);

      for (const [i, res] of responses.entries()) {
        expect(res.status, `inventory case ${i}: ${JSON.stringify(res.body)}`).toBe(400);
      }
      expect(spies.spUpdateInventory).not.toHaveBeenCalled();
    });

    it("rejects invalid availability and featured payloads", async () => {
      mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));

      const responses = await Promise.all([
        request(app)
          .patch(`/api/store-products/${ASSIGNMENT_ID}/availability`)
          .send({}),
        request(app)
          .patch(`/api/store-products/${ASSIGNMENT_ID}/availability`)
          .send({ availability: "backorder" }),
        request(app)
          .patch(`/api/store-products/${ASSIGNMENT_ID}/featured`)
          .send({}),
        request(app)
          .patch(`/api/store-products/${ASSIGNMENT_ID}/featured`)
          .send({ isFeatured: "true" }),
      ]);

      for (const res of responses) {
        expect(res.status).toBe(400);
      }
      expect(spies.spUpdateAvailability).not.toHaveBeenCalled();
      expect(spies.spUpdateFeatured).not.toHaveBeenCalled();
    });

    it("rejects invalid query parameters on management and customer routes", async () => {
      mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));

      const managementQueries = [
        "page=0",
        "limit=101",
        "isFeatured=yes",
        "minPrice=abc",
        "minPrice=20.00&maxPrice=10.00",
        "unknown=value",
      ];

      for (const qs of managementQueries) {
        const res = await request(app).get(`/api/store-products?${qs}`);
        expect(res.status).toBe(400);
      }

      const productQueries = ["page=0", "status=archivedx", "limit=101"];
      for (const qs of productQueries) {
        const res = await request(app).get(`/api/products?${qs}`);
        expect(res.status).toBe(400);
      }

      const customerQueries = [
        "limit=101",
        "isFeatured=yes",
        "minPrice=20.00&maxPrice=10.00",
        "sort=invalid",
        "categoryId=bad-id",
        "unknown=value",
      ];
      for (const qs of customerQueries) {
        const res = await request(app).get(
          `/api/stores/${STORE_ID}/products?${qs}`
        );
        expect(res.status).toBe(400);
      }

      expect(spies.spFindAll).not.toHaveBeenCalled();
      expect(spies.spFindCustomerCatalogue).not.toHaveBeenCalled();
    });

    it("rejects invalid ObjectId route params with 400", async () => {
      mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));

      const responses = await Promise.all([
        request(app).get("/api/store-products/bad-id"),
        request(app).get("/api/stores/bad-id/products"),
        request(app).get(`/api/stores/${STORE_ID}/products/bad-id`),
      ]);

      for (const res of responses) {
        expect(res.status).toBe(400);
      }
    });
  });

  describe("Error handling", () => {
    it("does not return store-specific messages for product duplicate-key conflicts", async () => {
      mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
      vi.spyOn(productService, "createProduct").mockRejectedValue({
        code: 11000,
        keyPattern: { slug: 1 },
      });

      const slugRes = await request(app)
        .post("/api/products")
        .send(createProductBody);
      expect(slugRes.status).toBe(409);
      expect(slugRes.body.message).toBe("A product with this slug already exists.");

      vi.spyOn(productService, "createProduct").mockRejectedValue({
        code: 11000,
        keyPattern: { sku: 1 },
      });
      const skuRes = await request(app)
        .post("/api/products")
        .send(createProductBody);
      expect(skuRes.status).toBe(409);
      expect(skuRes.body.message).toBe("A product with this SKU already exists.");

      vi.spyOn(productService, "assignProductToStore").mockRejectedValue({
        code: 11000,
        keyPattern: { storeId: 1, productId: 1 },
      });
      const assignmentRes = await request(app)
        .post("/api/store-products")
        .send(createAssignmentBody());
      expect(assignmentRes.status).toBe(409);
      expect(assignmentRes.body.message).toBe(
        "This product is already assigned to the store."
      );
    });

    it("preserves the store-specific duplicate slug message on /api/stores", async () => {
      mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
      const { storeRepository: sr } = await import(
        "../src/modules/stores/store.repository.js"
      );
      vi.spyOn(sr, "findBySlug").mockResolvedValue(null);
      vi.spyOn(sr, "create").mockRejectedValue({
        code: 11000,
        keyPattern: { slug: 1 },
      });

      const res = await request(app).post("/api/stores").send({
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
      });

      expect(res.status).toBe(409);
      expect(res.body.message).toBe("A store with this slug already exists.");
    });

    it("masks unexpected server errors and returns 404 for unknown routes", async () => {
      mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
      vi.spyOn(productService, "getAllProducts").mockRejectedValue(
        new Error("internal db detail: products")
      );

      const errRes = await request(app).get("/api/products");
      expect(errRes.status).toBe(500);
      expect(errRes.body.message).toBe("Internal server error");
      expect(errRes.body.stack).toBeUndefined();
      expect(JSON.stringify(errRes.body)).not.toContain("internal db detail");

      const notFoundRes = await request(app).get("/api/no-such-endpoint");
      expect(notFoundRes.status).toBe(404);
    });
  });
});
