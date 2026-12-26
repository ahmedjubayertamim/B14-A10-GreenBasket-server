import type { Decimal128 } from "mongodb";

export type ProductAvailability =
  | "available"
  | "out_of_stock"
  | "unavailable";

/**
 * Persisted store-specific product listing in the `store_products` collection.
 * Follows the repository convention of 24-character hex string identifiers
 * and uses MongoDB Decimal128 for financial and inventory quantities.
 */
export interface StoreProduct {
  _id: string;
  storeId: string;
  productId: string;
  sellingPrice: Decimal128;
  costPrice?: Decimal128;
  stockQuantity: Decimal128;
  lowStockThreshold: Decimal128;
  availability: ProductAvailability;
  isFeatured: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateStoreProductInput {
  storeId: string;
  productId: string;
  sellingPrice: string;
  costPrice?: string;
  stockQuantity: string;
  lowStockThreshold?: string;
  availability?: ProductAvailability;
  isFeatured?: boolean;
}

export interface UpdateStoreProductInput {
  sellingPrice?: string;
  costPrice?: string;
  stockQuantity?: string;
  lowStockThreshold?: string;
  availability?: ProductAvailability;
  isFeatured?: boolean;
}

export interface StoreProductQuery {
  storeId?: string;
  productId?: string;
  availability?: ProductAvailability;
  isFeatured?: boolean;
  minPrice?: string;
  maxPrice?: string;
  page?: number;
  limit?: number;
}
