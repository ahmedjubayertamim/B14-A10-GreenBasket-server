import { describe, it, expect } from "vitest";
import { Decimal128 } from "mongodb";

import {
  CUSTOMER_CATALOGUE_SORTS,
  PRODUCT_AVAILABILITIES,
  createStoreProductSchema,
  customerCatalogueQuerySchema,
  storeProductParamSchema,
  storeProductQuerySchema,
  updateStoreProductSchema,
} from "../src/modules/products/store-product.validation.js";

const VALID_STORE_ID = "507f1f77bcf86cd799439011";
const VALID_PRODUCT_ID = "507f1f77bcf86cd799439012";
const OTHER_STORE_ID = "507f1f77bcf86cd799439013";

const validCreatePayload = {
  storeId: VALID_STORE_ID,
  productId: VALID_PRODUCT_ID,
  sellingPrice: "120.50",
  costPrice: "95.25",
  stockQuantity: "42.500",
  lowStockThreshold: "5.250",
};

describe("StoreProduct validation schemas", () => {
  describe("createStoreProductSchema", () => {
    it("should accept valid Decimal128-compatible string inputs and apply defaults", () => {
      const result = createStoreProductSchema.parse(validCreatePayload);

      expect(result).toEqual({
        storeId: VALID_STORE_ID,
        productId: VALID_PRODUCT_ID,
        sellingPrice: "120.50",
        costPrice: "95.25",
        stockQuantity: "42.500",
        lowStockThreshold: "5.250",
        availability: "available",
        isFeatured: false,
      });

      expect(Decimal128.fromString(result.sellingPrice).toString()).toBe(
        "120.50"
      );
      expect(Decimal128.fromString(result.costPrice!).toString()).toBe("95.25");
      expect(Decimal128.fromString(result.stockQuantity).toString()).toBe(
        "42.500"
      );
      expect(Decimal128.fromString(result.lowStockThreshold).toString()).toBe(
        "5.250"
      );
    });

    it("should allow zero values, integer strings, and normalize leading zeros", () => {
      const result = createStoreProductSchema.parse({
        storeId: VALID_STORE_ID,
        productId: VALID_PRODUCT_ID,
        sellingPrice: "00010",
        costPrice: "0.00",
        stockQuantity: "0",
        lowStockThreshold: "000.125",
      });

      expect(result.sellingPrice).toBe("10");
      expect(result.costPrice).toBe("0.00");
      expect(result.stockQuantity).toBe("0");
      expect(result.lowStockThreshold).toBe("0.125");
    });

    it.each(PRODUCT_AVAILABILITIES)(
      "should accept supported availability: %s",
      (availability) => {
        const result = createStoreProductSchema.safeParse({
          ...validCreatePayload,
          availability,
        });

        expect(result.success).toBe(true);
      }
    );

    it.each(["-1", "-0.01", "-100.50"])(
      "should reject negative prices: %j",
      (badPrice) => {
        expect(
          createStoreProductSchema.safeParse({
            ...validCreatePayload,
            sellingPrice: badPrice,
          }).success
        ).toBe(false);

        expect(
          createStoreProductSchema.safeParse({
            ...validCreatePayload,
            costPrice: badPrice,
          }).success
        ).toBe(false);
      }
    );

    it.each(["-1", "-0.001", "-50"])(
      "should reject negative stock and threshold quantities: %j",
      (badQty) => {
        expect(
          createStoreProductSchema.safeParse({
            ...validCreatePayload,
            stockQuantity: badQty,
          }).success
        ).toBe(false);

        expect(
          createStoreProductSchema.safeParse({
            ...validCreatePayload,
            lowStockThreshold: badQty,
          }).success
        ).toBe(false);
      }
    );

    it("should reject excessive decimal precision", () => {
      expect(
        createStoreProductSchema.safeParse({
          ...validCreatePayload,
          sellingPrice: "10.123",
        }).success
      ).toBe(false);

      expect(
        createStoreProductSchema.safeParse({
          ...validCreatePayload,
          costPrice: "10.000",
        }).success
      ).toBe(false);

      expect(
        createStoreProductSchema.safeParse({
          ...validCreatePayload,
          stockQuantity: "1.1234",
        }).success
      ).toBe(false);

      expect(
        createStoreProductSchema.safeParse({
          ...validCreatePayload,
          lowStockThreshold: "0.0001",
        }).success
      ).toBe(false);
    });

    it("should reject JavaScript numbers, scientific notation, and malformed decimals", () => {
      const invalidValues: unknown[] = [
        19.99,
        0,
        "",
        "   ",
        "1e2",
        "1E-2",
        "+10.00",
        "10.",
        ".50",
        "abc",
        "NaN",
        "Infinity",
        "1000000000000",
      ];

      for (const value of invalidValues) {
        expect(
          createStoreProductSchema.safeParse({
            ...validCreatePayload,
            sellingPrice: value,
          }).success
        ).toBe(false);
      }
    });

    it("should reject invalid storeId and productId", () => {
      expect(
        createStoreProductSchema.safeParse({
          ...validCreatePayload,
          storeId: "invalid-store-id",
        }).success
      ).toBe(false);

      expect(
        createStoreProductSchema.safeParse({
          ...validCreatePayload,
          productId: "12345",
        }).success
      ).toBe(false);
    });

    it("should reject unknown or privileged fields", () => {
      const result = createStoreProductSchema.safeParse({
        ...validCreatePayload,
        _id: "507f1f77bcf86cd799439099",
        createdAt: new Date().toISOString(),
      });

      expect(result.success).toBe(false);
    });
  });

  describe("updateStoreProductSchema", () => {
    it("should accept valid partial updates", () => {
      const result = updateStoreProductSchema.parse({
        sellingPrice: "135.00",
        stockQuantity: "10.5",
        availability: "out_of_stock",
        isFeatured: true,
      });

      expect(result).toEqual({
        sellingPrice: "135.00",
        stockQuantity: "10.5",
        availability: "out_of_stock",
        isFeatured: true,
      });
    });

    it("should reject empty updates", () => {
      const result = updateStoreProductSchema.safeParse({});

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.message).toBe(
          "At least one field must be provided"
        );
      }
    });

    it("should reject attempts to modify storeId, productId, or internal fields", () => {
      expect(
        updateStoreProductSchema.safeParse({
          storeId: OTHER_STORE_ID,
          sellingPrice: "100.00",
        }).success
      ).toBe(false);

      expect(
        updateStoreProductSchema.safeParse({
          productId: VALID_PRODUCT_ID,
          sellingPrice: "100.00",
        }).success
      ).toBe(false);

      expect(
        updateStoreProductSchema.safeParse({
          _id: "507f1f77bcf86cd799439099",
          sellingPrice: "100.00",
        }).success
      ).toBe(false);
    });
  });

  describe("storeProductParamSchema", () => {
    it("should accept valid storeId and productId", () => {
      const result = storeProductParamSchema.parse({
        storeId: VALID_STORE_ID,
        productId: VALID_PRODUCT_ID,
      });

      expect(result).toEqual({
        storeId: VALID_STORE_ID,
        productId: VALID_PRODUCT_ID,
      });
    });

    it("should reject invalid IDs and unknown params", () => {
      expect(
        storeProductParamSchema.safeParse({
          storeId: "bad-store",
          productId: VALID_PRODUCT_ID,
        }).success
      ).toBe(false);

      expect(
        storeProductParamSchema.safeParse({
          storeId: VALID_STORE_ID,
          productId: "bad-product",
        }).success
      ).toBe(false);

      expect(
        storeProductParamSchema.safeParse({
          storeId: VALID_STORE_ID,
          productId: VALID_PRODUCT_ID,
          extra: "x",
        }).success
      ).toBe(false);
    });
  });

  describe("storeProductQuerySchema", () => {
    it("should validate query filters and apply default pagination", () => {
      const result = storeProductQuerySchema.parse({
        storeId: VALID_STORE_ID,
        productId: VALID_PRODUCT_ID,
        availability: "available",
        isFeatured: "false",
        minPrice: "10.00",
        maxPrice: "50.50",
      });

      expect(result).toEqual({
        storeId: VALID_STORE_ID,
        productId: VALID_PRODUCT_ID,
        availability: "available",
        isFeatured: false,
        minPrice: "10.00",
        maxPrice: "50.50",
        page: 1,
        limit: 10,
      });
    });

    it("should accept equal decimal minPrice and maxPrice regardless of trailing zeros", () => {
      const result = storeProductQuerySchema.safeParse({
        minPrice: "10.00",
        maxPrice: "10",
      });

      expect(result.success).toBe(true);
    });

    it("should reject invalid price ranges, decimals, IDs, booleans, and unknown query keys", () => {
      expect(
        storeProductQuerySchema.safeParse({
          minPrice: "50.01",
          maxPrice: "50.00",
        }).success
      ).toBe(false);

      expect(
        storeProductQuerySchema.safeParse({
          minPrice: "-5.00",
        }).success
      ).toBe(false);

      expect(
        storeProductQuerySchema.safeParse({
          maxPrice: "10.999",
        }).success
      ).toBe(false);

      expect(
        storeProductQuerySchema.safeParse({
          isFeatured: "yes",
        }).success
      ).toBe(false);

      expect(
        storeProductQuerySchema.safeParse({
          availability: "discontinued",
        }).success
      ).toBe(false);

      expect(
        storeProductQuerySchema.safeParse({
          storeId: "invalid",
        }).success
      ).toBe(false);

      expect(
        storeProductQuerySchema.safeParse({
          page: "0",
        }).success
      ).toBe(false);

      expect(
        storeProductQuerySchema.safeParse({
          limit: "200",
        }).success
      ).toBe(false);

      expect(
        storeProductQuerySchema.safeParse({
          unknownFilter: "1",
        }).success
      ).toBe(false);
    });
  });

  describe("customerCatalogueQuerySchema", () => {
    it("should accept search, categoryId, supported sorts, and price filters", () => {
      const CATEGORY_ID = "507f1f77bcf86cd799439014";
      for (const sort of CUSTOMER_CATALOGUE_SORTS) {
        const result = customerCatalogueQuerySchema.parse({
          storeId: VALID_STORE_ID,
          productId: VALID_PRODUCT_ID,
          categoryId: CATEGORY_ID,
          search: "  apple  ",
          sort,
          isFeatured: "true",
          minPrice: "10.00",
          maxPrice: "50.00",
          page: "2",
          limit: "20",
        });

        expect(result).toEqual({
          storeId: VALID_STORE_ID,
          productId: VALID_PRODUCT_ID,
          categoryId: CATEGORY_ID,
          search: "apple",
          sort,
          isFeatured: true,
          minPrice: "10.00",
          maxPrice: "50.00",
          page: 2,
          limit: 20,
        });
      }
    });

    it("should reject invalid sort, invalid categoryId, inverted price range, and unknown keys", () => {
      expect(
        customerCatalogueQuerySchema.safeParse({ sort: "popular" }).success
      ).toBe(false);
      expect(
        customerCatalogueQuerySchema.safeParse({ categoryId: "bad-id" }).success
      ).toBe(false);
      expect(
        customerCatalogueQuerySchema.safeParse({
          minPrice: "30.00",
          maxPrice: "20.00",
        }).success
      ).toBe(false);
      expect(
        customerCatalogueQuerySchema.safeParse({
          availability: "out_of_stock",
        }).success
      ).toBe(false);
      expect(
        customerCatalogueQuerySchema.safeParse({
          unknown: "1",
        }).success
      ).toBe(false);
    });
  });
});
