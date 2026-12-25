
import { z } from "zod";

export const storeAddressSchema = z.object({
  street: z.string().trim().min(1, "Street is required"),
  city: z.string().trim().min(1, "City is required"),
  district: z.string().trim().min(1, "District is required"),
  postalCode: z.string().trim().optional(),
  country: z.string().trim().min(1, "Country is required"),
});

export const createStoreSchema = z.object({
  name: z.string().trim().min(2).max(100),

  slug: z
    .string()
    .trim()
    .min(2)
    .max(100)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),

  description: z.string().trim().max(1000).optional(),

  email: z.string().trim().email(),

  phone: z.string().trim().min(7).max(20),

  address: storeAddressSchema,

  logo: z.string().url().optional(),
});

export const updateStoreSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),

    slug: z
      .string()
      .trim()
      .min(2)
      .max(100)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .optional(),

    description: z.string().trim().max(1000).optional(),

    email: z.string().trim().email().optional(),

    phone: z.string().trim().min(7).max(20).optional(),

    address: storeAddressSchema.optional(),

    logo: z.string().url().optional(),

    status: z.enum(["active", "inactive", "suspended"]).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided",
  });

export type CreateStoreDTO = z.infer<typeof createStoreSchema>;

export type UpdateStoreDTO = z.infer<typeof updateStoreSchema>;
