import type { Decimal128 } from "mongodb";

export type PaymentMethod = "sslcommerz" | "cod";

export type PaymentRecordStatus =
  | "pending"
  | "paid"
  | "failed"
  | "cancelled"
  | "refunded";

export interface PaymentActor {
  id: string;
  role: string;
}

export interface PaymentDocument {
  _id: string;
  transactionId: string;
  orderId: string;
  orderNumber: string;
  customerId: string;
  amount: Decimal128;
  currency: string;
  paymentMethod: "sslcommerz";
  status: PaymentRecordStatus;
  gatewaySessionKey: string | null;
  gatewayResponseRef: string | null;
  valId: string | null;
  bankTranId: string | null;
  cardType: string | null;
  failureReason: string | null;
  duplicateConflict?: boolean;
  conflictingTransactionId?: string | null;
  callbackCount: number;
  validatedAt: Date | null;
  paidAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Safe API representation of a payment record.
 * Never exposes gateway credentials or sensitive raw payloads.
 */
export interface PaymentView {
  id: string;
  transactionId: string;
  orderId: string;
  orderNumber: string;
  customerId: string;
  amount: string;
  currency: string;
  paymentMethod: "sslcommerz";
  status: PaymentRecordStatus;
  gatewayResponseRef: string | null;
  cardType: string | null;
  failureReason: string | null;
  validatedAt: Date | null;
  paidAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface InitializePaymentResult {
  transactionId: string;
  orderId: string;
  orderNumber: string;
  amount: string;
  currency: string;
  paymentMethod: "sslcommerz";
  status: PaymentRecordStatus;
  gatewayUrl: string;
}

export interface PaymentCallbackResult {
  transactionId: string;
  orderId: string;
  orderNumber: string;
  status: PaymentRecordStatus;
  orderPaymentStatus: string;
  amount: string;
  currency: string;
  replayed: boolean;
  ignored?: boolean;
  duplicateConflict?: boolean;
  message: string;
  redirectUrl: string;
}

export interface SslCommerzInitRequest {
  transactionId: string;
  totalAmount: string;
  currency: string;
  orderId: string;
  orderNumber: string;
  productName: string;
  productCategory: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  shippingAddress: string;
  shippingCity: string;
  shippingState?: string;
  shippingPostcode: string;
  shippingCountry: string;
}

export interface SslCommerzInitResponse {
  status: string;
  gatewayPageURL: string;
  sessionKey: string | null;
  failedReason?: string;
}

export interface SslCommerzValidationResponse {
  status: string;
  tranId: string;
  valId: string;
  amount: string;
  currency: string;
  currencyAmount?: string;
  currencyType?: string;
  bankTranId?: string;
  cardType?: string;
  valueA?: string;
  valueB?: string;
  tranDate?: string;
}

export interface SslCommerzGatewayClient {
  initSession(request: SslCommerzInitRequest): Promise<SslCommerzInitResponse>;
  validateTransaction(valId: string): Promise<SslCommerzValidationResponse>;
}
