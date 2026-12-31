
import { z } from "zod";

import { objectIdSchema } from "../../utils/object-id.js";

const httpUrlSchema = z.url().refine((value) => {
  try {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}, "Logo URL must use http or https");

export const storeIdParamSchema = z.strictObject({
  id: objectIdSchema,
});

export const storeQuerySchema = z.strictObject({
  status: z.enum(["active", "inactive", "suspended"]).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

export const publicStoreQuerySchema = z.strictObject({
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

export const storeAddressSchema = z.strictObject({
  street: z.string().trim().min(1, "Street is required"),
  city: z.string().trim().min(1, "City is required"),
  district: z.string().trim().min(1, "District is required"),
  postalCode: z.string().trim().optional(),
  country: z.string().trim().min(1, "Country is required"),
});

export const createStoreSchema = z.strictObject({
  name: z.string().trim().min(2).max(100),

  slug: z
    .string()
    .trim()
    .min(2)
    .max(100)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),

  description: z.string().trim().max(1000).optional(),

  email: z
    .string()
    .trim()
    .email()
    .transform((value) => value.toLowerCase()),

  phone: z.string().trim().min(7).max(20),

  address: storeAddressSchema,

  logo: httpUrlSchema.optional(),
  coverImageUrl: httpUrlSchema.optional(),
});

export const updateStoreSchema = z
  .strictObject({
    name: z.string().trim().min(2).max(100).optional(),

    slug: z
      .string()
      .trim()
      .min(2)
      .max(100)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .optional(),

    description: z.string().trim().max(1000).optional(),

    email: z
      .string()
      .trim()
      .email()
      .transform((value) => value.toLowerCase())
      .optional(),

    phone: z.string().trim().min(7).max(20).optional(),

    address: storeAddressSchema.optional(),

    logo: httpUrlSchema.optional(),
    coverImageUrl: httpUrlSchema.optional(),

    status: z.enum(["active", "inactive", "suspended"]).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided",
  });

export type CreateStoreDTO = z.infer<typeof createStoreSchema>;
export type UpdateStoreDTO = z.infer<typeof updateStoreSchema>;
export type StoreQueryDTO = z.infer<typeof storeQuerySchema>;
export type PublicStoreQueryDTO = z.infer<typeof publicStoreQuerySchema>;
