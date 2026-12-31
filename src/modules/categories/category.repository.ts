import { ObjectId, type Collection, type Filter } from "mongodb";

import { getDatabase } from "../../config/database.js";
import { isValidObjectId } from "../../utils/object-id.js";

import type {
  Category,
  CategoryQuery,
  CreateCategoryInput,
  UpdateCategoryInput,
} from "./category.types.js";

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const normalizeSlug = (slug: string): string => slug.trim().toLowerCase();

const getCollection = (): Collection<Category> => {
  return getDatabase().collection<Category>("categories");
};

export interface CategoryListResult {
  categories: Category[];
  total: number;
  page: number;
  limit: number;
}

export class CategoryRepository {
  async create(data: CreateCategoryInput): Promise<Category> {
    const now = new Date();

    const category: Category = {
      _id: new ObjectId().toHexString(),
      name: data.name,
      slug: normalizeSlug(data.slug),
      ...(data.description !== undefined && { description: data.description }),
      ...(data.imageUrl !== undefined && { imageUrl: data.imageUrl }),
      ...(data.bannerUrl !== undefined && { bannerUrl: data.bannerUrl }),
      status: data.status ?? "active",
      createdAt: now,
      updatedAt: now,
    };

    await getCollection().insertOne(category);

    return category;
  }

  async findById(id: string): Promise<Category | null> {
    if (!isValidObjectId(id)) {
      return null;
    }

    return getCollection().findOne({ _id: id } as Filter<Category>);
  }

  async findBySlug(slug: string): Promise<Category | null> {
    return getCollection().findOne({
      slug: normalizeSlug(slug),
    } as Filter<Category>);
  }

  async findAll(query: CategoryQuery = {}): Promise<CategoryListResult> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 10));

    const filter: Filter<Category> = {};

    if (query.status) {
      filter.status = query.status;
    }

    if (query.search) {
      const escapedSearch = escapeRegex(query.search.trim());

      filter.$or = [
        { name: { $regex: escapedSearch, $options: "i" } },
        { slug: { $regex: escapedSearch, $options: "i" } },
      ];
    }

    const collection = getCollection();

    const [categories, total] = await Promise.all([
      collection
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),

      collection.countDocuments(filter),
    ]);

    return {
      categories,
      total,
      page,
      limit,
    };
  }

  async update(
    id: string,
    data: UpdateCategoryInput
  ): Promise<Category | null> {
    if (!isValidObjectId(id)) {
      return null;
    }

    const updates: Partial<Category> = {
      ...(data.name !== undefined && { name: data.name }),
      ...(data.slug !== undefined && { slug: normalizeSlug(data.slug) }),
      ...(data.description !== undefined && { description: data.description }),
      ...(data.imageUrl !== undefined && { imageUrl: data.imageUrl }),
      ...(data.bannerUrl !== undefined && { bannerUrl: data.bannerUrl }),
      ...(data.status !== undefined && { status: data.status }),
      updatedAt: new Date(),
    };

    return getCollection().findOneAndUpdate(
      { _id: id } as Filter<Category>,
      { $set: updates },
      { returnDocument: "after" }
    );
  }

  async delete(id: string): Promise<boolean> {
    if (!isValidObjectId(id)) {
      return false;
    }

    // Conditional delete prevents removing a category that was reactivated
    // between the service status check and this write.
    const result = await getCollection().deleteOne({
      _id: id,
      status: "inactive",
    } as Filter<Category>);

    return result.deletedCount === 1;
  }

  /**
   * Compensating delete used only when guard initialization fails during
   * category creation before the category is exposed.
   */
  async rollbackCreate(id: string): Promise<boolean> {
    if (!isValidObjectId(id)) {
      return false;
    }

    const result = await getCollection().deleteOne({
      _id: id,
    } as Filter<Category>);

    return result.deletedCount === 1;
  }

  async existsBySlug(slug: string, excludeId?: string): Promise<boolean> {
    const filter: Filter<Category> = { slug: normalizeSlug(slug) };

    if (excludeId && isValidObjectId(excludeId)) {
      filter._id = { $ne: excludeId } as never;
    }

    return (await getCollection().countDocuments(filter, { limit: 1 })) > 0;
  }
}

export const categoryRepository = new CategoryRepository();
