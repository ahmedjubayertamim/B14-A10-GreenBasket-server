import { z } from "zod";

import { objectIdSchema } from "../../utils/object-id.js";

export const addCartItemSchema = z.strictObject({
  storeId: objectIdSchema,
  productId: objectIdSchema,
  quantity: z.coerce
    .number()
    .int("Quantity must be a whole number")
    .min(1, "Quantity must be at least 1")
    .max(1000, "Quantity cannot exceed 1000 per request"),
});

export const updateCartItemSchema = z.strictObject({
  quantity: z.coerce
    .number()
    .int("Quantity must be a whole number")
    .min(1, "Quantity must be at least 1")
    .max(1000, "Quantity cannot exceed 1000"),
});

export const cartItemParamsSchema = z.strictObject({
  storeId: objectIdSchema,
  productId: objectIdSchema,
});

export type AddCartItemDTO = z.infer<typeof addCartItemSchema>;
export type UpdateCartItemDTO = z.infer<typeof updateCartItemSchema>;
export type CartItemParamsDTO = z.infer<typeof cartItemParamsSchema>;
