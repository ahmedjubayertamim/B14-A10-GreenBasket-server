import { z } from "zod";

import { objectIdSchema } from "../../utils/object-id.js";

export const CUSTOMER_STATUSES = ["active", "banned"] as const;

const normalizeSpaces = (value: string): string =>
  value.trim().replace(/\s+/g, " ");

const phoneSchema = z
  .string()
  .trim()
  .min(7, "Phone must be at least 7 characters")
  .max(25, "Phone must be at most 25 characters")
  .regex(/^[+\d\s()-]+$/, "Phone contains invalid characters");

export const customerIdParamSchema = z.strictObject({
  id: objectIdSchema,
});

export const addressIdParamSchema = z.strictObject({
  addressId: objectIdSchema,
});

export const updateCustomerProfileSchema = z
  .strictObject({
    name: z
      .string()
      .transform(normalizeSpaces)
      .pipe(
        z
          .string()
          .min(2, "Name must be at least 2 characters")
          .max(100, "Name must be at most 100 characters")
      )
      .optional(),
    phone: phoneSchema.optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided",
  });

export const createCustomerAddressSchema = z.strictObject({
  label: z
    .string()
    .transform(normalizeSpaces)
    .pipe(z.string().min(1).max(40)),
  recipientName: z
    .string()
    .transform(normalizeSpaces)
    .pipe(z.string().min(2).max(100)),
  phone: phoneSchema,
  street: z
    .string()
    .transform(normalizeSpaces)
    .pipe(z.string().min(3).max(200)),
  city: z
    .string()
    .transform(normalizeSpaces)
    .pipe(z.string().min(2).max(80)),
  state: z
    .string()
    .transform(normalizeSpaces)
    .pipe(z.string().min(1).max(80))
    .optional(),
  postalCode: z
    .string()
    .trim()
    .min(2, "Postal code must be at least 2 characters")
    .max(20, "Postal code must be at most 20 characters"),
  country: z
    .string()
    .transform(normalizeSpaces)
    .pipe(z.string().min(2).max(80)),
  isDefault: z.boolean().optional(),
});

export const updateCustomerAddressSchema = z
  .strictObject({
    label: z
      .string()
      .transform(normalizeSpaces)
      .pipe(z.string().min(1).max(40))
      .optional(),
    recipientName: z
      .string()
      .transform(normalizeSpaces)
      .pipe(z.string().min(2).max(100))
      .optional(),
    phone: phoneSchema.optional(),
    street: z
      .string()
      .transform(normalizeSpaces)
      .pipe(z.string().min(3).max(200))
      .optional(),
    city: z
      .string()
      .transform(normalizeSpaces)
      .pipe(z.string().min(2).max(80))
      .optional(),
    state: z
      .string()
      .transform(normalizeSpaces)
      .pipe(z.string().min(1).max(80))
      .optional(),
    postalCode: z.string().trim().min(2).max(20).optional(),
    country: z
      .string()
      .transform(normalizeSpaces)
      .pipe(z.string().min(2).max(80))
      .optional(),
    isDefault: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided",
  });

export const customerQuerySchema = z.strictObject({
  search: z.string().trim().max(100).optional(),
  status: z.enum(CUSTOMER_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

export const updateCustomerStatusSchema = z.strictObject({
  status: z.enum(CUSTOMER_STATUSES),
  banReason: z
    .string()
    .trim()
    .min(3, "Ban reason must be at least 3 characters")
    .max(250, "Ban reason must be at most 250 characters")
    .optional(),
});
