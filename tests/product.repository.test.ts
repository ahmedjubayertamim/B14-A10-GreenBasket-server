import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Db } from "mongodb";

import * as database from "../src/config/database.js";
import { initializeIndexes } from "../src/config/database.js";
import { ProductRepository } from "../src/modules/products/product.repository.js";
import type { Product } from "../src/modules/products/product.types.js";
import { isValidObjectId } from "../src/utils/object-id.js";

const PRODUCT_ID = "507f1f77bcf86cd799439011";
const CATEGORY_ID = "507f1f77bcf86cd799439012";
const OTHER_PRODUCT_ID = "507f1f77bcf86cd799439013";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const sampleProduct: Product = {
  _id: PRODUCT_ID,
  name: "Fresh Organic Apples",
  slug: "fresh-organic-apples",
  sku: "GB-APP-001",
  description: "Crisp red apples",
  brand: "GreenBasket Farms",
  categoryId: CATEGORY_ID,
  unit: "kg",
  images: [],
  tags: ["organic"],
  status: "active",
  createdAt: NOW,
  updatedAt: NOW,
};

const createMockCollection = () => {
  const toArray = vi.fn().mockResolvedValue([sampleProduct]);
  const limit = vi.fn().mockReturnValue({ toArray });
  const skip = vi.fn().mockReturnValue({ limit });
  const sort = vi.fn().mockReturnValue({ skip });

  return {
    collection: {
      insertOne: vi.fn().mockResolvedValue({ acknowledged: true }),
      findOne: vi.fn().mockResolvedValue(sampleProduct),
      find: vi.fn().mockReturnValue({ sort }),
      countDocuments: vi.fn().mockResolvedValue(1),
      findOneAndUpdate: vi.fn().mockResolvedValue(sampleProduct),
      deleteOne: vi.fn().mockResolvedValue({ deletedCount: 1 }),
    },
    cursor: { sort, skip, limit, toArray },
  };
};

describe("ProductRepository", () => {
  let repo: ProductRepository;
  let mock: ReturnType<typeof createMockCollection>;
  let dbCollectionSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    repo = new ProductRepository();
    mock = createMockCollection();
    dbCollectionSpy = vi.fn().mockReturnValue(mock.collection);

    vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: dbCollectionSpy,
    } as unknown as Db);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("should create a product with normalized slug/sku, hex string _id, and defaults", async () => {
    const created = await repo.create({
      name: "Brown Eggs",
      slug: "  Brown-Eggs  ",
      sku: "  gb-egg-12  ",
      categoryId: CATEGORY_ID,
      unit: "dozen",
    });

    expect(dbCollectionSpy).toHaveBeenCalledWith("products");
    expect(isValidObjectId(created._id)).toBe(true);
    expect(created.slug).toBe("brown-eggs");
    expect(created.sku).toBe("GB-EGG-12");
    expect(created.images).toEqual([]);
    expect(created.tags).toEqual([]);
    expect(created.status).toBe("active");
    expect("description" in created).toBe(false);
    expect("brand" in created).toBe(false);
    expect(mock.collection.insertOne).toHaveBeenCalledWith(created);
  });

  it("should propagate MongoDB duplicate-key errors (11000)", async () => {
    const dupError = Object.assign(new Error("duplicate key"), {
      code: 11000,
      keyPattern: { sku: 1 },
    });
    mock.collection.insertOne.mockRejectedValueOnce(dupError);

    await expect(
      repo.create({
        name: "Brown Eggs",
        slug: "brown-eggs",
        sku: "GB-EGG-12",
        categoryId: CATEGORY_ID,
        unit: "dozen",
      })
    ).rejects.toMatchObject({ code: 11000, keyPattern: { sku: 1 } });
  });

  it("should return null on findById for invalid ObjectId without querying DB", async () => {
    const result = await repo.findById("not-an-id");

    expect(result).toBeNull();
    expect(mock.collection.findOne).not.toHaveBeenCalled();
  });

  it("should normalize slug and sku in findBySlug and findBySku", async () => {
    await repo.findBySlug("  Fresh-Organic-Apples ");
    expect(mock.collection.findOne).toHaveBeenCalledWith({
      slug: "fresh-organic-apples",
    });

    await repo.findBySku("  gb-app-001 ");
    expect(mock.collection.findOne).toHaveBeenCalledWith({
      sku: "GB-APP-001",
    });
  });

  it("should filter, escape regex search, sort newest first, and clamp pagination in findAll", async () => {
    const result = await repo.findAll({
      categoryId: CATEGORY_ID,
      unit: "kg",
      status: "active",
      brand: "GreenBasket (BD)",
      search: "apple+1.*",
      page: 0,
      limit: 500,
    });

    expect(mock.collection.find).toHaveBeenCalledWith({
      categoryId: CATEGORY_ID,
      unit: "kg",
      status: "active",
      brand: { $regex: "^GreenBasket \\(BD\\)$", $options: "i" },
      $or: [
        { name: { $regex: "apple\\+1\\.\\*", $options: "i" } },
        { slug: { $regex: "apple\\+1\\.\\*", $options: "i" } },
        { sku: { $regex: "apple\\+1\\.\\*", $options: "i" } },
        { brand: { $regex: "apple\\+1\\.\\*", $options: "i" } },
        { tags: { $regex: "apple\\+1\\.\\*", $options: "i" } },
      ],
    });
    expect(mock.cursor.sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(mock.cursor.skip).toHaveBeenCalledWith(0);
    expect(mock.cursor.limit).toHaveBeenCalledWith(100);
    expect(result).toEqual({
      products: [sampleProduct],
      total: 1,
      page: 1,
      limit: 100,
    });
  });

  it("should return empty results in findAll for an invalid categoryId without querying DB", async () => {
    const result = await repo.findAll({ categoryId: "bad-id", page: 2, limit: 5 });

    expect(result).toEqual({ products: [], total: 0, page: 2, limit: 5 });
    expect(mock.collection.find).not.toHaveBeenCalled();
  });

  it("should update fields with normalized slug/sku and updatedAt timestamp", async () => {
    await repo.update(PRODUCT_ID, {
      slug: "  New-Slug ",
      sku: "  gb-new-01 ",
      status: "inactive",
    });

    expect(mock.collection.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: PRODUCT_ID },
      {
        $set: {
          slug: "new-slug",
          sku: "GB-NEW-01",
          status: "inactive",
          updatedAt: expect.any(Date),
        },
      },
      { returnDocument: "after" }
    );
  });

  it("should archive a product by setting status to archived", async () => {
    await repo.archive(PRODUCT_ID);

    expect(mock.collection.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: PRODUCT_ID },
      {
        $set: {
          status: "archived",
          updatedAt: expect.any(Date),
        },
      },
      { returnDocument: "after" }
    );
  });

  it("should handle delete for valid and invalid IDs", async () => {
    expect(await repo.delete("bad-id")).toBe(false);
    expect(mock.collection.deleteOne).not.toHaveBeenCalled();

    expect(await repo.delete(PRODUCT_ID)).toBe(true);
    expect(mock.collection.deleteOne).toHaveBeenCalledWith({ _id: PRODUCT_ID });

    mock.collection.deleteOne.mockResolvedValueOnce({ deletedCount: 0 });
    expect(await repo.delete(OTHER_PRODUCT_ID)).toBe(false);
  });

  it("should check existsBySlug and existsBySku with excludeId support", async () => {
    await repo.existsBySlug("  Fresh-Apples ", PRODUCT_ID);
    expect(mock.collection.countDocuments).toHaveBeenCalledWith(
      { slug: "fresh-apples", _id: { $ne: PRODUCT_ID } },
      { limit: 1 }
    );

    mock.collection.countDocuments.mockResolvedValueOnce(0);
    expect(await repo.existsBySku("  gb-app-001 ", PRODUCT_ID)).toBe(false);
    expect(mock.collection.countDocuments).toHaveBeenLastCalledWith(
      { sku: "GB-APP-001", _id: { $ne: PRODUCT_ID } },
      { limit: 1 }
    );
  });

  it("supports expectedCategoryId conditional update and delete", async () => {
    mock.collection.findOneAndUpdate.mockResolvedValueOnce(null);
    const updated = await repo.update(
      PRODUCT_ID,
      { categoryId: "507f1f77bcf86cd799439099" },
      { expectedCategoryId: CATEGORY_ID }
    );
    expect(updated).toBeNull();
    expect(mock.collection.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: PRODUCT_ID, categoryId: CATEGORY_ID },
      {
        $set: {
          categoryId: "507f1f77bcf86cd799439099",
          updatedAt: expect.any(Date),
        },
      },
      { returnDocument: "after" }
    );

    mock.collection.deleteOne.mockResolvedValueOnce({ deletedCount: 0 });
    const deleted = await repo.delete(PRODUCT_ID, {
      expectedCategoryId: CATEGORY_ID,
    });
    expect(deleted).toBe(false);
    expect(mock.collection.deleteOne).toHaveBeenCalledWith({
      _id: PRODUCT_ID,
      categoryId: CATEGORY_ID,
    });
  });

  it("should register required idempotent indexes for products and store_products", async () => {
    const calls: Array<{
      collection: string;
      spec: Record<string, unknown>;
      options: Record<string, unknown>;
    }> = [];

    const mockDb = {
      collection: (name: string) => ({
        createIndex: vi.fn(
          async (
            spec: Record<string, unknown>,
            options: Record<string, unknown>
          ) => {
            calls.push({ collection: name, spec, options });
            return options.name;
          }
        ),
      }),
    } as unknown as Db;

    await initializeIndexes(mockDb);

    expect(calls).toEqual(
      expect.arrayContaining([
        {
          collection: "products",
          spec: { slug: 1 },
          options: { unique: true, name: "unique_product_slug" },
        },
        {
          collection: "products",
          spec: { sku: 1 },
          options: { unique: true, name: "unique_product_sku" },
        },
        {
          collection: "products",
          spec: { categoryId: 1, status: 1 },
          options: { name: "product_category_status_idx" },
        },
        {
          collection: "products",
          spec: { status: 1, createdAt: -1 },
          options: { name: "product_status_createdAt_idx" },
        },
        {
          collection: "store_products",
          spec: { storeId: 1, productId: 1 },
          options: { unique: true, name: "unique_store_product" },
        },
        {
          collection: "store_products",
          spec: { storeId: 1, availability: 1 },
          options: { name: "store_product_store_availability_idx" },
        },
        {
          collection: "store_products",
          spec: { storeId: 1, isFeatured: 1 },
          options: { name: "store_product_store_featured_idx" },
        },
        {
          collection: "store_products",
          spec: { productId: 1 },
          options: { name: "store_product_productId_idx" },
        },
        {
          collection: "store_products",
          spec: { storeId: 1, sellingPrice: 1 },
          options: { name: "store_product_store_sellingPrice_idx" },
        },
        {
          collection: "store_products",
          spec: { storeId: 1, createdAt: -1 },
          options: { name: "store_product_store_createdAt_idx" },
        },
      ])
    );
  });
});
