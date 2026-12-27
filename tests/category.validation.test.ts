import { describe, it, expect } from "vitest";

import {
  CATEGORY_STATUSES,
  categoryIdParamSchema,
  categoryQuerySchema,
  createCategorySchema,
  updateCategorySchema,
} from "../src/modules/categories/category.validation.js";

const VALID_CATEGORY_ID = "507f1f77bcf86cd799439011";

const validCategoryPayload = {
  name: "  Fresh   Produce  ",
  slug: "  Fresh-Produce  ",
  description: "  Fruits and vegetables  ",
};

describe("Category validation schemas", () => {
  describe("createCategorySchema", () => {
    it("accepts valid data and normalizes name/slug/description with defaults", () => {
      expect(createCategorySchema.parse(validCategoryPayload)).toEqual({
        name: "Fresh Produce",
        slug: "fresh-produce",
        description: "Fruits and vegetables",
        status: "active",
      });
    });

    it("accepts minimal payload and explicit status", () => {
      expect(
        createCategorySchema.parse({ name: "Dairy", slug: "Dairy", status: "inactive" })
      ).toEqual({
        name: "Dairy",
        slug: "dairy",
        status: "inactive",
      });
    });

    it.each(CATEGORY_STATUSES)("accepts status: %s", (status) => {
      expect(
        createCategorySchema.safeParse({ name: "Bakery", slug: "bakery", status }).success
      ).toBe(true);
    });

    it.each(["", "   ", "A", "A".repeat(101)])(
      "rejects invalid name: %j",
      (name) => {
        expect(
          createCategorySchema.safeParse({ ...validCategoryPayload, name }).success
        ).toBe(false);
      }
    );

    it.each([
      "",
      "a",
      "a".repeat(101),
      "invalid slug",
      "bad_slug",
      "bad--slug",
      "-leading",
      "trailing-",
      "slug!",
    ])("rejects invalid slug: %j", (slug) => {
      expect(
        createCategorySchema.safeParse({ ...validCategoryPayload, slug }).success
      ).toBe(false);
    });

    it("rejects long description, invalid status, and unknown/internal fields", () => {
      expect(
        createCategorySchema.safeParse({
          ...validCategoryPayload,
          description: "x".repeat(501),
        }).success
      ).toBe(false);
      expect(
        createCategorySchema.safeParse({
          ...validCategoryPayload,
          status: "archived",
        }).success
      ).toBe(false);
      expect(
        createCategorySchema.safeParse({
          ...validCategoryPayload,
          _id: VALID_CATEGORY_ID,
        }).success
      ).toBe(false);
      expect(
        createCategorySchema.safeParse({
          ...validCategoryPayload,
          parentId: VALID_CATEGORY_ID,
        }).success
      ).toBe(false);
    });
  });

  describe("updateCategorySchema", () => {
    it("accepts partial normalized updates", () => {
      expect(
        updateCategorySchema.parse({
          name: "  Organic   Produce ",
          status: "inactive",
        })
      ).toEqual({
        name: "Organic Produce",
        status: "inactive",
      });
    });

    it("rejects empty update, unknown fields, and invalid status", () => {
      expect(updateCategorySchema.safeParse({}).success).toBe(false);
      expect(
        updateCategorySchema.safeParse({ name: "Valid", createdAt: new Date() })
          .success
      ).toBe(false);
      expect(updateCategorySchema.safeParse({ status: "deleted" }).success).toBe(
        false
      );
    });
  });

  describe("categoryIdParamSchema", () => {
    it("accepts valid 24-hex id and rejects invalid or unknown keys", () => {
      expect(categoryIdParamSchema.parse({ id: VALID_CATEGORY_ID }).id).toBe(
        VALID_CATEGORY_ID
      );
      expect(categoryIdParamSchema.safeParse({ id: "bad-id" }).success).toBe(
        false
      );
      expect(
        categoryIdParamSchema.safeParse({
          id: VALID_CATEGORY_ID,
          extra: "1",
        }).success
      ).toBe(false);
    });
  });

  describe("categoryQuerySchema", () => {
    it("defaults pagination and validates filters", () => {
      expect(
        categoryQuerySchema.parse({
          search: "  fruit  ",
          status: "active",
        })
      ).toEqual({
        search: "fruit",
        status: "active",
        page: 1,
        limit: 10,
      });
    });

    it("rejects invalid pagination, status, and extra keys", () => {
      expect(categoryQuerySchema.safeParse({ page: "0" }).success).toBe(false);
      expect(categoryQuerySchema.safeParse({ limit: "101" }).success).toBe(
        false
      );
      expect(categoryQuerySchema.safeParse({ status: "draft" }).success).toBe(
        false
      );
      expect(categoryQuerySchema.safeParse({ sort: "name" }).success).toBe(
        false
      );
    });
  });
});
