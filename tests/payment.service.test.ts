import { describe, it, expect, vi, beforeEach } from "vitest";
import { Decimal128 } from "mongodb";

import type { OrderDocument } from "../src/modules/orders/order.types.js";
import { PaymentService } from "../src/modules/payments/payment.service.js";
import type {
  PaymentDocument,
  SslCommerzGatewayClient,
  SslCommerzValidationResponse,
} from "../src/modules/payments/payment.types.js";

const ORDER_ID = "507f1f77bcf86cd799439001";
const CUSTOMER_ID = "507f1f77bcf86cd799439010";
const OTHER_CUSTOMER_ID = "507f1f77bcf86cd799439020";
const STORE_ID = "507f1f77bcf86cd799439011";
const PRODUCT_ID = "507f1f77bcf86cd799439031";
const NOW = new Date("2026-12-30T10:00:00.000Z");

const customerActor = { id: CUSTOMER_ID, role: "customer" };
const otherCustomerActor = { id: OTHER_CUSTOMER_ID, role: "customer" };
const adminActor = { id: "507f1f77bcf86cd799439099", role: "admin" };

const makeOrder = (overrides: Partial<OrderDocument> = {}): OrderDocument => ({
  _id: ORDER_ID,
  orderNumber: "GB-20261230-AAA111",
  customerId: CUSTOMER_ID,
  idempotencyKey: "idem-payment-12345678",
  status: "pending",
  version: 0,
  currency: "BDT",
  subtotal: Decimal128.fromString("1250.50"),
  deliveryFee: Decimal128.fromString("0.00"),
  totalAmount: Decimal128.fromString("1250.50"),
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
      subtotal: Decimal128.fromString("1250.50"),
      items: [
        {
          productId: PRODUCT_ID,
          productName: "Organic Rice",
          productSlug: "organic-rice",
          sku: "RICE-01",
          unit: "kg",
          quantity: 5,
          unitPrice: Decimal128.fromString("250.10"),
          lineTotal: Decimal128.fromString("1250.50"),
        },
      ],
      statusHistory: [],
    },
  ],
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
});

const createInMemoryHarness = (initialOrder?: OrderDocument) => {
  const orders = new Map<string, OrderDocument>();
  const payments = new Map<string, PaymentDocument>();

  if (initialOrder) {
    orders.set(initialOrder._id, { ...initialOrder });
  }

  const orderRepository = {
    findById: vi.fn(async (id: string) => orders.get(id) ?? null),
    updatePaymentStatusCas: vi.fn(
      async (
        orderId: string,
        expectedVersion: number,
        patch: {
          paymentStatus: OrderDocument["paymentStatus"];
          paymentRef?: string | null;
        }
      ) => {
        const current = orders.get(orderId);
        if (!current || current.version !== expectedVersion) {
          return null;
        }
        const updated: OrderDocument = {
          ...current,
          paymentStatus: patch.paymentStatus,
          ...(patch.paymentRef !== undefined && {
            paymentRef: patch.paymentRef,
          }),
          version: current.version + 1,
          updatedAt: new Date(),
        };
        orders.set(orderId, updated);
        return updated;
      }
    ),
    settleOrderPaymentIfUnpaid: vi.fn(
      async (orderId: string, transactionId: string) => {
        const current = orders.get(orderId);
        if (!current || current.paymentStatus === "paid") {
          return null;
        }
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
      async (transactionId: string) => payments.get(transactionId) ?? null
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
        const updated: PaymentDocument = {
          ...current,
          gatewaySessionKey: sessionKey,
          gatewayResponseRef,
          updatedAt: new Date(),
        };
        payments.set(transactionId, updated);
        return updated;
      }
    ),
    transitionStatus: vi.fn(
      async (
        transactionId: string,
        allowedFromStatuses: ReadonlyArray<PaymentDocument["status"]>,
        nextStatus: PaymentDocument["status"],
        patch: Partial<PaymentDocument> = {}
      ) => {
        const current = payments.get(transactionId);
        if (!current || !allowedFromStatuses.includes(current.status)) {
          return null;
        }
        const updated: PaymentDocument = {
          ...current,
          status: nextStatus,
          ...(patch.gatewayResponseRef !== undefined && {
            gatewayResponseRef: patch.gatewayResponseRef,
          }),
          ...(patch.valId !== undefined && { valId: patch.valId }),
          ...(patch.bankTranId !== undefined && {
            bankTranId: patch.bankTranId,
          }),
          ...(patch.cardType !== undefined && { cardType: patch.cardType }),
          ...(patch.failureReason !== undefined && {
            failureReason: patch.failureReason,
          }),
          ...(patch.duplicateConflict !== undefined && {
            duplicateConflict: patch.duplicateConflict,
          }),
          ...(patch.conflictingTransactionId !== undefined && {
            conflictingTransactionId: patch.conflictingTransactionId,
          }),
          ...(patch.validatedAt !== undefined && {
            validatedAt: patch.validatedAt,
          }),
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
          updatedAt: new Date(),
        });
      }
    }),
  };

  const gatewayClient: SslCommerzGatewayClient = {
    initSession: vi.fn(async () => ({
      status: "SUCCESS",
      gatewayPageURL: "https://sandbox.sslcommerz.com/EasyCheckOut/session123",
      sessionKey: "SESSION_KEY_123",
    })),
    validateTransaction: vi.fn(async (valId: string) => {
      const onlyPayment = Array.from(payments.values())[0];
      return {
        status: "VALID",
        tranId: onlyPayment?.transactionId ?? "",
        valId,
        amount: onlyPayment?.amount.toString() ?? "0.00",
        currency: onlyPayment?.currency ?? "BDT",
        currencyAmount: onlyPayment?.amount.toString() ?? "0.00",
        currencyType: onlyPayment?.currency ?? "BDT",
        bankTranId: "BANK_TRAN_999",
        cardType: "VISA-Dutch Bangla",
        valueA: onlyPayment?.orderId ?? "",
        valueB: onlyPayment?.orderNumber ?? "",
      } satisfies SslCommerzValidationResponse;
    }),
  };

  const service = new PaymentService(
    paymentRepository,
    orderRepository,
    gatewayClient,
    async (work) => work(undefined)
  );

  return {
    service,
    orders,
    payments,
    orderRepository,
    paymentRepository,
    gatewayClient,
  };
};

describe("PaymentService — SSLCommerz integration", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. initializes and completes a successful payment with server-side validation", async () => {
    const harness = createInMemoryHarness(makeOrder());

    const init = await harness.service.initializeSslCommerzPayment(
      customerActor,
      ORDER_ID
    );

    expect(init.transactionId).toMatch(/^GBPAY-\d{8}-[A-F0-9]{12}$/);
    expect(init.amount).toBe("1250.50");
    expect(init.currency).toBe("BDT");
    expect(init.status).toBe("pending");
    expect(init.gatewayUrl).toContain("sandbox.sslcommerz.com");

    expect(harness.orders.get(ORDER_ID)?.paymentStatus).toBe("pending");
    expect(harness.orders.get(ORDER_ID)?.paymentRef).toBe(init.transactionId);

    const callback = await harness.service.handleSuccessCallback({
      tran_id: init.transactionId,
      val_id: "VAL_ID_1001",
      amount: "1250.50",
      currency: "BDT",
      status: "VALID",
    });

    expect(harness.gatewayClient.validateTransaction).toHaveBeenCalledWith(
      "VAL_ID_1001"
    );
    expect(callback.status).toBe("paid");
    expect(callback.orderPaymentStatus).toBe("paid");
    expect(callback.replayed).toBe(false);

    const storedOrder = harness.orders.get(ORDER_ID);
    expect(storedOrder?.paymentStatus).toBe("paid");
    expect(storedOrder?.paymentRef).toBe(init.transactionId);

    const storedPayment = harness.payments.get(init.transactionId);
    expect(storedPayment?.status).toBe("paid");
    expect(storedPayment?.valId).toBe("VAL_ID_1001");
    expect(storedPayment?.bankTranId).toBe("BANK_TRAN_999");
    expect(storedPayment?.paidAt).toBeInstanceOf(Date);
  });

  it("2. handles failed payment without marking order as paid", async () => {
    const harness = createInMemoryHarness(makeOrder());
    const init = await harness.service.initializeSslCommerzPayment(
      customerActor,
      ORDER_ID
    );

    const result = await harness.service.handleFailCallback({
      tran_id: init.transactionId,
      error: "Insufficient funds",
    });

    expect(result.status).toBe("failed");
    expect(result.orderPaymentStatus).toBe("failed");
    expect(harness.payments.get(init.transactionId)?.status).toBe("failed");
    expect(harness.orders.get(ORDER_ID)?.paymentStatus).toBe("failed");
  });

  it("3. handles cancelled payment and resets order to unpaid for retry/COD", async () => {
    const harness = createInMemoryHarness(makeOrder());
    const init = await harness.service.initializeSslCommerzPayment(
      customerActor,
      ORDER_ID
    );

    const result = await harness.service.handleCancelCallback({
      tran_id: init.transactionId,
    });

    expect(result.status).toBe("cancelled");
    expect(result.orderPaymentStatus).toBe("unpaid");
    expect(harness.payments.get(init.transactionId)?.status).toBe("cancelled");
    expect(harness.orders.get(ORDER_ID)?.paymentStatus).toBe("unpaid");
  });

  it("4. rejects invalid transactions (unknown tran_id, missing val_id, failed gateway status)", async () => {
    const harness = createInMemoryHarness(makeOrder());

    await expect(
      harness.service.handleSuccessCallback({
        tran_id: "UNKNOWN_TXN",
        val_id: "VAL_ID_1",
      })
    ).rejects.toMatchObject({ statusCode: 404 });

    const init = await harness.service.initializeSslCommerzPayment(
      customerActor,
      ORDER_ID
    );

    await expect(
      harness.service.handleSuccessCallback({
        tran_id: init.transactionId,
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    vi.mocked(harness.gatewayClient.validateTransaction).mockResolvedValueOnce({
      status: "INVALID_TRANSACTION",
      tranId: init.transactionId,
      valId: "BAD_VAL",
      amount: "1250.50",
      currency: "BDT",
    });

    await expect(
      harness.service.handleSuccessCallback({
        tran_id: init.transactionId,
        val_id: "BAD_VAL",
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    expect(harness.orders.get(ORDER_ID)?.paymentStatus).toBe("pending");
    expect(harness.payments.get(init.transactionId)?.status).toBe("pending");
  });

  it("5. rejects amount mismatch during server-side validation", async () => {
    const harness = createInMemoryHarness(makeOrder());
    const init = await harness.service.initializeSslCommerzPayment(
      customerActor,
      ORDER_ID
    );

    vi.mocked(harness.gatewayClient.validateTransaction).mockResolvedValueOnce({
      status: "VALID",
      tranId: init.transactionId,
      valId: "VAL_AMOUNT_MISMATCH",
      amount: "10.00",
      currencyAmount: "10.00",
      currency: "BDT",
      currencyType: "BDT",
      valueA: ORDER_ID,
    });

    await expect(
      harness.service.handleSuccessCallback({
        tran_id: init.transactionId,
        val_id: "VAL_AMOUNT_MISMATCH",
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: "Payment amount mismatch",
    });

    expect(harness.orders.get(ORDER_ID)?.paymentStatus).toBe("pending");
    expect(harness.payments.get(init.transactionId)?.status).toBe("pending");
  });

  it("6. rejects currency mismatch during server-side validation", async () => {
    const harness = createInMemoryHarness(makeOrder());
    const init = await harness.service.initializeSslCommerzPayment(
      customerActor,
      ORDER_ID
    );

    vi.mocked(harness.gatewayClient.validateTransaction).mockResolvedValueOnce({
      status: "VALID",
      tranId: init.transactionId,
      valId: "VAL_CURRENCY_MISMATCH",
      amount: "1250.50",
      currencyAmount: "1250.50",
      currency: "USD",
      currencyType: "USD",
      valueA: ORDER_ID,
    });

    await expect(
      harness.service.handleSuccessCallback({
        tran_id: init.transactionId,
        val_id: "VAL_CURRENCY_MISMATCH",
      })
    ).rejects.toMatchObject({
      statusCode: 400,
      message: "Payment currency mismatch",
    });

    expect(harness.orders.get(ORDER_ID)?.paymentStatus).toBe("pending");
    expect(harness.payments.get(init.transactionId)?.status).toBe("pending");
  });

  it("7. handles duplicate success callbacks idempotently without duplicating records", async () => {
    const harness = createInMemoryHarness(makeOrder());
    const init = await harness.service.initializeSslCommerzPayment(
      customerActor,
      ORDER_ID
    );

    const first = await harness.service.handleSuccessCallback({
      tran_id: init.transactionId,
      val_id: "VAL_DUP_1",
    });
    const second = await harness.service.handleSuccessCallback({
      tran_id: init.transactionId,
      val_id: "VAL_DUP_1",
    });

    expect(first.replayed).toBe(false);
    expect(second.replayed).toBe(true);
    expect(second.status).toBe("paid");
    expect(harness.payments.size).toBe(1);
    expect(harness.gatewayClient.validateTransaction).toHaveBeenCalledTimes(1);
    expect(harness.orders.get(ORDER_ID)?.paymentStatus).toBe("paid");
  });

  it("8. handles repeated IPN callbacks idempotently and protects paid orders from downgrade", async () => {
    const harness = createInMemoryHarness(makeOrder());
    const init = await harness.service.initializeSslCommerzPayment(
      customerActor,
      ORDER_ID
    );

    const firstIpn = await harness.service.handleIpnCallback({
      tran_id: init.transactionId,
      val_id: "VAL_IPN_1",
      status: "VALID",
    });
    const repeatIpn = await harness.service.handleIpnCallback({
      tran_id: init.transactionId,
      val_id: "VAL_IPN_1",
      status: "VALID",
    });
    const lateFailIpn = await harness.service.handleIpnCallback({
      tran_id: init.transactionId,
      status: "FAILED",
    });
    const lateCancelIpn = await harness.service.handleIpnCallback({
      tran_id: init.transactionId,
      status: "CANCELLED",
    });

    expect(firstIpn.status).toBe("paid");
    expect(firstIpn.replayed).toBe(false);
    expect(repeatIpn.replayed).toBe(true);
    expect(lateFailIpn.ignored).toBe(true);
    expect(lateCancelIpn.ignored).toBe(true);
    expect(harness.orders.get(ORDER_ID)?.paymentStatus).toBe("paid");
    expect(harness.payments.get(init.transactionId)?.status).toBe("paid");
  });

  it("9. prevents payment initialization for an already-paid order", async () => {
    const harness = createInMemoryHarness(
      makeOrder({ paymentStatus: "paid", paymentRef: "GBPAY-EXISTING" })
    );

    await expect(
      harness.service.initializeSslCommerzPayment(customerActor, ORDER_ID)
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "This order has already been paid",
    });

    expect(harness.gatewayClient.initSession).not.toHaveBeenCalled();
    expect(harness.payments.size).toBe(0);
  });

  it("10. rejects non-customer actors from initializing payment", async () => {
    const harness = createInMemoryHarness(makeOrder());

    await expect(
      harness.service.initializeSslCommerzPayment(adminActor, ORDER_ID)
    ).rejects.toMatchObject({ statusCode: 403 });

    expect(harness.gatewayClient.initSession).not.toHaveBeenCalled();
  });

  it("11. prevents a customer from paying or reading payments for another customer's order", async () => {
    const harness = createInMemoryHarness(makeOrder());

    await expect(
      harness.service.initializeSslCommerzPayment(otherCustomerActor, ORDER_ID)
    ).rejects.toMatchObject({ statusCode: 403 });

    await expect(
      harness.service.getPaymentsForOrder(otherCustomerActor, ORDER_ID)
    ).rejects.toMatchObject({ statusCode: 403 });

    expect(harness.gatewayClient.initSession).not.toHaveBeenCalled();
  });

  it("12. handles gateway API failure safely and marks payment record as failed", async () => {
    const harness = createInMemoryHarness(makeOrder());
    const gatewayError = Object.assign(
      new Error("Failed to reach SSLCommerz payment gateway"),
      { statusCode: 502 }
    );
    vi.mocked(harness.gatewayClient.initSession).mockRejectedValueOnce(
      gatewayError
    );

    await expect(
      harness.service.initializeSslCommerzPayment(customerActor, ORDER_ID)
    ).rejects.toMatchObject({ statusCode: 502 });

    expect(harness.payments.size).toBe(1);
    const [payment] = Array.from(harness.payments.values());
    expect(payment.status).toBe("failed");
    expect(harness.orders.get(ORDER_ID)?.paymentStatus).toBe("unpaid");
  });

  it("13. prevents a second transaction ID from overwriting an already-settled order and flags duplicate conflict", async () => {
    const harness = createInMemoryHarness(makeOrder());

    const firstInit = await harness.service.initializeSslCommerzPayment(
      customerActor,
      ORDER_ID
    );
    const secondInit = await harness.service.initializeSslCommerzPayment(
      customerActor,
      ORDER_ID
    );

    vi.mocked(harness.gatewayClient.validateTransaction)
      .mockResolvedValueOnce({
        status: "VALID",
        tranId: firstInit.transactionId,
        valId: "VAL_FIRST",
        amount: "1250.50",
        currency: "BDT",
        currencyAmount: "1250.50",
        currencyType: "BDT",
        bankTranId: "BANK_FIRST",
        valueA: ORDER_ID,
      })
      .mockResolvedValueOnce({
        status: "VALID",
        tranId: secondInit.transactionId,
        valId: "VAL_SECOND",
        amount: "1250.50",
        currency: "BDT",
        currencyAmount: "1250.50",
        currencyType: "BDT",
        bankTranId: "BANK_SECOND",
        valueA: ORDER_ID,
      });

    const firstResult = await harness.service.handleSuccessCallback({
      tran_id: firstInit.transactionId,
      val_id: "VAL_FIRST",
    });
    const secondResult = await harness.service.handleSuccessCallback({
      tran_id: secondInit.transactionId,
      val_id: "VAL_SECOND",
    });

    expect(firstResult.status).toBe("paid");
    expect(secondResult.status).toBe("failed");
    expect(secondResult.duplicateConflict).toBe(true);

    // Order remains settled exclusively by the FIRST winning transaction ID.
    const order = harness.orders.get(ORDER_ID);
    expect(order?.paymentStatus).toBe("paid");
    expect(order?.paymentRef).toBe(firstInit.transactionId);

    // Second payment record preserves both gateway references for admin review/refund.
    const secondPayment = harness.payments.get(secondInit.transactionId);
    expect(secondPayment?.status).toBe("failed");
    expect(secondPayment?.duplicateConflict).toBe(true);
    expect(secondPayment?.conflictingTransactionId).toBe(firstInit.transactionId);
    expect(secondPayment?.bankTranId).toBe("BANK_SECOND");
    expect(secondPayment?.valId).toBe("VAL_SECOND");
  });
});
