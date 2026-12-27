import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { CartService } from "../src/modules/cart/cart.service.js";
import type { CartRecord } from "../src/modules/cart/cart.types.js";

const CUSTOMER_ID = "507f1f77bcf86cd799439010";
const STORE_1 = "507f1f77bcf86cd799439011";
const STORE_2 = "507f1f77bcf86cd799439012";
const PRODUCT_1 = "507f1f77bcf86cd799439013";
const PRODUCT_2 = "507f1f77bcf86cd799439014";
const CATEGORY_1 = "507f1f77bcf86cd799439015";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const customerActor = { id: CUSTOMER_ID, role: "customer" };
const adminActor = { id: CUSTOMER_ID, role: "admin" };

describe("CartService", () => {
  let cartRepo: {
    findByCustomerId: ReturnType<typeof vi.fn>;
    upsertOrIncrementItem: ReturnType<typeof vi.fn>;
    updateItemQuantity: ReturnType<typeof vi.fn>;
    removeItem: ReturnType<typeof vi.fn>;
    clearCart: ReturnType<typeof vi.fn>;
    syncItemPrice: ReturnType<typeof vi.fn>;
  };
  let storeProductRepo: { findByStoreAndProduct: ReturnType<typeof vi.fn> };
  let storeRepo: { findById: ReturnType<typeof vi.fn> };
  let productRepo: { findById: ReturnType<typeof vi.fn> };
  let categoryRepo: { findById: ReturnType<typeof vi.fn> };
  let customerLookup: { findCustomerStatusById: ReturnType<typeof vi.fn> };
  let service: CartService;

  beforeEach(() => {
    const emptyCart: CartRecord = {
      _id: CUSTOMER_ID,
      customerId: CUSTOMER_ID,
      items: [],
      createdAt: NOW,
      updatedAt: NOW,
    };

    cartRepo = {
      findByCustomerId: vi.fn().mockResolvedValue(emptyCart),
      upsertOrIncrementItem: vi.fn().mockResolvedValue({
        ...emptyCart,
        items: [
          {
            storeId: STORE_1,
            productId: PRODUCT_1,
            quantity: 2,
            unitPrice: "19.99",
            addedAt: NOW,
            updatedAt: NOW,
          },
        ],
      }),
      updateItemQuantity: vi.fn().mockResolvedValue({
        ...emptyCart,
        items: [
          {
            storeId: STORE_1,
            productId: PRODUCT_1,
            quantity: 3,
            unitPrice: "19.99",
            addedAt: NOW,
            updatedAt: NOW,
          },
        ],
      }),
      removeItem: vi.fn().mockResolvedValue(emptyCart),
      clearCart: vi.fn().mockResolvedValue(emptyCart),
      syncItemPrice: vi.fn().mockResolvedValue(emptyCart),
    };

    storeProductRepo = {
      findByStoreAndProduct: vi.fn().mockResolvedValue({
        _id: "507f1f77bcf86cd799439020",
        storeId: STORE_1,
        productId: PRODUCT_1,
        sellingPrice: "19.99",
        stockQuantity: "10.000",
        lowStockThreshold: "2.000",
        availability: "available",
        isFeatured: false,
      }),
    };

    storeRepo = {
      findById: vi.fn().mockResolvedValue({ _id: STORE_1, status: "active" }),
    };

    productRepo = {
      findById: vi.fn().mockResolvedValue({
        _id: PRODUCT_1,
        categoryId: CATEGORY_1,
        status: "active",
      }),
    };

    categoryRepo = {
      findById: vi.fn().mockResolvedValue({ _id: CATEGORY_1, status: "active" }),
    };

    customerLookup = {
      findCustomerStatusById: vi.fn().mockResolvedValue({
        _id: CUSTOMER_ID,
        role: "customer",
        banned: false,
      }),
    };

    service = new CartService(
      cartRepo as never,
      storeProductRepo as never,
      storeRepo as never,
      productRepo as never,
      categoryRepo as never,
      customerLookup
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("rejects non-customer actors and banned customers", async () => {
    await expect(service.getCart(adminActor)).rejects.toMatchObject({
      statusCode: 403,
    });

    customerLookup.findCustomerStatusById.mockResolvedValueOnce({
      _id: CUSTOMER_ID,
      role: "customer",
      banned: true,
    });
    await expect(service.getCart(customerActor)).rejects.toMatchObject({
      statusCode: 403,
      message: "Customer account is suspended",
    });
  });

  it("adds item using server store sellingPrice and computes exact BigInt totals across multiple stores", async () => {
    cartRepo.upsertOrIncrementItem.mockResolvedValueOnce({
      _id: CUSTOMER_ID,
      customerId: CUSTOMER_ID,
      items: [
        {
          storeId: STORE_1,
          productId: PRODUCT_1,
          quantity: 3,
          unitPrice: "19.99",
          addedAt: NOW,
          updatedAt: NOW,
        },
        {
          storeId: STORE_2,
          productId: PRODUCT_2,
          quantity: 2,
          unitPrice: "0.15",
          addedAt: NOW,
          updatedAt: NOW,
        },
      ],
      createdAt: NOW,
      updatedAt: NOW,
    });

    const view = await service.addItem(customerActor, {
      storeId: STORE_1,
      productId: PRODUCT_1,
      quantity: 3,
    });

    expect(cartRepo.upsertOrIncrementItem).toHaveBeenCalledWith(CUSTOMER_ID, {
      storeId: STORE_1,
      productId: PRODUCT_1,
      quantity: 3,
      unitPrice: "19.99",
      maxAllowedExistingQuantity: 7,
    });
    expect(view.storeGroups).toHaveLength(2);
    expect(view.storeGroups[0].subtotal).toBe("59.97");
    expect(view.storeGroups[1].subtotal).toBe("0.30");
    expect(view.subtotal).toBe("60.27");
    expect(view.totalQuantity).toBe(5);
  });

  it("rejects unavailable items, inactive stores/categories/products, and insufficient stock", async () => {
    storeRepo.findById.mockResolvedValueOnce({ _id: STORE_1, status: "inactive" });
    await expect(
      service.addItem(customerActor, { storeId: STORE_1, productId: PRODUCT_1, quantity: 1 })
    ).rejects.toMatchObject({ statusCode: 404 });

    categoryRepo.findById.mockResolvedValueOnce({ _id: CATEGORY_1, status: "inactive" });
    await expect(
      service.addItem(customerActor, { storeId: STORE_1, productId: PRODUCT_1, quantity: 1 })
    ).rejects.toMatchObject({ statusCode: 404 });

    storeProductRepo.findByStoreAndProduct.mockResolvedValueOnce({
      sellingPrice: "19.99",
      stockQuantity: "10.000",
      availability: "out_of_stock",
    });
    await expect(
      service.addItem(customerActor, { storeId: STORE_1, productId: PRODUCT_1, quantity: 1 })
    ).rejects.toMatchObject({ statusCode: 409 });

    await expect(
      service.addItem(customerActor, { storeId: STORE_1, productId: PRODUCT_1, quantity: 11 })
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("updates quantity, removes item, and clears cart", async () => {
    const updated = await service.updateItemQuantity(customerActor, STORE_1, PRODUCT_1, {
      quantity: 3,
    });
    expect(updated.subtotal).toBe("59.97");

    cartRepo.updateItemQuantity.mockResolvedValueOnce(null);
    await expect(
      service.updateItemQuantity(customerActor, STORE_1, PRODUCT_1, { quantity: 2 })
    ).rejects.toMatchObject({ statusCode: 404 });

    const removed = await service.removeItem(customerActor, STORE_1, PRODUCT_1);
    expect(removed.itemCount).toBe(0);

    const cleared = await service.clearCart(customerActor);
    expect(cleared.itemCount).toBe(0);
  });

  it("validateCart detects price changes, syncs latest store price, and flags stock/availability issues", async () => {
    const updatedCart: CartRecord = {
      _id: CUSTOMER_ID,
      customerId: CUSTOMER_ID,
      items: [
        {
          storeId: STORE_1,
          productId: PRODUCT_1,
          quantity: 5,
          unitPrice: "22.50",
          addedAt: NOW,
          updatedAt: NOW,
        },
      ],
      createdAt: NOW,
      updatedAt: NOW,
    };

    cartRepo.findByCustomerId
      .mockResolvedValueOnce({
        ...updatedCart,
        items: [{ ...updatedCart.items[0], unitPrice: "19.99" }],
      })
      .mockResolvedValueOnce(updatedCart);

    storeProductRepo.findByStoreAndProduct.mockResolvedValueOnce({
      sellingPrice: "22.50",
      stockQuantity: "3.000",
      availability: "available",
    });

    const result = await service.validateCart(customerActor);

    expect(result.valid).toBe(false);
    expect(cartRepo.syncItemPrice).toHaveBeenCalledWith(
      CUSTOMER_ID,
      STORE_1,
      PRODUCT_1,
      "22.50"
    );
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "INSUFFICIENT_STOCK",
          requestedQuantity: 5,
          availableStock: "3.000",
        }),
        expect.objectContaining({
          code: "PRICE_CHANGED",
          previousUnitPrice: "19.99",
          currentUnitPrice: "22.50",
        }),
      ])
    );
    expect(result.cart.subtotal).toBe("112.50");
  });
});
