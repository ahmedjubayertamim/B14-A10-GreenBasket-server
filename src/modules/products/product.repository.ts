import { ObjectId, type Collection, type Filter } from "mongodb";

import { getDatabase } from "../../config/database.js";
import { isValidObjectId } from "../../utils/object-id.js";

import type {
  CreateProductInput,
  Product,
  ProductQuery,
  UpdateProductInput,
} from "./product.types.js";

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const normalizeSlug = (slug: string): string => slug.trim().toLowerCase();

const normalizeSku = (sku: string): string => sku.trim().toUpperCase();

const getCollection = (): Collection<Product> => {
  return getDatabase().collection<Product>("products");
};

export interface ProductListResult {
  products: Product[];
  total: number;
  page: number;
  limit: number;
}

export interface ProductConditionalWriteOptions {
  expectedCategoryId?: string;
}

export class ProductRepository {
  async create(data: CreateProductInput): Promise<Product> {
    const now = new Date();

    const product: Product = {
      _id: new ObjectId().toHexString(),
      name: data.name,
      slug: normalizeSlug(data.slug),
      sku: normalizeSku(data.sku),
      ...(data.description !== undefined && { description: data.description }),
      ...(data.brand !== undefined && { brand: data.brand }),
      categoryId: data.categoryId,
      unit: data.unit,
      ...(data.unitPrice !== undefined && { unitPrice: data.unitPrice }),
      images: data.images ?? [],
      tags: data.tags ?? [],
      status: data.status ?? "active",
      createdAt: now,
      updatedAt: now,
    };

    await getCollection().insertOne(product);

    return product;
  }

  async findById(id: string): Promise<Product | null> {
    if (!isValidObjectId(id)) {
      return null;
    }

    return getCollection().findOne({ _id: id } as Filter<Product>);
  }

  async findBySlug(slug: string): Promise<Product | null> {
    return getCollection().findOne({
      slug: normalizeSlug(slug),
    } as Filter<Product>);
  }

  async findBySku(sku: string): Promise<Product | null> {
    return getCollection().findOne({
      sku: normalizeSku(sku),
    } as Filter<Product>);
  }

  async findAll(query: ProductQuery = {}): Promise<ProductListResult> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 10));

    if (query.categoryId && !isValidObjectId(query.categoryId)) {
      return {
        products: [],
        total: 0,
        page,
        limit,
      };
    }

    const filter: Filter<Product> = {};

    if (query.categoryId) {
      filter.categoryId = query.categoryId;
    }

    if (query.unit) {
      filter.unit = query.unit;
    }

    if (query.status) {
      filter.status = query.status;
    }

    if (query.brand) {
      const escapedBrand = escapeRegex(query.brand.trim());
      filter.brand = { $regex: `^${escapedBrand}$`, $options: "i" };
    }

    if (query.search) {
      const escapedSearch = escapeRegex(query.search.trim());

      filter.$or = [
        { name: { $regex: escapedSearch, $options: "i" } },
        { slug: { $regex: escapedSearch, $options: "i" } },
        { sku: { $regex: escapedSearch, $options: "i" } },
        { brand: { $regex: escapedSearch, $options: "i" } },
        { tags: { $regex: escapedSearch, $options: "i" } },
      ];
    }

    const collection = getCollection();

    const [products, total] = await Promise.all([
      collection
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),

      collection.countDocuments(filter),
    ]);

    return {
      products,
      total,
      page,
      limit,
    };
  }

  async update(
    id: string,
    data: UpdateProductInput,
    options?: ProductConditionalWriteOptions
  ): Promise<Product | null> {
    if (!isValidObjectId(id)) {
      return null;
    }

    const updates: Partial<Product> = {
      ...(data.name !== undefined && { name: data.name }),
      ...(data.slug !== undefined && { slug: normalizeSlug(data.slug) }),
      ...(data.sku !== undefined && { sku: normalizeSku(data.sku) }),
      ...(data.description !== undefined && { description: data.description }),
      ...(data.brand !== undefined && { brand: data.brand }),
      ...(data.categoryId !== undefined && { categoryId: data.categoryId }),
      ...(data.unit !== undefined && { unit: data.unit }),
      ...(data.unitPrice !== undefined && { unitPrice: data.unitPrice }),
      ...(data.images !== undefined && { images: data.images }),
      ...(data.tags !== undefined && { tags: data.tags }),
      ...(data.status !== undefined && { status: data.status }),
      updatedAt: new Date(),
    };

    const filter: Filter<Product> = { _id: id };
    if (options?.expectedCategoryId !== undefined) {
      filter.categoryId = options.expectedCategoryId;
    }

    return getCollection().findOneAndUpdate(
      filter,
      { $set: updates },
      { returnDocument: "after" }
    );
  }

  async archive(id: string): Promise<Product | null> {
    return this.update(id, { status: "archived" });
  }

  async delete(
    id: string,
    options?: ProductConditionalWriteOptions
  ): Promise<boolean> {
    if (!isValidObjectId(id)) {
      return false;
    }

    const filter: Filter<Product> = { _id: id };
    if (options?.expectedCategoryId !== undefined) {
      filter.categoryId = options.expectedCategoryId;
    }

    const result = await getCollection().deleteOne(filter);

    return result.deletedCount === 1;
  }

  async existsBySlug(slug: string, excludeId?: string): Promise<boolean> {
    const filter: Filter<Product> = { slug: normalizeSlug(slug) };

    if (excludeId && isValidObjectId(excludeId)) {
      filter._id = { $ne: excludeId } as never;
    }

    return (await getCollection().countDocuments(filter, { limit: 1 })) > 0;
  }

  async existsBySku(sku: string, excludeId?: string): Promise<boolean> {
    const filter: Filter<Product> = { sku: normalizeSku(sku) };

    if (excludeId && isValidObjectId(excludeId)) {
      filter._id = { $ne: excludeId } as never;
    }

    return (await getCollection().countDocuments(filter, { limit: 1 })) > 0;
  }

  async countByCategoryId(categoryId: string): Promise<number> {
    if (!isValidObjectId(categoryId)) {
      return 0;
    }

    return getCollection().countDocuments({
      categoryId,
    } as Filter<Product>);
  }
}

export const productRepository = new ProductRepository();
