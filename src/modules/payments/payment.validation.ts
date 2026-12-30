import { z } from "zod";

import { objectIdSchema } from "../../utils/object-id.js";

/**
 * Strictly accepts only the target orderId. Client-submitted amounts,
 * currencies, customerId, status, or transaction IDs are rejected.
 */
export const initSslCommerzPaymentSchema = z.strictObject({
  orderId: objectIdSchema,
});

export const paymentOrderParamSchema = z.strictObject({
  orderId: objectIdSchema,
});

/**
 * SSLCommerz sends application/x-www-form-urlencoded payloads containing
 * gateway-specific fields. Unknown fields are ignored safely while known
 * verification fields are validated as strings.
 */
export const sslCommerzCallbackSchema = z
  .object({
    tran_id: z.string().trim().min(1).max(128).optional(),
    val_id: z.string().trim().min(1).max(128).optional(),
    amount: z.union([z.string(), z.number()]).optional(),
    currency: z.string().trim().min(1).max(16).optional(),
    currency_type: z.string().trim().min(1).max(16).optional(),
    currency_amount: z.union([z.string(), z.number()]).optional(),
    status: z.string().trim().min(1).max(64).optional(),
    bank_tran_id: z.string().trim().max(128).optional(),
    card_type: z.string().trim().max(128).optional(),
    error: z.string().trim().max(255).optional(),
    failedreason: z.string().trim().max(255).optional(),
    value_a: z.string().trim().max(128).optional(),
    value_b: z.string().trim().max(128).optional(),
  })
  .passthrough();

export type InitSslCommerzPaymentDTO = z.infer<
  typeof initSslCommerzPaymentSchema
>;
export type SslCommerzCallbackDTO = z.infer<typeof sslCommerzCallbackSchema>;
