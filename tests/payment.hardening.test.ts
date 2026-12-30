import { describe, it, expect, vi, afterEach } from "vitest";
import { Decimal128, type ClientSession } from "mongodb";
import request from "supertest";

import { createApp } from "../src/app.js";
import { env } from "../src/config/env.js";
import type { OrderDocument } from "../src/modules/orders/order.types.js";
import { PaymentService, paymentService } from "../src/modules/payments/payment.service.js";
import { SslCommerzClient } from "../src/modules/payments/sslcommerz.client.js";
import type {
  PaymentDocument,
  SslCommerzGatewayClient,
} from "../src/modules/payments/payment.types.js";

const ORDER_ID = "507f1f77bcf86cd799439001";
const CUSTOMER_ID = "507f1f77bcf86cd799439010";
const STORE_ID = "507f1f77bcf86cd799439011";
const PRODUCT_ID = "507f1f77bcf86cd799439031";
const NOW = new Date("2026-12-30T10:00:00.000Z");

const customerActor = { id: CUSTOMER_ID, role: "customer" };

const makeOrder = (overrides: Partial<OrderDocument> = {}): OrderDocument => ({
  _id: ORDER_ID,
  orderNumber: "GB-20261230-HARD01",
  customerId: CUSTOMER_ID,
  idempotencyKey: "idem-hardening-12345678",
  status: "pending",
  version: 0,
  currency: "BDT",
  subtotal: Decimal128.fromString("500.00"),
  deliveryFee: Decimal128.fromString("0.00"),
  totalAmount: Decimal128.fromString("500.00"),
  paymentStatus: "unpaid",
  paymentRef: null,
  inventoryStatus: "not_reserved",
  customerSnapshot: {
    id: CUSTOMER_ID,
    name: "Jane Doe",
    email: "jane@example.com",
    phone: "+8801700000000",
  },
  deliveryAddressSnapshot: {
    label: "Home",
    recipientName: "Jane Doe",
    phone: "+8801700000000",
    street: "123 Green Road",
    city: "Dhaka",
    postalCode: "1205",
    country: "BD",
  },
  storeOrders: [
    {
      storeOrderId: "507f1f77bcf86cd799439041",
      storeId: STORE_ID,
      storeName: "Fresh Mart",
      storeSlug: "fresh-mart",
      status: "pending",
      subtotal: Decimal128.fromString("500.00"),
      items: [
        {
          productId: PRODUCT_ID,
          productName: "Organic Honey",
          productSlug: "organic-honey",
          sku: "HONEY-01",
          unit: "kg",
          quantity: 1,
          unitPrice: Decimal128.fromString("500.00"),
          lineTotal: Decimal128.fromString("500.00"),
        },
      ],
      statusHistory: [],
    },
  ],
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
});

const createHarness = (
  initialOrder: OrderDocument,
  fakeSession?: ClientSession
) => {
  const orders = new Map<string, OrderDocument>([[initialOrder._id, { ...initialOrder }]]);
  const payments = new Map<string, PaymentDocument>();

  const orderRepository = {
    findById: vi.fn(async (id: string, _session?: ClientSession) => orders.get(id) ?? null),
    updatePaymentStatusCas: vi.fn(
      async (
        orderId: string,
        expectedVersion: number,
        patch: {
          paymentStatus: OrderDocument["paymentStatus"];
          paymentRef?: string | null;
        },
        _session?: ClientSession
      ) => {
        const current = orders.get(orderId);
        if (!current || current.version !== expectedVersion) return null;
        const updated: OrderDocument = {
          ...current,
          paymentStatus: patch.paymentStatus,
          ...(patch.paymentRef !== undefined && { paymentRef: patch.paymentRef }),
          version: current.version + 1,
          updatedAt: new Date(),
        };
        orders.set(orderId, updated);
        return updated;
      }
    ),
    settleOrderPaymentIfUnpaid: vi.fn(
      async (orderId: string, transactionId: string, _session?: ClientSession) => {
        const current = orders.get(orderId);
        if (!current || current.paymentStatus === "paid") return null;
        const updated: OrderDocument = {
          ...current,
          paymentStatus: "paid",
          paymentRef: transactionId,
          version: current.version + 1,
          updatedAt: new Date(),
        };
        orders.set(orderId, updated);
        return updated;
      }
    ),
  };

  const paymentRepository = {
    createPayment: vi.fn(async (doc: PaymentDocument) => {
      payments.set(doc.transactionId, { ...doc });
      return doc;
    }),
    findByTransactionId: vi.fn(
      async (transactionId: string, _session?: ClientSession) =>
        payments.get(transactionId) ?? null
    ),
    findAllByOrderId: vi.fn(async (orderId: string) =>
      Array.from(payments.values()).filter((p) => p.orderId === orderId)
    ),
    updateSessionMetadata: vi.fn(
      async (
        transactionId: string,
        sessionKey: string | null,
        gatewayResponseRef: string | null
      ) => {
        const current = payments.get(transactionId);
        if (!current) return null;
        const updated = { ...current, gatewaySessionKey: sessionKey, gatewayResponseRef };
        payments.set(transactionId, updated);
        return updated;
      }
    ),
    transitionStatus: vi.fn(
      async (
        transactionId: string,
        allowedFrom: ReadonlyArray<PaymentDocument["status"]>,
        nextStatus: PaymentDocument["status"],
        patch: Partial<PaymentDocument> = {},
        _session?: ClientSession
      ) => {
        const current = payments.get(transactionId);
        if (!current || !allowedFrom.includes(current.status)) return null;
        const updated: PaymentDocument = {
          ...current,
          status: nextStatus,
          ...(patch.valId !== undefined && { valId: patch.valId }),
          ...(patch.bankTranId !== undefined && { bankTranId: patch.bankTranId }),
          ...(patch.cardType !== undefined && { cardType: patch.cardType }),
          ...(patch.gatewayResponseRef !== undefined && {
            gatewayResponseRef: patch.gatewayResponseRef,
          }),
          ...(patch.failureReason !== undefined && {
            failureReason: patch.failureReason,
          }),
          ...(patch.duplicateConflict !== undefined && {
            duplicateConflict: patch.duplicateConflict,
          }),
          ...(patch.conflictingTransactionId !== undefined && {
            conflictingTransactionId: patch.conflictingTransactionId,
          }),
          ...(patch.validatedAt !== undefined && { validatedAt: patch.validatedAt }),
          ...(patch.paidAt !== undefined && { paidAt: patch.paidAt }),
          callbackCount: current.callbackCount + 1,
          updatedAt: new Date(),
        };
        payments.set(transactionId, updated);
        return updated;
      }
    ),
    incrementCallbackCount: vi.fn(async (transactionId: string) => {
      const current = payments.get(transactionId);
      if (current) {
        payments.set(transactionId, {
          ...current,
          callbackCount: current.callbackCount + 1,
        });
      }
    }),
  };

  const gatewayClient: SslCommerzGatewayClient = {
    initSession: vi.fn(async () => ({
      status: "SUCCESS",
      gatewayPageURL: "https://sandbox.sslcommerz.com/EasyCheckOut/sess",
      sessionKey: "SESS_KEY",
    })),
    validateTransaction: vi.fn(async (valId: string) => ({
      status: "VALID",
      tranId: valId.replace("VAL_", ""),
      valId,
      amount: "500.00",
      currency: "BDT",
      currencyAmount: "500.00",
      currencyType: "BDT",
      bankTranId: `BANK_${valId}`,
      cardType: "VISA",
      valueA: ORDER_ID,
    })),
  };

  const service = new PaymentService(
    paymentRepository,
    orderRepository,
    gatewayClient,
    async (work) => work(fakeSession)
  );

  return { service, orders, payments, orderRepository, paymentRepository, gatewayClient };
};

describe("Payment hardening regression suite (Phase 7.4.2)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("ensures only one winner when two different transaction IDs succeed concurrently", async () => {
    const harness = createHarness(makeOrder());
    const initA = await harness.service.initializeSslCommerzPayment(customerActor, ORDER_ID);
    const initB = await harness.service.initializeSslCommerzPayment(customerActor, ORDER_ID);

    const [resA, resB] = await Promise.all([
      harness.service.handleSuccessCallback({
        tran_id: initA.transactionId,
        val_id: `VAL_${initA.transactionId}`,
      }),
      harness.service.handleSuccessCallback({
        tran_id: initB.transactionId,
        val_id: `VAL_${initB.transactionId}`,
      }),
    ]);

    const outcomes = [resA, resB];
    const winners = outcomes.filter((r) => r.status === "paid");
    const conflicts = outcomes.filter((r) => r.duplicateConflict === true);

    expect(winners).toHaveLength(1);
    expect(conflicts).toHaveLength(1);

    const winningTranId = winners[0].transactionId;
    const losingTranId = conflicts[0].transactionId;

    expect(harness.orders.get(ORDER_ID)?.paymentStatus).toBe("paid");
    expect(harness.orders.get(ORDER_ID)?.paymentRef).toBe(winningTranId);

    const losingRecord = harness.payments.get(losingTranId);
    expect(losingRecord?.status).toBe("failed");
    expect(losingRecord?.duplicateConflict).toBe(true);
    expect(losingRecord?.conflictingTransactionId).toBe(winningTranId);
    expect(losingRecord?.bankTranId).toBe(`BANK_VAL_${losingTranId}`);
    expect(losingRecord?.valId).toBe(`VAL_${losingTranId}`);
  });

  it("self-heals standalone partial failure when order was claimed but payment stayed pending", async () => {
    const harness = createHarness(makeOrder());
    const init = await harness.service.initializeSslCommerzPayment(customerActor, ORDER_ID);

    // Simulate crash after settleOrderPaymentIfUnpaid succeeded, before payment transition.
    const order = harness.orders.get(ORDER_ID)!;
    harness.orders.set(ORDER_ID, {
      ...order,
      paymentStatus: "paid",
      paymentRef: init.transactionId,
    });
    expect(harness.payments.get(init.transactionId)?.status).toBe("pending");

    const replayed = await harness.service.handleSuccessCallback({
      tran_id: init.transactionId,
      val_id: `VAL_${init.transactionId}`,
    });

    expect(replayed.status).toBe("paid");
    expect(replayed.orderPaymentStatus).toBe("paid");
    expect(harness.payments.get(init.transactionId)?.status).toBe("paid");
    expect(harness.orders.get(ORDER_ID)?.paymentRef).toBe(init.transactionId);
  });

  it("propagates ClientSession to order claim, read, and payment status transition", async () => {
    const fakeSession = { id: "mock-session" } as unknown as ClientSession;
    const harness = createHarness(makeOrder(), fakeSession);
    const init = await harness.service.initializeSslCommerzPayment(customerActor, ORDER_ID);

    await harness.service.handleSuccessCallback({
      tran_id: init.transactionId,
      val_id: `VAL_${init.transactionId}`,
    });

    expect(harness.orderRepository.settleOrderPaymentIfUnpaid).toHaveBeenCalledWith(
      ORDER_ID,
      init.transactionId,
      fakeSession
    );
    expect(harness.paymentRepository.transitionStatus).toHaveBeenCalledWith(
      init.transactionId,
      ["pending", "failed", "cancelled"],
      "paid",
      expect.any(Object),
      fakeSession
    );
  });

  it("sanitizes gateway credentials out of failedreason error messages", async () => {
    const secretPassword = "super-secret-store-password-98765";
    const originalStoreId = env.SSLCOMMERZ_STORE_ID;
    const originalStorePassword = env.SSLCOMMERZ_STORE_PASSWORD;
    const originalSuccessUrl = env.SSLCOMMERZ_SUCCESS_URL;
    const originalFailUrl = env.SSLCOMMERZ_FAIL_URL;
    const originalCancelUrl = env.SSLCOMMERZ_CANCEL_URL;
    const originalIpnUrl = env.SSLCOMMERZ_IPN_URL;

    Object.assign(env, {
      SSLCOMMERZ_STORE_ID: "test_store",
      SSLCOMMERZ_STORE_PASSWORD: secretPassword,
      SSLCOMMERZ_SUCCESS_URL: "https://example.com/success",
      SSLCOMMERZ_FAIL_URL: "https://example.com/fail",
      SSLCOMMERZ_CANCEL_URL: "https://example.com/cancel",
      SSLCOMMERZ_IPN_URL: "https://example.com/ipn",
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        status: "FAILED",
        failedreason: `Invalid store_passwd: ${secretPassword}`,
      }),
    } as Response);

    try {
      const client = new SslCommerzClient();
      await expect(
        client.initSession({
          transactionId: "GBPAY-TEST-01",
          totalAmount: "500.00",
          currency: "BDT",
          orderId: ORDER_ID,
          orderNumber: "GB-20261230-HARD01",
          productName: "Organic Honey",
          productCategory: "Groceries",
          customerName: "Jane Doe",
          customerEmail: "jane@example.com",
          customerPhone: "+8801700000000",
          shippingAddress: "123 Green Road",
          shippingCity: "Dhaka",
          shippingPostcode: "1205",
          shippingCountry: "BD",
        })
      ).rejects.toThrow("SSLCommerz failed to create payment session");
    } finally {
      Object.assign(env, {
        SSLCOMMERZ_STORE_ID: originalStoreId,
        SSLCOMMERZ_STORE_PASSWORD: originalStorePassword,
        SSLCOMMERZ_SUCCESS_URL: originalSuccessUrl,
        SSLCOMMERZ_FAIL_URL: originalFailUrl,
        SSLCOMMERZ_CANCEL_URL: originalCancelUrl,
        SSLCOMMERZ_IPN_URL: originalIpnUrl,
      });
    }
  });

  it("allows repeated IPN retries and enforces rate limiting with standard headers on callback routes", async () => {
    const app = createApp();
    vi.spyOn(paymentService, "handleIpnCallback").mockResolvedValue({
      transactionId: "GBPAY-IPN-RETRY",
      orderId: ORDER_ID,
      orderNumber: "GB-20261230-HARD01",
      status: "paid",
      orderPaymentStatus: "paid",
      amount: "500.00",
      currency: "BDT",
      replayed: true,
      message: "Payment was already verified and completed",
      redirectUrl: `http://localhost:3000/orders/${ORDER_ID}?payment=success&tran_id=GBPAY-IPN-RETRY`,
    });

    // Repeated IPN retries succeed cleanly with 200 and standard RateLimit headers.
    for (let i = 0; i < 3; i += 1) {
      const ipnRes = await request(app)
        .post("/api/payments/sslcommerz/ipn")
        .type("form")
        .send({ tran_id: "GBPAY-IPN-RETRY", val_id: "VAL_1", status: "VALID" });
      expect(ipnRes.status).toBe(200);
      expect(ipnRes.body.data.replayed).toBe(true);
      expect(ipnRes.headers["ratelimit-limit"]).toBeDefined();
    }

    // Exceed browser callback rate limit (60 requests / 15 min) and confirm HTTP 429.
    vi.spyOn(paymentService, "handleFailCallback").mockResolvedValue({
      transactionId: "GBPAY-LIMIT-TEST",
      orderId: ORDER_ID,
      orderNumber: "GB-20261230-HARD01",
      status: "failed",
      orderPaymentStatus: "failed",
      amount: "500.00",
      currency: "BDT",
      replayed: true,
      message: "Payment failed",
      redirectUrl: `http://localhost:3000/orders/${ORDER_ID}?payment=failed&tran_id=GBPAY-LIMIT-TEST`,
    });

    let lastStatus = 0;
    for (let i = 0; i < 61; i += 1) {
      const res = await request(app)
        .post("/api/payments/sslcommerz/fail")
        .type("form")
        .send({ tran_id: "GBPAY-LIMIT-TEST" });
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });
});
