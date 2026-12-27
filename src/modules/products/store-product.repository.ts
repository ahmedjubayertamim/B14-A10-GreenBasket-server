import {
  Decimal128,
  ObjectId,
  type Collection,
  type Filter,
} from "mongodb";

import { getDatabase } from "../../config/database.js";
import { isValidObjectId } from "../../utils/object-id.js";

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

/** Customer-safe store product record (no cost/inventory internals). */
export interface PublicStoreProductRecord {
  _id: string;
  storeId: string;
  productId: string;
  sellingPrice: string;
  availability: ProductAvailability;
  isFeatured: boolean;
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
  isFeatured?: boolean;
  minPrice?: string;
  maxPrice?: string;
  page?: number;
  limit?: number;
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
   * Uses aggregation so product-status and active-category filtering happen
   * BEFORE pagination/count. Returns only customer-safe fields (no costPrice)
   * and preserves Decimal128.
   */
  async findCustomerCatalogue(
    query: CustomerCatalogueQuery
  ): Promise<PublicStoreProductRecordListResult> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 10));

    if (
      !isValidObjectId(query.storeId) ||
      (query.productId && !isValidObjectId(query.productId))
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
      { $match: { "product.status": "active" } },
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
      { $sort: { createdAt: -1 as const } },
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
                isFeatured: 1,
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
      .aggregate<{ items: StoreProduct[]; totalCount: Array<{ count: number }> }>(pipeline)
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
        isFeatured: doc.isFeatured,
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
