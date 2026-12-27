import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";

import { createApp } from "../src/app.js";
import type { createAuth } from "../src/config/auth.js";
import { orderService } from "../src/modules/orders/order.service.js";
import type { OrderView, StoreOrderView } from "../src/modules/orders/order.types.js";

type AuthInstance = ReturnType<typeof createAuth>;

const ORDER_ID = "507f1f77bcf86cd799439001";
const CUSTOMER_ID = "507f1f77bcf86cd799439010";
const STORE_1 = "507f1f77bcf86cd799439011";
const MANAGER_ID = "507f1f77bcf86cd799439081";
const ADMIN_ID = "507f1f77bcf86cd799439099";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const makeSession = (id: string, role: string, storeId?: string) => ({
  user: { id, role, storeId: storeId ?? null },
  session: { id: `session-${id}` },
});

const createMockAuth = () => {
  const getSession = vi.fn().mockResolvedValue(null);
  const auth = {
    handler: vi.fn(),
    options: {},
    api: { getSession },
  } as unknown as AuthInstance;
  return { auth, getSession };
};

const sampleOrderView: OrderView = {
  id: ORDER_ID,
  orderNumber: "GB-20260101-AAA111",
  customerId: CUSTOMER_ID,
  status: "pending",
  currency: "BDT",
  subtotal: "60.27",
  deliveryFee: "0.00",
  totalAmount: "60.27",
  paymentStatus: "unpaid",
  inventoryStatus: "not_reserved",
  customer: {
    id: CUSTOMER_ID,
    name: "Jane Doe",
    email: "jane@example.com",
  },
  deliveryAddress: {
    label: "Home",
    recipientName: "Jane Doe",
    phone: "+1 555-0100",
    street: "123 Market St",
    city: "Dhaka",
    postalCode: "1205",
    country: "BD",
  },
  storeOrders: [],
  createdAt: NOW,
  updatedAt: NOW,
};

const sampleStoreOrderView: StoreOrderView = {
  orderId: ORDER_ID,
  orderNumber: "GB-20260101-AAA111",
  storeOrderId: "507f1f77bcf86cd799439021",
  storeId: STORE_1,
  storeName: "Fresh Mart",
  storeSlug: "fresh-mart",
  status: "pending",
  currency: "BDT",
  subtotal: "59.97",
  paymentStatus: "unpaid",
  inventoryStatus: "not_reserved",
  customer: {
    id: CUSTOMER_ID,
    name: "Jane Doe",
  },
  deliveryAddress: sampleOrderView.deliveryAddress,
  items: [],
  statusHistory: [],
  createdAt: NOW,
  updatedAt: NOW,
};

describe("Order routes (/api/orders)", () => {
  let mock: ReturnType<typeof createMockAuth>;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    mock = createMockAuth();
    app = createApp(mock.auth);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("enforces authentication (401) and role boundaries (403)", async () => {
    expect((await request(app).get("/api/orders/me")).status).toBe(401);
    expect((await request(app).post("/api/orders")).status).toBe(401);

    mock.getSession.mockResolvedValue(makeSession(CUSTOMER_ID, "customer"));
    expect((await request(app).get("/api/orders")).status).toBe(403);
    expect((await request(app).get("/api/orders/store")).status).toBe(403);

    mock.getSession.mockResolvedValue(makeSession(MANAGER_ID, "store_manager", STORE_1));
    expect((await request(app).get("/api/orders/me")).status).toBe(403);
    expect((await request(app).get("/api/orders")).status).toBe(403);

    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    expect((await request(app).post("/api/orders")).status).toBe(403);
    expect((await request(app).get("/api/orders/store")).status).toBe(403);
  });

  it("handles POST /api/orders Idempotency-Key validation, 201 create vs 200 replay, and rejects client totals", async () => {
    mock.getSession.mockResolvedValue(makeSession(CUSTOMER_ID, "customer"));

    const missingKey = await request(app).post("/api/orders").send({});
    expect(missingKey.status).toBe(400);

    const badPrice = await request(app)
      .post("/api/orders")
      .set("Idempotency-Key", "idem-key-12345678")
      .send({ totalAmount: "0.01" });
    expect(badPrice.status).toBe(400);

    const createSpy = vi
      .spyOn(orderService, "createOrder")
      .mockResolvedValueOnce({ order: sampleOrderView, replayed: false })
      .mockResolvedValueOnce({ order: sampleOrderView, replayed: true });

    const created = await request(app)
      .post("/api/orders")
      .set("Idempotency-Key", "idem-key-12345678")
      .send({ notes: "Leave outside" });
    expect(created.status).toBe(201);
    expect(created.body.replayed).toBe(false);
    expect(created.body.data.totalAmount).toBe("60.27");

    const replayed = await request(app)
      .post("/api/orders")
      .set("Idempotency-Key", "idem-key-12345678")
      .send({});
    expect(replayed.status).toBe(200);
    expect(replayed.body.replayed).toBe(true);
    expect(createSpy).toHaveBeenCalledTimes(2);
  });

  it("supports Idempotency-Key body fallback, rejects invalid keys, and prioritizes header over body", async () => {
    mock.getSession.mockResolvedValue(makeSession(CUSTOMER_ID, "customer"));
    const createSpy = vi
      .spyOn(orderService, "createOrder")
      .mockResolvedValue({ order: sampleOrderView, replayed: false });

    const invalidHeaderKey = await request(app)
      .post("/api/orders")
      .set("Idempotency-Key", "short")
      .send({});
    expect(invalidHeaderKey.status).toBe(400);

    const invalidBodyKey = await request(app)
      .post("/api/orders")
      .send({ idempotencyKey: "bad key with spaces" });
    expect(invalidBodyKey.status).toBe(400);
    expect(createSpy).not.toHaveBeenCalled();

    const bodyFallback = await request(app)
      .post("/api/orders")
      .send({ idempotencyKey: "body-idem-key-1234", notes: "Body key" });
    expect(bodyFallback.status).toBe(201);
    expect(createSpy).toHaveBeenLastCalledWith(
      { id: CUSTOMER_ID, role: "customer", storeId: null },
      { idempotencyKey: "body-idem-key-1234", notes: "Body key" }
    );

    const headerPrecedence = await request(app)
      .post("/api/orders")
      .set("Idempotency-Key", "header-idem-key-99")
      .send({ idempotencyKey: "body-idem-key-1234" });
    expect(headerPrecedence.status).toBe(201);
    expect(createSpy).toHaveBeenLastCalledWith(
      { id: CUSTOMER_ID, role: "customer", storeId: null },
      { idempotencyKey: "header-idem-key-99" }
    );
    expect(createSpy).toHaveBeenCalledTimes(2);
  });

  it("supports customer, store-manager, and admin endpoints with route ordering intact", async () => {
    mock.getSession.mockResolvedValue(makeSession(CUSTOMER_ID, "customer"));
    vi.spyOn(orderService, "getCustomerOrders").mockResolvedValue({
      orders: [sampleOrderView],
      total: 1,
      page: 1,
      limit: 10,
    });
    vi.spyOn(orderService, "getCustomerOrderById").mockResolvedValue(sampleOrderView);
    vi.spyOn(orderService, "cancelCustomerOrder").mockResolvedValue({
      ...sampleOrderView,
      status: "cancelled",
    });

    expect((await request(app).get("/api/orders/me")).status).toBe(200);
    expect((await request(app).get(`/api/orders/me?customerId=${ADMIN_ID}`)).status).toBe(400);
    expect((await request(app).get(`/api/orders/me/${ORDER_ID}`)).status).toBe(200);
    expect((await request(app).patch(`/api/orders/me/${ORDER_ID}/cancel`).send({ reason: "Oops" })).status).toBe(200);

    mock.getSession.mockResolvedValue(makeSession(MANAGER_ID, "store_manager", STORE_1));
    vi.spyOn(orderService, "getStoreOrders").mockResolvedValue({
      orders: [sampleStoreOrderView],
      total: 1,
      page: 1,
      limit: 10,
    });
    vi.spyOn(orderService, "getStoreOrderById").mockResolvedValue(sampleStoreOrderView);
    vi.spyOn(orderService, "updateStoreOrderStatus").mockResolvedValue({
      ...sampleStoreOrderView,
      status: "confirmed",
    });

    const storeList = await request(app).get("/api/orders/store");
    expect(storeList.status).toBe(200);
    expect(storeList.body.data[0]).not.toHaveProperty("storeOrders");
    expect(storeList.body.data[0]).not.toHaveProperty("totalAmount");
    expect((await request(app).get(`/api/orders/store/${ORDER_ID}`)).status).toBe(200);
    expect(
      (await request(app).patch(`/api/orders/store/${ORDER_ID}/status`).send({ status: "confirmed" })).status
    ).toBe(200);

    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    vi.spyOn(orderService, "getAllOrdersForAdmin").mockResolvedValue({
      orders: [sampleOrderView],
      total: 1,
      page: 1,
      limit: 10,
    });
    vi.spyOn(orderService, "getOrderByIdForAdmin").mockResolvedValue(sampleOrderView);
    vi.spyOn(orderService, "updateStoreOrderStatusByAdmin").mockResolvedValue(sampleOrderView);
    vi.spyOn(orderService, "cancelOrderByAdmin").mockResolvedValue(sampleOrderView);

    expect((await request(app).get("/api/orders")).status).toBe(200);
    expect((await request(app).get(`/api/orders/${ORDER_ID}`)).status).toBe(200);
    expect(
      (await request(app).patch(`/api/orders/${ORDER_ID}/stores/${STORE_1}/status`).send({ status: "confirmed" })).status
    ).toBe(200);
    expect((await request(app).patch(`/api/orders/${ORDER_ID}/cancel`).send({ reason: "Admin cancel" })).status).toBe(200);
  });
});
