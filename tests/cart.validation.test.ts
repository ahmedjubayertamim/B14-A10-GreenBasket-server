import { describe, it, expect } from "vitest";

import {
  addCartItemSchema,
  cartItemParamsSchema,
  updateCartItemSchema,
} from "../src/modules/cart/cart.validation.js";

const STORE_ID = "507f1f77bcf86cd799439011";
const PRODUCT_ID = "507f1f77bcf86cd799439012";

describe("Cart Zod validation", () => {
  it("accepts valid addCartItem payload", () => {
    const parsed = addCartItemSchema.parse({
      storeId: STORE_ID,
      productId: PRODUCT_ID,
      quantity: 3,
    });

    expect(parsed).toEqual({
      storeId: STORE_ID,
      productId: PRODUCT_ID,
      quantity: 3,
    });
  });

  it("rejects client-supplied price, total, or customerId fields (strict)", () => {
    expect(() =>
      addCartItemSchema.parse({
        storeId: STORE_ID,
        productId: PRODUCT_ID,
        quantity: 1,
        unitPrice: "0.01",
      })
    ).toThrow();

    expect(() =>
      addCartItemSchema.parse({
        storeId: STORE_ID,
        productId: PRODUCT_ID,
        quantity: 1,
        customerId: STORE_ID,
      })
    ).toThrow();

    expect(() =>
      updateCartItemSchema.parse({
        quantity: 2,
        total: "0.00",
      })
    ).toThrow();
  });

  it("rejects invalid quantities and non-ObjectId params", () => {
    expect(() =>
      addCartItemSchema.parse({
        storeId: STORE_ID,
        productId: PRODUCT_ID,
        quantity: 0,
      })
    ).toThrow();

    expect(() =>
      addCartItemSchema.parse({
        storeId: STORE_ID,
        productId: PRODUCT_ID,
        quantity: 1.5,
      })
    ).toThrow();

    expect(() =>
      updateCartItemSchema.parse({
        quantity: 1001,
      })
    ).toThrow();

    expect(() =>
      cartItemParamsSchema.parse({
        storeId: "bad",
        productId: PRODUCT_ID,
      })
    ).toThrow();
  });
});
