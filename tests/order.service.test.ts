import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Decimal128 } from "mongodb";

import {
  OrderService,
  computeAggregateOrderStatus,
} from "../src/modules/orders/order.service.js";
import type { OrderDocument } from "../src/modules/orders/order.types.js";

const ORDER_ID = "507f1f77bcf86cd799439001";
const CUSTOMER_ID = "507f1f77bcf86cd799439010";
const STORE_1 = "507f1f77bcf86cd799439011";
const STORE_2 = "507f1f77bcf86cd799439012";
const PRODUCT_1 = "507f1f77bcf86cd799439031";
const PRODUCT_2 = "507f1f77bcf86cd799439032";
const CATEGORY_1 = "507f1f77bcf86cd799439041";
const ADDR_1 = "507f1f77bcf86cd799439051";
const ADMIN_ID = "507f1f77bcf86cd799439099";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const customerActor = { id: CUSTOMER_ID, role: "customer" };
const manager1Actor = { id: "507f1f77bcf86cd799439081", role: "store_manager", storeId: STORE_1 };
const adminActor = { id: ADMIN_ID, role: "admin" };

const sampleAddress = {
  id: ADDR_1,
  label: "Home",
  recipientName: "Jane Doe",
  phone: "+1 555-0100",
  street: "123 Market St",
  city: "Dhaka",
  postalCode: "1205",
  country: "BD",
  isDefault: true,
  createdAt: NOW,
  updatedAt: NOW,
};

const makeMultiStoreOrder = (overrides: Partial<OrderDocument> = {}): OrderDocument => ({
  _id: ORDER_ID,
  orderNumber: "GB-20260101-AAA111",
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
      storeOrderId: "507f1f77bcf86cd799439021",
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
      storeOrderId: "507f1f77bcf86cd799439022",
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
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
});

describe("OrderService", () => {
  let orderRepo: Record<string, ReturnType<typeof vi.fn>>;
  let cartRepo: Record<string, ReturnType<typeof vi.fn>>;
  let customerRepo: Record<string, ReturnType<typeof vi.fn>>;
  let storeRepo: Record<string, ReturnType<typeof vi.fn>>;
  let productRepo: Record<string, ReturnType<typeof vi.fn>>;
  let categoryRepo: Record<string, ReturnType<typeof vi.fn>>;
  let storeProductRepo: Record<string, ReturnType<typeof vi.fn>>;
  let service: OrderService;

  beforeEach(() => {
    orderRepo = {
      createOrder: vi.fn().mockImplementation(async (doc: OrderDocument) => doc),
      findById: vi.fn().mockResolvedValue(makeMultiStoreOrder()),
      findByCustomerAndIdempotencyKey: vi.fn().mockResolvedValue(null),
      findByIdForCustomer: vi.fn().mockResolvedValue(makeMultiStoreOrder()),
      findAllForCustomer: vi.fn().mockResolvedValue({
        orders: [makeMultiStoreOrder()],
        total: 1,
        page: 1,
        limit: 10,
      }),
      findByIdForStore: vi.fn().mockResolvedValue(null),
      findAllForStore: vi.fn().mockResolvedValue({
        orders: [],
        total: 0,
        page: 1,
        limit: 10,
      }),
      findAllForAdmin: vi.fn().mockResolvedValue({
        orders: [makeMultiStoreOrder()],
        total: 1,
        page: 1,
        limit: 10,
      }),
      updateStoreOrderStatusCas: vi.fn().mockImplementation(
        async (_id, expectedVersion, nextStoreOrders, nextAggregateStatus) =>
          makeMultiStoreOrder({
            version: expectedVersion + 1,
            storeOrders: nextStoreOrders,
            status: nextAggregateStatus,
          })
      ),
    };

    cartRepo = {
      findByCustomerId: vi.fn().mockResolvedValue({
        _id: CUSTOMER_ID,
        customerId: CUSTOMER_ID,
        version: 2,
        items: [
          {
            storeId: STORE_1,
            productId: PRODUCT_1,
            quantity: 3,
            unitPrice: "10.00", // stale cart price! must be ignored
            addedAt: NOW,
            updatedAt: NOW,
          },
          {
            storeId: STORE_2,
            productId: PRODUCT_2,
            quantity: 2,
            unitPrice: "99.00", // stale cart price! must be ignored
            addedAt: NOW,
            updatedAt: NOW,
          },
        ],
        createdAt: NOW,
        updatedAt: NOW,
      }),
      removeOrderedItems: vi.fn().mockResolvedValue(null),
    };

    customerRepo = {
      findAuthUserById: vi.fn().mockResolvedValue({
        _id: CUSTOMER_ID,
        name: "Jane Doe",
        email: "jane@example.com",
        role: "customer",
        banned: false,
      }),
      findProfileById: vi.fn().mockResolvedValue({
        _id: CUSTOMER_ID,
        phone: "+1 555-0100",
        addresses: [sampleAddress],
      }),
    };

    storeRepo = {
      findById: vi.fn().mockImplementation(async (id: string) => ({
        _id: id,
        name: id === STORE_1 ? "Fresh Mart" : "Green Bakery",
        slug: id === STORE_1 ? "fresh-mart" : "green-bakery",
        status: "active",
      })),
    };

    productRepo = {
      findById: vi.fn().mockImplementation(async (id: string) => ({
        _id: id,
        name: id === PRODUCT_1 ? "Organic Apples" : "Whole Grain Roll",
        slug: id === PRODUCT_1 ? "organic-apples" : "whole-grain-roll",
        sku: id === PRODUCT_1 ? "APP-001" : "ROL-002",
        unit: id === PRODUCT_1 ? "kg" : "piece",
        categoryId: CATEGORY_1,
        images: [],
        status: "active",
      })),
    };

    categoryRepo = {
      findById: vi.fn().mockResolvedValue({ _id: CATEGORY_1, status: "active" }),
    };

    storeProductRepo = {
      findByStoreAndProduct: vi
        .fn()
        .mockImplementation(async (storeId: string) => ({
          sellingPrice: storeId === STORE_1 ? "19.99" : "0.15",
          stockQuantity: "10.000",
          availability: "available",
        })),
    };

    service = new OrderService(
      orderRepo as never,
      cartRepo as never,
      customerRepo as never,
      storeRepo as never,
      productRepo as never,
      categoryRepo as never,
      storeProductRepo as never
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("creates a multi-store order using live prices, Decimal128 precision, and clears only ordered snapshot items after persistence", async () => {
    const result = await service.createOrder(customerActor, {
      idempotencyKey: "idem-key-12345678",
      notes: "Leave outside",
    });

    expect(result.replayed).toBe(false);
    expect(result.order.subtotal).toBe("60.27");
    expect(result.order.totalAmount).toBe("60.27");
    expect(result.order.inventoryStatus).toBe("not_reserved");
    expect(result.order.paymentStatus).toBe("unpaid");
    expect(result.order.storeOrders).toHaveLength(2);
    expect(result.order.storeOrders[0].subtotal).toBe("59.97");
    expect(result.order.storeOrders[1].subtotal).toBe("0.30");

    // Verify cart cleanup happened strictly AFTER order persistence with exact snapshot quantities.
    expect(orderRepo.createOrder.mock.invocationCallOrder[0]).toBeLessThan(
      cartRepo.removeOrderedItems.mock.invocationCallOrder[0]
    );
    expect(cartRepo.removeOrderedItems).toHaveBeenCalledWith(CUSTOMER_ID, [
      { storeId: STORE_1, productId: PRODUCT_1, quantity: 3 },
      { storeId: STORE_2, productId: PRODUCT_2, quantity: 2 },
    ]);
  });

  it("returns existing order on idempotency replay without revalidating or clearing cart again", async () => {
    const existing = makeMultiStoreOrder();
    orderRepo.findByCustomerAndIdempotencyKey.mockResolvedValueOnce(existing);

    const result = await service.createOrder(customerActor, {
      idempotencyKey: "idem-key-12345678",
    });

    expect(result.replayed).toBe(true);
    expect(result.order.id).toBe(ORDER_ID);
    expect(orderRepo.createOrder).not.toHaveBeenCalled();
    expect(cartRepo.removeOrderedItems).not.toHaveBeenCalled();
  });

  it("recovers from E11000 duplicate-key race by returning the winning order without clearing cart again", async () => {
    const winning = makeMultiStoreOrder();
    orderRepo.findByCustomerAndIdempotencyKey
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(winning);
    orderRepo.createOrder.mockRejectedValueOnce(
      Object.assign(new Error("E11000 duplicate key"), {
        code: 11000,
        keyPattern: { customerId: 1, idempotencyKey: 1 },
      })
    );

    const result = await service.createOrder(customerActor, {
      idempotencyKey: "idem-key-12345678",
    });

    expect(result.replayed).toBe(true);
    expect(result.order.id).toBe(ORDER_ID);
    expect(cartRepo.removeOrderedItems).not.toHaveBeenCalled();
  });

  it("succeeds and preserves persisted order if snapshot cart cleanup fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    cartRepo.removeOrderedItems.mockRejectedValueOnce(new Error("cart write error"));

    const result = await service.createOrder(customerActor, {
      idempotencyKey: "idem-key-12345678",
    });

    expect(result.replayed).toBe(false);
    expect(result.order.totalAmount).toBe("60.27");
    expect(orderRepo.createOrder).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalled();
  });

  it("rejects empty cart, missing address, inactive entities, unavailable item, and insufficient stock without persisting or clearing cart", async () => {
    cartRepo.findByCustomerId.mockResolvedValueOnce({
      _id: CUSTOMER_ID,
      items: [],
    });
    await expect(
      service.createOrder(customerActor, { idempotencyKey: "idem-key-empty123" })
    ).rejects.toMatchObject({ statusCode: 400 });

    customerRepo.findProfileById.mockResolvedValueOnce({
      _id: CUSTOMER_ID,
      addresses: [],
    });
    await expect(
      service.createOrder(customerActor, { idempotencyKey: "idem-key-noaddr12" })
    ).rejects.toMatchObject({ statusCode: 400 });

    storeRepo.findById.mockResolvedValueOnce({ _id: STORE_1, status: "inactive" });
    await expect(
      service.createOrder(customerActor, { idempotencyKey: "idem-key-instore1" })
    ).rejects.toMatchObject({ statusCode: 409 });

    storeProductRepo.findByStoreAndProduct.mockResolvedValueOnce({
      sellingPrice: "19.99",
      stockQuantity: "10.000",
      availability: "out_of_stock",
    });
    await expect(
      service.createOrder(customerActor, { idempotencyKey: "idem-key-unavail1" })
    ).rejects.toMatchObject({ statusCode: 409 });

    storeProductRepo.findByStoreAndProduct.mockResolvedValueOnce({
      sellingPrice: "19.99",
      stockQuantity: "2.000",
      availability: "available",
    });
    await expect(
      service.createOrder(customerActor, { idempotencyKey: "idem-key-lowstk01" })
    ).rejects.toMatchObject({ statusCode: 409 });

    expect(orderRepo.createOrder).not.toHaveBeenCalled();
    expect(cartRepo.removeOrderedItems).not.toHaveBeenCalled();
  });

  it("enforces customer ownership and only allows cancelling pending orders", async () => {
    orderRepo.findByIdForCustomer.mockResolvedValueOnce(null);
    await expect(
      service.getCustomerOrderById(customerActor, ORDER_ID)
    ).rejects.toMatchObject({ statusCode: 404 });

    const confirmed = makeMultiStoreOrder({ status: "confirmed" });
    confirmed.storeOrders[0].status = "confirmed";
    orderRepo.findByIdForCustomer.mockResolvedValueOnce(confirmed);
    await expect(
      service.cancelCustomerOrder(customerActor, ORDER_ID, "Too late")
    ).rejects.toMatchObject({ statusCode: 409 });

    const cancelled = await service.cancelCustomerOrder(
      customerActor,
      ORDER_ID,
      "Changed mind"
    );
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.storeOrders.every((s) => s.status === "cancelled")).toBe(true);
  });

  it("isolates store manager updates, rejects invalid transitions, and retries CAS conflicts", async () => {
    await expect(
      service.getStoreOrders({ id: "mgr", role: "store_manager", storeId: null })
    ).rejects.toMatchObject({ statusCode: 403 });

    const order = makeMultiStoreOrder();
    orderRepo.findById
      .mockResolvedValueOnce(order)
      .mockResolvedValueOnce(order);
    orderRepo.updateStoreOrderStatusCas
      .mockResolvedValueOnce(null) // CAS conflict
      .mockImplementationOnce(
        async (_id, expectedVersion, nextStoreOrders, nextAggregateStatus) =>
          makeMultiStoreOrder({
            version: expectedVersion + 1,
            storeOrders: nextStoreOrders,
            status: nextAggregateStatus,
          })
      );

    const updated = await service.updateStoreOrderStatus(
      manager1Actor,
      ORDER_ID,
      "confirmed",
      "Accepted"
    );
    expect(updated.storeId).toBe(STORE_1);
    expect(updated.status).toBe("confirmed");
    expect(updated).not.toHaveProperty("storeOrders");
    expect(orderRepo.updateStoreOrderStatusCas).toHaveBeenCalledTimes(2);

    // Terminal state cannot transition further
    const delivered = makeMultiStoreOrder();
    delivered.storeOrders[0].status = "delivered";
    orderRepo.findById.mockResolvedValueOnce(delivered);
    await expect(
      service.updateStoreOrderStatus(manager1Actor, ORDER_ID, "cancelled")
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("computes aggregate order statuses deterministically including partial cancellation", () => {
    const base = makeMultiStoreOrder().storeOrders;
    const setStatuses = (a: OrderDocument["storeOrders"][0]["status"], b: OrderDocument["storeOrders"][0]["status"]) => [
      { ...base[0], status: a },
      { ...base[1], status: b },
    ];

    expect(computeAggregateOrderStatus(setStatuses("pending", "pending"))).toBe("pending");
    expect(computeAggregateOrderStatus(setStatuses("confirmed", "pending"))).toBe("confirmed");
    expect(computeAggregateOrderStatus(setStatuses("preparing", "confirmed"))).toBe("preparing");
    expect(computeAggregateOrderStatus(setStatuses("out_for_delivery", "out_for_delivery"))).toBe("out_for_delivery");
    expect(computeAggregateOrderStatus(setStatuses("delivered", "delivered"))).toBe("delivered");
    expect(computeAggregateOrderStatus(setStatuses("cancelled", "cancelled"))).toBe("cancelled");
    expect(computeAggregateOrderStatus(setStatuses("cancelled", "confirmed"))).toBe("partially_cancelled");
    expect(computeAggregateOrderStatus(setStatuses("delivered", "out_for_delivery"))).toBe("out_for_delivery");
    expect(computeAggregateOrderStatus(setStatuses("delivered", "pending"))).toBe("preparing");
    expect(computeAggregateOrderStatus(setStatuses("delivered", "confirmed"))).toBe("preparing");
  });

  it("rejects invalid lifecycle transitions, retry exhaustion, and non-cancellable admin orders", async () => {
    const order = makeMultiStoreOrder();

    // Invalid jump: pending -> delivered
    orderRepo.findById.mockResolvedValueOnce(order);
    await expect(
      service.updateStoreOrderStatus(manager1Actor, ORDER_ID, "delivered")
    ).rejects.toMatchObject({ statusCode: 409 });

    // No-op transition: pending -> pending (prevents duplicate status history)
    orderRepo.findById.mockResolvedValueOnce(order);
    await expect(
      service.updateStoreOrderStatus(manager1Actor, ORDER_ID, "pending")
    ).rejects.toMatchObject({ statusCode: 409 });

    // out_for_delivery -> cancelled rejected
    const outForDelivery = makeMultiStoreOrder();
    outForDelivery.storeOrders[0].status = "out_for_delivery";
    orderRepo.findById.mockResolvedValueOnce(outForDelivery);
    await expect(
      service.updateStoreOrderStatus(manager1Actor, ORDER_ID, "cancelled")
    ).rejects.toMatchObject({ statusCode: 409 });

    // Cancelled is terminal
    const cancelled = makeMultiStoreOrder({ status: "cancelled" });
    cancelled.storeOrders[0].status = "cancelled";
    orderRepo.findById.mockResolvedValueOnce(cancelled);
    await expect(
      service.updateStoreOrderStatus(manager1Actor, ORDER_ID, "confirmed")
    ).rejects.toMatchObject({ statusCode: 409 });

    // Retry exhaustion returns 409
    orderRepo.findById.mockResolvedValue(order);
    orderRepo.updateStoreOrderStatusCas.mockResolvedValue(null);
    await expect(
      service.updateStoreOrderStatus(manager1Actor, ORDER_ID, "confirmed")
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "Order was modified concurrently; retry the request",
    });

    // Admin cancel when all store orders are delivered/out_for_delivery returns 409
    const nonCancellable = makeMultiStoreOrder();
    nonCancellable.storeOrders[0].status = "delivered";
    nonCancellable.storeOrders[1].status = "out_for_delivery";
    orderRepo.findById.mockResolvedValueOnce(nonCancellable);
    await expect(
      service.cancelOrderByAdmin(adminActor, ORDER_ID, "Too late")
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("preserves both stores' status updates and history under concurrent multi-store CAS transitions", async () => {
    let stored = makeMultiStoreOrder();
    orderRepo.findById.mockImplementation(async () => ({
      ...stored,
      storeOrders: stored.storeOrders.map((s) => ({
        ...s,
        statusHistory: [...s.statusHistory],
      })),
    }));

    let firstWrite = true;
    orderRepo.updateStoreOrderStatusCas.mockImplementation(
      async (_id, expectedVersion, nextStoreOrders, nextAggregateStatus) => {
        if (firstWrite) {
          firstWrite = false;
          // Simulate manager 2 winning version 0 -> 1 before manager 1 writes.
          const s2 = stored.storeOrders[1];
          stored = {
            ...stored,
            version: 1,
            status: "confirmed",
            storeOrders: [
              stored.storeOrders[0],
              {
                ...s2,
                status: "confirmed",
                statusHistory: [
                  ...s2.statusHistory,
                  {
                    status: "confirmed",
                    changedBy: "mgr-2",
                    changedByRole: "store_manager",
                    changedAt: NOW,
                  },
                ],
              },
            ],
          };
          return null;
        }
        if (expectedVersion !== stored.version) {
          return null;
        }
        stored = {
          ...stored,
          version: stored.version + 1,
          status: nextAggregateStatus,
          storeOrders: nextStoreOrders,
        };
        return stored;
      }
    );

    const view = await service.updateStoreOrderStatus(
      manager1Actor,
      ORDER_ID,
      "confirmed",
      "Store 1 accepted"
    );

    expect(view.storeId).toBe(STORE_1);
    expect(view.status).toBe("confirmed");
    expect(stored.version).toBe(2);
    expect(stored.storeOrders[0].status).toBe("confirmed");
    expect(stored.storeOrders[1].status).toBe("confirmed");
    expect(stored.storeOrders[0].statusHistory).toHaveLength(2);
    expect(stored.storeOrders[1].statusHistory).toHaveLength(2);
  });

  it("blocks customer cancel if store confirms concurrently before cancel CAS commits", async () => {
    const pendingOrder = makeMultiStoreOrder();
    const confirmedOrder = makeMultiStoreOrder({ version: 1, status: "confirmed" });
    confirmedOrder.storeOrders[0].status = "confirmed";

    orderRepo.findByIdForCustomer
      .mockResolvedValueOnce(pendingOrder)
      .mockResolvedValueOnce(confirmedOrder);
    orderRepo.updateStoreOrderStatusCas.mockResolvedValueOnce(null);

    await expect(
      service.cancelCustomerOrder(customerActor, ORDER_ID, "Changed mind")
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "Only pending orders can be cancelled by the customer",
    });
  });

  it("allows admin cross-store cancel leaving delivered sub-orders untouched (partially_cancelled)", async () => {
    const mixed = makeMultiStoreOrder();
    mixed.storeOrders[0].status = "delivered";
    mixed.storeOrders[1].status = "pending";
    orderRepo.findById.mockResolvedValueOnce(mixed);

    const updated = await service.cancelOrderByAdmin(
      adminActor,
      ORDER_ID,
      "Item unavailable"
    );

    expect(updated.status).toBe("partially_cancelled");
    expect(updated.storeOrders[0].status).toBe("delivered");
    expect(updated.storeOrders[1].status).toBe("cancelled");
  });

  it("rejects creating an order with a foreign delivery addressId (404)", async () => {
    const FOREIGN_ADDRESS_ID = "507f1f77bcf86cd799439052";

    await expect(
      service.createOrder(customerActor, {
        idempotencyKey: "idem-key-foreign-addr",
        addressId: FOREIGN_ADDRESS_ID,
      })
    ).rejects.toMatchObject({
      statusCode: 404,
      message: "Delivery address not found",
    });

    expect(orderRepo.createOrder).not.toHaveBeenCalled();
    expect(cartRepo.removeOrderedItems).not.toHaveBeenCalled();
  });

  it("rejects order creation for a banned customer (403)", async () => {
    customerRepo.findAuthUserById.mockResolvedValueOnce({
      _id: CUSTOMER_ID,
      name: "Jane Doe",
      email: "jane@example.com",
      role: "customer",
      banned: true,
    });

    await expect(
      service.createOrder(customerActor, {
        idempotencyKey: "idem-key-banned-01",
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: "Customer account is suspended",
    });

    expect(orderRepo.createOrder).not.toHaveBeenCalled();
    expect(cartRepo.removeOrderedItems).not.toHaveBeenCalled();
  });

  it("rejects order creation for non-customer actors (admin and store_manager) with 403", async () => {
    for (const actor of [adminActor, manager1Actor]) {
      await expect(
        service.createOrder(actor, {
          idempotencyKey: "idem-key-non-cust",
        })
      ).rejects.toMatchObject({
        statusCode: 403,
        message: "Only customers can perform this action",
      });
    }

    expect(orderRepo.createOrder).not.toHaveBeenCalled();
    expect(cartRepo.removeOrderedItems).not.toHaveBeenCalled();
  });

  it("retries orderNumber E11000 collision and succeeds without duplicate orders", async () => {
    orderRepo.createOrder
      .mockRejectedValueOnce(
        Object.assign(new Error("E11000 duplicate key"), {
          code: 11000,
          keyPattern: { orderNumber: 1 },
        })
      )
      .mockImplementationOnce(async (doc: OrderDocument) => doc);

    const result = await service.createOrder(customerActor, {
      idempotencyKey: "idem-key-orderno-01",
    });

    expect(result.replayed).toBe(false);
    expect(orderRepo.createOrder).toHaveBeenCalledTimes(2);
    expect(orderRepo.findByCustomerAndIdempotencyKey).toHaveBeenCalledTimes(2);
    const firstAttemptDoc = orderRepo.createOrder.mock.calls[0][0] as OrderDocument;
    const secondAttemptDoc = orderRepo.createOrder.mock.calls[1][0] as OrderDocument;
    expect(firstAttemptDoc.orderNumber).toMatch(/^GB-\d{8}-[A-F0-9]{8}$/);
    expect(secondAttemptDoc.orderNumber).toMatch(/^GB-\d{8}-[A-F0-9]{8}$/);
    expect(result.order.orderNumber).toBe(secondAttemptDoc.orderNumber);
    expect(cartRepo.removeOrderedItems).toHaveBeenCalledTimes(1);
  });

  it("rounds sub-cent sellingPrice using BigInt decimal arithmetic and persists Decimal128", async () => {
    cartRepo.findByCustomerId.mockResolvedValueOnce({
      _id: CUSTOMER_ID,
      customerId: CUSTOMER_ID,
      version: 1,
      items: [
        {
          storeId: STORE_1,
          productId: PRODUCT_1,
          quantity: 3,
          unitPrice: "1.00",
          addedAt: NOW,
          updatedAt: NOW,
        },
      ],
      createdAt: NOW,
      updatedAt: NOW,
    });
    storeProductRepo.findByStoreAndProduct.mockResolvedValueOnce({
      sellingPrice: "10.005",
      stockQuantity: "10.000",
      availability: "available",
    });

    const result = await service.createOrder(customerActor, {
      idempotencyKey: "idem-key-rounding-01",
    });

    expect(result.replayed).toBe(false);
    expect(result.order.subtotal).toBe("30.03");
    expect(result.order.totalAmount).toBe("30.03");
    expect(result.order.storeOrders[0].subtotal).toBe("30.03");
    expect(result.order.storeOrders[0].items[0].unitPrice).toBe("10.01");
    expect(result.order.storeOrders[0].items[0].lineTotal).toBe("30.03");

    const persisted = orderRepo.createOrder.mock.calls[0][0] as OrderDocument;
    expect(persisted.subtotal).toBeInstanceOf(Decimal128);
    expect(persisted.deliveryFee).toBeInstanceOf(Decimal128);
    expect(persisted.totalAmount).toBeInstanceOf(Decimal128);
    expect(persisted.storeOrders[0].subtotal).toBeInstanceOf(Decimal128);
    expect(persisted.storeOrders[0].items[0].unitPrice).toBeInstanceOf(Decimal128);
    expect(persisted.storeOrders[0].items[0].lineTotal).toBeInstanceOf(Decimal128);
    expect(persisted.subtotal.toString()).toBe("30.03");
    expect(persisted.totalAmount.toString()).toBe("30.03");
    expect(persisted.storeOrders[0].items[0].unitPrice.toString()).toBe("10.01");
    expect(persisted.storeOrders[0].items[0].lineTotal.toString()).toBe("30.03");
  });

  it("returns 404 when a store manager requests an order belonging only to another store", async () => {
    orderRepo.findByIdForStore.mockResolvedValueOnce(null);

    await expect(
      service.getStoreOrderById(manager1Actor, ORDER_ID)
    ).rejects.toMatchObject({
      statusCode: 404,
      message: "Order not found",
    });

    expect(orderRepo.findByIdForStore).toHaveBeenCalledWith(ORDER_ID, STORE_1);
  });

  it("returns 409 when customer cancellation exhausts optimistic concurrency retries", async () => {
    orderRepo.findByIdForCustomer.mockResolvedValue(makeMultiStoreOrder());
    orderRepo.updateStoreOrderStatusCas.mockResolvedValue(null);

    await expect(
      service.cancelCustomerOrder(customerActor, ORDER_ID, "Changed mind")
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "Order was modified concurrently; retry the request",
    });

    expect(orderRepo.findByIdForCustomer).toHaveBeenCalledTimes(5);
    expect(orderRepo.updateStoreOrderStatusCas).toHaveBeenCalledTimes(5);
  });
});
