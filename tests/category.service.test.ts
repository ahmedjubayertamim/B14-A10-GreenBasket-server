import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { CategoryService } from "../src/modules/categories/category.service.js";
import { CategoryRepository } from "../src/modules/categories/category.repository.js";
import { ProductRepository } from "../src/modules/products/product.repository.js";
import type { Category } from "../src/modules/categories/category.types.js";

const CATEGORY_ID = "507f1f77bcf86cd799439011";
const OTHER_CATEGORY_ID = "507f1f77bcf86cd799439012";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const adminActor = { id: "admin-1", role: "admin" };
const managerActor = { id: "mgr-1", role: "store_manager" };
const customerActor = { id: "cust-1", role: "customer" };

const activeCategory: Category = {
  _id: CATEGORY_ID,
  name: "Fresh Produce",
  slug: "fresh-produce",
  description: "Fruits and vegetables",
  status: "active",
  createdAt: NOW,
  updatedAt: NOW,
};

const inactiveCategory: Category = {
  ...activeCategory,
  status: "inactive",
};

const createInput = {
  name: "Fresh Produce",
  slug: "fresh-produce",
};

const makeDuplicateError = (keyPattern: Record<string, unknown>) =>
  Object.assign(new Error("E11000 duplicate key error"), {
    code: 11000,
    keyPattern,
  });

describe("CategoryService", () => {
  let categoryRepo: {
    create: ReturnType<typeof vi.fn>;
    findById: ReturnType<typeof vi.fn>;
    findBySlug: ReturnType<typeof vi.fn>;
    findAll: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
    rollbackCreate: ReturnType<typeof vi.fn>;
    existsBySlug: ReturnType<typeof vi.fn>;
  };
  let productRepo: { countByCategoryId: ReturnType<typeof vi.fn> };
  let guardRepo: {
    get: ReturnType<typeof vi.fn>;
    ensureActiveGuard: ReturnType<typeof vi.fn>;
    beginDelete: ReturnType<typeof vi.fn>;
    abortDelete: ReturnType<typeof vi.fn>;
    completeDelete: ReturnType<typeof vi.fn>;
  };
  let service: CategoryService;

  beforeEach(() => {
    categoryRepo = {
      create: vi.fn().mockResolvedValue(activeCategory),
      findById: vi.fn().mockResolvedValue(activeCategory),
      findBySlug: vi.fn().mockResolvedValue(null),
      findAll: vi.fn().mockResolvedValue({
        categories: [activeCategory],
        total: 1,
        page: 1,
        limit: 10,
      }),
      update: vi.fn().mockResolvedValue({ ...activeCategory, name: "Updated" }),
      delete: vi.fn().mockResolvedValue(true),
      rollbackCreate: vi.fn().mockResolvedValue(true),
      existsBySlug: vi.fn().mockResolvedValue(false),
    };

    productRepo = {
      countByCategoryId: vi.fn().mockResolvedValue(0),
    };

    guardRepo = {
      get: vi.fn().mockResolvedValue({
        _id: CATEGORY_ID,
        refCount: 0,
        state: "active",
        updatedAt: NOW,
      }),
      ensureActiveGuard: vi.fn().mockResolvedValue({
        _id: CATEGORY_ID,
        refCount: 0,
        state: "active",
        updatedAt: NOW,
      }),
      beginDelete: vi.fn().mockResolvedValue({
        _id: CATEGORY_ID,
        refCount: 0,
        state: "deleting",
        updatedAt: NOW,
      }),
      abortDelete: vi.fn().mockResolvedValue({
        _id: CATEGORY_ID,
        refCount: 0,
        state: "active",
        updatedAt: NOW,
      }),
      completeDelete: vi.fn().mockResolvedValue({
        _id: CATEGORY_ID,
        refCount: 0,
        state: "deleted",
        updatedAt: NOW,
      }),
    };

    service = new CategoryService(
      categoryRepo as unknown as CategoryRepository,
      productRepo as unknown as ProductRepository,
      guardRepo as never
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("creates a category for admin when slug is unique", async () => {
    const result = await service.createCategory(adminActor, createInput);

    expect(categoryRepo.findBySlug).toHaveBeenCalledWith("fresh-produce");
    expect(categoryRepo.create).toHaveBeenCalledWith(createInput);
    expect(guardRepo.ensureActiveGuard).toHaveBeenCalledWith(CATEGORY_ID);
    expect(result).toEqual(activeCategory);
  });

  it("rolls back category creation when guard initialization fails", async () => {
    const guardError = new Error("guard init failed");
    guardRepo.ensureActiveGuard.mockRejectedValue(guardError);

    await expect(service.createCategory(adminActor, createInput)).rejects.toBe(
      guardError
    );
    expect(categoryRepo.rollbackCreate).toHaveBeenCalledWith(CATEGORY_ID);
  });

  it("rejects category creation for non-admin", async () => {
    for (const actor of [managerActor, customerActor]) {
      await expect(service.createCategory(actor, createInput)).rejects.toMatchObject({
        statusCode: 403,
      });
    }
    expect(categoryRepo.create).not.toHaveBeenCalled();
  });

  it("rejects duplicate slug on create and maps Mongo 11000 to 409", async () => {
    categoryRepo.findBySlug.mockResolvedValue(activeCategory);
    await expect(service.createCategory(adminActor, createInput)).rejects.toMatchObject({
      statusCode: 409,
      message: "A category with this slug already exists",
    });

    categoryRepo.findBySlug.mockResolvedValue(null);
    categoryRepo.create.mockRejectedValue(makeDuplicateError({ slug: 1 }));
    await expect(service.createCategory(adminActor, createInput)).rejects.toMatchObject({
      statusCode: 409,
      message: "A category with this slug already exists",
    });
  });

  it("lists all categories for admin (including inactive)", async () => {
    const query = { status: "inactive" as const, search: "fruit", page: 2, limit: 5 };
    const result = await service.getAllCategories(adminActor, query);

    expect(categoryRepo.findAll).toHaveBeenCalledWith(query);
    expect(result.total).toBe(1);
    await expect(service.getAllCategories(managerActor, {})).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it("gets category by id for admin and rejects invalid/missing ids", async () => {
    expect(await service.getCategoryById(adminActor, CATEGORY_ID)).toEqual(activeCategory);
    await expect(service.getCategoryById(managerActor, CATEGORY_ID)).rejects.toMatchObject({
      statusCode: 403,
    });
    await expect(service.getCategoryById(adminActor, "bad-id")).rejects.toMatchObject({
      statusCode: 400,
    });

    categoryRepo.findById.mockResolvedValue(null);
    await expect(service.getCategoryById(adminActor, CATEGORY_ID)).rejects.toMatchObject({
      statusCode: 404,
      message: "Category not found",
    });
  });

  it("public listing forces active status (ignores client-supplied status)", async () => {
    const result = await service.getPublicCategories({
      status: "inactive",
      search: "fresh",
      page: 1,
      limit: 20,
    });

    expect(categoryRepo.findAll).toHaveBeenCalledWith({
      status: "active",
      search: "fresh",
      page: 1,
      limit: 20,
    });
    expect(result.categories).toEqual([activeCategory]);
  });

  it("public get by id hides inactive and missing categories (404)", async () => {
    expect(await service.getPublicCategoryById(CATEGORY_ID)).toEqual(activeCategory);

    categoryRepo.findById.mockResolvedValue(inactiveCategory);
    await expect(service.getPublicCategoryById(CATEGORY_ID)).rejects.toMatchObject({
      statusCode: 404,
      message: "Category not found",
    });

    categoryRepo.findById.mockResolvedValue(null);
    await expect(service.getPublicCategoryById(CATEGORY_ID)).rejects.toMatchObject({
      statusCode: 404,
    });
    await expect(service.getPublicCategoryById("bad-id")).rejects.toMatchObject({
      statusCode: 400,
    });
  });

  it("updates a category for admin and validates slug conflicts", async () => {
    categoryRepo.findBySlug.mockResolvedValue({ ...activeCategory, _id: CATEGORY_ID });
    const updated = await service.updateCategory(adminActor, CATEGORY_ID, {
      name: "Updated",
      slug: "fresh-produce",
    });

    expect(categoryRepo.update).toHaveBeenCalledWith(CATEGORY_ID, {
      name: "Updated",
      slug: "fresh-produce",
    });
    expect(updated.name).toBe("Updated");

    categoryRepo.findBySlug.mockResolvedValue({
      ...activeCategory,
      _id: OTHER_CATEGORY_ID,
    });
    await expect(
      service.updateCategory(adminActor, CATEGORY_ID, { slug: "taken" })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "A category with this slug already exists",
    });
    expect(categoryRepo.update).toHaveBeenCalledTimes(1);
  });

  it("supports deactivation via PATCH status=inactive", async () => {
    categoryRepo.update.mockResolvedValue(inactiveCategory);
    const result = await service.updateCategory(adminActor, CATEGORY_ID, {
      status: "inactive",
    });

    expect(categoryRepo.update).toHaveBeenCalledWith(CATEGORY_ID, {
      status: "inactive",
    });
    expect(result.status).toBe("inactive");
  });

  it("rejects category update/delete for non-admin", async () => {
    await expect(
      service.updateCategory(customerActor, CATEGORY_ID, { name: "X" })
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      service.deleteCategory(managerActor, CATEGORY_ID)
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(categoryRepo.delete).not.toHaveBeenCalled();
  });

  it("requires deactivation before deleting an active category (409)", async () => {
    categoryRepo.findById.mockResolvedValue(activeCategory);

    await expect(service.deleteCategory(adminActor, CATEGORY_ID)).rejects.toMatchObject({
      statusCode: 409,
      message: "Deactivate the category before deleting it",
    });
    expect(guardRepo.beginDelete).not.toHaveBeenCalled();
    expect(categoryRepo.delete).not.toHaveBeenCalled();
  });

  it("blocks deletion when any product references the category (409)", async () => {
    categoryRepo.findById.mockResolvedValue(inactiveCategory);
    productRepo.countByCategoryId.mockResolvedValue(3);

    await expect(service.deleteCategory(adminActor, CATEGORY_ID)).rejects.toMatchObject({
      statusCode: 409,
      message: "Cannot delete this category because products are assigned to it. Reassign or delete those products first.",
    });
    expect(guardRepo.beginDelete).toHaveBeenCalledWith(CATEGORY_ID);
    expect(productRepo.countByCategoryId).toHaveBeenCalledWith(CATEGORY_ID);
    expect(guardRepo.abortDelete).toHaveBeenCalledWith(CATEGORY_ID);
    expect(categoryRepo.delete).not.toHaveBeenCalled();
  });

  it("deletes an inactive category when no products reference it", async () => {
    categoryRepo.findById.mockResolvedValue(inactiveCategory);

    const result = await service.deleteCategory(adminActor, CATEGORY_ID);

    expect(guardRepo.beginDelete).toHaveBeenCalledWith(CATEGORY_ID);
    expect(productRepo.countByCategoryId).toHaveBeenCalledWith(CATEGORY_ID);
    expect(categoryRepo.delete).toHaveBeenCalledWith(CATEGORY_ID);
    expect(guardRepo.completeDelete).toHaveBeenCalledWith(CATEGORY_ID);
    expect(result).toEqual({ message: "Category deleted successfully" });
  });

  it("returns 404 on deletion of missing category", async () => {
    categoryRepo.findById.mockResolvedValue(null);

    await expect(service.deleteCategory(adminActor, CATEGORY_ID)).rejects.toMatchObject({
      statusCode: 404,
    });
    expect(productRepo.countByCategoryId).not.toHaveBeenCalled();
  });

});

describe("Category deletion / product assignment race protection", () => {
  it("serializes product creation and category deletion on the same categoryId", async () => {
    const { ProductService } = await import("../src/modules/products/product.service.js");
    const NOW = new Date("2026-01-01T00:00:00.000Z");
    let productsInCategory = 0;
    let releaseCreate!: () => void;
    const createGate = new Promise<void>((resolve) => {
      releaseCreate = resolve;
    });
    let signalCreateStarted!: () => void;
    const createStarted = new Promise<void>((resolve) => {
      signalCreateStarted = resolve;
    });

    let categoryStatus: Category["status"] = "active";
    const categoryRepo = {
      findById: vi.fn().mockImplementation(async () => ({
        ...activeCategory,
        status: categoryStatus,
      })),
      findBySlug: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
      findAll: vi.fn(),
      update: vi.fn(),
      delete: vi.fn().mockResolvedValue(true),
      rollbackCreate: vi.fn().mockResolvedValue(true),
      existsBySlug: vi.fn(),
    };
    const guardState = { refCount: 0, state: "active" as "active" | "deleting" | "deleted" };
    const guardRepo = {
      get: vi.fn().mockImplementation(async () => ({
        _id: CATEGORY_ID,
        ...guardState,
        updatedAt: NOW,
      })),
      ensureActiveGuard: vi.fn(),
      acquire: vi.fn().mockImplementation(async () => {
        if (guardState.state !== "active") {
          throw Object.assign(new Error("Guard not active"), { statusCode: 409 });
        }
        guardState.refCount += 1;
        return { _id: CATEGORY_ID, ...guardState, updatedAt: NOW };
      }),
      release: vi.fn().mockImplementation(async () => {
        guardState.refCount = Math.max(0, guardState.refCount - 1);
        return { _id: CATEGORY_ID, ...guardState, updatedAt: NOW };
      }),
      beginDelete: vi.fn().mockImplementation(async () => {
        if (guardState.refCount > 0) {
          throw Object.assign(
            new Error(
              "Cannot delete this category because products are assigned to it. Reassign or delete those products first."
            ),
            { statusCode: 409 }
          );
        }
        guardState.state = "deleting";
        return { _id: CATEGORY_ID, ...guardState, updatedAt: NOW };
      }),
      abortDelete: vi.fn().mockImplementation(async () => {
        guardState.state = "active";
        return { _id: CATEGORY_ID, ...guardState, updatedAt: NOW };
      }),
      completeDelete: vi.fn().mockImplementation(async () => {
        guardState.state = "deleted";
        return { _id: CATEGORY_ID, ...guardState, updatedAt: NOW };
      }),
    };
    const productRepo = {
      create: vi.fn().mockImplementation(async () => {
        signalCreateStarted();
        await createGate;
        productsInCategory += 1;
        categoryStatus = "inactive";
        return {
          _id: "507f1f77bcf86cd799439099",
          name: "Fresh Apples",
          slug: "fresh-apples",
          sku: "APP-001",
          categoryId: CATEGORY_ID,
          unit: "kg",
          images: [],
          tags: [],
          status: "active",
          createdAt: NOW,
          updatedAt: NOW,
        };
      }),
      findById: vi.fn(),
      findBySlug: vi.fn().mockResolvedValue(null),
      findBySku: vi.fn().mockResolvedValue(null),
      findAll: vi.fn(),
      update: vi.fn(),
      archive: vi.fn(),
      delete: vi.fn(),
      existsBySlug: vi.fn(),
      existsBySku: vi.fn(),
      countByCategoryId: vi.fn().mockImplementation(async () => productsInCategory),
    };

    const categoryService = new CategoryService(
      categoryRepo as unknown as CategoryRepository,
      { countByCategoryId: productRepo.countByCategoryId } as unknown as ProductRepository,
      guardRepo as never
    );
    const productService = new ProductService(
      productRepo as unknown as ProductRepository,
      categoryRepo as unknown as CategoryRepository,
      undefined,
      undefined,
      guardRepo as never
    );

    const productPromise = productService.createProduct(adminActor, {
      name: "Fresh Apples",
      slug: "fresh-apples",
      sku: "APP-001",
      categoryId: CATEGORY_ID,
      unit: "kg",
    });

    const deletePromise = categoryService.deleteCategory(adminActor, CATEGORY_ID);

    await createStarted;
    expect(productRepo.create).toHaveBeenCalledTimes(1);
    expect(categoryRepo.delete).not.toHaveBeenCalled();

    releaseCreate();

    await expect(productPromise).resolves.toMatchObject({ categoryId: CATEGORY_ID });
    await expect(deletePromise).rejects.toMatchObject({
      statusCode: 409,
      message: "Cannot delete this category because products are assigned to it. Reassign or delete those products first.",
    });
    expect(categoryRepo.delete).not.toHaveBeenCalled();
  });
});
