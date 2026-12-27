import type { Decimal128 } from "mongodb";

export interface CartItemDocument {
  storeId: string;
  productId: string;
  quantity: number;
  unitPrice: Decimal128;
  addedAt: Date;
  updatedAt: Date;
}

export interface CartDocument {
  _id: string;
  items: CartItemDocument[];
  version?: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CartItemRecord {
  storeId: string;
  productId: string;
  quantity: number;
  unitPrice: string;
  addedAt: Date;
  updatedAt: Date;
}

export interface CartRecord {
  _id: string;
  customerId: string;
  items: CartItemRecord[];
  version?: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CartActor {
  id: string;
  role: string;
}

export interface AddCartItemInput {
  storeId: string;
  productId: string;
  quantity: number;
}

export interface UpdateCartItemInput {
  quantity: number;
}

export interface CartItemView {
  storeId: string;
  productId: string;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
  addedAt: Date;
  updatedAt: Date;
}

export interface CartStoreGroup {
  storeId: string;
  itemCount: number;
  totalQuantity: number;
  subtotal: string;
  items: CartItemView[];
}

export interface CartView {
  customerId: string;
  storeGroups: CartStoreGroup[];
  itemCount: number;
  totalQuantity: number;
  subtotal: string;
  updatedAt: Date;
}

export type CartIssueCode =
  | "STORE_NOT_FOUND"
  | "STORE_INACTIVE"
  | "PRODUCT_NOT_FOUND"
  | "PRODUCT_INACTIVE"
  | "CATEGORY_INACTIVE"
  | "ASSIGNMENT_NOT_FOUND"
  | "ITEM_UNAVAILABLE"
  | "INSUFFICIENT_STOCK"
  | "PRICE_CHANGED";

export interface CartValidationIssue {
  storeId: string;
  productId: string;
  code: CartIssueCode;
  message: string;
  previousUnitPrice?: string;
  currentUnitPrice?: string;
  requestedQuantity?: number;
  availableStock?: string;
}

export interface CartValidationResult {
  valid: boolean;
  cart: CartView;
  issues: CartValidationIssue[];
}
