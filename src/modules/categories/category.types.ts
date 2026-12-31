export type CategoryStatus = "active" | "inactive";

/**
 * Persisted category document in the `categories` collection.
 * Flat structure only (no parent hierarchy).
 */
export interface Category {
  _id: string;
  name: string;
  slug: string;
  description?: string;
  imageUrl?: string;
  bannerUrl?: string;
  status: CategoryStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateCategoryInput {
  name: string;
  slug: string;
  description?: string;
  imageUrl?: string;
  bannerUrl?: string;
  status?: CategoryStatus;
}

export interface UpdateCategoryInput {
  name?: string;
  slug?: string;
  description?: string;
  imageUrl?: string;
  bannerUrl?: string;
  status?: CategoryStatus;
}

export interface CategoryQuery {
  search?: string;
  status?: CategoryStatus;
  page?: number;
  limit?: number;
}
