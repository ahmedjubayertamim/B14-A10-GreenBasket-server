export type CustomerAccountStatus = "active" | "banned";

export interface CustomerAddress {
  id: string;
  label: string;
  recipientName: string;
  phone: string;
  street: string;
  city: string;
  state?: string;
  postalCode: string;
  country: string;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CustomerAuthRecord {
  _id: string;
  name: string;
  email: string;
  role: string;
  banned?: boolean;
  banReason?: string | null;
  banExpires?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CustomerProfileRecord {
  _id: string;
  phone?: string;
  addresses: CustomerAddress[];
  version?: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface Customer {
  id: string;
  name: string;
  email: string;
  phone?: string;
  status: CustomerAccountStatus;
  banReason?: string | null;
  banExpires?: Date | null;
  addresses: CustomerAddress[];
  defaultAddressId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CustomerSummary {
  id: string;
  name: string;
  email: string;
  status: CustomerAccountStatus;
  banReason?: string | null;
  banExpires?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CustomerListResult {
  customers: CustomerSummary[];
  total: number;
  page: number;
  limit: number;
}

export interface CustomerActor {
  id: string;
  role: string;
}

export interface CustomerQuery {
  search?: string;
  status?: CustomerAccountStatus;
  page?: number;
  limit?: number;
}

export interface UpdateCustomerProfileInput {
  name?: string;
  phone?: string;
}

export interface CreateCustomerAddressInput {
  label: string;
  recipientName: string;
  phone: string;
  street: string;
  city: string;
  state?: string;
  postalCode: string;
  country: string;
  isDefault?: boolean;
}

export interface UpdateCustomerAddressInput {
  label?: string;
  recipientName?: string;
  phone?: string;
  street?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  isDefault?: boolean;
}

export interface UpdateCustomerStatusInput {
  status: CustomerAccountStatus;
  banReason?: string;
}
