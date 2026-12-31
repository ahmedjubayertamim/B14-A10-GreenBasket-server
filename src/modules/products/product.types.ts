export type ProductStatus = "active" | "inactive" | "archived";

export type ProductUnit =
  | "piece"
  | "kg"
  | "gram"
  | "litre"
  | "ml"
  | "pack"
  | "dozen";

export interface ProductImage {
  url: string;
  publicId: string;
  alt?: string;
  width?: number;
  height?: number;
}

/**
 * Persisted global product document in the `products` collection.
 * Follows the repository convention of 24-character hex string identifiers.
 */
export interface Product {
  _id: string;
  name: string;
  slug: string;
  sku: string;
  description?: string;
  brand?: string;
  categoryId: string;
  unit: ProductUnit;
  unitPrice?: string;
  images: ProductImage[];
  tags: string[];
  status: ProductStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateProductInput {
  name: string;
  slug: string;
  sku: string;
  description?: string;
  brand?: string;
  categoryId: string;
  unit: ProductUnit;
  unitPrice?: string;
  images?: ProductImage[];
  tags?: string[];
  status?: ProductStatus;
}

export interface UpdateProductInput {
  name?: string;
  slug?: string;
  sku?: string;
  description?: string;
  brand?: string;
  categoryId?: string;
  unit?: ProductUnit;
  unitPrice?: string;
  images?: ProductImage[];
  tags?: string[];
  status?: ProductStatus;
}

export interface ProductQuery {
  search?: string;
  categoryId?: string;
  unit?: ProductUnit;
  status?: ProductStatus;
  brand?: string;
  page?: number;
  limit?: number;
}
