import { runExclusive } from "../../utils/keyed-lock.js";
import { isValidObjectId } from "../../utils/object-id.js";
import { hasRole } from "../../utils/roles.js";

import {
  CategoryRepository,
  categoryRepository as defaultCategoryRepository,
} from "./category.repository.js";
import {
  ProductRepository,
  productRepository as defaultProductRepository,
} from "../products/product.repository.js";
import {
  CategoryGuardRepository,
  categoryGuardRepository as defaultCategoryGuardRepository,
  CATEGORY_DELETE_REFERENCES_MESSAGE,
} from "./category-guard.repository.js";

import type {
  Category,
  CategoryQuery,
  CreateCategoryInput,
  UpdateCategoryInput,
} from "./category.types.js";
import type { CategoryListResult } from "./category.repository.js";

type ServiceError = Error & { statusCode: number };

interface MongoDuplicateKeyError {
  code?: unknown;
  keyPattern?: Record<string, unknown>;
  keyValue?: Record<string, unknown>;
}

const createServiceError = (
  message: string,
  statusCode: number
): ServiceError => {
  const error = new Error(message) as ServiceError;
  error.statusCode = statusCode;
  return error;
};

const isDuplicateKeyError = (
  error: unknown
): error is MongoDuplicateKeyError => {
  if (!error || typeof error !== "object") {
    return false;
  }

  return (error as MongoDuplicateKeyError).code === 11000;
};

const hasDuplicateField = (
  error: MongoDuplicateKeyError,
  field: string
): boolean => {
  const fields = error.keyPattern
    ? Object.keys(error.keyPattern)
    : error.keyValue
      ? Object.keys(error.keyValue)
      : [];

  return fields.includes(field);
};

export interface CategoryActor {
  id: string;
  role: string;
}

export class CategoryService {
  constructor(
    private readonly categoryRepository: Pick<
      CategoryRepository,
      | "create"
      | "findById"
      | "findBySlug"
      | "findAll"
      | "update"
      | "delete"
      | "rollbackCreate"
    > = defaultCategoryRepository,
    private readonly productRepository: Pick<
      ProductRepository,
      "countByCategoryId"
    > = defaultProductRepository,
    private readonly categoryGuardRepository: Pick<
      CategoryGuardRepository,
      "get" | "ensureActiveGuard" | "beginDelete" | "abortDelete" | "completeDelete"
    > = defaultCategoryGuardRepository
  ) {}

  private assertAdmin(actor: CategoryActor): void {
    if (!hasRole(actor.role, ["admin"])) {
      throw createServiceError(
        "You do not have permission to manage categories",
        403
      );
    }
  }

  private async getCategoryOrThrow(id: string): Promise<Category> {
    if (!isValidObjectId(id)) {
      throw createServiceError("Invalid category id format", 400);
    }

    const category = await this.categoryRepository.findById(id);
    if (!category) {
      throw createServiceError("Category not found", 404);
    }

    return category;
  }

  private handleDuplicateError(error: unknown): never {
    if (isDuplicateKeyError(error) && hasDuplicateField(error, "slug")) {
      throw createServiceError("A category with this slug already exists", 409);
    }

    if (isDuplicateKeyError(error)) {
      throw createServiceError(
        "A category with this unique value already exists",
        409
      );
    }

    throw error instanceof Error
      ? error
      : createServiceError("Unable to process category request", 500);
  }

  async createCategory(
    actor: CategoryActor,
    data: CreateCategoryInput
  ): Promise<Category> {
    this.assertAdmin(actor);

    const existing = await this.categoryRepository.findBySlug(data.slug);
    if (existing) {
      throw createServiceError("A category with this slug already exists", 409);
    }

    let created: Category;
    try {
      created = await this.categoryRepository.create(data);
    } catch (error) {
      this.handleDuplicateError(error);
    }

    try {
      await this.categoryGuardRepository.ensureActiveGuard(created._id);
      return created;
    } catch (error) {
      try {
        await this.categoryRepository.rollbackCreate(created._id);
      } catch (rollbackError) {
        console.error(
          `Failed to rollback category creation for ${created._id}`,
          rollbackError
        );
      }
      throw error;
    }
  }

  async getAllCategories(
    actor: CategoryActor,
    query: CategoryQuery = {}
  ): Promise<CategoryListResult> {
    this.assertAdmin(actor);
    return this.categoryRepository.findAll(query);
  }

  async getCategoryById(actor: CategoryActor, id: string): Promise<Category> {
    this.assertAdmin(actor);
    return this.getCategoryOrThrow(id);
  }

  async getPublicCategories(query: CategoryQuery = {}): Promise<CategoryListResult> {
    return this.categoryRepository.findAll({
      ...query,
      status: "active",
    });
  }

  async getPublicCategoryById(id: string): Promise<Category> {
    const category = await this.getCategoryOrThrow(id);

    if (category.status !== "active") {
      throw createServiceError("Category not found", 404);
    }

    return category;
  }

  async updateCategory(
    actor: CategoryActor,
    id: string,
    data: UpdateCategoryInput
  ): Promise<Category> {
    this.assertAdmin(actor);

    const existing = await this.getCategoryOrThrow(id);

    // Reactivating a category whose guard is missing or fenced off would allow
    // assignments to fail unexpectedly; fail closed before exposing it.
    if (data.status === "active") {
      const guard = await this.categoryGuardRepository.get(id);
      if (
        !guard ||
        guard.state !== "active" ||
        !Number.isInteger(guard.refCount) ||
        guard.refCount < 0
      ) {
        throw createServiceError(
          "Category reference state is unavailable; retry later",
          503
        );
      }
    }

    if (data.slug) {
      const slugOwner = await this.categoryRepository.findBySlug(data.slug);
      if (slugOwner && slugOwner._id !== existing._id) {
        throw createServiceError("A category with this slug already exists", 409);
      }
    }

    try {
      const updated = await this.categoryRepository.update(id, data);
      if (!updated) {
        throw createServiceError("Category not found", 404);
      }
      return updated;
    } catch (error) {
      this.handleDuplicateError(error);
    }
  }

  async deleteCategory(
    actor: CategoryActor,
    id: string
  ): Promise<{ message: string }> {
    this.assertAdmin(actor);

    // Deactivation is the standard retirement path. Permanent deletion is
    // fenced across processes by beginDelete's atomic CAS on category_guards,
    // which blocks new product references before the category document is
    // removed. runExclusive remains an in-process optimization only.
    return runExclusive(id, async () => {
      const category = await this.getCategoryOrThrow(id);
      if (category.status !== "inactive") {
        throw createServiceError(
          "Deactivate the category before deleting it",
          409
        );
      }

      await this.categoryGuardRepository.beginDelete(id);

      try {
        // Defensive recheck for products written outside the guard path.
        const productCount = await this.productRepository.countByCategoryId(id);
        if (productCount > 0) {
          throw createServiceError(
            CATEGORY_DELETE_REFERENCES_MESSAGE,
            409
          );
        }

        const deleted = await this.categoryRepository.delete(id);
        if (!deleted) {
          throw createServiceError("Category not found", 404);
        }

        await this.categoryGuardRepository.completeDelete(id);

        return { message: "Category deleted successfully" };
      } catch (error) {
        // Restore the guard only when the category still exists and no product
        // was assigned. Any cleanup failure leaves the guard in `deleting`
        // (fail-closed) for reconciliation to repair.
        try {
          const stillExists = await this.categoryRepository.findById(id);
          if (stillExists) {
            await this.categoryGuardRepository.abortDelete(id);
          } else {
            await this.categoryGuardRepository.completeDelete(id);
          }
        } catch (cleanupError) {
          console.error(
            `Failed to recover category guard after delete failure for ${id}`,
            cleanupError
          );
        }

        throw error;
      }
    });
  }
}

export const categoryService = new CategoryService();
