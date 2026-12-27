import { describe, it, expect, vi, afterEach } from "vitest";

import * as keyedLock from "../src/utils/keyed-lock.js";
import { runExclusive } from "../src/utils/keyed-lock.js";
import { CategoryService } from "../src/modules/categories/category.service.js";
import { ProductService } from "../src/modules/products/product.service.js";
import type { CategoryRepository } from "../src/modules/categories/category.repository.js";
import type { ProductRepository } from "../src/modules/products/product.repository.js";
import type { StoreProductRepository } from "../src/modules/products/store-product.repository.js";
import type { Category } from "../src/modules/categories/category.types.js";
import type { Product } from "../src/modules/products/product.types.js";

const CATEGORY_A = "507f1f77bcf86cd799439011";
const CATEGORY_B = "507f1f77bcf86cd799439012";
const CATEGORY_C = "507f1f77bcf86cd799439014";
const PRODUCT_ID = "507f1f77bcf86cd799439013";
const NOW = new Date("2026-01-01T00:00:00.000Z");
const adminActor = { id: "admin-1", role: "admin" };

const createInMemoryGuardRepo = (initialCounts: Record<string, number> = {}) => {
  const guards = new Map<
    string,
    { _id: string; refCount: number; state: "active" | "deleting" | "deleted"; updatedAt: Date }
  >();

  for (const [id, refCount] of Object.entries(initialCounts)) {
    guards.set(id, { _id: id, refCount, state: "active", updatedAt: NOW });
  }

  const getOrThrow = (id: string) => {
    const g = guards.get(id);
    if (!g) {
      throw Object.assign(new Error("Guard missing"), { statusCode: 503 });
    }
    return g;
  };

  return {
    guards,
    get: vi.fn().mockImplementation(async (id: string) => guards.get(id) ?? null),
    ensureActiveGuard: vi.fn().mockImplementation(async (id: string) => {
      const existing = guards.get(id);
      if (existing) return existing;
      const created = { _id: id, refCount: 0, state: "active" as const, updatedAt: NOW };
      guards.set(id, created);
      return created;
    }),
    acquire: vi.fn().mockImplementation(async (id: string) => {
      const g = getOrThrow(id);
      if (g.state === "deleted") {
        throw Object.assign(new Error("Category not found"), { statusCode: 404 });
      }
      if (g.state !== "active") {
        throw Object.assign(new Error("Category reference state is changing"), { statusCode: 409 });
      }
      g.refCount += 1;
      return { ...g };
    }),
    release: vi.fn().mockImplementation(async (id: string) => {
      const g = getOrThrow(id);
      if (g.refCount <= 0) {
        throw Object.assign(new Error("Guard refCount underflow"), { statusCode: 503 });
      }
      g.refCount -= 1;
      return { ...g };
    }),
    beginDelete: vi.fn().mockImplementation(async (id: string) => {
      const g = getOrThrow(id);
      if (g.state !== "active" || g.refCount > 0) {
        throw Object.assign(
          new Error(
            "Cannot delete this category because products are assigned to it. Reassign or delete those products first."
          ),
          { statusCode: 409 }
        );
      }
      g.state = "deleting";
      return { ...g };
    }),
    abortDelete: vi.fn().mockImplementation(async (id: string) => {
      const g = getOrThrow(id);
      g.state = "active";
      return { ...g };
    }),
    completeDelete: vi.fn().mockImplementation(async (id: string) => {
      const g = getOrThrow(id);
      g.state = "deleted";
      return { ...g };
    }),
  };
};

const createDeferred = () => {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const flushMicrotasks = () =>
  new Promise<void>((resolve) => setImmediate(resolve));

const makeCategory = (id: string, status: Category["status"] = "active"): Category => ({
  _id: id,
  name: "Fresh Produce",
  slug: `fresh-produce-${id.slice(-2)}`,
  description: "Fruits and vegetables",
  status,
  createdAt: NOW,
  updatedAt: NOW,
});

const makeProduct = (categoryId: string): Product => ({
  _id: PRODUCT_ID,
  name: "Fresh Apples",
  slug: "fresh-apples",
  sku: "APP-001",
  categoryId,
  unit: "kg",
  images: [],
  tags: [],
  status: "active",
  createdAt: NOW,
  updatedAt: NOW,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("runExclusive", () => {
  it("executes tasks on the same key in FIFO order", async () => {
    const order: string[] = [];
    const gate1 = createDeferred();
    const gate2 = createDeferred();

    const first = runExclusive("fifo", async () => {
      order.push("first:start");
      await gate1.promise;
      order.push("first:end");
      return 1;
    });
    const second = runExclusive("fifo", async () => {
      order.push("second:start");
      await gate2.promise;
      order.push("second:end");
      return 2;
    });
    const third = runExclusive("fifo", async () => {
      order.push("third:start");
      return 3;
    });

    await flushMicrotasks();
    expect(order).toEqual(["first:start"]);

    try {
      gate1.resolve();
      await flushMicrotasks();
      expect(order).toEqual(["first:start", "first:end", "second:start"]);

      gate2.resolve();
      expect(await Promise.all([first, second, third])).toEqual([1, 2, 3]);
      expect(order).toEqual([
        "first:start",
        "first:end",
        "second:start",
        "second:end",
        "third:start",
      ]);
    } finally {
      gate1.resolve();
      gate2.resolve();
    }
  });

  it("releases the key when a task throws and allows subsequent tasks", async () => {
    const failure = new Error("task failed");

    const failed = runExclusive("error-release", async () => {
      throw failure;
    });
    const recovered = runExclusive("error-release", async () => "recovered");
    const afterRecovery = runExclusive("error-release", async () => "done");

    await expect(failed).rejects.toBe(failure);
    expect(await recovered).toBe("recovered");
    expect(await afterRecovery).toBe("done");
  });

  it("runs independent keys concurrently without blocking each other", async () => {
    const started: string[] = [];
    const gateA = createDeferred();

    const taskA = runExclusive("key-a", async () => {
      started.push("a");
      await gateA.promise;
      return "a";
    });
    const taskB = runExclusive("key-b", async () => {
      started.push("b");
      return "b";
    });

    await flushMicrotasks();
    expect(started).toEqual(["a", "b"]);

    try {
      gateA.resolve();
      expect(await Promise.all([taskA, taskB])).toEqual(["a", "b"]);
    } finally {
      gateA.resolve();
    }
  });

  it("cleans up the per-key queue entry only after the last queued task completes", async () => {
    const deleteSpy = vi.spyOn(Map.prototype, "delete");
    const callsForKey = (key: string) =>
      deleteSpy.mock.calls.filter(([candidate]) => candidate === key);

    const gate = createDeferred();
    const first = runExclusive("cleanup", async () => {
      await gate.promise;
    });
    const second = runExclusive("cleanup", async () => {});

    await flushMicrotasks();
    expect(callsForKey("cleanup")).toHaveLength(0);

    try {
      gate.resolve();
      await Promise.all([first, second]);
      expect(callsForKey("cleanup")).toHaveLength(1);

      expect(await runExclusive("cleanup", async () => "again")).toBe("again");
      expect(callsForKey("cleanup")).toHaveLength(2);
    } finally {
      gate.resolve();
      deleteSpy.mockRestore();
    }
  });
});

describe("category deletion vs product category assignment concurrency", () => {
  const createInput = {
    name: "Fresh Apples",
    slug: "fresh-apples",
    sku: "APP-001",
    categoryId: CATEGORY_A,
    unit: "kg" as const,
  };

  it("serializes concurrent createProduct and deleteCategory on the same categoryId", async () => {
    let productsInCategory = 0;
    let categoryStatus: Category["status"] = "active";
    const createGate = createDeferred();
    const createStarted = createDeferred();
    const guardRepo = createInMemoryGuardRepo({ [CATEGORY_A]: 0 });

    const categoryRepo = {
      findById: vi.fn().mockImplementation(async (id: string) =>
        makeCategory(id, categoryStatus)
      ),
      findBySlug: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
      findAll: vi.fn(),
      update: vi.fn(),
      delete: vi.fn().mockResolvedValue(true),
      rollbackCreate: vi.fn().mockResolvedValue(true),
    } as unknown as CategoryRepository;

    const productRepo = {
      findBySlug: vi.fn().mockResolvedValue(null),
      findBySku: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation(async () => {
        createStarted.resolve();
        await createGate.promise;
        productsInCategory += 1;
        categoryStatus = "inactive";
        return makeProduct(CATEGORY_A);
      }),
      countByCategoryId: vi
        .fn()
        .mockImplementation(async () => productsInCategory),
    } as unknown as ProductRepository;

    const categoryService = new CategoryService(
      categoryRepo,
      productRepo,
      guardRepo as never
    );
    const productService = new ProductService(
      productRepo,
      categoryRepo as Pick<CategoryRepository, "findById">,
      undefined,
      undefined,
      guardRepo as never
    );

    const createPromise = productService.createProduct(adminActor, createInput);
    const deletePromise = categoryService.deleteCategory(adminActor, CATEGORY_A);

    await createStarted.promise;
    expect(productRepo.create).toHaveBeenCalledTimes(1);
    expect(categoryRepo.delete).not.toHaveBeenCalled();

    try {
      createGate.resolve();
      await expect(createPromise).resolves.toMatchObject({
        categoryId: CATEGORY_A,
      });
      await expect(deletePromise).rejects.toMatchObject({
        statusCode: 409,
        message:
          "Cannot delete this category because products are assigned to it. Reassign or delete those products first.",
      });
      expect(categoryRepo.delete).not.toHaveBeenCalled();
    } finally {
      createGate.resolve();
    }
  });

  it("serializes concurrent updateProduct reassignment and deleteCategory on the target categoryId", async () => {
    const updateGate = createDeferred();
    const updateStarted = createDeferred();
    let currentCategory = CATEGORY_A;
    let categoryBStatus: Category["status"] = "active";
    const guardRepo = createInMemoryGuardRepo({
      [CATEGORY_A]: 1,
      [CATEGORY_B]: 0,
    });

    const categoryRepo = {
      findById: vi.fn().mockImplementation(async (id: string) =>
        makeCategory(id, id === CATEGORY_B ? categoryBStatus : "active")
      ),
      findBySlug: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
      findAll: vi.fn(),
      update: vi.fn(),
      delete: vi.fn().mockResolvedValue(true),
      rollbackCreate: vi.fn().mockResolvedValue(true),
    } as unknown as CategoryRepository;

    const productRepo = {
      findById: vi.fn().mockImplementation(async () => makeProduct(currentCategory)),
      findBySlug: vi.fn().mockResolvedValue(null),
      findBySku: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockImplementation(async () => {
        updateStarted.resolve();
        await updateGate.promise;
        currentCategory = CATEGORY_B;
        categoryBStatus = "inactive";
        return makeProduct(CATEGORY_B);
      }),
      countByCategoryId: vi
        .fn()
        .mockImplementation(async () =>
          currentCategory === CATEGORY_B ? 1 : 0
        ),
    } as unknown as ProductRepository;

    const categoryService = new CategoryService(
      categoryRepo,
      productRepo,
      guardRepo as never
    );
    const productService = new ProductService(
      productRepo,
      categoryRepo as Pick<CategoryRepository, "findById">,
      undefined,
      undefined,
      guardRepo as never
    );

    const updatePromise = productService.updateProduct(adminActor, PRODUCT_ID, {
      categoryId: CATEGORY_B,
    });
    const deletePromise = categoryService.deleteCategory(adminActor, CATEGORY_B);

    await updateStarted.promise;
    expect(categoryRepo.delete).not.toHaveBeenCalled();

    try {
      updateGate.resolve();
      await expect(updatePromise).resolves.toMatchObject({
        categoryId: CATEGORY_B,
      });
      await expect(deletePromise).rejects.toMatchObject({ statusCode: 409 });
      expect(categoryRepo.delete).not.toHaveBeenCalled();
    } finally {
      updateGate.resolve();
    }
  });

  it("blocks a queued reassignment when deleteCategory removes the target category first", async () => {
    const countGate = createDeferred();
    const countStarted = createDeferred();
    let categoryBDeleted = false;
    const guardRepo = createInMemoryGuardRepo({
      [CATEGORY_A]: 1,
      [CATEGORY_B]: 0,
    });

    const categoryRepo = {
      findById: vi.fn().mockImplementation(async (id: string) => {
        if (id === CATEGORY_B && categoryBDeleted) return null;
        return makeCategory(id, id === CATEGORY_B ? "inactive" : "active");
      }),
      findBySlug: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
      findAll: vi.fn(),
      update: vi.fn(),
      delete: vi.fn().mockImplementation(async (id: string) => {
        if (id === CATEGORY_B) {
          categoryBDeleted = true;
        }
        return true;
      }),
      rollbackCreate: vi.fn().mockResolvedValue(true),
    } as unknown as CategoryRepository;

    const productRepo = {
      findById: vi.fn().mockImplementation(async () => makeProduct(CATEGORY_A)),
      findBySlug: vi.fn().mockResolvedValue(null),
      findBySku: vi.fn().mockResolvedValue(null),
      update: vi.fn(),
      countByCategoryId: vi.fn().mockImplementation(async () => {
        countStarted.resolve();
        await countGate.promise;
        return 0;
      }),
    } as unknown as ProductRepository;

    const categoryService = new CategoryService(
      categoryRepo,
      productRepo,
      guardRepo as never
    );
    const productService = new ProductService(
      productRepo,
      categoryRepo as Pick<CategoryRepository, "findById">,
      undefined,
      undefined,
      guardRepo as never
    );

    const deletePromise = categoryService.deleteCategory(adminActor, CATEGORY_B);
    await countStarted.promise;

    const updatePromise = productService.updateProduct(adminActor, PRODUCT_ID, {
      categoryId: CATEGORY_B,
    });
    await flushMicrotasks();
    expect(productRepo.update).not.toHaveBeenCalled();

    try {
      countGate.resolve();
      await expect(deletePromise).resolves.toEqual({
        message: "Category deleted successfully",
      });
      await expect(updatePromise).rejects.toMatchObject({
        statusCode: 404,
        message: "Category not found",
      });
      expect(productRepo.update).not.toHaveBeenCalled();
    } finally {
      countGate.resolve();
    }
  });

  it("serializes concurrent updateProduct reassignments on the same product without double-release or leaks", async () => {
    let currentCategory = CATEGORY_A;
    const firstGate = createDeferred();
    const firstStarted = createDeferred();
    const guardRepo = createInMemoryGuardRepo({
      [CATEGORY_A]: 1,
      [CATEGORY_B]: 0,
      [CATEGORY_C]: 0,
    });

    const categoryRepo = {
      findById: vi.fn().mockImplementation(async (id: string) => makeCategory(id)),
    } as unknown as CategoryRepository;

    const productRepo = {
      findById: vi.fn().mockImplementation(async () => makeProduct(currentCategory)),
      findBySlug: vi.fn().mockResolvedValue(null),
      findBySku: vi.fn().mockResolvedValue(null),
      update: vi
        .fn()
        .mockImplementationOnce(async (_id: string, data: { categoryId: string }) => {
          firstStarted.resolve();
          await firstGate.promise;
          currentCategory = data.categoryId;
          return makeProduct(currentCategory);
        })
        .mockImplementationOnce(async (_id: string, data: { categoryId: string }) => {
          currentCategory = data.categoryId;
          return makeProduct(currentCategory);
        }),
    } as unknown as ProductRepository;

    const productService = new ProductService(
      productRepo,
      categoryRepo,
      undefined,
      undefined,
      guardRepo as never
    );

    const first = productService.updateProduct(adminActor, PRODUCT_ID, {
      categoryId: CATEGORY_B,
    });
    const second = productService.updateProduct(adminActor, PRODUCT_ID, {
      categoryId: CATEGORY_C,
    });

    await firstStarted.promise;
    try {
      firstGate.resolve();
      await expect(first).resolves.toMatchObject({ categoryId: CATEGORY_B });
      await expect(second).resolves.toMatchObject({ categoryId: CATEGORY_C });
      expect(guardRepo.guards.get(CATEGORY_A)?.refCount).toBe(0);
      expect(guardRepo.guards.get(CATEGORY_B)?.refCount).toBe(0);
      expect(guardRepo.guards.get(CATEGORY_C)?.refCount).toBe(1);
    } finally {
      firstGate.resolve();
    }
  });

  it("serializes concurrent updateProduct and deleteProduct on the same product", async () => {
    let currentCategory: string | null = CATEGORY_A;
    const updateGate = createDeferred();
    const updateStarted = createDeferred();
    const guardRepo = createInMemoryGuardRepo({
      [CATEGORY_A]: 1,
      [CATEGORY_B]: 0,
    });

    const categoryRepo = {
      findById: vi.fn().mockImplementation(async (id: string) => makeCategory(id)),
    } as unknown as CategoryRepository;

    const productRepo = {
      findById: vi.fn().mockImplementation(async () =>
        currentCategory ? makeProduct(currentCategory) : null
      ),
      findBySlug: vi.fn().mockResolvedValue(null),
      findBySku: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockImplementation(async (_id: string, data: { categoryId: string }) => {
        updateStarted.resolve();
        await updateGate.promise;
        currentCategory = data.categoryId;
        return makeProduct(currentCategory);
      }),
      delete: vi.fn().mockImplementation(async () => {
        if (!currentCategory) return false;
        currentCategory = null;
        return true;
      }),
    } as unknown as ProductRepository;

    const storeProductRepo = {
      countByProductId: vi.fn().mockResolvedValue(0),
    } as unknown as StoreProductRepository;

    const productService = new ProductService(
      productRepo,
      categoryRepo,
      storeProductRepo,
      undefined,
      guardRepo as never
    );

    const updatePromise = productService.updateProduct(adminActor, PRODUCT_ID, {
      categoryId: CATEGORY_B,
    });
    const deletePromise = productService.deleteProduct(adminActor, PRODUCT_ID);

    await updateStarted.promise;
    expect(productRepo.delete).not.toHaveBeenCalled();

    try {
      updateGate.resolve();
      await expect(updatePromise).resolves.toMatchObject({ categoryId: CATEGORY_B });
      await expect(deletePromise).resolves.toEqual({
        message: "Product deleted successfully",
      });
      expect(guardRepo.guards.get(CATEGORY_A)?.refCount).toBe(0);
      expect(guardRepo.guards.get(CATEGORY_B)?.refCount).toBe(0);
    } finally {
      updateGate.resolve();
    }
  });
});

describe("cross-instance optimistic concurrency without shared keyed-lock", () => {
  const createCasProductRepo = (initialCategory: string) => {
    let record: Product | null = makeProduct(initialCategory);

    return {
      findById: vi.fn().mockImplementation(async () => (record ? { ...record } : null)),
      findBySlug: vi.fn().mockResolvedValue(null),
      findBySku: vi.fn().mockResolvedValue(null),
      update: vi
        .fn()
        .mockImplementation(
          async (
            _id: string,
            data: { categoryId?: string },
            options?: { expectedCategoryId?: string }
          ) => {
            if (!record) return null;
            if (
              options?.expectedCategoryId !== undefined &&
              record.categoryId !== options.expectedCategoryId
            ) {
              return null;
            }
            record = {
              ...record,
              categoryId: data.categoryId ?? record.categoryId,
            };
            return { ...record };
          }
        ),
      delete: vi
        .fn()
        .mockImplementation(
          async (_id: string, options?: { expectedCategoryId?: string }) => {
            if (!record) return false;
            if (
              options?.expectedCategoryId !== undefined &&
              record.categoryId !== options.expectedCategoryId
            ) {
              return false;
            }
            record = null;
            return true;
          }
        ),
    } as unknown as ProductRepository;
  };

  it("handles two simultaneous category reassignments across instances with 409 and rollback", async () => {
    vi.spyOn(keyedLock, "runExclusive").mockImplementation(async (_k, fn) => fn());
    const guardRepo = createInMemoryGuardRepo({
      [CATEGORY_A]: 1,
      [CATEGORY_B]: 0,
      [CATEGORY_C]: 0,
    });
    const categoryRepo = {
      findById: vi.fn().mockImplementation(async (id: string) => makeCategory(id)),
    } as unknown as CategoryRepository;

    const casRepo = createCasProductRepo(CATEGORY_A);
    const gate = createDeferred();
    const firstAcquired = createDeferred();
    const origUpdate = casRepo.update;
    let firstCall = true;
    casRepo.update = vi.fn().mockImplementation(async (id, data, opts) => {
      if (firstCall) {
        firstCall = false;
        firstAcquired.resolve();
        await gate.promise;
      }
      return origUpdate(id, data, opts);
    });

    const instance1 = new ProductService(casRepo, categoryRepo, undefined, undefined, guardRepo as never);
    const instance2 = new ProductService(casRepo, categoryRepo, undefined, undefined, guardRepo as never);

    const p1 = instance1.updateProduct(adminActor, PRODUCT_ID, { categoryId: CATEGORY_B });
    await firstAcquired.promise;
    // Instance 2 reads CATEGORY_A before instance 1 commits its update, then commits CATEGORY_C first.
    const p2 = instance2.updateProduct(adminActor, PRODUCT_ID, { categoryId: CATEGORY_C });
    await expect(p2).resolves.toMatchObject({ categoryId: CATEGORY_C });

    gate.resolve();
    await expect(p1).rejects.toMatchObject({
      statusCode: 409,
      message: "Product was modified concurrently; retry the request",
    });

    expect(guardRepo.guards.get(CATEGORY_A)?.refCount).toBe(0);
    expect(guardRepo.guards.get(CATEGORY_B)?.refCount).toBe(0);
    expect(guardRepo.guards.get(CATEGORY_C)?.refCount).toBe(1);
  });

  it("handles update vs delete across instances without corrupting reference counts", async () => {
    vi.spyOn(keyedLock, "runExclusive").mockImplementation(async (_k, fn) => fn());
    const guardRepo = createInMemoryGuardRepo({
      [CATEGORY_A]: 1,
      [CATEGORY_B]: 0,
    });
    const categoryRepo = {
      findById: vi.fn().mockImplementation(async (id: string) => makeCategory(id)),
    } as unknown as CategoryRepository;
    const storeProductRepo = {
      countByProductId: vi.fn().mockResolvedValue(0),
    } as unknown as StoreProductRepository;

    const casRepo = createCasProductRepo(CATEGORY_A);
    const gate = createDeferred();
    const deletePaused = createDeferred();
    const origDelete = casRepo.delete;
    casRepo.delete = vi.fn().mockImplementation(async (id, opts) => {
      deletePaused.resolve();
      await gate.promise;
      return origDelete(id, opts);
    });

    const instance1 = new ProductService(casRepo, categoryRepo, storeProductRepo, undefined, guardRepo as never);
    const instance2 = new ProductService(casRepo, categoryRepo, storeProductRepo, undefined, guardRepo as never);

    const deletePromise = instance1.deleteProduct(adminActor, PRODUCT_ID);
    await deletePaused.promise;

    const updatePromise = instance2.updateProduct(adminActor, PRODUCT_ID, { categoryId: CATEGORY_B });
    await expect(updatePromise).resolves.toMatchObject({ categoryId: CATEGORY_B });

    gate.resolve();
    await expect(deletePromise).rejects.toMatchObject({
      statusCode: 409,
      message: "Product was modified concurrently; retry the request",
    });

    expect(guardRepo.guards.get(CATEGORY_A)?.refCount).toBe(0);
    expect(guardRepo.guards.get(CATEGORY_B)?.refCount).toBe(1);
  });

  it("handles two simultaneous deletions across instances with a single guard release", async () => {
    vi.spyOn(keyedLock, "runExclusive").mockImplementation(async (_k, fn) => fn());
    const guardRepo = createInMemoryGuardRepo({ [CATEGORY_A]: 1 });
    const categoryRepo = {
      findById: vi.fn().mockImplementation(async (id: string) => makeCategory(id)),
    } as unknown as CategoryRepository;
    const storeProductRepo = {
      countByProductId: vi.fn().mockResolvedValue(0),
    } as unknown as StoreProductRepository;

    const casRepo = createCasProductRepo(CATEGORY_A);
    const gate = createDeferred();
    const firstPaused = createDeferred();
    const origDelete = casRepo.delete;
    let firstCall = true;
    casRepo.delete = vi.fn().mockImplementation(async (id, opts) => {
      if (firstCall) {
        firstCall = false;
        firstPaused.resolve();
        await gate.promise;
      }
      return origDelete(id, opts);
    });

    const instance1 = new ProductService(casRepo, categoryRepo, storeProductRepo, undefined, guardRepo as never);
    const instance2 = new ProductService(casRepo, categoryRepo, storeProductRepo, undefined, guardRepo as never);

    const d1 = instance1.deleteProduct(adminActor, PRODUCT_ID);
    await firstPaused.promise;
    const d2 = instance2.deleteProduct(adminActor, PRODUCT_ID);

    await expect(d2).resolves.toEqual({ message: "Product deleted successfully" });
    gate.resolve();
    await expect(d1).rejects.toMatchObject({
      statusCode: 404,
      message: "Product not found",
    });

    expect(guardRepo.release).toHaveBeenCalledTimes(1);
    expect(guardRepo.guards.get(CATEGORY_A)?.refCount).toBe(0);
  });
});
