import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Decimal128, type Db } from "mongodb";

import * as database from "../src/config/database.js";
import { StoreProductRepository } from "../src/modules/products/store-product.repository.js";
import type { StoreProduct } from "../src/modules/products/store-product.types.js";
import { isValidObjectId } from "../src/utils/object-id.js";

const ASSIGNMENT_ID = "507f1f77bcf86cd799439011";
const STORE_ID = "507f1f77bcf86cd799439012";
const PRODUCT_ID = "507f1f77bcf86cd799439013";
const CATEGORY_ID = "507f1f77bcf86cd799439014";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const sampleCatalogueDoc = {
  _id: ASSIGNMENT_ID,
  storeId: STORE_ID,
  productId: PRODUCT_ID,
  sellingPrice: Decimal128.fromString("120.50"),
  availability: "available" as const,
  inStock: true,
  isFeatured: true,
  product: {
    _id: PRODUCT_ID,
    name: "Fresh Apples",
    slug: "fresh-apples",
    description: "Crisp red apples",
    brand: "Farm",
    unit: "kg" as const,
    images: [{ url: "https://example.com/apple.jpg", isPrimary: true }],
    categoryId: CATEGORY_ID,
  },
  category: {
    _id: CATEGORY_ID,
    name: "Fruits",
    slug: "fruits",
  },
  createdAt: NOW,
  updatedAt: NOW,
};

const sampleDocument: StoreProduct = {
  _id: ASSIGNMENT_ID,
  storeId: STORE_ID,
  productId: PRODUCT_ID,
  sellingPrice: Decimal128.fromString("120.50"),
  costPrice: Decimal128.fromString("95.25"),
  stockQuantity: Decimal128.fromString("42.500"),
  lowStockThreshold: Decimal128.fromString("5.000"),
  availability: "available",
  isFeatured: true,
  createdAt: NOW,
  updatedAt: NOW,
};

const createMockCollection = () => {
  const toArray = vi.fn().mockResolvedValue([sampleDocument]);
  const limit = vi.fn().mockReturnValue({ toArray });
  const skip = vi.fn().mockReturnValue({ limit });
  const sort = vi.fn().mockReturnValue({ skip });

  const aggregateToArray = vi.fn().mockResolvedValue([
    { items: [sampleCatalogueDoc], totalCount: [{ count: 1 }] },
  ]);
  const aggregate = vi.fn().mockReturnValue({ toArray: aggregateToArray });

  return {
    collection: {
      insertOne: vi.fn().mockResolvedValue({ acknowledged: true }),
      findOne: vi.fn().mockResolvedValue(sampleDocument),
      find: vi.fn().mockReturnValue({ sort }),
      countDocuments: vi.fn().mockResolvedValue(1),
      findOneAndUpdate: vi.fn().mockResolvedValue(sampleDocument),
      deleteOne: vi.fn().mockResolvedValue({ deletedCount: 1 }),
      aggregate,
    },
    cursor: { sort, skip, limit, toArray, aggregateToArray },
  };
};

describe("StoreProductRepository", () => {
  let repo: StoreProductRepository;
  let mock: ReturnType<typeof createMockCollection>;
  let dbCollectionSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    repo = new StoreProductRepository();
    mock = createMockCollection();
    dbCollectionSpy = vi.fn().mockReturnValue(mock.collection);

    vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: dbCollectionSpy,
    } as unknown as Db);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("should store Decimal128 values in MongoDB and return exact decimal strings", async () => {
    const record = await repo.create({
      storeId: STORE_ID,
      productId: PRODUCT_ID,
      sellingPrice: "120.50",
      costPrice: "95.25",
      stockQuantity: "42.500",
    });

    expect(dbCollectionSpy).toHaveBeenCalledWith("store_products");
    expect(mock.collection.insertOne).toHaveBeenCalledTimes(1);

    const insertedDoc = mock.collection.insertOne.mock
      .calls[0]?.[0] as StoreProduct;
    expect(isValidObjectId(insertedDoc._id)).toBe(true);
    expect(insertedDoc.sellingPrice).toBeInstanceOf(Decimal128);
    expect(insertedDoc.costPrice).toBeInstanceOf(Decimal128);
    expect(insertedDoc.stockQuantity).toBeInstanceOf(Decimal128);
    expect(insertedDoc.lowStockThreshold).toBeInstanceOf(Decimal128);
    expect(insertedDoc.sellingPrice.toString()).toBe("120.50");
    expect(insertedDoc.costPrice?.toString()).toBe("95.25");
    expect(insertedDoc.stockQuantity.toString()).toBe("42.500");
    expect(insertedDoc.lowStockThreshold.toString()).toBe("0");

    expect(record).toEqual({
      _id: insertedDoc._id,
      storeId: STORE_ID,
      productId: PRODUCT_ID,
      sellingPrice: "120.50",
      costPrice: "95.25",
      stockQuantity: "42.500",
      lowStockThreshold: "0",
      availability: "available",
      isFeatured: false,
      createdAt: insertedDoc.createdAt,
      updatedAt: insertedDoc.updatedAt,
    });
  });

  it("should omit costPrice when not provided", async () => {
    const record = await repo.create({
      storeId: STORE_ID,
      productId: PRODUCT_ID,
      sellingPrice: "10.00",
      stockQuantity: "5",
    });

    const insertedDoc = mock.collection.insertOne.mock
      .calls[0]?.[0] as StoreProduct;
    expect("costPrice" in insertedDoc).toBe(false);
    expect("costPrice" in record).toBe(false);
  });

  it("should propagate MongoDB duplicate-key errors (11000)", async () => {
    const dupError = Object.assign(new Error("duplicate key"), {
      code: 11000,
      keyPattern: { storeId: 1, productId: 1 },
    });
    mock.collection.insertOne.mockRejectedValueOnce(dupError);

    await expect(
      repo.create({
        storeId: STORE_ID,
        productId: PRODUCT_ID,
        sellingPrice: "120.50",
        stockQuantity: "10",
      })
    ).rejects.toMatchObject({
      code: 11000,
      keyPattern: { storeId: 1, productId: 1 },
    });
  });

  it("should guard findById and findByStoreAndProduct against invalid IDs", async () => {
    expect(await repo.findById("bad-id")).toBeNull();
    expect(await repo.findByStoreAndProduct("bad", PRODUCT_ID)).toBeNull();
    expect(await repo.findByStoreAndProduct(STORE_ID, "bad")).toBeNull();
    expect(mock.collection.findOne).not.toHaveBeenCalled();

    const record = await repo.findByStoreAndProduct(STORE_ID, PRODUCT_ID);
    expect(mock.collection.findOne).toHaveBeenCalledWith({
      storeId: STORE_ID,
      productId: PRODUCT_ID,
    });
    expect(record?.sellingPrice).toBe("120.50");
    expect(record?.stockQuantity).toBe("42.500");
  });

  it("should filter with Decimal128 price ranges, boolean isFeatured=false, sort, and pagination", async () => {
    const result = await repo.findAll({
      storeId: STORE_ID,
      productId: PRODUCT_ID,
      availability: "available",
      isFeatured: false,
      minPrice: "10.00",
      maxPrice: "200.99",
      page: 2,
      limit: 20,
    });

    const filterArg = mock.collection.find.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(filterArg.storeId).toBe(STORE_ID);
    expect(filterArg.productId).toBe(PRODUCT_ID);
    expect(filterArg.availability).toBe("available");
    expect(filterArg.isFeatured).toBe(false);

    const sellingPriceFilter = filterArg.sellingPrice as {
      $gte: Decimal128;
      $lte: Decimal128;
    };
    expect(sellingPriceFilter.$gte).toBeInstanceOf(Decimal128);
    expect(sellingPriceFilter.$lte).toBeInstanceOf(Decimal128);
    expect(sellingPriceFilter.$gte.toString()).toBe("10.00");
    expect(sellingPriceFilter.$lte.toString()).toBe("200.99");

    expect(mock.cursor.sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(mock.cursor.skip).toHaveBeenCalledWith(20);
    expect(mock.cursor.limit).toHaveBeenCalledWith(20);
    expect(result).toEqual({
      storeProducts: [
        {
          _id: ASSIGNMENT_ID,
          storeId: STORE_ID,
          productId: PRODUCT_ID,
          sellingPrice: "120.50",
          costPrice: "95.25",
          stockQuantity: "42.500",
          lowStockThreshold: "5.000",
          availability: "available",
          isFeatured: true,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      total: 1,
      page: 2,
      limit: 20,
    });
  });

  it("findCustomerCatalogue uses aggregation (lookup+active match+facet) and returns enriched customer-safe decimals with inStock", async () => {
    const result = await repo.findCustomerCatalogue({
      storeId: STORE_ID,
      categoryId: CATEGORY_ID,
      search: "  app(le)+  ",
      sort: "price_asc",
      isFeatured: true,
      minPrice: "10.00",
      maxPrice: "200.99",
      page: 2,
      limit: 5,
    });

    expect(mock.collection.aggregate).toHaveBeenCalledTimes(1);
    const pipeline = mock.collection.aggregate.mock.calls[0][0] as any[];
    expect(pipeline[0]).toMatchObject({ $match: { storeId: STORE_ID, availability: "available", isFeatured: true } });
    const priceMatch = pipeline[0].$match.sellingPrice;
    expect(priceMatch.$gte).toBeInstanceOf(Decimal128);
    expect(priceMatch.$lte).toBeInstanceOf(Decimal128);
    expect(priceMatch.$gte.toString()).toBe("10.00");
    expect(priceMatch.$lte.toString()).toBe("200.99");

    expect(pipeline[1]).toEqual({ $lookup: { from: "products", localField: "productId", foreignField: "_id", as: "product" } });
    expect(pipeline[2]).toEqual({ $unwind: "$product" });
    expect(pipeline[3]).toEqual({
      $match: {
        "product.status": "active",
        "product.categoryId": CATEGORY_ID,
        $or: [
          { "product.name": { $regex: "app\\(le\\)\\+", $options: "i" } },
          { "product.slug": { $regex: "app\\(le\\)\\+", $options: "i" } },
          { "product.brand": { $regex: "app\\(le\\)\\+", $options: "i" } },
          { "product.tags": { $regex: "app\\(le\\)\\+", $options: "i" } },
        ],
      },
    });
    expect(pipeline[4]).toEqual({ $lookup: { from: "categories", localField: "product.categoryId", foreignField: "_id", as: "category" } });
    expect(pipeline[5]).toEqual({ $unwind: "$category" });
    expect(pipeline[6]).toEqual({ $match: { "category.status": "active" } });
    expect(pipeline[7]).toEqual({ $sort: { sellingPrice: 1, createdAt: -1 } });

    const facet = pipeline[8].$facet;
    expect(facet.items[0]).toEqual({ $skip: 5 });
    expect(facet.items[1]).toEqual({ $limit: 5 });
    // projection must not include internal/cost-inventory fields
    const project = facet.items[2].$project;
    expect(project.costPrice).toBeUndefined();
    expect(project.stockQuantity).toBeUndefined();
    expect(project.lowStockThreshold).toBeUndefined();
    expect(project.sellingPrice).toBe(1);
    expect(project.availability).toBe(1);
    expect(project.isFeatured).toBe(1);
    expect(project.inStock).toEqual({
      $and: [
        { $eq: ["$availability", "available"] },
        { $gt: ["$stockQuantity", Decimal128.fromString("0")] },
      ],
    });
    expect(project.product).toEqual({
      _id: "$product._id",
      name: "$product.name",
      slug: "$product.slug",
      description: "$product.description",
      brand: "$product.brand",
      unit: "$product.unit",
      images: "$product.images",
      categoryId: "$product.categoryId",
    });
    expect(project.category).toEqual({
      _id: "$category._id",
      name: "$category.name",
      slug: "$category.slug",
    });

    expect(result.total).toBe(1);
    expect(result.page).toBe(2);
    expect(result.limit).toBe(5);
    const item = result.storeProducts[0] as any;
    expect(item).not.toHaveProperty("costPrice");
    expect(item).not.toHaveProperty("stockQuantity");
    expect(item).not.toHaveProperty("lowStockThreshold");
    expect(item.sellingPrice).toBe("120.50");
    expect(item.availability).toBe("available");
    expect(item.inStock).toBe(true);
    expect(item.isFeatured).toBe(true);
    expect(item.product).toEqual(sampleCatalogueDoc.product);
    expect(item.category).toEqual(sampleCatalogueDoc.category);
  });

  it("findCustomerCatalogue supports all four sort modes and maps inStock=false accurately", async () => {
    const cases = [
      { sort: "newest" as const, expected: { createdAt: -1 } },
      { sort: "price_asc" as const, expected: { sellingPrice: 1, createdAt: -1 } },
      { sort: "price_desc" as const, expected: { sellingPrice: -1, createdAt: -1 } },
      { sort: "name_asc" as const, expected: { "product.name": 1, createdAt: -1 } },
    ];

    for (const { sort, expected } of cases) {
      mock.collection.aggregate.mockClear();
      mock.cursor.aggregateToArray.mockResolvedValueOnce([
        { items: [{ ...sampleCatalogueDoc, inStock: false }], totalCount: [{ count: 1 }] },
      ]);

      const res = await repo.findCustomerCatalogue({ storeId: STORE_ID, sort });
      const pipeline = mock.collection.aggregate.mock.calls[0][0] as any[];
      expect(pipeline[7]).toEqual({ $sort: expected });
      expect(res.storeProducts[0]?.inStock).toBe(false);
    }
  });

  it("findCustomerCatalogue excludes products in inactive or missing categories before pagination/count", async () => {
    mock.cursor.aggregateToArray.mockResolvedValue([
      { items: [], totalCount: [] },
    ]);

    const result = await repo.findCustomerCatalogue({
      storeId: STORE_ID,
      page: 1,
      limit: 5,
    });

    const pipeline = mock.collection.aggregate.mock.calls[0][0] as any[];
    const categoryLookupIndex = pipeline.findIndex(
      (stage) => stage.$lookup?.from === "categories"
    );
    const categoryStatusIndex = pipeline.findIndex(
      (stage) => stage.$match?.["category.status"] === "active"
    );
    const sortIndex = pipeline.findIndex((stage) => stage.$sort);
    const facetIndex = pipeline.findIndex((stage) => stage.$facet);

    expect(categoryLookupIndex).toBeGreaterThan(-1);
    expect(pipeline[categoryLookupIndex]).toEqual({
      $lookup: {
        from: "categories",
        localField: "product.categoryId",
        foreignField: "_id",
        as: "category",
      },
    });
    expect(pipeline[categoryLookupIndex + 1]).toEqual({ $unwind: "$category" });
    expect(categoryStatusIndex).toBe(categoryLookupIndex + 2);
    expect(sortIndex).toBeGreaterThan(categoryStatusIndex);
    expect(facetIndex).toBeGreaterThan(sortIndex);
    expect(facetIndex - sortIndex).toBe(1);

    expect(result).toEqual({ storeProducts: [], total: 0, page: 1, limit: 5 });
    // Customer catalogue filtering is read-only; no product or category records are mutated.
    expect(mock.collection.updateOne).toBeUndefined();
    expect(mock.collection.updateMany).toBeUndefined();
    expect(mock.collection.deleteOne).not.toHaveBeenCalled();
  });

  it("findCustomerCatalogue returns empty result for invalid IDs without querying", async () => {
    const r = await repo.findCustomerCatalogue({ storeId: "bad" } as any);
    expect(r).toEqual({ storeProducts: [], total: 0, page: 1, limit: 10 });
    const badCategory = await repo.findCustomerCatalogue({
      storeId: STORE_ID,
      categoryId: "bad-category",
    });
    expect(badCategory).toEqual({ storeProducts: [], total: 0, page: 1, limit: 10 });
    expect(mock.collection.aggregate).not.toHaveBeenCalled();
  });

  it("should return empty results in findAll for invalid storeId or productId", async () => {
    expect(await repo.findAll({ storeId: "bad" })).toEqual({
      storeProducts: [],
      total: 0,
      page: 1,
      limit: 10,
    });
    expect(await repo.findAll({ productId: "bad" })).toEqual({
      storeProducts: [],
      total: 0,
      page: 1,
      limit: 10,
    });
    expect(mock.collection.find).not.toHaveBeenCalled();
  });

  it("should convert Decimal128 fields in focused update methods", async () => {
    await repo.updatePricing(ASSIGNMENT_ID, {
      sellingPrice: "130.00",
      costPrice: "100.50",
    });

    const pricingSet = mock.collection.findOneAndUpdate.mock.calls[0]?.[1]
      .$set as Partial<StoreProduct>;
    expect(pricingSet.sellingPrice).toBeInstanceOf(Decimal128);
    expect(pricingSet.sellingPrice?.toString()).toBe("130.00");
    expect(pricingSet.costPrice?.toString()).toBe("100.50");

    await repo.updateInventory(ASSIGNMENT_ID, {
      stockQuantity: "15.250",
      lowStockThreshold: "2.500",
    });

    const inventorySet = mock.collection.findOneAndUpdate.mock.calls[1]?.[1]
      .$set as Partial<StoreProduct>;
    expect(inventorySet.stockQuantity).toBeInstanceOf(Decimal128);
    expect(inventorySet.stockQuantity?.toString()).toBe("15.250");
    expect(inventorySet.lowStockThreshold?.toString()).toBe("2.500");

    await repo.updateAvailability(ASSIGNMENT_ID, "out_of_stock");
    expect(mock.collection.findOneAndUpdate.mock.calls[2]?.[1].$set).toEqual({
      availability: "out_of_stock",
      updatedAt: expect.any(Date),
    });

    await repo.updateFeatured(ASSIGNMENT_ID, false);
    expect(mock.collection.findOneAndUpdate.mock.calls[3]?.[1].$set).toEqual({
      isFeatured: false,
      updatedAt: expect.any(Date),
    });
  });

  it("management read keeps cost/inventory fields (admin/store-manager use case)", async () => {
    const result = await repo.findById(ASSIGNMENT_ID);
    expect(result?.costPrice).toBe("95.25");
    expect(result?.stockQuantity).toBe("42.500");
    expect(result?.lowStockThreshold).toBe("5.000");
  });

  it("should support delete, existsByStoreAndProduct, countByProductId, and countByStoreId", async () => {
    expect(await repo.delete("bad-id")).toBe(false);
    expect(await repo.delete(ASSIGNMENT_ID)).toBe(true);
    expect(mock.collection.deleteOne).toHaveBeenCalledWith({
      _id: ASSIGNMENT_ID,
    });

    expect(await repo.existsByStoreAndProduct("bad", PRODUCT_ID)).toBe(false);
    expect(await repo.existsByStoreAndProduct(STORE_ID, PRODUCT_ID)).toBe(true);
    expect(mock.collection.countDocuments).toHaveBeenCalledWith(
      { storeId: STORE_ID, productId: PRODUCT_ID },
      { limit: 1 }
    );

    expect(await repo.countByProductId("bad")).toBe(0);
    expect(await repo.countByProductId(PRODUCT_ID)).toBe(1);

    expect(await repo.countByStoreId("bad")).toBe(0);
    expect(await repo.countByStoreId(STORE_ID)).toBe(1);
  });
});
