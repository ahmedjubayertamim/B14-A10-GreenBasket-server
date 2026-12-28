import {
  Decimal128,
  ObjectId,
  type Collection,
  type Filter,
} from "mongodb";

import { getDatabase } from "../../config/database.js";
import { isValidObjectId } from "../../utils/object-id.js";

import type { ProductImage, ProductUnit } from "./product.types.js";
import type {
  CreateStoreProductInput,
  ProductAvailability,
  StoreProduct,
  StoreProductQuery,
  UpdateStoreProductInput,
} from "./store-product.types.js";

/**
 * Serialized store-product record returned by the repository boundary.
 * Financial and inventory quantities are converted from MongoDB Decimal128
 * to exact decimal strings without using JavaScript floating-point math.
 */
export interface StoreProductRecord {
  _id: string;
  storeId: string;
  productId: string;
  sellingPrice: string;
  costPrice?: string;
  stockQuantity: string;
  lowStockThreshold: string;
  availability: ProductAvailability;
  isFeatured: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface StoreProductRecordListResult {
  storeProducts: StoreProductRecord[];
  total: number;
  page: number;
  limit: number;
}

export type CustomerCatalogueSort =
  | "newest"
  | "price_asc"
  | "price_desc"
  | "name_asc";

export interface PublicProductSummary {
  _id: string;
  name: string;
  slug: string;
  description?: string;
  brand?: string;
  unit: ProductUnit;
  images: ProductImage[];
  categoryId: string;
}

export interface PublicCategorySummary {
  _id: string;
  name: string;
  slug: string;
}

/** Customer-safe store product record (no cost/inventory internals). */
export interface PublicStoreProductRecord {
  _id: string;
  storeId: string;
  productId: string;
  sellingPrice: string;
  availability: ProductAvailability;
  inStock: boolean;
  isFeatured: boolean;
  product?: PublicProductSummary;
  category?: PublicCategorySummary;
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicStoreProductRecordListResult {
  storeProducts: PublicStoreProductRecord[];
  total: number;
  page: number;
  limit: number;
}

export interface CustomerCatalogueQuery {
  storeId: string;
  productId?: string;
  categoryId?: string;
  search?: string;
  sort?: CustomerCatalogueSort;
  isFeatured?: boolean;
  minPrice?: string;
  maxPrice?: string;
  page?: number;
  limit?: number;
}

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const buildCustomerSortStage = (
  sort?: CustomerCatalogueSort
): Record<string, 1 | -1> => {
  switch (sort) {
    case "price_asc":
      return { sellingPrice: 1, createdAt: -1 };
    case "price_desc":
      return { sellingPrice: -1, createdAt: -1 };
    case "name_asc":
      return { "product.name": 1, createdAt: -1 };
    case "newest":
    default:
      return { createdAt: -1 };
  }
};

interface CustomerCatalogueAggregationDoc {
  _id: string;
  storeId: string;
  productId: string;
  sellingPrice: Decimal128;
  availability: ProductAvailability;
  inStock: boolean;
  isFeatured: boolean;
  product?: {
    _id: string;
    name: string;
    slug: string;
    description?: string;
    brand?: string;
    unit: ProductUnit;
    images: ProductImage[];
    categoryId: string;
  };
  category?: {
    _id: string;
    name: string;
    slug: string;
  };
  createdAt: Date;
  updatedAt: Date;
}

const toDecimal128 = (value: string): Decimal128 =>
  Decimal128.fromString(value.trim());

const toDecimalString = (value: Decimal128): string => value.toString();

const toStoreProductRecord = (doc: StoreProduct): StoreProductRecord => ({
  _id: doc._id,
  storeId: doc.storeId,
  productId: doc.productId,
  sellingPrice: toDecimalString(doc.sellingPrice),
  ...(doc.costPrice !== undefined && {
    costPrice: toDecimalString(doc.costPrice),
  }),
  stockQuantity: toDecimalString(doc.stockQuantity),
  lowStockThreshold: toDecimalString(doc.lowStockThreshold),
  availability: doc.availability,
  isFeatured: doc.isFeatured,
  createdAt: doc.createdAt,
  updatedAt: doc.updatedAt,
});

const getCollection = (): Collection<StoreProduct> => {
  return getDatabase().collection<StoreProduct>("store_products");
};

export class StoreProductRepository {
  async create(data: CreateStoreProductInput): Promise<StoreProductRecord> {
    const now = new Date();

    const document: StoreProduct = {
      _id: new ObjectId().toHexString(),
      storeId: data.storeId,
      productId: data.productId,
      sellingPrice: toDecimal128(data.sellingPrice),
      ...(data.costPrice !== undefined && {
        costPrice: toDecimal128(data.costPrice),
      }),
      stockQuantity: toDecimal128(data.stockQuantity),
      lowStockThreshold: toDecimal128(data.lowStockThreshold ?? "0"),
      availability: data.availability ?? "available",
      isFeatured: data.isFeatured ?? false,
      createdAt: now,
      updatedAt: now,
    };

    await getCollection().insertOne(document);

    return toStoreProductRecord(document);
  }

  async findById(id: string): Promise<StoreProductRecord | null> {
    if (!isValidObjectId(id)) {
      return null;
    }

    const doc = await getCollection().findOne({
      _id: id,
    } as Filter<StoreProduct>);

    return doc ? toStoreProductRecord(doc) : null;
  }

  async findByStoreAndProduct(
    storeId: string,
    productId: string
  ): Promise<StoreProductRecord | null> {
    if (!isValidObjectId(storeId) || !isValidObjectId(productId)) {
      return null;
    }

    const doc = await getCollection().findOne({
      storeId,
      productId,
    } as Filter<StoreProduct>);

    return doc ? toStoreProductRecord(doc) : null;
  }

  async findAll(
    query: StoreProductQuery = {}
  ): Promise<StoreProductRecordListResult> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 10));

    if (
      (query.storeId && !isValidObjectId(query.storeId)) ||
      (query.productId && !isValidObjectId(query.productId))
    ) {
      return {
        storeProducts: [],
        total: 0,
        page,
        limit,
      };
    }

    const filter: Filter<StoreProduct> = {};

    if (query.storeId) {
      filter.storeId = query.storeId;
    }

    if (query.productId) {
      filter.productId = query.productId;
    }

    if (query.availability) {
      filter.availability = query.availability;
    }

    if (query.isFeatured !== undefined) {
      filter.isFeatured = query.isFeatured;
    }

    if (query.minPrice !== undefined || query.maxPrice !== undefined) {
      const priceFilter: { $gte?: Decimal128; $lte?: Decimal128 } = {};

      if (query.minPrice !== undefined) {
        priceFilter.$gte = toDecimal128(query.minPrice);
      }

      if (query.maxPrice !== undefined) {
        priceFilter.$lte = toDecimal128(query.maxPrice);
      }

      filter.sellingPrice = priceFilter as never;
    }

    const collection = getCollection();

    const [docs, total] = await Promise.all([
      collection
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),

      collection.countDocuments(filter),
    ]);

    return {
      storeProducts: docs.map(toStoreProductRecord),
      total,
      page,
      limit,
    };
  }

  /**
   * Customer catalogue query.
   * Uses aggregation so product-status, active-category, categoryId, and search
   * filtering happen BEFORE sort and pagination/count. Returns only
   * customer-safe fields with boolean `inStock` (never costPrice,
   * stockQuantity, or lowStockThreshold) and preserves Decimal128.
   */
  async findCustomerCatalogue(
    query: CustomerCatalogueQuery
  ): Promise<PublicStoreProductRecordListResult> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 10));

    if (
      !isValidObjectId(query.storeId) ||
      (query.productId && !isValidObjectId(query.productId)) ||
      (query.categoryId && !isValidObjectId(query.categoryId))
    ) {
      return {
        storeProducts: [],
        total: 0,
        page,
        limit,
      };
    }

    const match: Record<string, unknown> = {
      storeId: query.storeId,
      availability: "available",
    };

    if (query.productId) {
      match.productId = query.productId;
    }

    if (query.isFeatured !== undefined) {
      match.isFeatured = query.isFeatured;
    }

    if (query.minPrice !== undefined || query.maxPrice !== undefined) {
      const priceFilter: { $gte?: Decimal128; $lte?: Decimal128 } = {};
      if (query.minPrice !== undefined) {
        priceFilter.$gte = toDecimal128(query.minPrice);
      }
      if (query.maxPrice !== undefined) {
        priceFilter.$lte = toDecimal128(query.maxPrice);
      }
      match.sellingPrice = priceFilter;
    }

    const productMatch: Record<string, unknown> = {
      "product.status": "active",
    };

    if (query.categoryId) {
      productMatch["product.categoryId"] = query.categoryId;
    }

    const trimmedSearch = query.search?.trim();
    if (trimmedSearch) {
      const escapedSearch = escapeRegex(trimmedSearch);
      productMatch.$or = [
        { "product.name": { $regex: escapedSearch, $options: "i" } },
        { "product.slug": { $regex: escapedSearch, $options: "i" } },
        { "product.brand": { $regex: escapedSearch, $options: "i" } },
        { "product.tags": { $regex: escapedSearch, $options: "i" } },
      ];
    }

    const pipeline = [
      { $match: match },
      {
        $lookup: {
          from: "products",
          localField: "productId",
          foreignField: "_id",
          as: "product",
        },
      },
      { $unwind: "$product" },
      { $match: productMatch },
      {
        $lookup: {
          from: "categories",
          localField: "product.categoryId",
          foreignField: "_id",
          as: "category",
        },
      },
      { $unwind: "$category" },
      { $match: { "category.status": "active" } },
      { $sort: buildCustomerSortStage(query.sort) },
      {
        $facet: {
          items: [
            { $skip: (page - 1) * limit },
            { $limit: limit },
            {
              $project: {
                _id: 1,
                storeId: 1,
                productId: 1,
                sellingPrice: 1,
                availability: 1,
                inStock: {
                  $and: [
                    { $eq: ["$availability", "available"] },
                    { $gt: ["$stockQuantity", Decimal128.fromString("0")] },
                  ],
                },
                isFeatured: 1,
                product: {
                  _id: "$product._id",
                  name: "$product.name",
                  slug: "$product.slug",
                  description: "$product.description",
                  brand: "$product.brand",
                  unit: "$product.unit",
                  images: "$product.images",
                  categoryId: "$product.categoryId",
                },
                category: {
                  _id: "$category._id",
                  name: "$category.name",
                  slug: "$category.slug",
                },
                createdAt: 1,
                updatedAt: 1,
              },
            },
          ],
          totalCount: [{ $count: "count" }],
        },
      },
    ];

    const collection = getCollection();
    const [result] = await collection
      .aggregate<{
        items: CustomerCatalogueAggregationDoc[];
        totalCount: Array<{ count: number }>;
      }>(pipeline)
      .toArray();

    const items = result?.items ?? [];
    const total = result?.totalCount?.[0]?.count ?? 0;

    return {
      storeProducts: items.map((doc) => ({
        _id: doc._id,
        storeId: doc.storeId,
        productId: doc.productId,
        sellingPrice: toDecimalString(doc.sellingPrice),
        availability: doc.availability,
        inStock: Boolean(doc.inStock),
        isFeatured: doc.isFeatured,
        ...(doc.product && {
          product: {
            _id: doc.product._id,
            name: doc.product.name,
            slug: doc.product.slug,
            ...(doc.product.description !== undefined && {
              description: doc.product.description,
            }),
            ...(doc.product.brand !== undefined && {
              brand: doc.product.brand,
            }),
            unit: doc.product.unit,
            images: doc.product.images ?? [],
            categoryId: doc.product.categoryId,
          },
        }),
        ...(doc.category && {
          category: {
            _id: doc.category._id,
            name: doc.category.name,
            slug: doc.category.slug,
          },
        }),
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
      })),
      total,
      page,
      limit,
    };
  }

  async update(
    id: string,
    data: UpdateStoreProductInput
  ): Promise<StoreProductRecord | null> {
    if (!isValidObjectId(id)) {
      return null;
    }

    const updates: Partial<StoreProduct> = {
      ...(data.sellingPrice !== undefined && {
        sellingPrice: toDecimal128(data.sellingPrice),
      }),
      ...(data.costPrice !== undefined && {
        costPrice: toDecimal128(data.costPrice),
      }),
      ...(data.stockQuantity !== undefined && {
        stockQuantity: toDecimal128(data.stockQuantity),
      }),
      ...(data.lowStockThreshold !== undefined && {
        lowStockThreshold: toDecimal128(data.lowStockThreshold),
      }),
      ...(data.availability !== undefined && {
        availability: data.availability,
      }),
      ...(data.isFeatured !== undefined && {
        isFeatured: data.isFeatured,
      }),
      updatedAt: new Date(),
    };

    const doc = await getCollection().findOneAndUpdate(
      { _id: id } as Filter<StoreProduct>,
      { $set: updates },
      { returnDocument: "after" }
    );

    return doc ? toStoreProductRecord(doc) : null;
  }

  async updatePricing(
    id: string,
    pricing: Pick<UpdateStoreProductInput, "sellingPrice" | "costPrice">
  ): Promise<StoreProductRecord | null> {
    return this.update(id, pricing);
  }

  async updateInventory(
    id: string,
    inventory: Pick<
      UpdateStoreProductInput,
      "stockQuantity" | "lowStockThreshold"
    >
  ): Promise<StoreProductRecord | null> {
    return this.update(id, inventory);
  }

  async updateAvailability(
    id: string,
    availability: ProductAvailability
  ): Promise<StoreProductRecord | null> {
    return this.update(id, { availability });
  }

  async updateFeatured(
    id: string,
    isFeatured: boolean
  ): Promise<StoreProductRecord | null> {
    return this.update(id, { isFeatured });
  }

  async delete(id: string): Promise<boolean> {
    if (!isValidObjectId(id)) {
      return false;
    }

    const result = await getCollection().deleteOne({
      _id: id,
    } as Filter<StoreProduct>);

    return result.deletedCount === 1;
  }

  async existsByStoreAndProduct(
    storeId: string,
    productId: string
  ): Promise<boolean> {
    if (!isValidObjectId(storeId) || !isValidObjectId(productId)) {
      return false;
    }

    return (
      (await getCollection().countDocuments(
        { storeId, productId } as Filter<StoreProduct>,
        { limit: 1 }
      )) > 0
    );
  }

  async countByProductId(productId: string): Promise<number> {
    if (!isValidObjectId(productId)) {
      return 0;
    }

    return getCollection().countDocuments({
      productId,
    } as Filter<StoreProduct>);
  }

  async countByStoreId(storeId: string): Promise<number> {
    if (!isValidObjectId(storeId)) {
      return 0;
    }

    return getCollection().countDocuments({
      storeId,
    } as Filter<StoreProduct>);
  }
}

export const storeProductRepository = new StoreProductRepository();
