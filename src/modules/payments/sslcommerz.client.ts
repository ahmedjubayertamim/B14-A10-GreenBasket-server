import { env } from "../../config/env.js";

import type {
  SslCommerzGatewayClient,
  SslCommerzInitRequest,
  SslCommerzInitResponse,
  SslCommerzValidationResponse,
} from "./payment.types.js";

type GatewayError = Error & { statusCode: number };

const createGatewayError = (
  message: string,
  statusCode: number
): GatewayError => {
  const error = new Error(message) as GatewayError;
  error.statusCode = statusCode;
  return error;
};

const SANDBOX_BASE_URL = "https://sandbox.sslcommerz.com";
const LIVE_BASE_URL = "https://securepay.sslcommerz.com";
const GATEWAY_TIMEOUT_MS = 15000;

interface SslCommerzRuntimeConfig {
  storeId: string;
  storePassword: string;
  baseUrl: string;
  successUrl: string;
  failUrl: string;
  cancelUrl: string;
  ipnUrl: string;
}

const getStringField = (
  data: Record<string, unknown>,
  key: string
): string => {
  const value = data[key];
  return typeof value === "string"
    ? value.trim()
    : typeof value === "number"
      ? String(value)
      : "";
};

export class SslCommerzClient implements SslCommerzGatewayClient {
  private getConfig(): SslCommerzRuntimeConfig {
    const storeId = env.SSLCOMMERZ_STORE_ID?.trim();
    const storePassword = env.SSLCOMMERZ_STORE_PASSWORD?.trim();
    const successUrl = env.SSLCOMMERZ_SUCCESS_URL?.trim();
    const failUrl = env.SSLCOMMERZ_FAIL_URL?.trim();
    const cancelUrl = env.SSLCOMMERZ_CANCEL_URL?.trim();
    const ipnUrl = env.SSLCOMMERZ_IPN_URL?.trim();

    if (
      !storeId ||
      !storePassword ||
      !successUrl ||
      !failUrl ||
      !cancelUrl ||
      !ipnUrl
    ) {
      throw createGatewayError(
        "SSLCommerz payment gateway is not configured",
        503
      );
    }

    return {
      storeId,
      storePassword,
      baseUrl: env.SSLCOMMERZ_IS_LIVE ? LIVE_BASE_URL : SANDBOX_BASE_URL,
      successUrl,
      failUrl,
      cancelUrl,
      ipnUrl,
    };
  }

  async initSession(
    request: SslCommerzInitRequest
  ): Promise<SslCommerzInitResponse> {
    const config = this.getConfig();
    const endpoint = `${config.baseUrl}/gwprocess/v4/api.php`;

    const body = new URLSearchParams({
      store_id: config.storeId,
      store_passwd: config.storePassword,
      total_amount: request.totalAmount,
      currency: request.currency,
      tran_id: request.transactionId,
      success_url: config.successUrl,
      fail_url: config.failUrl,
      cancel_url: config.cancelUrl,
      ipn_url: config.ipnUrl,
      shipping_method: "Courier",
      product_name: request.productName,
      product_category: request.productCategory,
      product_profile: "general",
      cus_name: request.customerName,
      cus_email: request.customerEmail,
      cus_add1: request.shippingAddress,
      cus_city: request.shippingCity,
      cus_state: request.shippingState ?? request.shippingCity,
      cus_postcode: request.shippingPostcode,
      cus_country: request.shippingCountry,
      cus_phone: request.customerPhone,
      ship_name: request.customerName,
      ship_add1: request.shippingAddress,
      ship_city: request.shippingCity,
      ship_state: request.shippingState ?? request.shippingCity,
      ship_postcode: request.shippingPostcode,
      ship_country: request.shippingCountry,
      value_a: request.orderId,
      value_b: request.orderNumber,
    });

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
        signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
      });
    } catch {
      throw createGatewayError(
        "Failed to reach SSLCommerz payment gateway",
        502
      );
    }

    if (!response.ok) {
      throw createGatewayError(
        "SSLCommerz payment initialization failed",
        502
      );
    }

    let data: Record<string, unknown>;
    try {
      data = (await response.json()) as Record<string, unknown>;
    } catch {
      throw createGatewayError(
        "Invalid response received from SSLCommerz gateway",
        502
      );
    }

    const status = getStringField(data, "status").toUpperCase();
    const gatewayPageURL = getStringField(data, "GatewayPageURL");
    const sessionKey = getStringField(data, "sessionkey") || null;
    const failedReason = getStringField(data, "failedreason") || undefined;

    if (status !== "SUCCESS" || !gatewayPageURL) {
      const safeReason =
        failedReason &&
        !failedReason.toLowerCase().includes("passwd") &&
        !failedReason.toLowerCase().includes("password") &&
        !failedReason.includes(config.storePassword)
          ? failedReason
          : undefined;
      throw createGatewayError(
        safeReason
          ? `SSLCommerz rejected session: ${safeReason}`
          : "SSLCommerz failed to create payment session",
        502
      );
    }

    return {
      status,
      gatewayPageURL,
      sessionKey,
      ...(failedReason !== undefined && { failedReason }),
    };
  }

  async validateTransaction(
    valId: string
  ): Promise<SslCommerzValidationResponse> {
    const config = this.getConfig();
    const params = new URLSearchParams({
      val_id: valId,
      store_id: config.storeId,
      store_passwd: config.storePassword,
      format: "json",
    });

    const endpoint = `${config.baseUrl}/validator/api/validationserverAPI.php?${params.toString()}`;

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: "GET",
        signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
      });
    } catch {
      throw createGatewayError(
        "Failed to validate transaction with SSLCommerz",
        502
      );
    }

    if (!response.ok) {
      throw createGatewayError(
        "SSLCommerz transaction validation request failed",
        502
      );
    }

    let data: Record<string, unknown>;
    try {
      data = (await response.json()) as Record<string, unknown>;
    } catch {
      throw createGatewayError(
        "Invalid validation response from SSLCommerz",
        502
      );
    }

    const currencyAmount = getStringField(data, "currency_amount");
    const currencyType = getStringField(data, "currency_type");
    const bankTranId = getStringField(data, "bank_tran_id");
    const cardType = getStringField(data, "card_type");
    const valueA = getStringField(data, "value_a");
    const valueB = getStringField(data, "value_b");
    const tranDate = getStringField(data, "tran_date");

    return {
      status: getStringField(data, "status").toUpperCase(),
      tranId: getStringField(data, "tran_id"),
      valId: getStringField(data, "val_id"),
      amount: getStringField(data, "amount"),
      currency: getStringField(data, "currency").toUpperCase(),
      ...(currencyAmount && { currencyAmount }),
      ...(currencyType && { currencyType: currencyType.toUpperCase() }),
      ...(bankTranId && { bankTranId }),
      ...(cardType && { cardType }),
      ...(valueA && { valueA }),
      ...(valueB && { valueB }),
      ...(tranDate && { tranDate }),
    };
  }
}

export const sslCommerzClient = new SslCommerzClient();
