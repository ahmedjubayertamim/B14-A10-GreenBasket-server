import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Decimal128, type Db } from "mongodb";

import * as database from "../src/config/database.js";
import { initializeIndexes } from "../src/config/database.js";
import {
  OrderRepository,
  toOrderView,
  toStoreOrderView,
} from "../src/modules/orders/order.repository.js";
import type { OrderDocument } from "../src/modules/orders/order.types.js";

const ORDER_ID = "507f1f77bcf86cd799439001";
const CUSTOMER_ID = "507f1f77bcf86cd799439010";
const STORE_1 = "507f1f77bcf86cd799439011";
const STORE_2 = "507f1f77bcf86cd799439012";
const STORE_ORDER_1 = "507f1f77bcf86cd799439021";
const STORE_ORDER_2 = "507f1f77bcf86cd799439022";
const PRODUCT_1 = "507f1f77bcf86cd799439031";
const PRODUCT_2 = "507f1f77bcf86cd799439032";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const makeOrderDoc = (overrides: Partial<OrderDocument> = {}): OrderDocument => ({
  _id: ORDER_ID,
  orderNumber: "GB-20260101-ABC123",
  customerId: CUSTOMER_ID,
  idempotencyKey: "idem-key-12345678",
  status: "pending",
  version: 0,
  currency: "BDT",
  subtotal: Decimal128.fromString("60.27"),
  deliveryFee: Decimal128.fromString("0.00"),
  totalAmount: Decimal128.fromString("60.27"),
  paymentStatus: "unpaid",
  paymentRef: null,
  inventoryStatus: "not_reserved",
  customerSnapshot: {
    id: CUSTOMER_ID,
    name: "Jane Doe",
    email: "jane@example.com",
    phone: "+1 555-0100",
  },
  deliveryAddressSnapshot: {
    label: "Home",
    recipientName: "Jane Doe",
    phone: "+1 555-0100",
    street: "123 Market St",
    city: "Dhaka",
    postalCode: "1205",
    country: "BD",
  },
  storeOrders: [
    {
      storeOrderId: STORE_ORDER_1,
      storeId: STORE_1,
      storeName: "Fresh Mart",
      storeSlug: "fresh-mart",
      status: "pending",
      subtotal: Decimal128.fromString("59.97"),
      items: [
        {
          productId: PRODUCT_1,
          productName: "Organic Apples",
          productSlug: "organic-apples",
          sku: "APP-001",
          unit: "kg",
          quantity: 3,
          unitPrice: Decimal128.fromString("19.99"),
          lineTotal: Decimal128.fromString("59.97"),
        },
      ],
      statusHistory: [
        {
          status: "pending",
          changedBy: CUSTOMER_ID,
          changedByRole: "customer",
          changedAt: NOW,
        },
      ],
    },
    {
      storeOrderId: STORE_ORDER_2,
      storeId: STORE_2,
      storeName: "Green Bakery",
      storeSlug: "green-bakery",
      status: "pending",
      subtotal: Decimal128.fromString("0.30"),
      items: [
        {
          productId: PRODUCT_2,
          productName: "Whole Grain Roll",
          productSlug: "whole-grain-roll",
          sku: "ROL-002",
          unit: "piece",
          quantity: 2,
          unitPrice: Decimal128.fromString("0.15"),
          lineTotal: Decimal128.fromString("0.30"),
        },
      ],
      statusHistory: [
        {
          status: "pending",
          changedBy: CUSTOMER_ID,
          changedByRole: "customer",
          changedAt: NOW,
        },
      ],
    },
  ],
  notes: "Ring doorbell",
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
});

describe("OrderRepository", () => {
  let col: Record<string, ReturnType<typeof vi.fn>>;
  let cursor: {
    sort: ReturnType<typeof vi.fn>;
    skip: ReturnType<typeof vi.fn>;
    limit: ReturnType<typeof vi.fn>;
    toArray: ReturnType<typeof vi.fn>;
  };
  let repo: OrderRepository;

  beforeEach(() => {
    const toArray = vi.fn().mockResolvedValue([makeOrderDoc()]);
    const limit = vi.fn().mockReturnValue({ toArray });
    const skip = vi.fn().mockReturnValue({ limit });
    const sort = vi.fn().mockReturnValue({ skip });
    cursor = { sort, skip, limit, toArray };

    col = {
      insertOne: vi.fn().mockResolvedValue({ insertedId: ORDER_ID }),
      findOne: vi.fn().mockResolvedValue(null),
      find: vi.fn().mockReturnValue({ sort }),
      countDocuments: vi.fn().mockResolvedValue(1),
      findOneAndUpdate: vi.fn().mockResolvedValue(null),
    };

    vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: vi.fn().mockReturnValue(col),
    } as never);

    repo = new OrderRepository();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("createOrder persists document and propagates duplicate-key errors for service recovery", async () => {
    const doc = makeOrderDoc();
    expect(await repo.createOrder(doc)).toBe(doc);
    expect(col.insertOne).toHaveBeenCalledWith(doc);

    const dupError = Object.assign(new Error("E11000 duplicate key"), {
      code: 11000,
    });
    col.insertOne.mockRejectedValueOnce(dupError);
    await expect(repo.createOrder(doc)).rejects.toBe(dupError);
  });

  it("findByCustomerAndIdempotencyKey trims key and guards invalid customerId", async () => {
    expect(
      await repo.findByCustomerAndIdempotencyKey("bad", "idem-key-12345678")
    ).toBeNull();
    expect(col.findOne).not.toHaveBeenCalled();

    col.findOne.mockResolvedValueOnce(makeOrderDoc());
    const found = await repo.findByCustomerAndIdempotencyKey(
      CUSTOMER_ID,
      "  idem-key-12345678  "
    );
    expect(found?._id).toBe(ORDER_ID);
    expect(col.findOne).toHaveBeenCalledWith({
      customerId: CUSTOMER_ID,
      idempotencyKey: "idem-key-12345678",
    });
  });

  it("enforces customer ownership in findByIdForCustomer and findAllForCustomer", async () => {
    expect(await repo.findByIdForCustomer("bad", CUSTOMER_ID)).toBeNull();
    expect(await repo.findByIdForCustomer(ORDER_ID, "bad")).toBeNull();
    expect(col.findOne).not.toHaveBeenCalled();

    await repo.findByIdForCustomer(ORDER_ID, CUSTOMER_ID);
    expect(col.findOne).toHaveBeenCalledWith({
      _id: ORDER_ID,
      customerId: CUSTOMER_ID,
    });

    await repo.findAllForCustomer(CUSTOMER_ID, {
      status: "pending",
      search: "GB-2026+1?",
      page: 2,
      limit: 5,
    });
    expect(col.find).toHaveBeenCalledWith({
      customerId: CUSTOMER_ID,
      status: "pending",
      orderNumber: { $regex: "GB-2026\\+1\\?", $options: "i" },
    });
    expect(cursor.skip).toHaveBeenCalledWith(5);
    expect(cursor.limit).toHaveBeenCalledWith(5);
  });

  it("enforces store isolation with query filter and $elemMatch projection in findByIdForStore and findAllForStore", async () => {
    col.findOne.mockResolvedValueOnce(makeOrderDoc());

    const view = await repo.findByIdForStore(ORDER_ID, STORE_1);
    expect(col.findOne).toHaveBeenCalledWith(
      { _id: ORDER_ID, "storeOrders.storeId": STORE_1 },
      {
        projection: expect.objectContaining({
          storeOrders: { $elemMatch: { storeId: STORE_1 } },
        }),
      }
    );
    expect(view?.storeId).toBe(STORE_1);
    expect(view?.subtotal).toBe("59.97");
    expect(view?.items).toHaveLength(1);
    expect(view?.items[0].sku).toBe("APP-001");
    // Must never expose sibling store, parent totals, email, idempotencyKey, or version.
    expect(view).not.toHaveProperty("storeOrders");
    expect(view).not.toHaveProperty("totalAmount");
    expect(view).not.toHaveProperty("deliveryFee");
    expect(view).not.toHaveProperty("idempotencyKey");
    expect(view).not.toHaveProperty("version");
    expect(view).not.toHaveProperty("paymentRef");
    expect(view?.customer).not.toHaveProperty("email");

    const list = await repo.findAllForStore(STORE_2, { status: "pending" });
    expect(col.find).toHaveBeenCalledWith(
      { storeOrders: { $elemMatch: { storeId: STORE_2, status: "pending" } } },
      {
        projection: expect.objectContaining({
          storeOrders: { $elemMatch: { storeId: STORE_2 } },
        }),
      }
    );
    expect(list.orders).toHaveLength(1);
    expect(list.orders[0].storeId).toBe(STORE_2);
    expect(list.orders[0].subtotal).toBe("0.30");
  });

  it("findAllForAdmin filters by status, customerId, storeId, and escaped search", async () => {
    const empty = await repo.findAllForAdmin({ storeId: "bad-id" });
    expect(empty).toEqual({ orders: [], total: 0, page: 1, limit: 10 });

    await repo.findAllForAdmin({
      status: "pending",
      customerId: CUSTOMER_ID,
      storeId: STORE_1,
      search: "ABC(1)",
      page: 1,
      limit: 20,
    });
    expect(col.find).toHaveBeenCalledWith({
      status: "pending",
      customerId: CUSTOMER_ID,
      "storeOrders.storeId": STORE_1,
      orderNumber: { $regex: "ABC\\(1\\)", $options: "i" },
    });
  });

  it("updateStoreOrderStatusCas uses expectedVersion CAS and increments version", async () => {
    const doc = makeOrderDoc();
    const updatedDoc = makeOrderDoc({ status: "confirmed", version: 1 });
    col.findOneAndUpdate.mockResolvedValueOnce(updatedDoc);

    const result = await repo.updateStoreOrderStatusCas(
      ORDER_ID,
      0,
      doc.storeOrders,
      "confirmed"
    );

    expect(result?.version).toBe(1);
    expect(col.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: ORDER_ID, version: 0 },
      {
        $set: {
          storeOrders: doc.storeOrders,
          status: "confirmed",
          updatedAt: expect.any(Date),
        },
        $inc: { version: 1 },
      },
      { returnDocument: "after" }
    );

    expect(
      await repo.updateStoreOrderStatusCas(ORDER_ID, -1, doc.storeOrders, "confirmed")
    ).toBeNull();
  });

  it("preserves exact Decimal128 precision when serializing OrderView and StoreOrderView", () => {
    const doc = makeOrderDoc({
      subtotal: Decimal128.fromString("123456789.99"),
      deliveryFee: Decimal128.fromString("5.00"),
      totalAmount: Decimal128.fromString("123456794.99"),
    });

    const view = toOrderView(doc);
    expect(view.subtotal).toBe("123456789.99");
    expect(view.deliveryFee).toBe("5.00");
    expect(view.totalAmount).toBe("123456794.99");
    expect(view.storeOrders[0].subtotal).toBe("59.97");
    expect(view.storeOrders[0].items[0].unitPrice).toBe("19.99");
    expect(view).not.toHaveProperty("version");
    expect(view).not.toHaveProperty("idempotencyKey");
    expect(view).not.toHaveProperty("paymentRef");

    expect(toStoreOrderView(doc, "507f1f77bcf86cd799439099")).toBeNull();
  });

  it("registers all required idempotent order indexes in initializeIndexes", async () => {
    const calls: Array<{
      collection: string;
      spec: Record<string, unknown>;
      options: Record<string, unknown>;
    }> = [];

    const mockDb = {
      collection: (name: string) => ({
        createIndex: vi.fn(
          async (
            spec: Record<string, unknown>,
            options: Record<string, unknown>
          ) => {
            calls.push({ collection: name, spec, options });
            return options.name;
          }
        ),
      }),
    } as unknown as Db;

    await initializeIndexes(mockDb);

    expect(calls).toEqual(
      expect.arrayContaining([
        {
          collection: "orders",
          spec: { customerId: 1, idempotencyKey: 1 },
          options: { unique: true, name: "unique_customer_order_idempotency" },
        },
        {
          collection: "orders",
          spec: { orderNumber: 1 },
          options: { unique: true, name: "unique_order_number" },
        },
        {
          collection: "orders",
          spec: { customerId: 1, createdAt: -1 },
          options: { name: "order_customer_createdAt_idx" },
        },
        {
          collection: "orders",
          spec: { "storeOrders.storeId": 1, createdAt: -1 },
          options: { name: "order_store_createdAt_idx" },
        },
        {
          collection: "orders",
          spec: { status: 1, createdAt: -1 },
          options: { name: "order_status_createdAt_idx" },
        },
      ])
    );
  });
});
