import { z } from "zod";

import { objectIdSchema } from "../../utils/object-id.js";

export const PRODUCT_AVAILABILITIES = [
  "available",
  "out_of_stock",
  "unavailable",
] as const;

export const CUSTOMER_CATALOGUE_SORTS = [
  "newest",
  "price_asc",
  "price_desc",
  "name_asc",
] as const;

const DECIMAL_PATTERN = /^\d+(?:\.\d+)?$/;
const MAX_INTEGER_DIGITS = 12;
const PRICE_MAX_SCALE = 2;
const QUANTITY_MAX_SCALE = 3;

const normalizeDecimalLeadingZeros = (value: string): string => {
  const [rawInt = "0", fracPart] = value.split(".");
  const normalizedInt = rawInt.replace(/^0+(?=\d)/, "");
  return fracPart !== undefined ? `${normalizedInt}.${fracPart}` : normalizedInt;
};

const toScaledBigInt = (value: string, scale: number): bigint => {
  const [intPart = "0", fracPart = ""] = value.split(".");
  return BigInt(`${intPart}${fracPart.padEnd(scale, "0")}`);
};

const createNonNegativeDecimalStringSchema = (
  fieldLabel: string,
  maxScale: number
) =>
  z
    .string({ error: `${fieldLabel} must be a decimal string` })
    .trim()
    .refine(
      (value) => DECIMAL_PATTERN.test(value),
      `${fieldLabel} must be a non-negative decimal string`
    )
    .refine((value) => {
      const [intPart = ""] = value.split(".");
      const normalizedInt = intPart.replace(/^0+(?=\d)/, "");
      return normalizedInt.length <= MAX_INTEGER_DIGITS;
    }, `${fieldLabel} exceeds maximum allowed integer digits (${MAX_INTEGER_DIGITS})`)
    .refine((value) => {
      const [, fracPart] = value.split(".");
      return fracPart === undefined || fracPart.length <= maxScale;
    }, `${fieldLabel} must have at most ${maxScale} decimal places`)
    .transform(normalizeDecimalLeadingZeros);

const priceDecimalSchema = (fieldLabel: string) =>
  createNonNegativeDecimalStringSchema(fieldLabel, PRICE_MAX_SCALE);

const quantityDecimalSchema = (fieldLabel: string) =>
  createNonNegativeDecimalStringSchema(fieldLabel, QUANTITY_MAX_SCALE);

const queryBooleanSchema = z
  .enum(["true", "false"])
  .transform((value) => value === "true");

export const storeProductParamSchema = z.strictObject({
  storeId: objectIdSchema,
  productId: objectIdSchema,
});

export const createStoreProductSchema = z.strictObject({
  storeId: objectIdSchema,
  productId: objectIdSchema,
  sellingPrice: priceDecimalSchema("sellingPrice"),
  costPrice: priceDecimalSchema("costPrice").optional(),
  stockQuantity: quantityDecimalSchema("stockQuantity"),
  lowStockThreshold: quantityDecimalSchema("lowStockThreshold").default("0"),
  availability: z.enum(PRODUCT_AVAILABILITIES).default("available"),
  isFeatured: z.boolean().default(false),
});

export const assignProductToAllStoresSchema = z.strictObject({
  productId: objectIdSchema,
  sellingPrice: priceDecimalSchema("sellingPrice"),
  costPrice: priceDecimalSchema("costPrice").optional(),
  stockQuantity: quantityDecimalSchema("stockQuantity"),
  lowStockThreshold: quantityDecimalSchema("lowStockThreshold").default("0"),
  availability: z.enum(PRODUCT_AVAILABILITIES).default("available"),
  isFeatured: z.boolean().default(false),
});

export const updateStoreProductSchema = z
  .strictObject({
    sellingPrice: priceDecimalSchema("sellingPrice").optional(),
    costPrice: priceDecimalSchema("costPrice").optional(),
    stockQuantity: quantityDecimalSchema("stockQuantity").optional(),
    lowStockThreshold: quantityDecimalSchema("lowStockThreshold").optional(),
    availability: z.enum(PRODUCT_AVAILABILITIES).optional(),
    isFeatured: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided",
  });

export const storeProductQuerySchema = z
  .strictObject({
    storeId: objectIdSchema.optional(),
    productId: objectIdSchema.optional(),
    availability: z.enum(PRODUCT_AVAILABILITIES).optional(),
    isFeatured: queryBooleanSchema.optional(),
    minPrice: priceDecimalSchema("minPrice").optional(),
    maxPrice: priceDecimalSchema("maxPrice").optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10),
  })
  .refine(
    (data) => {
      if (data.minPrice === undefined || data.maxPrice === undefined) {
        return true;
      }

      return (
        toScaledBigInt(data.minPrice, PRICE_MAX_SCALE) <=
        toScaledBigInt(data.maxPrice, PRICE_MAX_SCALE)
      );
    },
    {
      message: "minPrice must be less than or equal to maxPrice",
      path: ["minPrice"],
    }
  );

export const customerCatalogueQuerySchema = z
  .strictObject({
    storeId: objectIdSchema.optional(),
    productId: objectIdSchema.optional(),
    categoryId: objectIdSchema.optional(),
    search: z.string().trim().max(100).optional(),
    sort: z.enum(CUSTOMER_CATALOGUE_SORTS).optional(),
    isFeatured: queryBooleanSchema.optional(),
    minPrice: priceDecimalSchema("minPrice").optional(),
    maxPrice: priceDecimalSchema("maxPrice").optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10),
  })
  .refine(
    (data) => {
      if (data.minPrice === undefined || data.maxPrice === undefined) {
        return true;
      }

      return (
        toScaledBigInt(data.minPrice, PRICE_MAX_SCALE) <=
        toScaledBigInt(data.maxPrice, PRICE_MAX_SCALE)
      );
    },
    {
      message: "minPrice must be less than or equal to maxPrice",
      path: ["minPrice"],
    }
  );

export type StoreProductParamDTO = z.infer<typeof storeProductParamSchema>;
export type CreateStoreProductDTO = z.infer<typeof createStoreProductSchema>;
export type AssignProductToAllStoresDTO = z.infer<
  typeof assignProductToAllStoresSchema
>;
export type UpdateStoreProductDTO = z.infer<typeof updateStoreProductSchema>;
export type StoreProductQueryDTO = z.infer<typeof storeProductQuerySchema>;
export type CustomerCatalogueQueryDTO = z.infer<
  typeof customerCatalogueQuerySchema
>;
