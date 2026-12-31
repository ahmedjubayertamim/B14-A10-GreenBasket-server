import { z } from "zod";

import { objectIdSchema } from "../../utils/object-id.js";

export const PRODUCT_STATUSES = ["active", "inactive", "archived"] as const;

export const PRODUCT_UNITS = [
  "piece",
  "kg",
  "gram",
  "litre",
  "ml",
  "pack",
  "dozen",
] as const;

const PRODUCT_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PRODUCT_SKU_REGEX = /^[A-Z0-9]+(?:[-_][A-Z0-9]+)*$/;
const CLOUDINARY_PUBLIC_ID_REGEX =
  /^(?!\/)(?!.*\.\.)[a-zA-Z0-9](?:[a-zA-Z0-9/_.-]*[a-zA-Z0-9])?$/;

const normalizeSpaces = (value: string): string =>
  value.trim().replace(/\s+/g, " ");

const httpUrlSchema = z
  .url("Image URL must be a valid URL")
  .max(2048, "Image URL must be at most 2048 characters")
  .refine((value) => {
    try {
      const protocol = new URL(value).protocol;
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  }, "Image URL must use http or https");

const productNameSchema = z
  .string()
  .transform(normalizeSpaces)
  .pipe(
    z
      .string()
      .min(2, "Product name must be at least 2 characters")
      .max(150, "Product name must be at most 150 characters")
  );

const productSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, "Slug must be at least 2 characters")
  .max(120, "Slug must be at most 120 characters")
  .regex(
    PRODUCT_SLUG_REGEX,
    "Slug must contain only lowercase letters, numbers, and single hyphens"
  );

const productSkuSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(3, "SKU must be at least 3 characters")
  .max(64, "SKU must be at most 64 characters")
  .regex(
    PRODUCT_SKU_REGEX,
    "SKU must contain only letters, numbers, hyphens, and underscores"
  );

const DECIMAL_PRICE_REGEX = /^\d+(?:\.\d{1,2})?$/;

const unitPriceSchema = z
  .string()
  .trim()
  .regex(
    DECIMAL_PRICE_REGEX,
    "Unit price must be a non-negative decimal with at most 2 decimal places"
  )
  .transform((value) => Number.parseFloat(value).toFixed(2));

const productTagSchema = z
  .string()
  .transform(normalizeSpaces)
  .transform((value) => value.toLowerCase())
  .pipe(
    z
      .string()
      .min(1, "Tag must not be empty")
      .max(50, "Tag must be at most 50 characters")
  );

export const productImageSchema = z.strictObject({
  url: httpUrlSchema,
  publicId: z
    .string()
    .trim()
    .min(1, "Image publicId is required")
    .max(255, "Image publicId must be at most 255 characters")
    .regex(
      CLOUDINARY_PUBLIC_ID_REGEX,
      "Image publicId contains invalid characters or path segments"
    ),
  alt: z
    .string()
    .transform(normalizeSpaces)
    .pipe(
      z
        .string()
        .min(1, "Image alt text must not be empty")
        .max(200, "Image alt text must be at most 200 characters")
    )
    .optional(),
  width: z
    .number()
    .int("Image width must be an integer")
    .positive("Image width must be positive")
    .max(20000, "Image width must be at most 20000")
    .optional(),
  height: z
    .number()
    .int("Image height must be an integer")
    .positive("Image height must be positive")
    .max(20000, "Image height must be at most 20000")
    .optional(),
});

export const productIdParamSchema = z.strictObject({
  id: objectIdSchema,
});

export const createProductSchema = z.strictObject({
  name: productNameSchema,
  slug: productSlugSchema,
  sku: productSkuSchema,
  description: z
    .string()
    .trim()
    .max(2000, "Description must be at most 2000 characters")
    .optional(),
  brand: z
    .string()
    .transform(normalizeSpaces)
    .pipe(
      z
        .string()
        .min(1, "Brand must not be empty")
        .max(100, "Brand must be at most 100 characters")
    )
    .optional(),
  categoryId: objectIdSchema,
  unit: z.enum(PRODUCT_UNITS),
  unitPrice: unitPriceSchema.optional(),
  images: z
    .array(productImageSchema)
    .max(10, "A product can have at most 10 images")
    .default([]),
  tags: z
    .array(productTagSchema)
    .max(20, "A product can have at most 20 tags")
    .default([]),
  status: z.enum(PRODUCT_STATUSES).default("active"),
});

export const updateProductSchema = z
  .strictObject({
    name: productNameSchema.optional(),
    slug: productSlugSchema.optional(),
    sku: productSkuSchema.optional(),
    description: z
      .string()
      .trim()
      .max(2000, "Description must be at most 2000 characters")
      .optional(),
    brand: z
      .string()
      .transform(normalizeSpaces)
      .pipe(
        z
          .string()
          .min(1, "Brand must not be empty")
          .max(100, "Brand must be at most 100 characters")
      )
      .optional(),
    categoryId: objectIdSchema.optional(),
    unit: z.enum(PRODUCT_UNITS).optional(),
    unitPrice: unitPriceSchema.optional(),
    images: z
      .array(productImageSchema)
      .max(10, "A product can have at most 10 images")
      .optional(),
    tags: z
      .array(productTagSchema)
      .max(20, "A product can have at most 20 tags")
      .optional(),
    status: z.enum(PRODUCT_STATUSES).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided",
  });

export const productQuerySchema = z.strictObject({
  search: z.string().trim().max(100).optional(),
  categoryId: objectIdSchema.optional(),
  unit: z.enum(PRODUCT_UNITS).optional(),
  status: z.enum(PRODUCT_STATUSES).optional(),
  brand: z.string().trim().min(1).max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

export type ProductImageDTO = z.infer<typeof productImageSchema>;
export type ProductIdParamDTO = z.infer<typeof productIdParamSchema>;
export type CreateProductDTO = z.infer<typeof createProductSchema>;
export type UpdateProductDTO = z.infer<typeof updateProductSchema>;
export type ProductQueryDTO = z.infer<typeof productQuerySchema>;
