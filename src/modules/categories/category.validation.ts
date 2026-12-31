import { z } from "zod";

import { objectIdSchema } from "../../utils/object-id.js";

export const CATEGORY_STATUSES = ["active", "inactive"] as const;

const CATEGORY_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const normalizeSpaces = (value: string): string =>
  value.trim().replace(/\s+/g, " ");

const categoryNameSchema = z
  .string()
  .transform(normalizeSpaces)
  .pipe(
    z
      .string()
      .min(2, "Category name must be at least 2 characters")
      .max(100, "Category name must be at most 100 characters")
  );

const categorySlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, "Slug must be at least 2 characters")
  .max(100, "Slug must be at most 100 characters")
  .regex(
    CATEGORY_SLUG_REGEX,
    "Slug must contain only lowercase letters, numbers, and single hyphens"
  );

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

export const categoryIdParamSchema = z.strictObject({
  id: objectIdSchema,
});

export const createCategorySchema = z.strictObject({
  name: categoryNameSchema,
  slug: categorySlugSchema,
  description: z
    .string()
    .trim()
    .max(500, "Description must be at most 500 characters")
    .optional(),
  imageUrl: httpUrlSchema.optional(),
  bannerUrl: httpUrlSchema.optional(),
  status: z.enum(CATEGORY_STATUSES).default("active"),
});

export const updateCategorySchema = z
  .strictObject({
    name: categoryNameSchema.optional(),
    slug: categorySlugSchema.optional(),
    description: z
      .string()
      .trim()
      .max(500, "Description must be at most 500 characters")
      .optional(),
    imageUrl: httpUrlSchema.optional(),
    bannerUrl: httpUrlSchema.optional(),
    status: z.enum(CATEGORY_STATUSES).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided",
  });

export const categoryQuerySchema = z.strictObject({
  search: z.string().trim().max(100).optional(),
  status: z.enum(CATEGORY_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

export type CategoryIdParamDTO = z.infer<typeof categoryIdParamSchema>;
export type CreateCategoryDTO = z.infer<typeof createCategorySchema>;
export type UpdateCategoryDTO = z.infer<typeof updateCategorySchema>;
export type CategoryQueryDTO = z.infer<typeof categoryQuerySchema>;
