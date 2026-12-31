import { compareDecimals } from "../../utils/decimal.js";
import { runExclusive } from "../../utils/keyed-lock.js";
import { isValidObjectId } from "../../utils/object-id.js";
import { hasRole } from "../../utils/roles.js";
import { assertActiveManagerStore } from "../../utils/store-status.js";

import {
  CategoryRepository,
  categoryRepository as defaultCategoryRepository,
} from "../categories/category.repository.js";
import {
  CategoryGuardRepository,
  categoryGuardRepository as defaultCategoryGuardRepository,
} from "../categories/category-guard.repository.js";

import {
  StoreRepository,
  storeRepository as defaultStoreRepository,
} from "../stores/store.repository.js";

import {
  ProductRepository,
  productRepository as defaultProductRepository,
} from "./product.repository.js";
import {
  StoreProductRepository,
  storeProductRepository as defaultStoreProductRepository,
  type CustomerCatalogueSort,
  type StoreProductRecord,
  type StoreProductRecordListResult,
  type PublicCategorySummary,
  type PublicProductSummary,
  type PublicStoreProductRecord,
  type PublicStoreProductRecordListResult,
} from "./store-product.repository.js";

import type {
  CreateProductInput,
  Product,
  ProductQuery,
  UpdateProductInput,
} from "./product.types.js";
import type {
  CreateStoreProductInput,
  ProductAvailability,
  StoreProductQuery,
  UpdateStoreProductInput,
} from "./store-product.types.js";

export type ProductActorRole = "admin" | "store_manager" | "customer" | string;

export interface ProductActor {
  id: string;
  role: ProductActorRole;
  storeId?: string | null;
}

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

const getDuplicateFields = (error: MongoDuplicateKeyError): string[] => {
  if (error.keyPattern && typeof error.keyPattern === "object") {
    return Object.keys(error.keyPattern);
  }

  if (error.keyValue && typeof error.keyValue === "object") {
    return Object.keys(error.keyValue);
  }

  return [];
};

const hasDuplicateField = (
  error: MongoDuplicateKeyError,
  field: string
): boolean => getDuplicateFields(error).includes(field);

const isStoreProductDuplicateError = (
  error: MongoDuplicateKeyError
): boolean => {
  const fields = getDuplicateFields(error);
  return fields.includes("storeId") && fields.includes("productId");
};

const normalizeOptionalString = (value: string | undefined): string | undefined =>
  value === undefined ? undefined : value.trim();

const assertValidObjectId = (value: string, label: string): void => {
  if (!isValidObjectId(value)) {
    throw createServiceError(`Invalid ${label} format`, 400);
  }
};

export type PublicStoreProduct = PublicStoreProductRecord;

export type PublicStoreProductListResult = PublicStoreProductRecordListResult;

export interface CustomerStoreProductQuery extends StoreProductQuery {
  storeId: string;
  categoryId?: string;
  search?: string;
  sort?: CustomerCatalogueSort;
}

const toPublicProductSummary = (product: Product): PublicProductSummary => ({
  _id: product._id,
  name: product.name,
  slug: product.slug,
  ...(product.description !== undefined && {
    description: product.description,
  }),
  ...(product.brand !== undefined && { brand: product.brand }),
  unit: product.unit,
  images: product.images ?? [],
  categoryId: product.categoryId,
});

const toPublicStoreProduct = (
  record: StoreProductRecord | PublicStoreProductRecord,
  product?: PublicProductSummary,
  category?: PublicCategorySummary
): PublicStoreProduct => {
  const inStock =
    "inStock" in record
      ? record.inStock
      : record.availability === "available" &&
        compareDecimals(record.stockQuantity, "0") > 0;

  const resolvedProduct =
    product ?? ("product" in record ? record.product : undefined);
  const resolvedCategory =
    category ?? ("category" in record ? record.category : undefined);

  return {
    _id: record._id,
    storeId: record.storeId,
    productId: record.productId,
    sellingPrice: record.sellingPrice,
    availability: record.availability,
    inStock,
    isFeatured: record.isFeatured,
    ...(resolvedProduct !== undefined && { product: resolvedProduct }),
    ...(resolvedCategory !== undefined && { category: resolvedCategory }),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
};

export class ProductService {
  constructor(
    private readonly productRepository: Pick<
      ProductRepository,
      | "create"
      | "findById"
      | "findBySlug"
      | "findBySku"
      | "findAll"
      | "update"
      | "archive"
      | "delete"
      | "existsBySlug"
      | "existsBySku"
      | "countByCategoryId"
      | "findPublicCatalogue"
    > = defaultProductRepository,
    private readonly categoryRepository: Pick<
      CategoryRepository,
      "findById"
    > = defaultCategoryRepository,
    private readonly storeProductRepository: Pick<
      StoreProductRepository,
      | "create"
      | "findById"
      | "findByStoreAndProduct"
      | "findAll"
      | "findCustomerCatalogue"
      | "update"
      | "updatePricing"
      | "updateInventory"
      | "updateAvailability"
      | "updateFeatured"
      | "delete"
      | "existsByStoreAndProduct"
      | "countByProductId"
    > = defaultStoreProductRepository,
    private readonly storeRepository: Pick<
      StoreRepository,
      "findById" | "findAll"
    > = defaultStoreRepository,
    private readonly categoryGuardRepository: Pick<
      CategoryGuardRepository,
      "acquire" | "release"
    > = defaultCategoryGuardRepository
  ) {}

  private assertAdmin(actor: ProductActor): void {
    if (!hasRole(actor.role, ["admin"])) {
      throw createServiceError(
        "You do not have permission to manage the global product catalogue",
        403
      );
    }
  }

  private assertManagementActor(actor: ProductActor): void {
    if (!hasRole(actor.role, ["admin", "store_manager"])) {
      throw createServiceError(
        "You do not have permission to access this resource",
        403
      );
    }
  }

  private assertCanManageStore(
    actor: ProductActor,
    storeId: string
  ): void {
    assertValidObjectId(storeId, "storeId");

    if (hasRole(actor.role, ["admin"])) {
      return;
    }

    if (hasRole(actor.role, ["store_manager"])) {
      if (!actor.storeId || typeof actor.storeId !== "string") {
        throw createServiceError(
          "Store manager store assignment is missing",
          403
        );
      }

      if (actor.storeId !== storeId) {
        throw createServiceError(
          "You do not have permission to access another store's products",
          403
        );
      }

      return;
    }

    throw createServiceError(
      "You do not have permission to access this resource",
      403
    );
  }

  private resolveStoreIdForActor(
    actor: ProductActor,
    requestedStoreId: string | undefined
  ): string {
    if (hasRole(actor.role, ["admin"])) {
      if (!requestedStoreId) {
        throw createServiceError("storeId is required", 400);
      }
      assertValidObjectId(requestedStoreId, "storeId");
      return requestedStoreId;
    }

    if (hasRole(actor.role, ["store_manager"])) {
      if (!actor.storeId || typeof actor.storeId !== "string") {
        throw createServiceError(
          "Store manager store assignment is missing",
          403
        );
      }

      assertValidObjectId(actor.storeId, "storeId");

      // Never trust an unverified storeId supplied by the client.
      if (requestedStoreId && requestedStoreId !== actor.storeId) {
        throw createServiceError(
          "You do not have permission to access another store's products",
          403
        );
      }

      return actor.storeId;
    }

    throw createServiceError(
      "You do not have permission to access this resource",
      403
    );
  }

  private async assertAssignableCategory(categoryId: string): Promise<void> {
    assertValidObjectId(categoryId, "categoryId");

    const category = await this.categoryRepository.findById(categoryId);
    if (!category) {
      throw createServiceError("Category not found", 404);
    }

    if (category.status !== "active") {
      throw createServiceError(
        "Only active categories can be assigned to products",
        400
      );
    }
  }

  /**
   * Releases a guard reference without masking the original operation error.
   * A failed release leaves drift that reconciliation repairs (fail-closed).
   */
  private async releaseGuardSafely(categoryId: string): Promise<void> {
    try {
      await this.categoryGuardRepository.release(categoryId);
    } catch (error) {
      console.error(
        `Failed to release category reference guard for ${categoryId}`,
        error
      );
    }
  }

  private async getStoreOrThrow(storeId: string) {
    assertValidObjectId(storeId, "storeId");

    const store = await this.storeRepository.findById(storeId);
    if (!store) {
      throw createServiceError("Store not found", 404);
    }

    return store;
  }

  private async getActiveStoreOrThrow(storeId: string) {
    const store = await this.getStoreOrThrow(storeId);
    if (store.status !== "active") {
      // Hide inactive/suspended stores from customer catalogue.
      throw createServiceError("Store not found", 404);
    }
    return store;
  }

  private async getStoreForManagement(
    actor: ProductActor,
    storeId: string
  ) {
    const store = await this.getStoreOrThrow(storeId);

    // Admins may still inspect/maintain stores that are inactive or suspended;
    // managers are restricted to active stores at all times.
    if (hasRole(actor.role, ["store_manager"]) && !hasRole(actor.role, ["admin"])) {
      assertActiveManagerStore(store);
    }

    return store;
  }

  private async getProductOrThrow(id: string): Promise<Product> {
    assertValidObjectId(id, "product id");

    const product = await this.productRepository.findById(id);
    if (!product) {
      throw createServiceError("Product not found", 404);
    }

    return product;
  }

  private handleProductDuplicateError(
    error: unknown,
    fallback: "create" | "update"
  ): never {
    if (isDuplicateKeyError(error)) {
      if (hasDuplicateField(error, "slug")) {
        throw createServiceError(
          "A product with this slug already exists",
          409
        );
      }

      if (hasDuplicateField(error, "sku")) {
        throw createServiceError(
          "A product with this SKU already exists",
          409
        );
      }

      throw createServiceError(
        "A product with this unique value already exists",
        409
      );
    }

    throw error instanceof Error
      ? error
      : createServiceError(
          fallback === "create"
            ? "Unable to create product"
            : "Unable to update product",
          500
        );
  }

  private handleStoreProductDuplicateError(error: unknown): never {
    if (isDuplicateKeyError(error) && isStoreProductDuplicateError(error)) {
      throw createServiceError(
        "This product is already assigned to the store",
        409
      );
    }

    if (isDuplicateKeyError(error)) {
      throw createServiceError(
        "A store product assignment with this unique value already exists",
        409
      );
    }

    throw error instanceof Error
      ? error
      : createServiceError("Unable to assign product to store", 500);
  }

  async createProduct(
    actor: ProductActor,
    data: CreateProductInput
  ): Promise<Product> {
    this.assertAdmin(actor);
    assertValidObjectId(data.categoryId, "categoryId");

    // Acquire the atomic cross-process reference before reading/writing;
    // any failure path releases it so no reference count is leaked.
    return runExclusive(data.categoryId, async () => {
      await this.categoryGuardRepository.acquire(data.categoryId);

      try {
        await this.assertAssignableCategory(data.categoryId);

        const existingSlug = await this.productRepository.findBySlug(data.slug);
        if (existingSlug) {
          throw createServiceError("A product with this slug already exists", 409);
        }

        const existingSku = await this.productRepository.findBySku(data.sku);
        if (existingSku) {
          throw createServiceError("A product with this SKU already exists", 409);
        }

        try {
          return await this.productRepository.create(data);
        } catch (error) {
          this.handleProductDuplicateError(error, "create");
        }
      } catch (error) {
        await this.releaseGuardSafely(data.categoryId);
        throw error;
      }
    });
  }

  async getProductById(
    actor: ProductActor,
    id: string
  ): Promise<Product> {
    this.assertAdmin(actor);
    return this.getProductOrThrow(id);
  }

  async getProductBySlug(
    actor: ProductActor,
    slug: string
  ): Promise<Product> {
    this.assertAdmin(actor);

    const normalized = normalizeOptionalString(slug);
    if (!normalized) {
      throw createServiceError("Slug is required", 400);
    }

    const product = await this.productRepository.findBySlug(normalized);
    if (!product) {
      throw createServiceError("Product not found", 404);
    }

    return product;
  }

  async getProductBySku(
    actor: ProductActor,
    sku: string
  ): Promise<Product> {
    this.assertAdmin(actor);

    const normalized = normalizeOptionalString(sku);
    if (!normalized) {
      throw createServiceError("SKU is required", 400);
    }

    const product = await this.productRepository.findBySku(normalized);
    if (!product) {
      throw createServiceError("Product not found", 404);
    }

    return product;
  }
  async getAllProducts(
    actor: ProductActor,
    query: ProductQuery = {}
  ) {
    this.assertAdmin(actor);

    if (query.categoryId) {
      assertValidObjectId(query.categoryId, "categoryId");
    }

    return this.productRepository.findAll(query);
  }

  async updateProduct(
    actor: ProductActor,
    id: string,
    data: UpdateProductInput
  ): Promise<Product> {
    this.assertAdmin(actor);

    const updateFields = async (
      existing: Product,
      expectedCategoryId?: string
    ): Promise<Product> => {
      if (data.slug) {
        const slugOwner = await this.productRepository.findBySlug(data.slug);
        if (slugOwner && slugOwner._id !== existing._id) {
          throw createServiceError("A product with this slug already exists", 409);
        }
      }

      if (data.sku) {
        const skuOwner = await this.productRepository.findBySku(data.sku);
        if (skuOwner && skuOwner._id !== existing._id) {
          throw createServiceError("A product with this SKU already exists", 409);
        }
      }

      try {
        const updated =
          expectedCategoryId !== undefined
            ? await this.productRepository.update(id, data, {
                expectedCategoryId,
              })
            : await this.productRepository.update(id, data);

        if (!updated) {
          if (expectedCategoryId !== undefined) {
            const current = await this.productRepository.findById(id);
            if (!current) {
              throw createServiceError("Product not found", 404);
            }
            throw createServiceError(
              "Product was modified concurrently; retry the request",
              409
            );
          }
          throw createServiceError("Product not found", 404);
        }
        return updated;
      } catch (error) {
        this.handleProductDuplicateError(error, "update");
      }
    };

    return runExclusive(`product:${id}`, async () => {
      const existing = await this.getProductOrThrow(id);
      const targetCategoryId = data.categoryId;

      if (targetCategoryId) {
        assertValidObjectId(targetCategoryId, "categoryId");

        return runExclusive(targetCategoryId, async () => {
          // Acquire the new category reference before releasing the old one so a
          // simultaneous hard delete of the target category cannot win.
          await this.categoryGuardRepository.acquire(targetCategoryId);

          let updated: Product;
          try {
            await this.assertAssignableCategory(targetCategoryId);
            updated = await updateFields(existing, existing.categoryId);
          } catch (error) {
            await this.releaseGuardSafely(targetCategoryId);
            throw error;
          }

          await this.releaseGuardSafely(
            existing.categoryId === targetCategoryId
              ? targetCategoryId
              : existing.categoryId
          );

          return updated;
        });
      }

      return updateFields(existing);
    });
  }

  async archiveProduct(
    actor: ProductActor,
    id: string
  ): Promise<Product> {
    this.assertAdmin(actor);
    await this.getProductOrThrow(id);

    const archived = await this.productRepository.archive(id);
    if (!archived) {
      throw createServiceError("Product not found", 404);
    }

    return archived;
  }

  async deleteProduct(
    actor: ProductActor,
    id: string
  ): Promise<{ message: string }> {
    this.assertAdmin(actor);
    assertValidObjectId(id, "product id");

    return runExclusive(`product:${id}`, async () => {
      const product = await this.getProductOrThrow(id);

      // Safeguard against orphaning store-product assignments. This check and
      // the delete below are separate operations because the MongoDB connection
      // is not configured for multi-document transactions (replica set), so a
      // concurrent assignProductToStore between these calls can still leave an
      // orphan assignment. Archiving is the integrity-safe way to retire a
      // product and keeps existing assignments valid.
      const assignments = await this.storeProductRepository.countByProductId(id);
      if (assignments > 0) {
        throw createServiceError(
          "Cannot delete a product that is assigned to one or more stores. Archive it instead.",
          409
        );
      }

      const deleted = await this.productRepository.delete(id, {
        expectedCategoryId: product.categoryId,
      });
      if (!deleted) {
        const current = await this.productRepository.findById(id);
        if (!current) {
          throw createServiceError("Product not found", 404);
        }
        throw createServiceError(
          "Product was modified concurrently; retry the request",
          409
        );
      }

      // Release the category reference only after the product is actually gone.
      await this.releaseGuardSafely(product.categoryId);

      return { message: "Product deleted successfully" };
    });
  }

  // ── Store product management ─────────────────────────────────────────────

  async assignProductToStore(
    actor: ProductActor,
    data: CreateStoreProductInput
  ): Promise<StoreProductRecord> {
    this.assertManagementActor(actor);
    const storeId = this.resolveStoreIdForActor(actor, data.storeId);
    assertValidObjectId(data.productId, "productId");

    await this.getStoreForManagement(actor, storeId);

    const product = await this.getProductOrThrow(data.productId);
    if (product.status !== "active") {
      throw createServiceError(
        "Only active products can be assigned to a store",
        400
      );
    }

    const existing = await this.storeProductRepository.existsByStoreAndProduct(
      storeId,
      data.productId
    );
    if (existing) {
      throw createServiceError(
        "This product is already assigned to the store",
        409
      );
    }

    try {
      return await this.storeProductRepository.create({
        ...data,
        storeId,
      });
    } catch (error) {
      this.handleStoreProductDuplicateError(error);
    }
  }

  async assignProductToAllStores(
    actor: ProductActor,
    data: Omit<CreateStoreProductInput, "storeId">
  ): Promise<{
    totalActiveStores: number;
    assignedCount: number;
    skippedCount: number;
    failedCount: number;
  }> {
    this.assertAdmin(actor);
    assertValidObjectId(data.productId, "productId");

    const product = await this.getProductOrThrow(data.productId);
    if (product.status !== "active") {
      throw createServiceError(
        "Only active products can be assigned to stores",
        400
      );
    }

    // Fetch all active stores (paginate in chunks of 100 so no store is missed).
    const activeStores: Array<{ _id: string }> = [];
    let page = 1;
    while (true) {
      const result = await this.storeRepository.findAll({
        status: "active",
        page,
        limit: 100,
      });
      activeStores.push(...result.stores);
      if (activeStores.length >= result.total || result.stores.length === 0) {
        break;
      }
      page += 1;
    }

    let assignedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    for (const store of activeStores) {
      try {
        const exists = await this.storeProductRepository.existsByStoreAndProduct(
          store._id,
          data.productId
        );
        if (exists) {
          skippedCount += 1;
          continue;
        }

        await this.storeProductRepository.create({
          ...data,
          storeId: store._id,
        });
        assignedCount += 1;
      } catch (error) {
        if (isDuplicateKeyError(error)) {
          skippedCount += 1;
        } else {
          failedCount += 1;
        }
      }
    }

    return {
      totalActiveStores: activeStores.length,
      assignedCount,
      skippedCount,
      failedCount,
    };
  }

  async getStoreProduct(
    actor: ProductActor,
    storeId: string,
    productId: string
  ): Promise<StoreProductRecord> {
    this.assertManagementActor(actor);
    this.assertCanManageStore(actor, storeId);
    assertValidObjectId(productId, "productId");

    await this.getStoreForManagement(actor, storeId);

    const assignment = await this.storeProductRepository.findByStoreAndProduct(
      storeId,
      productId
    );

    if (!assignment) {
      throw createServiceError("Store product assignment not found", 404);
    }

    return assignment;
  }

  async getStoreProducts(
    actor: ProductActor,
    query: StoreProductQuery = {}
  ): Promise<StoreProductRecordListResult> {
    this.assertManagementActor(actor);

    const effectiveStoreId = this.resolveStoreIdForActor(actor, query.storeId);

    if (query.productId) {
      assertValidObjectId(query.productId, "productId");
    }

    await this.getStoreForManagement(actor, effectiveStoreId);

    return this.storeProductRepository.findAll({
      ...query,
      storeId: effectiveStoreId,
    });
  }

  async getStoreProductByIdForActor(
    actor: ProductActor,
    id: string
  ): Promise<StoreProductRecord> {
    this.assertManagementActor(actor);
    assertValidObjectId(id, "store product id");

    const assignment = await this.storeProductRepository.findById(id);
    if (!assignment) {
      throw createServiceError("Store product assignment not found", 404);
    }

    // Avoid leaking assignment existence across stores for store managers.
    if (hasRole(actor.role, ["store_manager"]) && !hasRole(actor.role, ["admin"])) {
      if (!actor.storeId || typeof actor.storeId !== "string") {
        throw createServiceError("Store manager store assignment is missing", 403);
      }
      if (assignment.storeId !== actor.storeId) {
        throw createServiceError("Store product assignment not found", 404);
      }
      await this.getStoreForManagement(actor, assignment.storeId);
    } else {
      this.assertCanManageStore(actor, assignment.storeId);
    }

    return assignment;
  }

  async updateStoreProduct(
    actor: ProductActor,
    id: string,
    data: UpdateStoreProductInput
  ): Promise<StoreProductRecord> {
    const existing = await this.getStoreProductByIdForActor(actor, id);

    if (Object.keys(data).length === 0) {
      throw createServiceError("At least one field must be provided", 400);
    }

    const updated = await this.storeProductRepository.update(existing._id, data);
    if (!updated) {
      throw createServiceError("Store product assignment not found", 404);
    }

    return updated;
  }

  async updateStoreProductPricing(
    actor: ProductActor,
    id: string,
    pricing: Pick<UpdateStoreProductInput, "sellingPrice" | "costPrice">
  ): Promise<StoreProductRecord> {
    if (pricing.sellingPrice === undefined && pricing.costPrice === undefined) {
      throw createServiceError(
        "At least one pricing field must be provided",
        400
      );
    }

    const existing = await this.getStoreProductByIdForActor(actor, id);
    const updated = await this.storeProductRepository.updatePricing(
      existing._id,
      pricing
    );

    if (!updated) {
      throw createServiceError("Store product assignment not found", 404);
    }

    return updated;
  }

  async updateStoreProductInventory(
    actor: ProductActor,
    id: string,
    inventory: Pick<UpdateStoreProductInput, "stockQuantity" | "lowStockThreshold">
  ): Promise<StoreProductRecord> {
    if (
      inventory.stockQuantity === undefined &&
      inventory.lowStockThreshold === undefined
    ) {
      throw createServiceError(
        "At least one inventory field must be provided",
        400
      );
    }

    const existing = await this.getStoreProductByIdForActor(actor, id);
    const updated = await this.storeProductRepository.updateInventory(
      existing._id,
      inventory
    );

    if (!updated) {
      throw createServiceError("Store product assignment not found", 404);
    }

    return updated;
  }

  async updateStoreProductAvailability(
    actor: ProductActor,
    id: string,
    availability: ProductAvailability
  ): Promise<StoreProductRecord> {
    if (!availability) {
      throw createServiceError("availability is required", 400);
    }

    const existing = await this.getStoreProductByIdForActor(actor, id);
    const updated = await this.storeProductRepository.updateAvailability(
      existing._id,
      availability
    );

    if (!updated) {
      throw createServiceError("Store product assignment not found", 404);
    }

    return updated;
  }

  async updateStoreProductFeatured(
    actor: ProductActor,
    id: string,
    isFeatured: boolean
  ): Promise<StoreProductRecord> {
    if (typeof isFeatured !== "boolean") {
      throw createServiceError("isFeatured must be a boolean", 400);
    }

    const existing = await this.getStoreProductByIdForActor(actor, id);
    const updated = await this.storeProductRepository.updateFeatured(
      existing._id,
      isFeatured
    );

    if (!updated) {
      throw createServiceError("Store product assignment not found", 404);
    }

    return updated;
  }

  async removeStoreProduct(
    actor: ProductActor,
    id: string
  ): Promise<{ message: string }> {
    const existing = await this.getStoreProductByIdForActor(actor, id);
    const deleted = await this.storeProductRepository.delete(existing._id);

    if (!deleted) {
      throw createServiceError("Store product assignment not found", 404);
    }

    return { message: "Store product assignment removed successfully" };
  }
  // ── Customer-facing (safe) queries ───────────────────────────────────────

  async getPublicProducts(query: Omit<ProductQuery, "status"> = {}) {
    if (query.categoryId) {
      assertValidObjectId(query.categoryId, "categoryId");
    }

    return this.productRepository.findPublicCatalogue(query);
  }

  async getStoreProductsForCustomer(
    query: CustomerStoreProductQuery
  ): Promise<PublicStoreProductListResult> {
    if (!query.storeId) {
      throw createServiceError("storeId is required", 400);
    }

    assertValidObjectId(query.storeId, "storeId");
    if (query.productId) {
      assertValidObjectId(query.productId, "productId");
    }
    if (query.categoryId) {
      assertValidObjectId(query.categoryId, "categoryId");
    }

    // Customer catalogue is only exposed for active stores.
    await this.getActiveStoreOrThrow(query.storeId);

    // Repository aggregation enforces: availability=available + product.status=active
    // + category.status=active, applies filters/sort, then paginates and counts.
    const result = await this.storeProductRepository.findCustomerCatalogue({
      storeId: query.storeId,
      ...(query.productId !== undefined && { productId: query.productId }),
      ...(query.categoryId !== undefined && { categoryId: query.categoryId }),
      ...(query.search !== undefined && { search: query.search }),
      ...(query.sort !== undefined && { sort: query.sort }),
      ...(query.isFeatured !== undefined && { isFeatured: query.isFeatured }),
      ...(query.minPrice !== undefined && { minPrice: query.minPrice }),
      ...(query.maxPrice !== undefined && { maxPrice: query.maxPrice }),
      ...(query.page !== undefined && { page: query.page }),
      ...(query.limit !== undefined && { limit: query.limit }),
    });

    return {
      storeProducts: result.storeProducts.map((record) =>
        toPublicStoreProduct(record)
      ),
      total: result.total,
      page: result.page,
      limit: result.limit,
    };
  }

  async getStoreProductForCustomer(
    storeId: string,
    productId: string
  ): Promise<PublicStoreProduct> {
    assertValidObjectId(storeId, "storeId");
    assertValidObjectId(productId, "productId");

    await this.getActiveStoreOrThrow(storeId);
    const product = await this.getProductOrThrow(productId);
    if (product.status !== "active") {
      throw createServiceError("Product not found", 404);
    }

    const category = await this.categoryRepository.findById(product.categoryId);
    if (!category || category.status !== "active") {
      throw createServiceError("Product is not available in this store", 404);
    }

    const assignment = await this.storeProductRepository.findByStoreAndProduct(
      storeId,
      productId
    );

    if (!assignment || assignment.availability !== "available") {
      throw createServiceError("Product is not available in this store", 404);
    }

    return toPublicStoreProduct(
      assignment,
      toPublicProductSummary(product),
      {
        _id: category._id,
        name: category.name,
        slug: category.slug,
      }
    );
  }
}

export const productService = new ProductService();
