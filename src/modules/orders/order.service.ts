import { randomBytes } from "node:crypto";
import { Decimal128, ObjectId } from "mongodb";

import {
  addDecimals,
  compareDecimals,
  multiplyDecimalByInt,
  roundDecimal,
} from "../../utils/decimal.js";
import { isValidObjectId } from "../../utils/object-id.js";
import { hasRole } from "../../utils/roles.js";
import { assertActiveManagerStore } from "../../utils/store-status.js";

import {
  CartRepository,
  cartRepository as defaultCartRepository,
  type OrderedCartItemRef,
} from "../cart/cart.repository.js";
import {
  CategoryRepository,
  categoryRepository as defaultCategoryRepository,
} from "../categories/category.repository.js";
import {
  CustomerRepository,
  customerRepository as defaultCustomerRepository,
} from "../customers/customer.repository.js";
import {
  ProductRepository,
  productRepository as defaultProductRepository,
} from "../products/product.repository.js";
import {
  StoreProductRepository,
  storeProductRepository as defaultStoreProductRepository,
} from "../products/store-product.repository.js";
import {
  StoreRepository,
  storeRepository as defaultStoreRepository,
} from "../stores/store.repository.js";

import {
  OrderRepository,
  orderRepository as defaultOrderRepository,
  toOrderView,
  toStoreOrderView,
} from "./order.repository.js";
import type {
  OrderActor,
  OrderDocument,
  OrderItemDocument,
  OrderQuery,
  OrderStatus,
  OrderView,
  StoreOrderDocument,
  StoreOrderListResult,
  StoreOrderQuery,
  StoreOrderStatus,
  StoreOrderView,
} from "./order.types.js";

type ServiceError = Error & { statusCode: number };

const createServiceError = (
  message: string,
  statusCode: number
): ServiceError => {
  const error = new Error(message) as ServiceError;
  error.statusCode = statusCode;
  return error;
};

const DEFAULT_CURRENCY = "BDT";
const ZERO_DECIMAL = "0.00";
const MAX_STATUS_CAS_ATTEMPTS = 5;
const MAX_ORDER_NUMBER_ATTEMPTS = 3;

const ALLOWED_STORE_ORDER_TRANSITIONS: Readonly<
  Record<StoreOrderStatus, ReadonlyArray<StoreOrderStatus>>
> = {
  pending: ["confirmed", "cancelled"],
  confirmed: ["preparing", "cancelled"],
  preparing: ["out_for_delivery", "cancelled"],
  out_for_delivery: ["delivered"],
  delivered: [],
  cancelled: [],
};

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  (error as { code?: unknown }).code === 11000;

const hasDuplicateField = (error: unknown, field: string): boolean => {
  if (!error || typeof error !== "object") {
    return false;
  }
  const err = error as {
    keyPattern?: Record<string, unknown>;
    keyValue?: Record<string, unknown>;
  };
  const keys = Object.keys(err.keyPattern ?? err.keyValue ?? {});
  return keys.includes(field);
};

const generateOrderNumber = (now: Date): string => {
  const datePart = now.toISOString().slice(0, 10).replace(/-/g, "");
  const suffix = randomBytes(4).toString("hex").toUpperCase();
  return `GB-${datePart}-${suffix}`;
};

export const computeAggregateOrderStatus = (
  storeOrders: StoreOrderDocument[]
): OrderStatus => {
  if (storeOrders.length === 0) {
    return "pending";
  }

  const statuses = storeOrders.map((entry) => entry.status);

  if (statuses.every((status) => status === "cancelled")) {
    return "cancelled";
  }

  if (statuses.every((status) => status === "delivered")) {
    return "delivered";
  }

  if (statuses.some((status) => status === "cancelled")) {
    return "partially_cancelled";
  }

  const nonCancelled = statuses.filter((status) => status !== "cancelled");

  if (
    nonCancelled.some((status) => status === "out_for_delivery") &&
    nonCancelled.every(
      (status) => status === "out_for_delivery" || status === "delivered"
    )
  ) {
    return "out_for_delivery";
  }

  if (
    nonCancelled.some(
      (status) =>
        status === "out_for_delivery" ||
        status === "preparing" ||
        status === "delivered"
    )
  ) {
    return "preparing";
  }

  if (nonCancelled.some((status) => status === "confirmed")) {
    return "confirmed";
  }

  return "pending";
};

export interface CreateOrderServiceInput {
  addressId?: string;
  notes?: string;
  idempotencyKey: string;
}

export interface CreateOrderResult {
  order: OrderView;
  replayed: boolean;
}

export interface OrderListViewResult {
  orders: OrderView[];
  total: number;
  page: number;
  limit: number;
}

export class OrderService {
  constructor(
    private readonly orderRepository: Pick<
      OrderRepository,
      | "createOrder"
      | "findById"
      | "findByCustomerAndIdempotencyKey"
      | "findByIdForCustomer"
      | "findAllForCustomer"
      | "findByIdForStore"
      | "findAllForStore"
      | "findAllForAdmin"
      | "updateStoreOrderStatusCas"
    > = defaultOrderRepository,
    private readonly cartRepository: Pick<
      CartRepository,
      "findByCustomerId" | "removeOrderedItems"
    > = defaultCartRepository,
    private readonly customerRepository: Pick<
      CustomerRepository,
      "findAuthUserById" | "findProfileById"
    > = defaultCustomerRepository,
    private readonly storeRepository: Pick<
      StoreRepository,
      "findById"
    > = defaultStoreRepository,
    private readonly productRepository: Pick<
      ProductRepository,
      "findById"
    > = defaultProductRepository,
    private readonly categoryRepository: Pick<
      CategoryRepository,
      "findById"
    > = defaultCategoryRepository,
    private readonly storeProductRepository: Pick<
      StoreProductRepository,
      "findByStoreAndProduct"
    > = defaultStoreProductRepository
  ) {}

  private async assertActiveCustomer(actor: OrderActor) {
    if (!hasRole(actor.role, ["customer"])) {
      throw createServiceError("Only customers can perform this action", 403);
    }

    if (!isValidObjectId(actor.id)) {
      throw createServiceError("Invalid customer id format", 400);
    }

    const user = await this.customerRepository.findAuthUserById(actor.id);
    if (!user) {
      throw createServiceError("Customer account not found", 404);
    }

    if (user.banned) {
      throw createServiceError("Customer account is suspended", 403);
    }

    return user;
  }

  private async assertStoreManager(actor: OrderActor): Promise<string> {
    if (!hasRole(actor.role, ["store_manager"])) {
      throw createServiceError(
        "Only store managers can access store orders",
        403
      );
    }

    if (!actor.storeId || !isValidObjectId(actor.storeId)) {
      throw createServiceError(
        "Store manager store assignment is missing",
        403
      );
    }

    const store = await this.storeRepository.findById(actor.storeId);
    assertActiveManagerStore(store);

    return actor.storeId;
  }

  private assertAdmin(actor: OrderActor): void {
    if (!hasRole(actor.role, ["admin"])) {
      throw createServiceError(
        "You do not have permission to manage orders",
        403
      );
    }
  }

  private async cleanupCartBestEffort(
    customerId: string,
    orderedItems: OrderedCartItemRef[]
  ): Promise<void> {
    try {
      await this.cartRepository.removeOrderedItems(customerId, orderedItems);
    } catch (error) {
      console.error(
        `Order persisted, but snapshot cart cleanup failed for customer ${customerId}`,
        error
      );
    }
  }

  /**
   * Creates an atomic single-document multi-store order from the customer's
   * validated cart.
   *
   * Stock and prices are revalidated immediately before persistence, without
   * reserving or deducting inventory (`inventoryStatus: "not_reserved"`).
   * Stock may still change between validation and persistence until Phase 16
   * inventory reservations are introduced.
   */
  async createOrder(
    actor: OrderActor,
    input: CreateOrderServiceInput
  ): Promise<CreateOrderResult> {
    const user = await this.assertActiveCustomer(actor);
    const idempotencyKey = input.idempotencyKey.trim();

    // 1. Idempotency pre-check: replay returns existing order without clearing cart again.
    const existing = await this.orderRepository.findByCustomerAndIdempotencyKey(
      user._id,
      idempotencyKey
    );
    if (existing) {
      return {
        order: toOrderView(existing),
        replayed: true,
      };
    }

    // 2. Resolve immutable delivery address snapshot.
    const profile = await this.customerRepository.findProfileById(user._id);
    const addresses = profile?.addresses ?? [];
    const defaultAddress =
      addresses.find((addr) => addr.isDefault) ?? addresses[0] ?? null;
    const targetAddressId = input.addressId ?? defaultAddress?.id ?? null;

    if (!targetAddressId) {
      throw createServiceError("No delivery address configured", 400);
    }

    const deliveryAddress = addresses.find((addr) => addr.id === targetAddressId);
    if (!deliveryAddress) {
      throw createServiceError("Delivery address not found", 404);
    }

    // 3. Capture exact cart snapshot (items & quantities).
    const cart = await this.cartRepository.findByCustomerId(user._id);
    if (!cart || cart.items.length === 0) {
      throw createServiceError("Cannot create an order from an empty cart", 400);
    }

    const snapshotItems: OrderedCartItemRef[] = cart.items.map((item) => ({
      storeId: item.storeId,
      productId: item.productId,
      quantity: item.quantity,
    }));

    // 4. Revalidate every item against live stores, products, categories, stock, and prices.
    const now = new Date();
    const storeGroupMap = new Map<
      string,
      {
        storeName: string;
        storeSlug: string;
        items: OrderItemDocument[];
        subtotal: string;
      }
    >();

    for (const item of cart.items) {
      const store = await this.storeRepository.findById(item.storeId);
      if (!store || store.status !== "active") {
        throw createServiceError(
          `Store ${item.storeId} is no longer available for checkout`,
          409
        );
      }

      const product = await this.productRepository.findById(item.productId);
      if (!product || product.status !== "active") {
        throw createServiceError(
          `Product ${item.productId} is no longer active`,
          409
        );
      }

      const category = await this.categoryRepository.findById(product.categoryId);
      if (!category || category.status !== "active") {
        throw createServiceError(
          `Product "${product.name}" is no longer available in this store`,
          409
        );
      }

      const assignment = await this.storeProductRepository.findByStoreAndProduct(
        item.storeId,
        item.productId
      );
      if (!assignment || assignment.availability !== "available") {
        throw createServiceError(
          `Product "${product.name}" is currently unavailable`,
          409
        );
      }

      if (compareDecimals(assignment.stockQuantity, String(item.quantity)) < 0) {
        throw createServiceError(
          `Insufficient stock for "${product.name}". Available: ${assignment.stockQuantity}`,
          409
        );
      }

      // Never trust cart prices or client totals: always snapshot live sellingPrice.
      const unitPriceStr = roundDecimal(assignment.sellingPrice, 2);
      const lineTotalStr = multiplyDecimalByInt(unitPriceStr, item.quantity, 2);

      const orderItem: OrderItemDocument = {
        productId: product._id,
        productName: product.name,
        productSlug: product.slug,
        sku: product.sku,
        unit: product.unit,
        quantity: item.quantity,
        unitPrice: Decimal128.fromString(unitPriceStr),
        lineTotal: Decimal128.fromString(lineTotalStr),
        ...(product.images[0]?.url !== undefined && {
          imageUrl: product.images[0].url,
        }),
      };

      const group = storeGroupMap.get(store._id);
      if (group) {
        group.items.push(orderItem);
        group.subtotal = addDecimals(group.subtotal, lineTotalStr, 2);
      } else {
        storeGroupMap.set(store._id, {
          storeName: store.name,
          storeSlug: store.slug,
          items: [orderItem],
          subtotal: lineTotalStr,
        });
      }
    }

    const storeOrders: StoreOrderDocument[] = [];
    let orderSubtotal = ZERO_DECIMAL;

    for (const [storeId, group] of storeGroupMap) {
      orderSubtotal = addDecimals(orderSubtotal, group.subtotal, 2);
      storeOrders.push({
        storeOrderId: new ObjectId().toHexString(),
        storeId,
        storeName: group.storeName,
        storeSlug: group.storeSlug,
        status: "pending",
        subtotal: Decimal128.fromString(group.subtotal),
        items: group.items,
        statusHistory: [
          {
            status: "pending",
            changedBy: user._id,
            changedByRole: user.role,
            changedAt: now,
          },
        ],
      });
    }

    const deliveryFee = ZERO_DECIMAL;
    const totalAmount = addDecimals(orderSubtotal, deliveryFee, 2);

    const baseDoc: Omit<OrderDocument, "_id" | "orderNumber"> = {
      customerId: user._id,
      idempotencyKey,
      status: "pending",
      version: 0,
      currency: DEFAULT_CURRENCY,
      subtotal: Decimal128.fromString(orderSubtotal),
      deliveryFee: Decimal128.fromString(deliveryFee),
      totalAmount: Decimal128.fromString(totalAmount),
      paymentStatus: "unpaid",
      paymentRef: null,
      inventoryStatus: "not_reserved",
      customerSnapshot: {
        id: user._id,
        name: user.name,
        email: user.email,
        ...(profile?.phone !== undefined && { phone: profile.phone }),
      },
      deliveryAddressSnapshot: {
        label: deliveryAddress.label,
        recipientName: deliveryAddress.recipientName,
        phone: deliveryAddress.phone,
        street: deliveryAddress.street,
        city: deliveryAddress.city,
        ...(deliveryAddress.state !== undefined && {
          state: deliveryAddress.state,
        }),
        postalCode: deliveryAddress.postalCode,
        country: deliveryAddress.country,
      },
      storeOrders,
      ...(input.notes !== undefined && { notes: input.notes }),
      createdAt: now,
      updatedAt: now,
    };

    // 5. Persist atomically with E11000 idempotency recovery and orderNumber retry.
    let persisted: OrderDocument | null = null;
    for (let attempt = 0; attempt < MAX_ORDER_NUMBER_ATTEMPTS; attempt += 1) {
      const candidate: OrderDocument = {
        ...baseDoc,
        _id: new ObjectId().toHexString(),
        orderNumber: generateOrderNumber(now),
      };

      try {
        persisted = await this.orderRepository.createOrder(candidate);
        break;
      } catch (error) {
        if (!isDuplicateKeyError(error)) {
          throw error;
        }

        const winning =
          await this.orderRepository.findByCustomerAndIdempotencyKey(
            user._id,
            idempotencyKey
          );
        if (winning) {
          // Concurrent identical request won; do NOT clear cart again.
          return {
            order: toOrderView(winning),
            replayed: true,
          };
        }

        if (
          hasDuplicateField(error, "orderNumber") &&
          attempt < MAX_ORDER_NUMBER_ATTEMPTS - 1
        ) {
          continue;
        }

        throw createServiceError(
          "Duplicate order conflict; please retry",
          409
        );
      }
    }

    if (!persisted) {
      throw createServiceError("Unable to create order; please retry", 500);
    }

    // 6. Best-effort snapshot-aware cart cleanup strictly AFTER order persistence.
    await this.cleanupCartBestEffort(user._id, snapshotItems);

    return {
      order: toOrderView(persisted),
      replayed: false,
    };
  }

  // ── Customer reads & cancellation ────────────────────────────────────────

  async getCustomerOrders(
    actor: OrderActor,
    query: OrderQuery = {}
  ): Promise<OrderListViewResult> {
    const user = await this.assertActiveCustomer(actor);
    const result = await this.orderRepository.findAllForCustomer(user._id, query);
    return {
      orders: result.orders.map(toOrderView),
      total: result.total,
      page: result.page,
      limit: result.limit,
    };
  }

  async getCustomerOrderById(
    actor: OrderActor,
    orderId: string
  ): Promise<OrderView> {
    const user = await this.assertActiveCustomer(actor);
    if (!isValidObjectId(orderId)) {
      throw createServiceError("Invalid order id format", 400);
    }

    const order = await this.orderRepository.findByIdForCustomer(
      orderId,
      user._id
    );
    if (!order) {
      throw createServiceError("Order not found", 404);
    }

    return toOrderView(order);
  }

  async cancelCustomerOrder(
    actor: OrderActor,
    orderId: string,
    reason?: string
  ): Promise<OrderView> {
    const user = await this.assertActiveCustomer(actor);
    if (!isValidObjectId(orderId)) {
      throw createServiceError("Invalid order id format", 400);
    }

    for (let attempt = 0; attempt < MAX_STATUS_CAS_ATTEMPTS; attempt += 1) {
      const order = await this.orderRepository.findByIdForCustomer(
        orderId,
        user._id
      );
      if (!order) {
        throw createServiceError("Order not found", 404);
      }

      if (order.storeOrders.some((entry) => entry.status !== "pending")) {
        throw createServiceError(
          "Only pending orders can be cancelled by the customer",
          409
        );
      }

      const now = new Date();
      const nextStoreOrders = order.storeOrders.map((entry) => ({
        ...entry,
        status: "cancelled" as const,
        statusHistory: [
          ...entry.statusHistory,
          {
            status: "cancelled" as const,
            changedBy: user._id,
            changedByRole: user.role,
            ...(reason !== undefined && { reason }),
            changedAt: now,
          },
        ],
      }));

      const nextStatus = computeAggregateOrderStatus(nextStoreOrders);
      const updated = await this.orderRepository.updateStoreOrderStatusCas(
        order._id,
        order.version,
        nextStoreOrders,
        nextStatus
      );
      if (updated) {
        return toOrderView(updated);
      }
    }

    throw createServiceError(
      "Order was modified concurrently; retry the request",
      409
    );
  }

  // ── Store manager reads & status updates ─────────────────────────────────

  async getStoreOrders(
    actor: OrderActor,
    query: StoreOrderQuery = {}
  ): Promise<StoreOrderListResult> {
    const storeId = await this.assertStoreManager(actor);
    return this.orderRepository.findAllForStore(storeId, query);
  }

  async getStoreOrderById(
    actor: OrderActor,
    orderId: string
  ): Promise<StoreOrderView> {
    const storeId = await this.assertStoreManager(actor);
    if (!isValidObjectId(orderId)) {
      throw createServiceError("Invalid order id format", 400);
    }

    const view = await this.orderRepository.findByIdForStore(orderId, storeId);
    if (!view) {
      throw createServiceError("Order not found", 404);
    }

    return view;
  }

  private async transitionStoreOrderStatus(
    orderId: string,
    storeId: string,
    nextStatus: StoreOrderStatus,
    actor: OrderActor,
    reason?: string
  ): Promise<OrderDocument> {
    for (let attempt = 0; attempt < MAX_STATUS_CAS_ATTEMPTS; attempt += 1) {
      const order = await this.orderRepository.findById(orderId);
      if (!order) {
        throw createServiceError("Order not found", 404);
      }

      const targetIndex = order.storeOrders.findIndex(
        (entry) => entry.storeId === storeId
      );
      if (targetIndex === -1) {
        throw createServiceError("Order not found", 404);
      }

      const current = order.storeOrders[targetIndex];
      const allowed = ALLOWED_STORE_ORDER_TRANSITIONS[current.status];
      if (!allowed.includes(nextStatus)) {
        throw createServiceError(
          `Cannot transition store order from "${current.status}" to "${nextStatus}"`,
          409
        );
      }

      const now = new Date();
      const nextStoreOrders = order.storeOrders.map((entry, idx) => {
        if (idx !== targetIndex) {
          return entry;
        }
        return {
          ...entry,
          status: nextStatus,
          statusHistory: [
            ...entry.statusHistory,
            {
              status: nextStatus,
              changedBy: actor.id,
              changedByRole: actor.role,
              ...(reason !== undefined && { reason }),
              changedAt: now,
            },
          ],
        };
      });

      const aggregateStatus = computeAggregateOrderStatus(nextStoreOrders);
      const updated = await this.orderRepository.updateStoreOrderStatusCas(
        order._id,
        order.version,
        nextStoreOrders,
        aggregateStatus
      );
      if (updated) {
        return updated;
      }
    }

    throw createServiceError(
      "Order was modified concurrently; retry the request",
      409
    );
  }

  async updateStoreOrderStatus(
    actor: OrderActor,
    orderId: string,
    nextStatus: StoreOrderStatus,
    reason?: string
  ): Promise<StoreOrderView> {
    const storeId = await this.assertStoreManager(actor);
    if (!isValidObjectId(orderId)) {
      throw createServiceError("Invalid order id format", 400);
    }

    const updated = await this.transitionStoreOrderStatus(
      orderId,
      storeId,
      nextStatus,
      actor,
      reason
    );
    const view = toStoreOrderView(updated, storeId);
    if (!view) {
      throw createServiceError("Order not found", 404);
    }

    return view;
  }

  // ── Admin reads & cross-store operations ─────────────────────────────────

  async getAllOrdersForAdmin(
    actor: OrderActor,
    query: OrderQuery = {}
  ): Promise<OrderListViewResult> {
    this.assertAdmin(actor);
    const result = await this.orderRepository.findAllForAdmin(query);
    return {
      orders: result.orders.map(toOrderView),
      total: result.total,
      page: result.page,
      limit: result.limit,
    };
  }

  async getOrderByIdForAdmin(
    actor: OrderActor,
    orderId: string
  ): Promise<OrderView> {
    this.assertAdmin(actor);
    if (!isValidObjectId(orderId)) {
      throw createServiceError("Invalid order id format", 400);
    }

    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw createServiceError("Order not found", 404);
    }

    return toOrderView(order);
  }

  async updateStoreOrderStatusByAdmin(
    actor: OrderActor,
    orderId: string,
    storeId: string,
    nextStatus: StoreOrderStatus,
    reason?: string
  ): Promise<OrderView> {
    this.assertAdmin(actor);
    if (!isValidObjectId(orderId)) {
      throw createServiceError("Invalid order id format", 400);
    }
    if (!isValidObjectId(storeId)) {
      throw createServiceError("Invalid storeId format", 400);
    }

    const updated = await this.transitionStoreOrderStatus(
      orderId,
      storeId,
      nextStatus,
      actor,
      reason
    );
    return toOrderView(updated);
  }

  async cancelOrderByAdmin(
    actor: OrderActor,
    orderId: string,
    reason?: string
  ): Promise<OrderView> {
    this.assertAdmin(actor);
    if (!isValidObjectId(orderId)) {
      throw createServiceError("Invalid order id format", 400);
    }

    for (let attempt = 0; attempt < MAX_STATUS_CAS_ATTEMPTS; attempt += 1) {
      const order = await this.orderRepository.findById(orderId);
      if (!order) {
        throw createServiceError("Order not found", 404);
      }

      const cancellable = order.storeOrders.filter((entry) =>
        ALLOWED_STORE_ORDER_TRANSITIONS[entry.status].includes("cancelled")
      );
      if (cancellable.length === 0) {
        throw createServiceError(
          "No store orders in this order can be cancelled",
          409
        );
      }

      const now = new Date();
      const nextStoreOrders = order.storeOrders.map((entry) => {
        if (
          !ALLOWED_STORE_ORDER_TRANSITIONS[entry.status].includes("cancelled")
        ) {
          return entry;
        }
        return {
          ...entry,
          status: "cancelled" as const,
          statusHistory: [
            ...entry.statusHistory,
            {
              status: "cancelled" as const,
              changedBy: actor.id,
              changedByRole: actor.role,
              ...(reason !== undefined && { reason }),
              changedAt: now,
            },
          ],
        };
      });

      const aggregateStatus = computeAggregateOrderStatus(nextStoreOrders);
      const updated = await this.orderRepository.updateStoreOrderStatusCas(
        order._id,
        order.version,
        nextStoreOrders,
        aggregateStatus
      );
      if (updated) {
        return toOrderView(updated);
      }
    }

    throw createServiceError(
      "Order was modified concurrently; retry the request",
      409
    );
  }
}

export const orderService = new OrderService();
