import type { ClientSession, Collection, Document, Filter } from "mongodb";

import { getDatabase } from "../../config/database.js";
import { isValidObjectId } from "../../utils/object-id.js";

import type {
  OrderDocument,
  OrderDocumentListResult,
  OrderItemDocument,
  OrderItemView,
  OrderQuery,
  OrderStatus,
  OrderView,
  PaymentStatus,
  StoreOrderDocument,
  StoreOrderListResult,
  StoreOrderQuery,
  StoreOrderView,
} from "./order.types.js";

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getCollection = (): Collection<OrderDocument> =>
  getDatabase().collection<OrderDocument>("orders");

const buildStoreProjection = (storeId: string): Document => ({
  _id: 1,
  orderNumber: 1,
  currency: 1,
  paymentStatus: 1,
  inventoryStatus: 1,
  "customerSnapshot.id": 1,
  "customerSnapshot.name": 1,
  "customerSnapshot.phone": 1,
  deliveryAddressSnapshot: 1,
  notes: 1,
  createdAt: 1,
  updatedAt: 1,
  storeOrders: { $elemMatch: { storeId } },
});

export const toOrderItemView = (item: OrderItemDocument): OrderItemView => ({
  productId: item.productId,
  productName: item.productName,
  productSlug: item.productSlug,
  sku: item.sku,
  unit: item.unit,
  quantity: item.quantity,
  unitPrice: item.unitPrice.toString(),
  lineTotal: item.lineTotal.toString(),
  ...(item.imageUrl !== undefined && { imageUrl: item.imageUrl }),
});

export const toOrderView = (doc: OrderDocument): OrderView => ({
  id: doc._id,
  orderNumber: doc.orderNumber,
  customerId: doc.customerId,
  status: doc.status,
  currency: doc.currency,
  subtotal: doc.subtotal.toString(),
  deliveryFee: doc.deliveryFee.toString(),
  totalAmount: doc.totalAmount.toString(),
  paymentStatus: doc.paymentStatus,
  inventoryStatus: doc.inventoryStatus,
  customer: { ...doc.customerSnapshot },
  deliveryAddress: { ...doc.deliveryAddressSnapshot },
  storeOrders: doc.storeOrders.map((storeOrder) => ({
    storeOrderId: storeOrder.storeOrderId,
    storeId: storeOrder.storeId,
    storeName: storeOrder.storeName,
    storeSlug: storeOrder.storeSlug,
    status: storeOrder.status,
    subtotal: storeOrder.subtotal.toString(),
    items: storeOrder.items.map(toOrderItemView),
    statusHistory: storeOrder.statusHistory.map((entry) => ({ ...entry })),
  })),
  ...(doc.notes !== undefined && { notes: doc.notes }),
  createdAt: doc.createdAt,
  updatedAt: doc.updatedAt,
});

export const toStoreOrderView = (
  doc: OrderDocument,
  storeId: string
): StoreOrderView | null => {
  const storeOrder = doc.storeOrders.find((entry) => entry.storeId === storeId);
  if (!storeOrder) {
    return null;
  }

  return {
    orderId: doc._id,
    orderNumber: doc.orderNumber,
    storeOrderId: storeOrder.storeOrderId,
    storeId: storeOrder.storeId,
    storeName: storeOrder.storeName,
    storeSlug: storeOrder.storeSlug,
    status: storeOrder.status,
    currency: doc.currency,
    subtotal: storeOrder.subtotal.toString(),
    paymentStatus: doc.paymentStatus,
    inventoryStatus: doc.inventoryStatus,
    customer: {
      id: doc.customerSnapshot.id,
      name: doc.customerSnapshot.name,
      ...(doc.customerSnapshot.phone !== undefined && {
        phone: doc.customerSnapshot.phone,
      }),
    },
    deliveryAddress: { ...doc.deliveryAddressSnapshot },
    items: storeOrder.items.map(toOrderItemView),
    statusHistory: storeOrder.statusHistory.map((entry) => ({ ...entry })),
    ...(doc.notes !== undefined && { notes: doc.notes }),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
};

export class OrderRepository {
  async createOrder(order: OrderDocument): Promise<OrderDocument> {
    await getCollection().insertOne(order);
    return order;
  }

  async findById(
    id: string,
    session?: ClientSession
  ): Promise<OrderDocument | null> {
    if (!isValidObjectId(id)) {
      return null;
    }

    return getCollection().findOne(
      { _id: id } as Filter<OrderDocument>,
      { ...(session !== undefined && { session }) }
    );
  }

  async findByCustomerAndIdempotencyKey(
    customerId: string,
    idempotencyKey: string
  ): Promise<OrderDocument | null> {
    if (!isValidObjectId(customerId)) {
      return null;
    }

    return getCollection().findOne({
      customerId,
      idempotencyKey: idempotencyKey.trim(),
    } as Filter<OrderDocument>);
  }

  async findByIdForCustomer(
    id: string,
    customerId: string
  ): Promise<OrderDocument | null> {
    if (!isValidObjectId(id) || !isValidObjectId(customerId)) {
      return null;
    }

    return getCollection().findOne({
      _id: id,
      customerId,
    } as Filter<OrderDocument>);
  }

  async findAllForCustomer(
    customerId: string,
    query: OrderQuery = {}
  ): Promise<OrderDocumentListResult> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 10));

    if (!isValidObjectId(customerId)) {
      return { orders: [], total: 0, page, limit };
    }

    const filter: Filter<OrderDocument> = { customerId };

    if (query.status) {
      filter.status = query.status;
    }

    if (query.search) {
      filter.orderNumber = {
        $regex: escapeRegex(query.search.trim()),
        $options: "i",
      };
    }

    const collection = getCollection();
    const [orders, total] = await Promise.all([
      collection
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      collection.countDocuments(filter),
    ]);

    return { orders, total, page, limit };
  }

  /**
   * Returns a store-isolated view for the assigned `storeId` only.
   * Uses both a query filter and `$elemMatch` projection so sibling store
   * sub-orders never leave MongoDB.
   */
  async findByIdForStore(
    id: string,
    storeId: string
  ): Promise<StoreOrderView | null> {
    if (!isValidObjectId(id) || !isValidObjectId(storeId)) {
      return null;
    }

    const doc = await getCollection().findOne(
      {
        _id: id,
        "storeOrders.storeId": storeId,
      } as Filter<OrderDocument>,
      { projection: buildStoreProjection(storeId) }
    );

    return doc ? toStoreOrderView(doc, storeId) : null;
  }

  async findAllForStore(
    storeId: string,
    query: StoreOrderQuery = {}
  ): Promise<StoreOrderListResult> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 10));

    if (!isValidObjectId(storeId)) {
      return { orders: [], total: 0, page, limit };
    }

    const filter: Filter<OrderDocument> = query.status
      ? ({
          storeOrders: {
            $elemMatch: { storeId, status: query.status },
          },
        } as Filter<OrderDocument>)
      : ({
          "storeOrders.storeId": storeId,
        } as Filter<OrderDocument>);

    if (query.search) {
      filter.orderNumber = {
        $regex: escapeRegex(query.search.trim()),
        $options: "i",
      };
    }

    const collection = getCollection();
    const [docs, total] = await Promise.all([
      collection
        .find(filter, { projection: buildStoreProjection(storeId) })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      collection.countDocuments(filter),
    ]);

    const orders = docs
      .map((doc) => toStoreOrderView(doc, storeId))
      .filter((view): view is StoreOrderView => view !== null);

    return { orders, total, page, limit };
  }

  async findAllForAdmin(
    query: OrderQuery = {}
  ): Promise<OrderDocumentListResult> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 10));

    const filter: Filter<OrderDocument> = {};

    if (query.status) {
      filter.status = query.status;
    }

    if (query.customerId) {
      if (!isValidObjectId(query.customerId)) {
        return { orders: [], total: 0, page, limit };
      }
      filter.customerId = query.customerId;
    }

    if (query.storeId) {
      if (!isValidObjectId(query.storeId)) {
        return { orders: [], total: 0, page, limit };
      }
      filter["storeOrders.storeId"] = query.storeId;
    }

    if (query.search) {
      filter.orderNumber = {
        $regex: escapeRegex(query.search.trim()),
        $options: "i",
      };
    }

    const collection = getCollection();
    const [orders, total] = await Promise.all([
      collection
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      collection.countDocuments(filter),
    ]);

    return { orders, total, page, limit };
  }

  /**
   * Optimistically updates an order's `storeOrders` and aggregate `status`
   * only if `version` still matches `expectedVersion`.
   */
  async updateStoreOrderStatusCas(
    orderId: string,
    expectedVersion: number,
    nextStoreOrders: StoreOrderDocument[],
    nextAggregateStatus: OrderStatus
  ): Promise<OrderDocument | null> {
    if (
      !isValidObjectId(orderId) ||
      !Number.isInteger(expectedVersion) ||
      expectedVersion < 0
    ) {
      return null;
    }

    return getCollection().findOneAndUpdate(
      {
        _id: orderId,
        version: expectedVersion,
      } as Filter<OrderDocument>,
      {
        $set: {
          storeOrders: nextStoreOrders,
          status: nextAggregateStatus,
          updatedAt: new Date(),
        },
        $inc: { version: 1 },
      },
      { returnDocument: "after" }
    );
  }

  /**
   * Optimistically updates an order's payment fields only if `version` still
   * matches `expectedVersion`. Optionally runs inside a MongoDB transaction
   * session when supported by the deployment.
   */
  async updatePaymentStatusCas(
    orderId: string,
    expectedVersion: number,
    patch: {
      paymentStatus: PaymentStatus;
      paymentRef?: string | null;
    },
    session?: ClientSession
  ): Promise<OrderDocument | null> {
    if (
      !isValidObjectId(orderId) ||
      !Number.isInteger(expectedVersion) ||
      expectedVersion < 0
    ) {
      return null;
    }

    const $set: Partial<OrderDocument> = {
      paymentStatus: patch.paymentStatus,
      updatedAt: new Date(),
      ...(patch.paymentRef !== undefined && { paymentRef: patch.paymentRef }),
    };

    return getCollection().findOneAndUpdate(
      {
        _id: orderId,
        version: expectedVersion,
      } as Filter<OrderDocument>,
      {
        $set,
        $inc: { version: 1 },
      },
      {
        returnDocument: "after",
        ...(session !== undefined && { session }),
      }
    );
  }

  /**
   * Atomically settles an order as `paid` ONLY if it is not already paid.
   * Guarantees at the MongoDB level that at most one transactionId can ever
   * settle an order, even under concurrent callbacks for multiple sessions.
   */
  async settleOrderPaymentIfUnpaid(
    orderId: string,
    transactionId: string,
    session?: ClientSession
  ): Promise<OrderDocument | null> {
    if (!isValidObjectId(orderId) || !transactionId.trim()) {
      return null;
    }

    return getCollection().findOneAndUpdate(
      {
        _id: orderId,
        paymentStatus: { $ne: "paid" },
      } as Filter<OrderDocument>,
      {
        $set: {
          paymentStatus: "paid",
          paymentRef: transactionId.trim(),
          updatedAt: new Date(),
        },
        $inc: { version: 1 },
      },
      {
        returnDocument: "after",
        ...(session !== undefined && { session }),
      }
    );
  }
}

export const orderRepository = new OrderRepository();
