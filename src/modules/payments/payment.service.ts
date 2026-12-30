import { randomBytes } from "node:crypto";
import { Decimal128, ObjectId, type ClientSession } from "mongodb";

import { getMongoClient, isDatabaseConnected } from "../../config/database.js";
import { env } from "../../config/env.js";
import { compareDecimals, roundDecimal } from "../../utils/decimal.js";
import { isValidObjectId } from "../../utils/object-id.js";
import { hasRole } from "../../utils/roles.js";

import {
  OrderRepository,
  orderRepository as defaultOrderRepository,
} from "../orders/order.repository.js";
import type { OrderDocument, PaymentStatus } from "../orders/order.types.js";

import {
  PaymentRepository,
  paymentRepository as defaultPaymentRepository,
  toPaymentView,
} from "./payment.repository.js";
import { sslCommerzClient as defaultSslCommerzClient } from "./sslcommerz.client.js";
import type {
  InitializePaymentResult,
  PaymentActor,
  PaymentCallbackResult,
  PaymentDocument,
  PaymentView,
  SslCommerzGatewayClient,
} from "./payment.types.js";
import type { SslCommerzCallbackDTO } from "./payment.validation.js";

type ServiceError = Error & { statusCode: number };

const createServiceError = (
  message: string,
  statusCode: number
): ServiceError => {
  const error = new Error(message) as ServiceError;
  error.statusCode = statusCode;
  return error;
};

const MAX_ORDER_CAS_ATTEMPTS = 5;
const VALID_SSLCOMMERZ_STATUSES = new Set(["VALID", "VALIDATED"]);

const generateTransactionId = (now: Date): string => {
  const datePart = now.toISOString().slice(0, 10).replace(/-/g, "");
  const suffix = randomBytes(6).toString("hex").toUpperCase();
  return `GBPAY-${datePart}-${suffix}`;
};

const isStandaloneTransactionError = (error: unknown): boolean => {
  if (!error || typeof error !== "object") {
    return false;
  }
  const err = error as { code?: unknown; message?: unknown };
  const message = typeof err.message === "string" ? err.message : "";
  return (
    err.code === 20 ||
    message.includes("Transaction numbers are only allowed on a replica set") ||
    message.includes("transactions are not supported") ||
    message.includes("Sessions are not supported")
  );
};

const buildClientRedirectUrl = (
  status: "success" | "failed" | "cancelled",
  orderId: string,
  transactionId: string
): string => {
  const url = new URL(`/orders/${orderId}`, env.CLIENT_URL);
  url.searchParams.set("payment", status);
  url.searchParams.set("tran_id", transactionId);
  return url.toString();
};

const safeString = (value: string | number | undefined): string => {
  if (typeof value === "string") {
    return value.trim();
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return "";
};

export class PaymentService {
  constructor(
    private readonly paymentRepository: Pick<
      PaymentRepository,
      | "createPayment"
      | "findByTransactionId"
      | "findAllByOrderId"
      | "updateSessionMetadata"
      | "transitionStatus"
      | "incrementCallbackCount"
    > = defaultPaymentRepository,
    private readonly orderRepository: Pick<
      OrderRepository,
      "findById" | "updatePaymentStatusCas" | "settleOrderPaymentIfUnpaid"
    > = defaultOrderRepository,
    private readonly gatewayClient: SslCommerzGatewayClient = defaultSslCommerzClient,
    private readonly runInTransaction: <T>(
      work: (session?: ClientSession) => Promise<T>
    ) => Promise<T> = PaymentService.defaultRunInTransaction
  ) {}

  private static async defaultRunInTransaction<T>(
    work: (session?: ClientSession) => Promise<T>
  ): Promise<T> {
    if (!isDatabaseConnected()) {
      return work(undefined);
    }

    let session: ClientSession | undefined;
    try {
      session = getMongoClient().startSession();
      let result!: T;
      await session.withTransaction(async () => {
        result = await work(session);
      });
      return result;
    } catch (error) {
      if (isStandaloneTransactionError(error)) {
        return work(undefined);
      }
      throw error;
    } finally {
      if (session) {
        await session.endSession();
      }
    }
  }

  private async syncOrderPaymentStatus(
    orderId: string,
    targetStatus: PaymentStatus,
    options: {
      paymentRef?: string | null;
      requireMatchingRef?: string;
      forbidOverwritePaid?: boolean;
      session?: ClientSession;
    } = {}
  ): Promise<OrderDocument | null> {
    for (let attempt = 0; attempt < MAX_ORDER_CAS_ATTEMPTS; attempt += 1) {
      const order = await this.orderRepository.findById(
        orderId,
        options.session
      );
      if (!order) {
        throw createServiceError("Associated order not found", 404);
      }

      if (options.forbidOverwritePaid && order.paymentStatus === "paid") {
        return order;
      }

      if (
        options.requireMatchingRef &&
        order.paymentRef !== options.requireMatchingRef
      ) {
        return order;
      }

      if (
        order.paymentStatus === targetStatus &&
        (options.paymentRef === undefined ||
          order.paymentRef === options.paymentRef)
      ) {
        return order;
      }

      const updated = await this.orderRepository.updatePaymentStatusCas(
        order._id,
        order.version,
        {
          paymentStatus: targetStatus,
          ...(options.paymentRef !== undefined && {
            paymentRef: options.paymentRef,
          }),
        },
        options.session
      );

      if (updated) {
        return updated;
      }
    }

    throw createServiceError(
      "Order payment state was modified concurrently; please retry",
      409
    );
  }

  /**
   * Initializes an SSLCommerz payment session for an existing eligible order.
   * Always computes payable amount and currency from the persisted order.
   */
  async initializeSslCommerzPayment(
    actor: PaymentActor,
    orderId: string
  ): Promise<InitializePaymentResult> {
    if (!hasRole(actor.role, ["customer"])) {
      throw createServiceError("Only customers can initiate payments", 403);
    }

    if (!isValidObjectId(actor.id)) {
      throw createServiceError("Invalid customer id format", 400);
    }

    if (!isValidObjectId(orderId)) {
      throw createServiceError("Invalid order id format", 400);
    }

    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw createServiceError("Order not found", 404);
    }

    if (order.customerId !== actor.id) {
      throw createServiceError(
        "You do not have permission to pay for this order",
        403
      );
    }

    if (order.paymentStatus === "paid") {
      throw createServiceError("This order has already been paid", 409);
    }

    if (order.status === "cancelled") {
      throw createServiceError(
        "Cannot initialize payment for a cancelled order",
        409
      );
    }

    const payableAmount = roundDecimal(order.totalAmount.toString(), 2);
    if (compareDecimals(payableAmount, "0.00") <= 0) {
      throw createServiceError("Order payable amount must be positive", 400);
    }

    const currency = order.currency.trim().toUpperCase();
    const now = new Date();
    const transactionId = generateTransactionId(now);

    const paymentDoc: PaymentDocument = {
      _id: new ObjectId().toHexString(),
      transactionId,
      orderId: order._id,
      orderNumber: order.orderNumber,
      customerId: order.customerId,
      amount: Decimal128.fromString(payableAmount),
      currency,
      paymentMethod: "sslcommerz",
      status: "pending",
      gatewaySessionKey: null,
      gatewayResponseRef: null,
      valId: null,
      bankTranId: null,
      cardType: null,
      failureReason: null,
      callbackCount: 0,
      validatedAt: null,
      paidAt: null,
      createdAt: now,
      updatedAt: now,
    };

    await this.paymentRepository.createPayment(paymentDoc);

    const productSummary =
      order.storeOrders
        .flatMap((so) => so.items.map((item) => item.productName))
        .slice(0, 3)
        .join(", ") || `Order ${order.orderNumber}`;

    let gatewayResponse;
    try {
      gatewayResponse = await this.gatewayClient.initSession({
        transactionId,
        totalAmount: payableAmount,
        currency,
        orderId: order._id,
        orderNumber: order.orderNumber,
        productName: productSummary.slice(0, 100),
        productCategory: "Groceries",
        customerName: order.customerSnapshot.name,
        customerEmail: order.customerSnapshot.email,
        customerPhone:
          order.customerSnapshot.phone ?? order.deliveryAddressSnapshot.phone,
        shippingAddress: order.deliveryAddressSnapshot.street,
        shippingCity: order.deliveryAddressSnapshot.city,
        ...(order.deliveryAddressSnapshot.state !== undefined && {
          shippingState: order.deliveryAddressSnapshot.state,
        }),
        shippingPostcode: order.deliveryAddressSnapshot.postalCode,
        shippingCountry: order.deliveryAddressSnapshot.country,
      });
    } catch (error) {
      const safeReason =
        error instanceof Error
          ? error.message.slice(0, 250)
          : "SSLCommerz session initialization failed";
      await this.paymentRepository.transitionStatus(
        transactionId,
        ["pending"],
        "failed",
        { failureReason: safeReason }
      );
      throw error;
    }

    await this.paymentRepository.updateSessionMetadata(
      transactionId,
      gatewayResponse.sessionKey,
      gatewayResponse.sessionKey
    );

    const syncedOrder = await this.syncOrderPaymentStatus(
      order._id,
      "pending",
      {
        paymentRef: transactionId,
        forbidOverwritePaid: true,
      }
    );

    if (syncedOrder && syncedOrder.paymentStatus === "paid") {
      throw createServiceError("This order has already been paid", 409);
    }

    return {
      transactionId,
      orderId: order._id,
      orderNumber: order.orderNumber,
      amount: payableAmount,
      currency,
      paymentMethod: "sslcommerz",
      status: "pending",
      gatewayUrl: gatewayResponse.gatewayPageURL,
    };
  }

  /**
   * Handles SSLCommerz success callbacks (and valid IPN notifications).
   * Never trusts the callback payload alone: always verifies `val_id` with
   * the SSLCommerz validation API and checks tran_id, amount, currency, and
   * order reference server-side.
   */
  async handleSuccessCallback(
    payload: SslCommerzCallbackDTO
  ): Promise<PaymentCallbackResult> {
    const transactionId = safeString(payload.tran_id);
    if (!transactionId) {
      throw createServiceError("Transaction ID (tran_id) is required", 400);
    }

    const payment =
      await this.paymentRepository.findByTransactionId(transactionId);
    if (!payment) {
      throw createServiceError("Payment transaction not found", 404);
    }

    const expectedAmount = roundDecimal(payment.amount.toString(), 2);
    const expectedCurrency = payment.currency.trim().toUpperCase();

    // Idempotent replay for already-paid transaction.
    // Also heals order.paymentStatus if a prior standalone-mode crash occurred
    // between updating the payment record and updating the order document.
    if (payment.status === "paid") {
      await this.paymentRepository.incrementCallbackCount(payment.transactionId);
      const syncedOrder = await this.syncOrderPaymentStatus(
        payment.orderId,
        "paid",
        { paymentRef: payment.transactionId }
      );
      return {
        transactionId: payment.transactionId,
        orderId: payment.orderId,
        orderNumber: payment.orderNumber,
        status: "paid",
        orderPaymentStatus: syncedOrder?.paymentStatus ?? "paid",
        amount: expectedAmount,
        currency: expectedCurrency,
        replayed: true,
        message: "Payment was already verified and completed",
        redirectUrl: buildClientRedirectUrl(
          "success",
          payment.orderId,
          payment.transactionId
        ),
      };
    }

    const valId = safeString(payload.val_id);
    if (!valId) {
      throw createServiceError("Validation ID (val_id) is required", 400);
    }

    // Server-side verification with SSLCommerz validation API.
    const validation = await this.gatewayClient.validateTransaction(valId);

    if (!VALID_SSLCOMMERZ_STATUSES.has(validation.status.toUpperCase())) {
      throw createServiceError("Transaction failed gateway validation", 400);
    }

    if (validation.tranId !== payment.transactionId) {
      throw createServiceError("Transaction reference mismatch", 400);
    }

    if (validation.valueA && validation.valueA !== payment.orderId) {
      throw createServiceError("Order reference mismatch", 400);
    }

    const validatedCurrency = (
      validation.currencyType || validation.currency
    ).toUpperCase();
    if (!validatedCurrency || validatedCurrency !== expectedCurrency) {
      throw createServiceError("Payment currency mismatch", 400);
    }

    const validatedAmountRaw = validation.currencyAmount || validation.amount;
    if (!validatedAmountRaw) {
      throw createServiceError("Validated payment amount is missing", 400);
    }

    let validatedAmount: string;
    try {
      validatedAmount = roundDecimal(validatedAmountRaw, 2);
    } catch {
      throw createServiceError("Validated payment amount is invalid", 400);
    }

    if (compareDecimals(validatedAmount, expectedAmount) !== 0) {
      throw createServiceError("Payment amount mismatch", 400);
    }

    const now = new Date();
    const resolvedBankTranId =
      validation.bankTranId || safeString(payload.bank_tran_id) || null;
    const resolvedCardType =
      validation.cardType || safeString(payload.card_type) || null;
    const resolvedGatewayRef =
      validation.bankTranId || validation.valId || valId;
    const resolvedValId = validation.valId || valId;

    const outcome = await this.runInTransaction(async (session) => {
      // 1. Atomically claim order settlement at the MongoDB level ONLY if the
      //    order is not already paid. This prevents two different transaction IDs
      //    from both settling the same order under concurrent callbacks.
      const claimedOrder = await this.orderRepository.settleOrderPaymentIfUnpaid(
        payment.orderId,
        payment.transactionId,
        session
      );

      if (!claimedOrder) {
        const currentOrder = await this.orderRepository.findById(
          payment.orderId,
          session
        );
        if (!currentOrder) {
          throw createServiceError("Associated order not found", 404);
        }

        // Same transaction won previously -> idempotent replay.
        if (currentOrder.paymentRef === payment.transactionId) {
          const settledPayment = await this.paymentRepository.transitionStatus(
            payment.transactionId,
            ["pending", "failed", "cancelled"],
            "paid",
            {
              valId: resolvedValId,
              bankTranId: resolvedBankTranId,
              cardType: resolvedCardType,
              gatewayResponseRef: resolvedGatewayRef,
              failureReason: null,
              validatedAt: now,
              paidAt: now,
            },
            session
          );
          if (!settledPayment) {
            await this.paymentRepository.incrementCallbackCount(
              payment.transactionId
            );
          }
          return {
            status: "paid" as const,
            replayed: settledPayment === null,
            duplicateConflict: false,
            orderPaymentStatus: currentOrder.paymentStatus,
            message: "Payment was already verified and completed",
            redirectKind: "success" as const,
          };
        }

        // A DIFFERENT transaction already paid this order!
        // Record duplicate-charge conflict for admin investigation & refund.
        // Do NOT overwrite order.paymentRef and do NOT mark this payment as paid.
        await this.paymentRepository.transitionStatus(
          payment.transactionId,
          ["pending", "failed", "cancelled"],
          "failed",
          {
            valId: resolvedValId,
            bankTranId: resolvedBankTranId,
            cardType: resolvedCardType,
            gatewayResponseRef: resolvedGatewayRef,
            duplicateConflict: true,
            conflictingTransactionId: currentOrder.paymentRef,
            failureReason: `Duplicate payment conflict: order already settled by ${currentOrder.paymentRef ?? "another transaction"}`,
            validatedAt: now,
          },
          session
        );

        return {
          status: "failed" as const,
          replayed: false,
          duplicateConflict: true,
          orderPaymentStatus: currentOrder.paymentStatus,
          message:
            "Order was already paid by another transaction. This duplicate charge has been flagged for review and refund.",
          redirectKind: "success" as const,
        };
      }

      // 2. Order settlement claimed exclusively by this transaction.
      const updatedPayment = await this.paymentRepository.transitionStatus(
        payment.transactionId,
        ["pending", "failed", "cancelled"],
        "paid",
        {
          valId: resolvedValId,
          bankTranId: resolvedBankTranId,
          cardType: resolvedCardType,
          gatewayResponseRef: resolvedGatewayRef,
          failureReason: null,
          validatedAt: now,
          paidAt: now,
        },
        session
      );

      if (!updatedPayment) {
        const latest = await this.paymentRepository.findByTransactionId(
          payment.transactionId,
          session
        );
        if (latest && latest.status === "paid") {
          return {
            status: "paid" as const,
            replayed: true,
            duplicateConflict: false,
            orderPaymentStatus: claimedOrder.paymentStatus,
            message: "Payment was already verified and completed",
            redirectKind: "success" as const,
          };
        }
        throw createServiceError(
          "Payment could not be finalized due to conflicting status",
          409
        );
      }

      return {
        status: "paid" as const,
        replayed: false,
        duplicateConflict: false,
        orderPaymentStatus: claimedOrder.paymentStatus,
        message: "Payment verified and completed successfully",
        redirectKind: "success" as const,
      };
    });

    return {
      transactionId: payment.transactionId,
      orderId: payment.orderId,
      orderNumber: payment.orderNumber,
      status: outcome.status,
      orderPaymentStatus: outcome.orderPaymentStatus,
      amount: expectedAmount,
      currency: expectedCurrency,
      replayed: outcome.replayed,
      ...(outcome.duplicateConflict && { duplicateConflict: true }),
      message: outcome.message,
      redirectUrl: buildClientRedirectUrl(
        outcome.redirectKind,
        payment.orderId,
        payment.transactionId
      ),
    };
  }

  async handleFailCallback(
    payload: SslCommerzCallbackDTO
  ): Promise<PaymentCallbackResult> {
    const transactionId = safeString(payload.tran_id);
    if (!transactionId) {
      throw createServiceError("Transaction ID (tran_id) is required", 400);
    }

    const payment =
      await this.paymentRepository.findByTransactionId(transactionId);
    if (!payment) {
      throw createServiceError("Payment transaction not found", 404);
    }

    const amount = roundDecimal(payment.amount.toString(), 2);
    const currency = payment.currency.trim().toUpperCase();

    // Never allow a failed callback to downgrade an already-paid payment/order.
    if (payment.status === "paid") {
      await this.paymentRepository.incrementCallbackCount(payment.transactionId);
      return {
        transactionId: payment.transactionId,
        orderId: payment.orderId,
        orderNumber: payment.orderNumber,
        status: "paid",
        orderPaymentStatus: "paid",
        amount,
        currency,
        replayed: true,
        ignored: true,
        message: "Order is already paid; fail callback ignored",
        redirectUrl: buildClientRedirectUrl(
          "success",
          payment.orderId,
          payment.transactionId
        ),
      };
    }

    const failureReason =
      safeString(payload.error) ||
      safeString(payload.failedreason) ||
      "Payment failed at gateway";

    const updatedPayment = await this.paymentRepository.transitionStatus(
      payment.transactionId,
      ["pending"],
      "failed",
      {
        failureReason: failureReason.slice(0, 250),
      }
    );

    const replayed = updatedPayment === null;
    if (replayed) {
      await this.paymentRepository.incrementCallbackCount(payment.transactionId);
    }

    const syncedOrder = await this.syncOrderPaymentStatus(
      payment.orderId,
      "failed",
      {
        requireMatchingRef: payment.transactionId,
        forbidOverwritePaid: true,
      }
    );

    const finalPayment =
      updatedPayment ??
      (await this.paymentRepository.findByTransactionId(payment.transactionId));

    return {
      transactionId: payment.transactionId,
      orderId: payment.orderId,
      orderNumber: payment.orderNumber,
      status: finalPayment?.status ?? "failed",
      orderPaymentStatus: syncedOrder?.paymentStatus ?? "failed",
      amount,
      currency,
      replayed,
      message: "Payment failed",
      redirectUrl: buildClientRedirectUrl(
        "failed",
        payment.orderId,
        payment.transactionId
      ),
    };
  }

  async handleCancelCallback(
    payload: SslCommerzCallbackDTO
  ): Promise<PaymentCallbackResult> {
    const transactionId = safeString(payload.tran_id);
    if (!transactionId) {
      throw createServiceError("Transaction ID (tran_id) is required", 400);
    }

    const payment =
      await this.paymentRepository.findByTransactionId(transactionId);
    if (!payment) {
      throw createServiceError("Payment transaction not found", 404);
    }

    const amount = roundDecimal(payment.amount.toString(), 2);
    const currency = payment.currency.trim().toUpperCase();

    // Never allow a cancel callback to downgrade an already-paid payment/order.
    if (payment.status === "paid") {
      await this.paymentRepository.incrementCallbackCount(payment.transactionId);
      return {
        transactionId: payment.transactionId,
        orderId: payment.orderId,
        orderNumber: payment.orderNumber,
        status: "paid",
        orderPaymentStatus: "paid",
        amount,
        currency,
        replayed: true,
        ignored: true,
        message: "Order is already paid; cancel callback ignored",
        redirectUrl: buildClientRedirectUrl(
          "success",
          payment.orderId,
          payment.transactionId
        ),
      };
    }

    const updatedPayment = await this.paymentRepository.transitionStatus(
      payment.transactionId,
      ["pending"],
      "cancelled",
      {
        failureReason: "Payment cancelled by customer",
      }
    );

    const replayed = updatedPayment === null;
    if (replayed) {
      await this.paymentRepository.incrementCallbackCount(payment.transactionId);
    }

    // Reset order back to unpaid so customer may retry online payment or use COD.
    const syncedOrder = await this.syncOrderPaymentStatus(
      payment.orderId,
      "unpaid",
      {
        requireMatchingRef: payment.transactionId,
        forbidOverwritePaid: true,
      }
    );

    const finalPayment =
      updatedPayment ??
      (await this.paymentRepository.findByTransactionId(payment.transactionId));

    return {
      transactionId: payment.transactionId,
      orderId: payment.orderId,
      orderNumber: payment.orderNumber,
      status: finalPayment?.status ?? "cancelled",
      orderPaymentStatus: syncedOrder?.paymentStatus ?? "unpaid",
      amount,
      currency,
      replayed,
      message: "Payment cancelled",
      redirectUrl: buildClientRedirectUrl(
        "cancelled",
        payment.orderId,
        payment.transactionId
      ),
    };
  }

  async handleIpnCallback(
    payload: SslCommerzCallbackDTO
  ): Promise<PaymentCallbackResult> {
    const status = safeString(payload.status).toUpperCase();

    if (
      VALID_SSLCOMMERZ_STATUSES.has(status) ||
      (!status && safeString(payload.val_id))
    ) {
      return this.handleSuccessCallback(payload);
    }

    if (status === "FAILED") {
      return this.handleFailCallback(payload);
    }

    if (status === "CANCELLED") {
      return this.handleCancelCallback(payload);
    }

    throw createServiceError("Unsupported or invalid IPN payment status", 400);
  }

  async getPaymentsForOrder(
    actor: PaymentActor,
    orderId: string
  ): Promise<PaymentView[]> {
    if (!isValidObjectId(orderId)) {
      throw createServiceError("Invalid order id format", 400);
    }

    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw createServiceError("Order not found", 404);
    }

    const isAdmin = hasRole(actor.role, ["admin"]);
    const isOwner =
      hasRole(actor.role, ["customer"]) && order.customerId === actor.id;

    if (!isAdmin && !isOwner) {
      throw createServiceError(
        "You do not have permission to view payments for this order",
        403
      );
    }

    const payments = await this.paymentRepository.findAllByOrderId(orderId);
    return payments.map(toPaymentView);
  }
}

export const paymentService = new PaymentService();
