
export type StoreStatus = "active" | "inactive" | "suspended";

export interface StoreAddress {
  street: string;
  city: string;
  district: string;
  postalCode?: string;
  country: string;
}

export interface Store {
  _id: string;
  name: string;
  slug: string;
  description?: string;

  email: string;
  phone: string;

  address: StoreAddress;

  logo?: string;
  coverImageUrl?: string;

  status: StoreStatus;

  createdAt: Date;
  updatedAt: Date;
}

export interface CreateStoreInput {
  name: string;
  slug: string;
  description?: string;
  email: string;
  phone: string;
  address: StoreAddress;
  logo?: string;
  coverImageUrl?: string;
}

export interface UpdateStoreInput {
  name?: string;
  slug?: string;
  description?: string;
  email?: string;
  phone?: string;
  address?: StoreAddress;
  logo?: string;
  coverImageUrl?: string;
  status?: StoreStatus;
}

export interface StoreQuery {
  status?: StoreStatus;
  search?: string;
  page?: number;
  limit?: number;
}

/**
 * Customer-facing store record excluding internal contact fields (email, phone).
 */
export interface PublicStore {
  _id: string;
  name: string;
  slug: string;
  description?: string;
  address: StoreAddress;
  logo?: string;
  coverImageUrl?: string;
  status: "active";
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicStoreQuery {
  search?: string;
  page?: number;
  limit?: number;
}
