import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";

import { createApp } from "../src/app.js";
import type { createAuth } from "../src/config/auth.js";
import { paymentService } from "../src/modules/payments/payment.service.js";

type AuthInstance = ReturnType<typeof createAuth>;

const ORDER_ID = "507f1f77bcf86cd799439001";
const CUSTOMER_ID = "507f1f77bcf86cd799439010";
const ADMIN_ID = "507f1f77bcf86cd799439099";

const makeSession = (id: string, role: string) => ({
  user: { id, role },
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

describe("Payment routes (/api/payments)", () => {
  let mock: ReturnType<typeof createMockAuth>;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    mock = createMockAuth();
    app = createApp(mock.auth);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("enforces authentication (401) and customer role (403) on POST /api/payments/sslcommerz/init", async () => {
    const unauth = await request(app)
      .post("/api/payments/sslcommerz/init")
      .send({ orderId: ORDER_ID });
    expect(unauth.status).toBe(401);

    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    const adminAttempt = await request(app)
      .post("/api/payments/sslcommerz/init")
      .send({ orderId: ORDER_ID });
    expect(adminAttempt.status).toBe(403);
  });

  it("rejects client-submitted amount on POST /api/payments/sslcommerz/init", async () => {
    mock.getSession.mockResolvedValue(makeSession(CUSTOMER_ID, "customer"));
    const res = await request(app)
      .post("/api/payments/sslcommerz/init")
      .send({ orderId: ORDER_ID, amount: "1.00" });

    expect(res.status).toBe(400);
  });

  it("initializes SSLCommerz session for authenticated customer", async () => {
    mock.getSession.mockResolvedValue(makeSession(CUSTOMER_ID, "customer"));
    vi.spyOn(paymentService, "initializeSslCommerzPayment").mockResolvedValueOnce({
      transactionId: "GBPAY-20261230-ABCDEF123456",
      orderId: ORDER_ID,
      orderNumber: "GB-20261230-AAA111",
      amount: "1250.50",
      currency: "BDT",
      paymentMethod: "sslcommerz",
      status: "pending",
      gatewayUrl: "https://sandbox.sslcommerz.com/EasyCheckOut/session123",
    });

    const res = await request(app)
      .post("/api/payments/sslcommerz/init")
      .send({ orderId: ORDER_ID });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.gatewayUrl).toContain("sandbox.sslcommerz.com");
  });

  it("redirects browser callbacks with HTTP 303 and keeps IPN as HTTP 200 JSON", async () => {
    const successRedirect = `http://localhost:3000/orders/${ORDER_ID}?payment=success&tran_id=GBPAY-20261230-ABCDEF123456`;
    const failRedirect = `http://localhost:3000/orders/${ORDER_ID}?payment=failed&tran_id=GBPAY-20261230-ABCDEF123456`;
    const cancelRedirect = `http://localhost:3000/orders/${ORDER_ID}?payment=cancelled&tran_id=GBPAY-20261230-ABCDEF123456`;

    vi.spyOn(paymentService, "handleSuccessCallback").mockResolvedValueOnce({
      transactionId: "GBPAY-20261230-ABCDEF123456",
      orderId: ORDER_ID,
      orderNumber: "GB-20261230-AAA111",
      status: "paid",
      orderPaymentStatus: "paid",
      amount: "1250.50",
      currency: "BDT",
      replayed: false,
      message: "Payment verified and completed successfully",
      redirectUrl: successRedirect,
    });
    vi.spyOn(paymentService, "handleFailCallback").mockResolvedValueOnce({
      transactionId: "GBPAY-20261230-ABCDEF123456",
      orderId: ORDER_ID,
      orderNumber: "GB-20261230-AAA111",
      status: "failed",
      orderPaymentStatus: "failed",
      amount: "1250.50",
      currency: "BDT",
      replayed: false,
      message: "Payment failed",
      redirectUrl: failRedirect,
    });
    vi.spyOn(paymentService, "handleCancelCallback").mockResolvedValueOnce({
      transactionId: "GBPAY-20261230-ABCDEF123456",
      orderId: ORDER_ID,
      orderNumber: "GB-20261230-AAA111",
      status: "cancelled",
      orderPaymentStatus: "unpaid",
      amount: "1250.50",
      currency: "BDT",
      replayed: false,
      message: "Payment cancelled",
      redirectUrl: cancelRedirect,
    });
    vi.spyOn(paymentService, "handleIpnCallback").mockResolvedValueOnce({
      transactionId: "GBPAY-20261230-ABCDEF123456",
      orderId: ORDER_ID,
      orderNumber: "GB-20261230-AAA111",
      status: "paid",
      orderPaymentStatus: "paid",
      amount: "1250.50",
      currency: "BDT",
      replayed: true,
      message: "Payment was already verified and completed",
      redirectUrl: successRedirect,
    });

    const successRes = await request(app)
      .post("/api/payments/sslcommerz/success")
      .type("form")
      .send({
        tran_id: "GBPAY-20261230-ABCDEF123456",
        val_id: "VAL_1",
        redirect_url: "https://evil.example/phish",
      });
    expect(successRes.status).toBe(303);
    expect(successRes.headers.location).toBe(successRedirect);

    const failRes = await request(app)
      .post("/api/payments/sslcommerz/fail")
      .type("form")
      .send({ tran_id: "GBPAY-20261230-ABCDEF123456" });
    expect(failRes.status).toBe(303);
    expect(failRes.headers.location).toBe(failRedirect);

    const cancelRes = await request(app)
      .post("/api/payments/sslcommerz/cancel")
      .type("form")
      .send({ tran_id: "GBPAY-20261230-ABCDEF123456" });
    expect(cancelRes.status).toBe(303);
    expect(cancelRes.headers.location).toBe(cancelRedirect);

    const ipnRes = await request(app)
      .post("/api/payments/sslcommerz/ipn")
      .type("form")
      .send({
        tran_id: "GBPAY-20261230-ABCDEF123456",
        val_id: "VAL_1",
        status: "VALID",
      });
    expect(ipnRes.status).toBe(200);
    expect(ipnRes.body.data.replayed).toBe(true);
  });
});
