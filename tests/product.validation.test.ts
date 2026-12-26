import { describe, it, expect } from "vitest";

import {
  PRODUCT_STATUSES,
  PRODUCT_UNITS,
  createProductSchema,
  productIdParamSchema,
  productQuerySchema,
  updateProductSchema,
} from "../src/modules/products/product.validation.js";

const VALID_CATEGORY_ID = "507f1f77bcf86cd799439011";
const VALID_PRODUCT_ID = "507f1f77bcf86cd799439012";

const validProductPayload = {
  name: "  Fresh   Organic   Apples  ",
  slug: "  Fresh-Organic-Apples  ",
  sku: "  gb-app-001  ",
  description: "Crisp red apples sourced locally.",
  brand: "  GreenBasket   Farms ",
  categoryId: VALID_CATEGORY_ID,
  unit: "kg" as const,
  images: [
    {
      url: "https://res.cloudinary.com/greenbasket/image/upload/v1/products/apple.jpg",
      publicId: "greenbasket/products/apple-1",
      alt: "  Fresh red apples  ",
      width: 800,
      height: 600,
    },
  ],
  tags: ["  Organic  ", "  Fresh   Fruit "],
};

describe("Product validation schemas", () => {
  describe("createProductSchema", () => {
    it("should accept valid product data and normalize name, slug, SKU, brand, and tags", () => {
      const result = createProductSchema.parse(validProductPayload);

      expect(result).toEqual({
        name: "Fresh Organic Apples",
        slug: "fresh-organic-apples",
        sku: "GB-APP-001",
        description: "Crisp red apples sourced locally.",
        brand: "GreenBasket Farms",
        categoryId: VALID_CATEGORY_ID,
        unit: "kg",
        images: [
          {
            url: "https://res.cloudinary.com/greenbasket/image/upload/v1/products/apple.jpg",
            publicId: "greenbasket/products/apple-1",
            alt: "Fresh red apples",
            width: 800,
            height: 600,
          },
        ],
        tags: ["organic", "fresh fruit"],
        status: "active",
      });
    });

    it("should apply defaults for images, tags, and status", () => {
      const result = createProductSchema.parse({
        name: "Brown Eggs",
        slug: "brown-eggs",
        sku: "GB_EGG_12",
        categoryId: VALID_CATEGORY_ID,
        unit: "dozen",
      });

      expect(result.images).toEqual([]);
      expect(result.tags).toEqual([]);
      expect(result.status).toBe("active");
    });

    it.each(PRODUCT_UNITS)("should accept supported unit: %s", (unit) => {
      const result = createProductSchema.safeParse({
        name: "Sample Product",
        slug: "sample-product",
        sku: "GB-SAMPLE-1",
        categoryId: VALID_CATEGORY_ID,
        unit,
      });

      expect(result.success).toBe(true);
    });

    it.each(PRODUCT_STATUSES)("should accept supported status: %s", (status) => {
      const result = createProductSchema.safeParse({
        name: "Sample Product",
        slug: "sample-product",
        sku: "GB-SAMPLE-1",
        categoryId: VALID_CATEGORY_ID,
        unit: "piece",
        status,
      });

      expect(result.success).toBe(true);
    });

    it.each([
      "",
      "   ",
      "A",
      "A".repeat(151),
    ])("should reject invalid product name: %j", (name) => {
      const result = createProductSchema.safeParse({
        ...validProductPayload,
        name,
      });

      expect(result.success).toBe(false);
    });

    it.each([
      "",
      "a",
      "a".repeat(121),
      "invalid slug",
      "bad_slug",
      "bad--slug",
      "-leading",
      "trailing-",
      "slug!",
    ])("should reject invalid slug: %j", (slug) => {
      const result = createProductSchema.safeParse({
        ...validProductPayload,
        slug,
      });

      expect(result.success).toBe(false);
    });

    it.each([
      "",
      "AB",
      "A".repeat(65),
      "GB APP 001",
      "GB@APP",
      "-GB001",
      "GB001-",
      "GB--001",
      "GB__001",
    ])("should reject invalid SKU: %j", (sku) => {
      const result = createProductSchema.safeParse({
        ...validProductPayload,
        sku,
      });

      expect(result.success).toBe(false);
    });

    it.each([
      "",
      "123",
      "not-a-valid-object-id!!",
      "507f1f77bcf86cd79943901g",
      "507f1f77bcf86cd799439011a",
    ])("should reject invalid categoryId: %j", (categoryId) => {
      const result = createProductSchema.safeParse({
        ...validProductPayload,
        categoryId,
      });

      expect(result.success).toBe(false);
    });

    it.each([
      "box",
      "gallon",
      "lb",
      "",
    ])("should reject invalid product unit: %j", (unit) => {
      const result = createProductSchema.safeParse({
        ...validProductPayload,
        unit,
      });

      expect(result.success).toBe(false);
    });

    it("should reject invalid image metadata", () => {
      const invalidImagesCases = [
        [{ url: "not-a-url", publicId: "products/a" }],
        [{ url: "ftp://example.com/a.jpg", publicId: "products/a" }],
        [{ url: "javascript:alert(1)", publicId: "products/a" }],
        [{ url: "https://example.com/a.jpg", publicId: "" }],
        [{ url: "https://example.com/a.jpg", publicId: "../secret/file" }],
        [{ url: "https://example.com/a.jpg", publicId: "/leading-slash" }],
        [{ url: "https://example.com/a.jpg", publicId: "trailing-slash/" }],
        [
          {
            url: "https://example.com/a.jpg",
            publicId: "products/a",
            alt: "   ",
          },
        ],
        [
          {
            url: "https://example.com/a.jpg",
            publicId: "products/a",
            width: 0,
          },
        ],
        [
          {
            url: "https://example.com/a.jpg",
            publicId: "products/a",
            width: 100.5,
          },
        ],
        [
          {
            url: "https://example.com/a.jpg",
            publicId: "products/a",
            height: -10,
          },
        ],
        [
          {
            url: "https://example.com/a.jpg",
            publicId: "products/a",
            extra: "not-allowed",
          },
        ],
        Array.from({ length: 11 }, (_, index) => ({
          url: `https://example.com/img-${index}.jpg`,
          publicId: `products/img-${index}`,
        })),
      ];

      for (const images of invalidImagesCases) {
        const result = createProductSchema.safeParse({
          ...validProductPayload,
          images,
        });

        expect(result.success).toBe(false);
      }
    });

    it("should reject unknown properties and internal fields", () => {
      const result = createProductSchema.safeParse({
        ...validProductPayload,
        _id: VALID_PRODUCT_ID,
        price: "10.00",
      });

      expect(result.success).toBe(false);
    });

    it("should reject invalid status values", () => {
      const result = createProductSchema.safeParse({
        ...validProductPayload,
        status: "deleted",
      });

      expect(result.success).toBe(false);
    });
  });

  describe("updateProductSchema", () => {
    it("should accept a valid partial update", () => {
      const result = updateProductSchema.parse({
        name: "  Updated   Apples ",
        status: "inactive",
      });

      expect(result).toEqual({
        name: "Updated Apples",
        status: "inactive",
      });
    });

    it("should reject an empty update object", () => {
      const result = updateProductSchema.safeParse({});

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.message).toBe(
          "At least one field must be provided"
        );
      }
    });

    it("should reject unknown or privileged fields on update", () => {
      const result = updateProductSchema.safeParse({
        name: "Valid Name",
        _id: VALID_PRODUCT_ID,
        createdAt: new Date().toISOString(),
      });

      expect(result.success).toBe(false);
    });
  });

  describe("productIdParamSchema", () => {
    it("should accept a valid 24-hex product ID", () => {
      const result = productIdParamSchema.parse({ id: VALID_PRODUCT_ID });
      expect(result.id).toBe(VALID_PRODUCT_ID);
    });

    it("should reject invalid product IDs and unknown params", () => {
      expect(productIdParamSchema.safeParse({ id: "invalid" }).success).toBe(
        false
      );
      expect(
        productIdParamSchema.safeParse({ id: VALID_PRODUCT_ID, extra: "1" })
          .success
      ).toBe(false);
    });
  });

  describe("productQuerySchema", () => {
    it("should apply default pagination and validate filters", () => {
      const result = productQuerySchema.parse({
        search: "  apple  ",
        categoryId: VALID_CATEGORY_ID,
        unit: "kg",
        status: "active",
        brand: "GreenBasket",
      });

      expect(result).toEqual({
        search: "apple",
        categoryId: VALID_CATEGORY_ID,
        unit: "kg",
        status: "active",
        brand: "GreenBasket",
        page: 1,
        limit: 10,
      });
    });

    it("should reject invalid query parameters and unknown keys", () => {
      expect(productQuerySchema.safeParse({ page: "0" }).success).toBe(false);
      expect(productQuerySchema.safeParse({ limit: "101" }).success).toBe(
        false
      );
      expect(
        productQuerySchema.safeParse({ categoryId: "bad-id" }).success
      ).toBe(false);
      expect(productQuerySchema.safeParse({ unit: "crate" }).success).toBe(
        false
      );
      expect(productQuerySchema.safeParse({ status: "draft" }).success).toBe(
        false
      );
      expect(productQuerySchema.safeParse({ sort: "price" }).success).toBe(
        false
      );
    });
  });
});
