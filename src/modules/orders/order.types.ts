import type { Decimal128 } from "mongodb";

import type { ProductUnit } from "../products/product.types.js";

export type OrderStatus =
  | "pending"
  | "confirmed"
  | "preparing"
  | "out_for_delivery"
  | "partially_cancelled"
  | "delivered"
  | "cancelled";

export type StoreOrderStatus =
  | "pending"
  | "confirmed"
  | "preparing"
  | "out_for_delivery"
  | "delivered"
  | "cancelled";

export type PaymentStatus =
  | "unpaid"
  | "pending"
  | "paid"
  | "failed"
  | "refunded";

export type InventoryStatus =
  | "not_reserved"
  | "reserved"
  | "deducted"
  | "released";

export interface OrderActor {
  id: string;
  role: string;
  storeId?: string | null;
}

export interface OrderStatusHistoryEntry {
  status: StoreOrderStatus;
  changedBy: string;
  changedByRole: string;
  reason?: string;
  changedAt: Date;
}

export interface OrderCustomerSnapshot {
  id: string;
  name: string;
  email: string;
  phone?: string;
}

export interface OrderDeliveryAddressSnapshot {
  label: string;
  recipientName: string;
  phone: string;
  street: string;
  city: string;
  state?: string;
  postalCode: string;
  country: string;
}

export interface OrderItemDocument {
  productId: string;
  productName: string;
  productSlug: string;
  sku: string;
  unit: ProductUnit;
  quantity: number;
  unitPrice: Decimal128;
  lineTotal: Decimal128;
  imageUrl?: string;
}

export interface StoreOrderDocument {
  storeOrderId: string;
  storeId: string;
  storeName: string;
  storeSlug: string;
  status: StoreOrderStatus;
  subtotal: Decimal128;
  items: OrderItemDocument[];
  statusHistory: OrderStatusHistoryEntry[];
}

/**
 * Single-document multi-store order persisted in the `orders` collection.
 * Storing all `storeOrders` inside one document guarantees atomic multi-store
 * order creation on both standalone MongoDB and replica sets without requiring
 * multi-document transactions.
 *
 * NOTE: Stock is revalidated immediately prior to creation, but can change
 * between validation and persistence until Phase 16 inventory reservations are
 * implemented (`inventoryStatus` remains `"not_reserved"` in Phase 15).
 */
export interface OrderDocument {
  _id: string;
  orderNumber: string;
  customerId: string;
  idempotencyKey: string;
  status: OrderStatus;
  version: number;
  currency: string;
  subtotal: Decimal128;
  deliveryFee: Decimal128;
  totalAmount: Decimal128;
  paymentStatus: PaymentStatus;
  paymentRef: string | null;
  inventoryStatus: InventoryStatus;
  customerSnapshot: OrderCustomerSnapshot;
  deliveryAddressSnapshot: OrderDeliveryAddressSnapshot;
  storeOrders: StoreOrderDocument[];
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderItemView {
  productId: string;
  productName: string;
  productSlug: string;
  sku: string;
  unit: ProductUnit;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
  imageUrl?: string;
}

export interface StoreOrderSummaryView {
  storeOrderId: string;
  storeId: string;
  storeName: string;
  storeSlug: string;
  status: StoreOrderStatus;
  subtotal: string;
  items: OrderItemView[];
  statusHistory: OrderStatusHistoryEntry[];
}

/**
 * Customer / Admin order view. Internal concurrency (`version`) and
 * idempotency (`idempotencyKey`) metadata are intentionally omitted.
 */
export interface OrderView {
  id: string;
  orderNumber: string;
  customerId: string;
  status: OrderStatus;
  currency: string;
  subtotal: string;
  deliveryFee: string;
  totalAmount: string;
  paymentStatus: PaymentStatus;
  inventoryStatus: InventoryStatus;
  customer: OrderCustomerSnapshot;
  deliveryAddress: OrderDeliveryAddressSnapshot;
  storeOrders: StoreOrderSummaryView[];
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Store-manager isolated view for a single assigned `storeOrder`.
 * Never exposes sibling stores' items, subtotals, parent totals, payment
 * references, customer email, or internal concurrency fields.
 */
export interface StoreOrderView {
  orderId: string;
  orderNumber: string;
  storeOrderId: string;
  storeId: string;
  storeName: string;
  storeSlug: string;
  status: StoreOrderStatus;
  currency: string;
  subtotal: string;
  paymentStatus: PaymentStatus;
  inventoryStatus: InventoryStatus;
  customer: {
    id: string;
    name: string;
    phone?: string;
  };
  deliveryAddress: OrderDeliveryAddressSnapshot;
  items: OrderItemView[];
  statusHistory: OrderStatusHistoryEntry[];
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderQuery {
  status?: OrderStatus;
  storeId?: string;
  customerId?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface StoreOrderQuery {
  status?: StoreOrderStatus;
  search?: string;
  page?: number;
  limit?: number;
}

export interface OrderDocumentListResult {
  orders: OrderDocument[];
  total: number;
  page: number;
  limit: number;
}

export interface StoreOrderListResult {
  orders: StoreOrderView[];
  total: number;
  page: number;
  limit: number;
}

/**
 * Integration boundary prepared for Phase 16 inventory reservations.
 * Not invoked during Phase 15.
 */
export interface InventoryReservationHook {
  reserveForOrder(order: OrderDocument): Promise<void>;
  releaseForOrder(order: OrderDocument, storeId?: string): Promise<void>;
}
