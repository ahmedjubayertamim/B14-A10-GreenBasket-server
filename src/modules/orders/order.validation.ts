import { z } from "zod";

import { objectIdSchema } from "../../utils/object-id.js";

export const ORDER_STATUSES = [
  "pending",
  "confirmed",
  "preparing",
  "out_for_delivery",
  "partially_cancelled",
  "delivered",
  "cancelled",
] as const;

export const STORE_ORDER_STATUSES = [
  "pending",
  "confirmed",
  "preparing",
  "out_for_delivery",
  "delivered",
  "cancelled",
] as const;

const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]+$/;

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(8, "Idempotency key must be at least 8 characters")
  .max(128, "Idempotency key must be at most 128 characters")
  .regex(
    IDEMPOTENCY_KEY_REGEX,
    "Idempotency key contains invalid characters"
  );

export const orderIdParamSchema = z.strictObject({
  id: objectIdSchema,
});

export const orderStoreParamsSchema = z.strictObject({
  id: objectIdSchema,
  storeId: objectIdSchema,
});

/**
 * Strictly accepts only checkout metadata. Client-supplied prices, totals,
 * customerId, storeOrders, paymentStatus, inventoryStatus, and status are
 * rejected by `z.strictObject`.
 */
export const createOrderSchema = z.strictObject({
  addressId: objectIdSchema.optional(),
  notes: z
    .string()
    .trim()
    .max(500, "Order notes must be at most 500 characters")
    .optional(),
  idempotencyKey: idempotencyKeySchema.optional(),
});

export const customerOrderQuerySchema = z.strictObject({
  status: z.enum(ORDER_STATUSES).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

export const orderQuerySchema = z.strictObject({
  status: z.enum(ORDER_STATUSES).optional(),
  storeId: objectIdSchema.optional(),
  customerId: objectIdSchema.optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

export const storeOrderQuerySchema = z.strictObject({
  status: z.enum(STORE_ORDER_STATUSES).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

export const updateStoreOrderStatusSchema = z.strictObject({
  status: z.enum(STORE_ORDER_STATUSES),
  reason: z
    .string()
    .trim()
    .min(3, "Reason must be at least 3 characters")
    .max(250, "Reason must be at most 250 characters")
    .optional(),
});

export const cancelOrderSchema = z.strictObject({
  reason: z
    .string()
    .trim()
    .min(3, "Cancellation reason must be at least 3 characters")
    .max(250, "Cancellation reason must be at most 250 characters")
    .optional(),
});

export type CreateOrderDTO = z.infer<typeof createOrderSchema>;
export type CustomerOrderQueryDTO = z.infer<typeof customerOrderQuerySchema>;
export type OrderQueryDTO = z.infer<typeof orderQuerySchema>;
export type StoreOrderQueryDTO = z.infer<typeof storeOrderQuerySchema>;
export type UpdateStoreOrderStatusDTO = z.infer<
  typeof updateStoreOrderStatusSchema
>;
export type CancelOrderDTO = z.infer<typeof cancelOrderSchema>;
