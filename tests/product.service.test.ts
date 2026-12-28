import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { ProductService } from "../src/modules/products/product.service.js";
import { CategoryRepository } from "../src/modules/categories/category.repository.js";
import { ProductRepository } from "../src/modules/products/product.repository.js";
import { StoreProductRepository } from "../src/modules/products/store-product.repository.js";
import { StoreRepository } from "../src/modules/stores/store.repository.js";
import type { Product } from "../src/modules/products/product.types.js";
import type { Store } from "../src/modules/stores/store.types.js";
import type { StoreProductRecord } from "../src/modules/products/store-product.repository.js";

const PRODUCT_ID = "507f1f77bcf86cd799439011";
const PRODUCT_ID_2 = "507f1f77bcf86cd799439012";
const CATEGORY_ID = "507f1f77bcf86cd799439013";
const STORE_ID = "507f1f77bcf86cd799439014";
const STORE_ID_2 = "507f1f77bcf86cd799439015";
const ASSIGNMENT_ID = "507f1f77bcf86cd799439016";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const adminActor = { id: "admin-1", role: "admin" as const };
const managerActor = {
  id: "mgr-1",
  role: "store_manager" as const,
  storeId: STORE_ID,
};
const otherStoreManagerActor = {
  id: "mgr-2",
  role: "store_manager" as const,
  storeId: STORE_ID_2,
};
const customerActor = { id: "cust-1", role: "customer" as const };

const sampleProduct: Product = {
  _id: PRODUCT_ID,
  name: "Fresh Apples",
  slug: "fresh-apples",
  sku: "APP-001",
  description: "Crisp apples",
  brand: "Farm",
  categoryId: CATEGORY_ID,
  unit: "kg",
  images: [],
  tags: ["fruit"],
  status: "active",
  createdAt: NOW,
  updatedAt: NOW,
};

const archivedProduct: Product = { ...sampleProduct, status: "archived" };

const sampleStore: Store = {
  _id: STORE_ID,
  name: "Main Store",
  slug: "main-store",
  email: "main@example.com",
  phone: "1234567",
  address: { street: "1 St", city: "Dhaka", district: "Dhaka", country: "BD" },
  status: "active",
  createdAt: NOW,
  updatedAt: NOW,
};

const sampleAssignment: StoreProductRecord = {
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

const makeDuplicateError = (keyPattern: Record<string, unknown>) =>
  Object.assign(new Error("E11000 duplicate key error"), {
    code: 11000,
    keyPattern,
  });

describe("ProductService", () => {
  let productRepo: {
    create: ReturnType<typeof vi.fn>;
    findById: ReturnType<typeof vi.fn>;
    findBySlug: ReturnType<typeof vi.fn>;
    findBySku: ReturnType<typeof vi.fn>;
    findAll: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    archive: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
    existsBySlug: ReturnType<typeof vi.fn>;
    existsBySku: ReturnType<typeof vi.fn>;
  };
  let storeProductRepo: {
    create: ReturnType<typeof vi.fn>;
    findById: ReturnType<typeof vi.fn>;
    findByStoreAndProduct: ReturnType<typeof vi.fn>;
    findAll: ReturnType<typeof vi.fn>;
    findCustomerCatalogue: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    updatePricing: ReturnType<typeof vi.fn>;
    updateInventory: ReturnType<typeof vi.fn>;
    updateAvailability: ReturnType<typeof vi.fn>;
    updateFeatured: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
    existsByStoreAndProduct: ReturnType<typeof vi.fn>;
    countByProductId: ReturnType<typeof vi.fn>;
  };
  let storeRepo: { findById: ReturnType<typeof vi.fn> };
  let categoryRepo: { findById: ReturnType<typeof vi.fn> };
  let guardRepo: {
    acquire: ReturnType<typeof vi.fn>;
    release: ReturnType<typeof vi.fn>;
  };
  let service: ProductService;

  beforeEach(() => {
    productRepo = {
      create: vi.fn().mockResolvedValue(sampleProduct),
      findById: vi.fn().mockResolvedValue(sampleProduct),
      findBySlug: vi.fn().mockResolvedValue(null),
      findBySku: vi.fn().mockResolvedValue(null),
      findAll: vi.fn().mockResolvedValue({
        products: [sampleProduct],
        total: 1,
        page: 1,
        limit: 10,
      }),
      update: vi.fn().mockResolvedValue({ ...sampleProduct, name: "Updated" }),
      archive: vi.fn().mockResolvedValue({ ...sampleProduct, status: "archived" }),
      delete: vi.fn().mockResolvedValue(true),
      existsBySlug: vi.fn().mockResolvedValue(false),
      existsBySku: vi.fn().mockResolvedValue(false),
      countByCategoryId: vi.fn().mockResolvedValue(0),
    };

    storeProductRepo = {
      create: vi.fn().mockResolvedValue(sampleAssignment),
      findById: vi.fn().mockResolvedValue(sampleAssignment),
      findByStoreAndProduct: vi.fn().mockResolvedValue(null),
      findAll: vi.fn().mockResolvedValue({
        storeProducts: [sampleAssignment],
        total: 1,
        page: 1,
        limit: 10,
      }),
      findCustomerCatalogue: vi.fn().mockResolvedValue({
        storeProducts: [
          {
            _id: ASSIGNMENT_ID,
            storeId: STORE_ID,
            productId: PRODUCT_ID,
            sellingPrice: "120.50",
            availability: "available",
            inStock: true,
            isFeatured: false,
            product: {
              _id: PRODUCT_ID,
              name: "Fresh Apples",
              slug: "fresh-apples",
              description: "Crisp apples",
              brand: "Farm",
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
          },
        ],
        total: 1,
        page: 1,
        limit: 10,
      }),
      update: vi.fn().mockResolvedValue({ ...sampleAssignment, isFeatured: true }),
      updatePricing: vi.fn().mockResolvedValue({ ...sampleAssignment, sellingPrice: "130.00" }),
      updateInventory: vi.fn().mockResolvedValue({ ...sampleAssignment, stockQuantity: "20.000" }),
      updateAvailability: vi.fn().mockResolvedValue({ ...sampleAssignment, availability: "out_of_stock" }),
      updateFeatured: vi.fn().mockResolvedValue({ ...sampleAssignment, isFeatured: true }),
      delete: vi.fn().mockResolvedValue(true),
      existsByStoreAndProduct: vi.fn().mockResolvedValue(false),
      countByProductId: vi.fn().mockResolvedValue(0),
    };

    storeRepo = {
      findById: vi.fn().mockResolvedValue(sampleStore),
    };

    categoryRepo = {
      findById: vi.fn().mockResolvedValue({
        _id: CATEGORY_ID,
        name: "Fruit",
        slug: "fruit",
        status: "active",
      }),
    };

    guardRepo = {
      acquire: vi.fn().mockResolvedValue({
        _id: CATEGORY_ID,
        refCount: 1,
        state: "active",
        updatedAt: NOW,
      }),
      release: vi.fn().mockResolvedValue({
        _id: CATEGORY_ID,
        refCount: 0,
        state: "active",
        updatedAt: NOW,
      }),
    };

    service = new ProductService(
      productRepo as unknown as ProductRepository,
      categoryRepo as unknown as CategoryRepository,
      storeProductRepo as unknown as StoreProductRepository,
      storeRepo as unknown as StoreRepository,
      guardRepo as never
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const createInput = {
    name: "Fresh Apples",
    slug: "fresh-apples",
    sku: "APP-001",
    categoryId: CATEGORY_ID,
    unit: "kg" as const,
  };

  it("creates a product (admin) when category exists and slug/sku are unique", async () => {
    const result = await service.createProduct(adminActor, createInput);

    expect(categoryRepo.findById).toHaveBeenCalledWith(CATEGORY_ID);
    expect(productRepo.findBySlug).toHaveBeenCalledWith("fresh-apples");
    expect(productRepo.findBySku).toHaveBeenCalledWith("APP-001");
    expect(productRepo.create).toHaveBeenCalledWith(createInput);
    expect(result).toEqual(sampleProduct);
  });

  it("rejects product creation for non-admin", async () => {
    await expect(service.createProduct(managerActor, createInput)).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(productRepo.create).not.toHaveBeenCalled();
  });

  it("rejects duplicate slug on create with 409", async () => {
    productRepo.findBySlug.mockResolvedValue(sampleProduct);

    await expect(service.createProduct(adminActor, createInput)).rejects.toMatchObject({
      statusCode: 409,
      message: "A product with this slug already exists",
    });
    expect(productRepo.create).not.toHaveBeenCalled();
  });

  it("rejects duplicate SKU on create with 409", async () => {
    productRepo.findBySku.mockResolvedValue(sampleProduct);

    await expect(service.createProduct(adminActor, createInput)).rejects.toMatchObject({
      statusCode: 409,
      message: "A product with this SKU already exists",
    });
    expect(productRepo.create).not.toHaveBeenCalled();
  });

  it("rejects missing category with 404", async () => {
    categoryRepo.findById.mockResolvedValue(null);

    await expect(service.createProduct(adminActor, createInput)).rejects.toMatchObject({
      statusCode: 404,
      message: "Category not found",
    });
  });

  it("rejects creating a product with an inactive category", async () => {
    categoryRepo.findById.mockResolvedValue({
      _id: CATEGORY_ID,
      name: "Fruit",
      slug: "fruit",
      status: "inactive",
    });

    await expect(service.createProduct(adminActor, createInput)).rejects.toMatchObject({
      statusCode: 400,
      message: "Only active categories can be assigned to products",
    });
    expect(productRepo.create).not.toHaveBeenCalled();
  });

  it("rejects changing a product's categoryId to an inactive category", async () => {
    categoryRepo.findById.mockResolvedValue({
      _id: CATEGORY_ID,
      name: "Fruit",
      slug: "fruit",
      status: "inactive",
    });

    await expect(
      service.updateProduct(adminActor, PRODUCT_ID, { categoryId: CATEGORY_ID })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: "Only active categories can be assigned to products",
    });
    expect(productRepo.update).not.toHaveBeenCalled();
  });

  it("allows updating unrelated fields while existing category is inactive", async () => {
    categoryRepo.findById.mockResolvedValue({
      _id: CATEGORY_ID,
      name: "Fruit",
      slug: "fruit",
      status: "inactive",
    });

    const result = await service.updateProduct(adminActor, PRODUCT_ID, {
      name: "Renamed Apples",
    });

    expect(categoryRepo.findById).not.toHaveBeenCalled();
    expect(productRepo.update).toHaveBeenCalledWith(PRODUCT_ID, {
      name: "Renamed Apples",
    });
    expect(result.name).toBe("Updated");
  });

  it("maps Mongo duplicate key slug error on create to 409", async () => {
    productRepo.create.mockRejectedValue(makeDuplicateError({ slug: 1 }));

    await expect(service.createProduct(adminActor, createInput)).rejects.toMatchObject({
      statusCode: 409,
      message: "A product with this slug already exists",
    });
  });

  it("maps Mongo duplicate key sku error on update to 409", async () => {
    productRepo.update.mockRejectedValue(makeDuplicateError({ sku: 1 }));

    await expect(
      service.updateProduct(adminActor, PRODUCT_ID, { sku: "NEW-1" })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "A product with this SKU already exists",
    });
  });

  it("returns 404 for missing product (get/update/archive/delete)", async () => {
    productRepo.findById.mockResolvedValue(null);

    await expect(service.getProductById(adminActor, PRODUCT_ID)).rejects.toMatchObject({ statusCode: 404 });
    await expect(service.updateProduct(adminActor, PRODUCT_ID, { name: "X" })).rejects.toMatchObject({ statusCode: 404 });
    await expect(service.archiveProduct(adminActor, PRODUCT_ID)).rejects.toMatchObject({ statusCode: 404 });
    await expect(service.deleteProduct(adminActor, PRODUCT_ID)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("updates a product and validates category/slug/sku conflicts", async () => {
    productRepo.findBySlug.mockResolvedValue({ ...sampleProduct, _id: PRODUCT_ID });
    productRepo.findBySku.mockResolvedValue({ ...sampleProduct, _id: PRODUCT_ID });

    const result = await service.updateProduct(adminActor, PRODUCT_ID, {
      name: "Updated",
      slug: "fresh-apples",
      sku: "APP-001",
      categoryId: CATEGORY_ID,
    });

    expect(categoryRepo.findById).toHaveBeenCalledWith(CATEGORY_ID);
    expect(productRepo.update).toHaveBeenCalledWith(
      PRODUCT_ID,
      {
        name: "Updated",
        slug: "fresh-apples",
        sku: "APP-001",
        categoryId: CATEGORY_ID,
      },
      { expectedCategoryId: CATEGORY_ID }
    );
    expect(result.name).toBe("Updated");
  });

  it("rejects update when slug belongs to another product", async () => {
    productRepo.findBySlug.mockResolvedValue({ ...sampleProduct, _id: PRODUCT_ID_2 });

    await expect(
      service.updateProduct(adminActor, PRODUCT_ID, { slug: "taken" })
    ).rejects.toMatchObject({ statusCode: 409, message: "A product with this slug already exists" });
  });

  it("archives a product (sets archived via repository)", async () => {
    const result = await service.archiveProduct(adminActor, PRODUCT_ID);

    expect(productRepo.archive).toHaveBeenCalledWith(PRODUCT_ID);
    expect(result.status).toBe("archived");
  });

  it("blocks hard delete when product is assigned to stores (409)", async () => {
    storeProductRepo.countByProductId.mockResolvedValue(2);

    await expect(service.deleteProduct(adminActor, PRODUCT_ID)).rejects.toMatchObject({
      statusCode: 409,
      message: "Cannot delete a product that is assigned to one or more stores. Archive it instead.",
    });
    expect(productRepo.delete).not.toHaveBeenCalled();
  });

  it("hard deletes a product when no assignments exist and releases its category reference", async () => {
    const result = await service.deleteProduct(adminActor, PRODUCT_ID);

    expect(storeProductRepo.countByProductId).toHaveBeenCalledWith(PRODUCT_ID);
    expect(productRepo.delete).toHaveBeenCalledWith(PRODUCT_ID, {
      expectedCategoryId: CATEGORY_ID,
    });
    expect(guardRepo.release).toHaveBeenCalledWith(CATEGORY_ID);
    expect(result).toEqual({ message: "Product deleted successfully" });
  });

  it("does not release a category reference when product delete fails or is blocked", async () => {
    storeProductRepo.countByProductId.mockResolvedValue(1);
    await expect(service.deleteProduct(adminActor, PRODUCT_ID)).rejects.toMatchObject({ statusCode: 409 });
    expect(guardRepo.release).not.toHaveBeenCalled();

    storeProductRepo.countByProductId.mockResolvedValue(0);
    productRepo.findById
      .mockResolvedValueOnce(sampleProduct)
      .mockResolvedValueOnce(null);
    productRepo.delete.mockResolvedValue(false);
    await expect(service.deleteProduct(adminActor, PRODUCT_ID)).rejects.toMatchObject({ statusCode: 404 });
    expect(guardRepo.release).not.toHaveBeenCalled();
  });

  it("acquires the category guard before creating a product and rolls it back on failure", async () => {
    productRepo.create.mockRejectedValue(new Error("write failed"));

    await expect(service.createProduct(adminActor, createInput)).rejects.toThrow("write failed");
    expect(guardRepo.acquire).toHaveBeenCalledWith(CATEGORY_ID);
    expect(guardRepo.release).toHaveBeenCalledWith(CATEGORY_ID);
    expect(guardRepo.acquire.mock.invocationCallOrder[0]).toBeLessThan(
      productRepo.create.mock.invocationCallOrder[0]
    );
  });

  it("fails closed on product creation when the category guard is missing or fenced off", async () => {
    const { CategoryGuardError } = await import("../src/modules/categories/category-guard.types.js");
    guardRepo.acquire.mockRejectedValueOnce(
      new CategoryGuardError({
        code: "GUARD_MISSING",
        statusCode: 503,
        message: "Category reference state is unavailable; retry later",
      })
    );

    await expect(service.createProduct(adminActor, createInput)).rejects.toMatchObject({
      statusCode: 503,
      code: "GUARD_MISSING",
    });
    expect(productRepo.create).not.toHaveBeenCalled();
    expect(guardRepo.release).not.toHaveBeenCalled();

    guardRepo.acquire.mockRejectedValueOnce(
      new CategoryGuardError({
        code: "GUARD_DELETING",
        statusCode: 409,
        message: "Category reference state is changing; retry later",
      })
    );
    await expect(service.createProduct(adminActor, createInput)).rejects.toMatchObject({
      statusCode: 409,
      code: "GUARD_DELETING",
    });
    expect(productRepo.create).not.toHaveBeenCalled();
  });

  it("acquires the new category reference before releasing the old one on reassignment", async () => {
    const OTHER_CATEGORY_ID = "507f1f77bcf86cd799439099";
    categoryRepo.findById.mockImplementation(async (id: string) => ({
      _id: id,
      name: "Category",
      slug: "category",
      status: "active",
    }));
    productRepo.findById.mockResolvedValue({
      ...sampleProduct,
      categoryId: CATEGORY_ID,
    });
    productRepo.update.mockResolvedValue({
      ...sampleProduct,
      categoryId: OTHER_CATEGORY_ID,
    });

    await service.updateProduct(adminActor, PRODUCT_ID, {
      categoryId: OTHER_CATEGORY_ID,
    });

    expect(guardRepo.acquire).toHaveBeenCalledWith(OTHER_CATEGORY_ID);
    expect(guardRepo.release).toHaveBeenCalledWith(CATEGORY_ID);
    expect(guardRepo.release).not.toHaveBeenCalledWith(OTHER_CATEGORY_ID);
    expect(guardRepo.acquire.mock.invocationCallOrder[0]).toBeLessThan(
      productRepo.update.mock.invocationCallOrder[0]
    );
    expect(productRepo.update.mock.invocationCallOrder[0]).toBeLessThan(
      guardRepo.release.mock.invocationCallOrder[0]
    );
  });

  it("releases the newly acquired guard when reassignment fails", async () => {
    const OTHER_CATEGORY_ID = "507f1f77bcf86cd799439099";
    categoryRepo.findById.mockImplementation(async (id: string) => ({
      _id: id,
      name: "Category",
      slug: "category",
      status: "active",
    }));
    productRepo.update.mockRejectedValue(new Error("update failed"));

    await expect(
      service.updateProduct(adminActor, PRODUCT_ID, {
        categoryId: OTHER_CATEGORY_ID,
      })
    ).rejects.toThrow("update failed");

    expect(guardRepo.acquire).toHaveBeenCalledWith(OTHER_CATEGORY_ID);
    expect(guardRepo.release).toHaveBeenCalledWith(OTHER_CATEGORY_ID);
    expect(guardRepo.release).not.toHaveBeenCalledWith(CATEGORY_ID);
  });

  it("keeps the same-category update guarded with a net-zero reference", async () => {
    await service.updateProduct(adminActor, PRODUCT_ID, {
      categoryId: CATEGORY_ID,
      name: "Renamed",
    });

    expect(guardRepo.acquire).toHaveBeenCalledWith(CATEGORY_ID);
    expect(guardRepo.release).toHaveBeenCalledWith(CATEGORY_ID);
  });

  it("rolls back newly acquired reference and returns 409 when conditional update fails due to concurrent change", async () => {
    const OTHER_CATEGORY_ID = "507f1f77bcf86cd799439099";
    categoryRepo.findById.mockImplementation(async (id: string) => ({
      _id: id,
      name: "Category",
      slug: "category",
      status: "active",
    }));
    productRepo.findById
      .mockResolvedValueOnce({ ...sampleProduct, categoryId: CATEGORY_ID })
      .mockResolvedValueOnce({ ...sampleProduct, categoryId: "507f1f77bcf86cd799439088" });
    productRepo.update.mockResolvedValueOnce(null);

    await expect(
      service.updateProduct(adminActor, PRODUCT_ID, {
        categoryId: OTHER_CATEGORY_ID,
      })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "Product was modified concurrently; retry the request",
    });

    expect(productRepo.update).toHaveBeenCalledWith(
      PRODUCT_ID,
      { categoryId: OTHER_CATEGORY_ID },
      { expectedCategoryId: CATEGORY_ID }
    );
    expect(guardRepo.acquire).toHaveBeenCalledWith(OTHER_CATEGORY_ID);
    expect(guardRepo.release).toHaveBeenCalledWith(OTHER_CATEGORY_ID);
    expect(guardRepo.release).not.toHaveBeenCalledWith(CATEGORY_ID);
  });

  it("rolls back newly acquired reference and returns 404 when product is concurrently deleted during update", async () => {
    const OTHER_CATEGORY_ID = "507f1f77bcf86cd799439099";
    categoryRepo.findById.mockImplementation(async (id: string) => ({
      _id: id,
      name: "Category",
      slug: "category",
      status: "active",
    }));
    productRepo.findById
      .mockResolvedValueOnce({ ...sampleProduct, categoryId: CATEGORY_ID })
      .mockResolvedValueOnce(null);
    productRepo.update.mockResolvedValueOnce(null);

    await expect(
      service.updateProduct(adminActor, PRODUCT_ID, {
        categoryId: OTHER_CATEGORY_ID,
      })
    ).rejects.toMatchObject({
      statusCode: 404,
      message: "Product not found",
    });

    expect(guardRepo.release).toHaveBeenCalledWith(OTHER_CATEGORY_ID);
    expect(guardRepo.release).not.toHaveBeenCalledWith(CATEGORY_ID);
  });

  it("does not release category reference when conditional delete fails (404 or 409)", async () => {
    productRepo.findById
      .mockResolvedValueOnce({ ...sampleProduct, categoryId: CATEGORY_ID })
      .mockResolvedValueOnce(null);
    productRepo.delete.mockResolvedValueOnce(false);

    await expect(service.deleteProduct(adminActor, PRODUCT_ID)).rejects.toMatchObject({
      statusCode: 404,
      message: "Product not found",
    });
    expect(guardRepo.release).not.toHaveBeenCalled();

    productRepo.findById
      .mockResolvedValueOnce({ ...sampleProduct, categoryId: CATEGORY_ID })
      .mockResolvedValueOnce({ ...sampleProduct, categoryId: "507f1f77bcf86cd799439088" });
    productRepo.delete.mockResolvedValueOnce(false);

    await expect(service.deleteProduct(adminActor, PRODUCT_ID)).rejects.toMatchObject({
      statusCode: 409,
      message: "Product was modified concurrently; retry the request",
    });
    expect(guardRepo.release).not.toHaveBeenCalled();
  });
  // ── Store product assignment & management ────────────────────────────────

  const assignmentInput = {
    storeId: STORE_ID,
    productId: PRODUCT_ID,
    sellingPrice: "120.50",
    costPrice: "90.00",
    stockQuantity: "10.000",
    lowStockThreshold: "2.000",
  };

  it("assigns a product to a store (admin) after validating store and product", async () => {
    const result = await service.assignProductToStore(adminActor, assignmentInput);

    expect(storeRepo.findById).toHaveBeenCalledWith(STORE_ID);
    expect(productRepo.findById).toHaveBeenCalledWith(PRODUCT_ID);
    expect(storeProductRepo.existsByStoreAndProduct).toHaveBeenCalledWith(STORE_ID, PRODUCT_ID);
    expect(storeProductRepo.create).toHaveBeenCalledWith(assignmentInput);
    expect(result).toEqual(sampleAssignment);
  });

  it("rejects assignment when store does not exist (404)", async () => {
    storeRepo.findById.mockResolvedValue(null);

    await expect(service.assignProductToStore(adminActor, assignmentInput)).rejects.toMatchObject({
      statusCode: 404,
      message: "Store not found",
    });
  });

  it("rejects assignment when product does not exist (404)", async () => {
    productRepo.findById.mockResolvedValue(null);

    await expect(service.assignProductToStore(adminActor, assignmentInput)).rejects.toMatchObject({
      statusCode: 404,
      message: "Product not found",
    });
  });

  it("rejects duplicate assignment with 409 (pre-check)", async () => {
    storeProductRepo.existsByStoreAndProduct.mockResolvedValue(true);

    await expect(service.assignProductToStore(adminActor, assignmentInput)).rejects.toMatchObject({
      statusCode: 409,
      message: "This product is already assigned to the store",
    });
  });

  it("maps Mongo duplicate key (storeId+productId) to 409 on assignment", async () => {
    storeProductRepo.create.mockRejectedValue(
      makeDuplicateError({ storeId: 1, productId: 1 })
    );

    await expect(service.assignProductToStore(adminActor, assignmentInput)).rejects.toMatchObject({
      statusCode: 409,
      message: "This product is already assigned to the store",
    });
  });

  it("rejects assigning an archived/inactive product", async () => {
    productRepo.findById.mockResolvedValue(archivedProduct);

    await expect(service.assignProductToStore(adminActor, assignmentInput)).rejects.toMatchObject({
      statusCode: 400,
      message: "Only active products can be assigned to a store",
    });
  });

  it("enforces store manager ownership on assignment (cannot assign to other store)", async () => {
    await expect(
      service.assignProductToStore(managerActor, {
        ...assignmentInput,
        storeId: STORE_ID_2,
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: "You do not have permission to access another store's products",
    });
    expect(storeProductRepo.create).not.toHaveBeenCalled();
  });

  it("forces store manager to their own store even if storeId is omitted/handled by caller", async () => {
    const result = await service.assignProductToStore(managerActor, assignmentInput);

    expect(storeProductRepo.create).toHaveBeenCalledWith({
      ...assignmentInput,
      storeId: STORE_ID,
    });
    expect(result.storeId).toBe(STORE_ID);
  });

  it("rejects store manager without store assignment", async () => {
    await expect(
      service.assignProductToStore(
        { id: "mgr-x", role: "store_manager", storeId: null },
        assignmentInput
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      message: "Store manager store assignment is missing",
    });
  });

  it("gets a store product for admin and enforces manager ownership", async () => {
    storeProductRepo.findByStoreAndProduct.mockResolvedValue(sampleAssignment);

    const result = await service.getStoreProduct(adminActor, STORE_ID, PRODUCT_ID);
    expect(result).toEqual(sampleAssignment);

    await expect(
      service.getStoreProduct(otherStoreManagerActor, STORE_ID, PRODUCT_ID)
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("rejects store manager listing products for another store (untrusted storeId)", async () => {
    await expect(
      service.getStoreProducts(managerActor, {
        storeId: STORE_ID_2,
        page: 1,
        limit: 10,
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: "You do not have permission to access another store's products",
    });
    expect(storeProductRepo.findAll).not.toHaveBeenCalled();
  });

  it("lists store products for manager using own store scope and supports filters", async () => {
    const result = await service.getStoreProducts(managerActor, {
      availability: "available",
      isFeatured: true,
      minPrice: "10.00",
      maxPrice: "200.00",
      page: 1,
      limit: 10,
    });

    expect(storeRepo.findById).toHaveBeenCalledWith(STORE_ID);
    expect(storeProductRepo.findAll).toHaveBeenCalledWith({
      availability: "available",
      isFeatured: true,
      minPrice: "10.00",
      maxPrice: "200.00",
      page: 1,
      limit: 10,
      storeId: STORE_ID,
    });
    expect(result.total).toBe(1);
  });

  it("rejects customer from management listing", async () => {
    await expect(
      service.getStoreProducts(customerActor as any, { storeId: STORE_ID })
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("updates store product (full update) for owning manager", async () => {
    storeProductRepo.findById.mockResolvedValue(sampleAssignment);
    const result = await service.updateStoreProduct(managerActor, ASSIGNMENT_ID, { isFeatured: true });
    expect(storeProductRepo.update).toHaveBeenCalledWith(ASSIGNMENT_ID, { isFeatured: true });
    expect(result.isFeatured).toBe(true);
  });


  it("admin/manager store-product responses retain inventory and cost fields", async () => {
    storeProductRepo.findByStoreAndProduct.mockResolvedValue(sampleAssignment);
    const adminResult = await service.getStoreProduct(adminActor, STORE_ID, PRODUCT_ID);
    expect(adminResult.costPrice).toBe("90.00");
    expect(adminResult.stockQuantity).toBe("10.000");
    expect(adminResult.lowStockThreshold).toBe("2.000");

    const managerResult = await service.getStoreProducts(managerActor, { storeId: STORE_ID });
    expect(managerResult.storeProducts[0].costPrice).toBe("90.00");
    expect(managerResult.storeProducts[0].stockQuantity).toBe("10.000");
    expect(managerResult.storeProducts[0].lowStockThreshold).toBe("2.000");
  });
  it("rejects store product update for manager from another store (404 to avoid ID enumeration)", async () => {
    storeProductRepo.findById.mockResolvedValue({ ...sampleAssignment, storeId: STORE_ID });
    await expect(
      service.updateStoreProduct(otherStoreManagerActor, ASSIGNMENT_ID, { isFeatured: true })
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(storeProductRepo.update).not.toHaveBeenCalled();
  });

  it("updates pricing, inventory, availability, and featured via dedicated methods", async () => {
    storeProductRepo.findById.mockResolvedValue(sampleAssignment);

    await service.updateStoreProductPricing(managerActor, ASSIGNMENT_ID, { sellingPrice: "130.00" });
    expect(storeProductRepo.updatePricing).toHaveBeenCalledWith(ASSIGNMENT_ID, { sellingPrice: "130.00" });

    await service.updateStoreProductInventory(managerActor, ASSIGNMENT_ID, { stockQuantity: "20.000" });
    expect(storeProductRepo.updateInventory).toHaveBeenCalledWith(ASSIGNMENT_ID, { stockQuantity: "20.000" });

    await service.updateStoreProductAvailability(managerActor, ASSIGNMENT_ID, "out_of_stock");
    expect(storeProductRepo.updateAvailability).toHaveBeenCalledWith(ASSIGNMENT_ID, "out_of_stock");

    await service.updateStoreProductFeatured(managerActor, ASSIGNMENT_ID, true);
    expect(storeProductRepo.updateFeatured).toHaveBeenCalledWith(ASSIGNMENT_ID, true);
  });

  it("rejects invalid pricing/inventory update payloads", async () => {
    storeProductRepo.findById.mockResolvedValue(sampleAssignment);
    await expect(service.updateStoreProductPricing(managerActor, ASSIGNMENT_ID, {})).rejects.toMatchObject({ statusCode: 400 });
    await expect(service.updateStoreProductInventory(managerActor, ASSIGNMENT_ID, {})).rejects.toMatchObject({ statusCode: 400 });
  });

  it("removes store product assignment (manager-owned)", async () => {
    storeProductRepo.findById.mockResolvedValue(sampleAssignment);
    const result = await service.removeStoreProduct(managerActor, ASSIGNMENT_ID);
    expect(storeProductRepo.delete).toHaveBeenCalledWith(ASSIGNMENT_ID);
    expect(result.message).toMatch(/removed/i);
  });

  it("returns 404 when removing missing store product assignment", async () => {
    storeProductRepo.findById.mockResolvedValue(null);
    await expect(service.removeStoreProduct(adminActor, ASSIGNMENT_ID)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("returns customer store products without sensitive/internal fields using repository aggregation", async () => {
    storeProductRepo.findCustomerCatalogue.mockResolvedValue({
      storeProducts: [
        {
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
            brand: "Farm",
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
        },
      ],
      total: 1,
      page: 1,
      limit: 10,
    });

    const result = await service.getStoreProductsForCustomer({ storeId: STORE_ID, page: 1, limit: 10 });

    expect(storeRepo.findById).toHaveBeenCalledWith(STORE_ID);
    expect(storeProductRepo.findCustomerCatalogue).toHaveBeenCalledWith({
      storeId: STORE_ID,
      page: 1,
      limit: 10,
    });
    expect(storeProductRepo.findAll).not.toHaveBeenCalled();
    expect(result.storeProducts).toHaveLength(1);
    const item = result.storeProducts[0] as any;
    expect(item).not.toHaveProperty("costPrice");
    expect(item).not.toHaveProperty("stockQuantity");
    expect(item).not.toHaveProperty("lowStockThreshold");
    expect(item.sellingPrice).toBe("120.50");
    expect(item.availability).toBe("available");
    expect(item.inStock).toBe(true);
    expect(item.product?.name).toBe("Fresh Apples");
    expect(item.category?.slug).toBe("fruit");
    expect(result.total).toBe(1);
  });

  it("passes customer filters (categoryId/search/sort/isFeatured/minPrice/maxPrice/productId) to aggregation", async () => {
    storeProductRepo.findCustomerCatalogue.mockResolvedValue({
      storeProducts: [],
      total: 0,
      page: 1,
      limit: 10,
    });

    await service.getStoreProductsForCustomer({
      storeId: STORE_ID,
      productId: PRODUCT_ID,
      categoryId: CATEGORY_ID,
      search: "apple",
      sort: "price_desc",
      isFeatured: true,
      minPrice: "10.00",
      maxPrice: "50.00",
      page: 1,
      limit: 10,
    });

    expect(storeProductRepo.findCustomerCatalogue).toHaveBeenCalledWith({
      storeId: STORE_ID,
      productId: PRODUCT_ID,
      categoryId: CATEGORY_ID,
      search: "apple",
      sort: "price_desc",
      isFeatured: true,
      minPrice: "10.00",
      maxPrice: "50.00",
      page: 1,
      limit: 10,
    });
  });

  it("customer listing rejects invalid categoryId", async () => {
    await expect(
      service.getStoreProductsForCustomer({
        storeId: STORE_ID,
        categoryId: "bad-category",
      })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(storeProductRepo.findCustomerCatalogue).not.toHaveBeenCalled();
  });

  it("customer single product lookup returns safe enriched projection, accurate inStock, and hides internal fields", async () => {
    storeProductRepo.findByStoreAndProduct.mockResolvedValue(sampleAssignment);
    const ok = await service.getStoreProductForCustomer(STORE_ID, PRODUCT_ID);
    expect(ok).not.toHaveProperty("costPrice");
    expect(ok).not.toHaveProperty("stockQuantity");
    expect(ok).not.toHaveProperty("lowStockThreshold");
    expect(ok.sellingPrice).toBe("120.50");
    expect(ok.availability).toBe("available");
    expect(ok.inStock).toBe(true);
    expect(ok.product).toEqual({
      _id: PRODUCT_ID,
      name: "Fresh Apples",
      slug: "fresh-apples",
      description: "Crisp apples",
      brand: "Farm",
      unit: "kg",
      images: [],
      categoryId: CATEGORY_ID,
    });
    expect(ok.category).toEqual({
      _id: CATEGORY_ID,
      name: "Fruit",
      slug: "fruit",
    });

    // Zero stockQuantity (Decimal128 strings "0" and "0.000") must report inStock: false
    storeProductRepo.findByStoreAndProduct.mockResolvedValue({
      ...sampleAssignment,
      stockQuantity: "0",
    });
    expect((await service.getStoreProductForCustomer(STORE_ID, PRODUCT_ID)).inStock).toBe(false);

    storeProductRepo.findByStoreAndProduct.mockResolvedValue({
      ...sampleAssignment,
      stockQuantity: "0.000",
    });
    expect((await service.getStoreProductForCustomer(STORE_ID, PRODUCT_ID)).inStock).toBe(false);

    storeProductRepo.findByStoreAndProduct.mockResolvedValue({ ...sampleAssignment, availability: "unavailable" });
    await expect(service.getStoreProductForCustomer(STORE_ID, PRODUCT_ID)).rejects.toMatchObject({ statusCode: 404 });

    productRepo.findById.mockResolvedValue(archivedProduct);
    await expect(service.getStoreProductForCustomer(STORE_ID, PRODUCT_ID)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("customer single product lookup hides products with inactive or missing categories (404) without mutating records", async () => {
    storeProductRepo.findByStoreAndProduct.mockResolvedValue(sampleAssignment);
    categoryRepo.findById.mockResolvedValue({
      _id: CATEGORY_ID,
      name: "Fruit",
      slug: "fruit",
      status: "inactive",
    });

    await expect(service.getStoreProductForCustomer(STORE_ID, PRODUCT_ID)).rejects.toMatchObject({
      statusCode: 404,
      message: "Product is not available in this store",
    });
    expect(categoryRepo.findById).toHaveBeenCalledWith(CATEGORY_ID);
    expect(storeProductRepo.findByStoreAndProduct).not.toHaveBeenCalled();

    categoryRepo.findById.mockResolvedValue(null);
    await expect(service.getStoreProductForCustomer(STORE_ID, PRODUCT_ID)).rejects.toMatchObject({
      statusCode: 404,
    });
    expect(productRepo.update).not.toHaveBeenCalled();
    expect(productRepo.archive).not.toHaveBeenCalled();
    expect(productRepo.delete).not.toHaveBeenCalled();
  });

  it("customer listing rejects missing/invalid storeId", async () => {
    await expect(service.getStoreProductsForCustomer({} as any)).rejects.toMatchObject({ statusCode: 400 });
    await expect(service.getStoreProductsForCustomer({ storeId: "bad" } as any)).rejects.toMatchObject({ statusCode: 400 });
    expect(storeProductRepo.findCustomerCatalogue).not.toHaveBeenCalled();
  });

  it("customer listing excludes inactive and suspended stores (404)", async () => {
    storeRepo.findById.mockResolvedValue({ ...sampleStore, status: "inactive" });
    await expect(service.getStoreProductsForCustomer({ storeId: STORE_ID })).rejects.toMatchObject({ statusCode: 404 });

    storeRepo.findById.mockResolvedValue({ ...sampleStore, status: "suspended" });
    await expect(service.getStoreProductsForCustomer({ storeId: STORE_ID })).rejects.toMatchObject({ statusCode: 404 });

    expect(storeProductRepo.findCustomerCatalogue).not.toHaveBeenCalled();
  });

  it("customer listing and single lookup serve active stores", async () => {
    storeRepo.findById.mockResolvedValue(sampleStore);
    storeProductRepo.findByStoreAndProduct.mockResolvedValue(sampleAssignment);

    const list = await service.getStoreProductsForCustomer({ storeId: STORE_ID });
    expect(storeRepo.findById).toHaveBeenCalledWith(STORE_ID);
    expect(storeProductRepo.findCustomerCatalogue).toHaveBeenCalledWith({ storeId: STORE_ID });
    expect(list.storeProducts).toHaveLength(1);
    expect(list.storeProducts[0]).not.toHaveProperty("costPrice");

    const single = await service.getStoreProductForCustomer(STORE_ID, PRODUCT_ID);
    expect(single.sellingPrice).toBe("120.50");
    expect(single).not.toHaveProperty("stockQuantity");
  });

  it("customer single lookup excludes inactive/suspended stores (404)", async () => {
    storeRepo.findById.mockResolvedValue({ ...sampleStore, status: "inactive" });
    await expect(service.getStoreProductForCustomer(STORE_ID, PRODUCT_ID)).rejects.toMatchObject({ statusCode: 404 });

    storeRepo.findById.mockResolvedValue({ ...sampleStore, status: "suspended" });
    await expect(service.getStoreProductForCustomer(STORE_ID, PRODUCT_ID)).rejects.toMatchObject({ statusCode: 404 });

    expect(storeProductRepo.findByStoreAndProduct).not.toHaveBeenCalled();
  });

  it("returns 404 (not 403) when store manager probes assignment from another store by id", async () => {
    storeProductRepo.findById.mockResolvedValue({ ...sampleAssignment, storeId: STORE_ID_2 });
    await expect(
      service.getStoreProductByIdForActor(managerActor, ASSIGNMENT_ID)
    ).rejects.toMatchObject({ statusCode: 404, message: "Store product assignment not found" });
  });

  it("customer pagination uses aggregation total/page/limit and preserves full page results across pages", async () => {
    // Simulate repo returning already-filtered active+available items and exact total.
    storeProductRepo.findCustomerCatalogue
      .mockResolvedValueOnce({
        storeProducts: [
          { _id: "507f1f77bcf86cd799439101", storeId: STORE_ID, productId: "507f1f77bcf86cd799439201", sellingPrice: "10.00", availability: "available", inStock: true, isFeatured: false, createdAt: NOW, updatedAt: NOW },
          { _id: "507f1f77bcf86cd799439102", storeId: STORE_ID, productId: "507f1f77bcf86cd799439202", sellingPrice: "11.00", availability: "available", inStock: true, isFeatured: false, createdAt: NOW, updatedAt: NOW },
        ],
        total: 3,
        page: 1,
        limit: 2,
      })
      .mockResolvedValueOnce({
        storeProducts: [
          { _id: "507f1f77bcf86cd799439103", storeId: STORE_ID, productId: "507f1f77bcf86cd799439203", sellingPrice: "12.00", availability: "available", inStock: false, isFeatured: false, createdAt: NOW, updatedAt: NOW },
        ],
        total: 3,
        page: 2,
        limit: 2,
      });

    const page1 = await service.getStoreProductsForCustomer({ storeId: STORE_ID, page: 1, limit: 2 });
    const page2 = await service.getStoreProductsForCustomer({ storeId: STORE_ID, page: 2, limit: 2 });

    expect(storeProductRepo.findCustomerCatalogue).toHaveBeenNthCalledWith(1, { storeId: STORE_ID, page: 1, limit: 2 });
    expect(storeProductRepo.findCustomerCatalogue).toHaveBeenNthCalledWith(2, { storeId: STORE_ID, page: 2, limit: 2 });

    expect(page1.total).toBe(3);
    expect(page1.limit).toBe(2);
    expect(page1.page).toBe(1);
    expect(page1.storeProducts).toHaveLength(2); // full page
    expect(page1.storeProducts.every((p: any) => !("costPrice" in p) && !("stockQuantity" in p) && !("lowStockThreshold" in p))).toBe(true);

    expect(page2.total).toBe(3);
    expect(page2.page).toBe(2);
    expect(page2.storeProducts).toHaveLength(1);

    const ids = [...page1.storeProducts.map((p) => p._id), ...page2.storeProducts.map((p) => p._id)];
    expect(new Set(ids).size).toBe(3); // no duplicates/missing across pages
  });

  it("admin can list/get globally; manager cannot access global product catalogue", async () => {
    await service.getAllProducts(adminActor, { page: 1, limit: 10 });
    expect(productRepo.findAll).toHaveBeenCalled();

    await expect(service.getAllProducts(managerActor, {})).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.getProductById(managerActor, PRODUCT_ID)).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.getProductBySlug(managerActor, "fresh-apples")).rejects.toMatchObject({ statusCode: 403 });
    await expect(service.getProductBySku(managerActor, "APP-001")).rejects.toMatchObject({ statusCode: 403 });
  });
});
