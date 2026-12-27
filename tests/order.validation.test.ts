import { describe, it, expect } from "vitest";

import {
  cancelOrderSchema,
  createOrderSchema,
  customerOrderQuerySchema,
  idempotencyKeySchema,
  orderIdParamSchema,
  orderQuerySchema,
  orderStoreParamsSchema,
  storeOrderQuerySchema,
  updateStoreOrderStatusSchema,
} from "../src/modules/orders/order.validation.js";

const VALID_ID = "507f1f77bcf86cd799439011";
const STORE_ID = "507f1f77bcf86cd799439012";

describe("Order Zod validation", () => {
  it("accepts valid createOrder input and trims optional fields", () => {
    expect(
      createOrderSchema.parse({
        addressId: VALID_ID,
        notes: "  Leave at front door  ",
        idempotencyKey: "  order-req-12345678  ",
      })
    ).toEqual({
      addressId: VALID_ID,
      notes: "Leave at front door",
      idempotencyKey: "order-req-12345678",
    });

    expect(createOrderSchema.parse({})).toEqual({});
  });

  it("strictly rejects client-supplied prices, totals, customerId, storeOrders, and internal statuses", () => {
    const forbiddenPayloads = [
      { subtotal: "0.01" },
      { deliveryFee: "0.00" },
      { totalAmount: "0.01" },
      { unitPrice: "1.00" },
      { customerId: VALID_ID },
      { storeOrders: [] },
      { status: "delivered" },
      { paymentStatus: "paid" },
      { inventoryStatus: "reserved" },
      { version: 99 },
    ];

    for (const payload of forbiddenPayloads) {
      expect(() => createOrderSchema.parse(payload)).toThrow();
    }
  });

  it("validates idempotency key length and allowed characters", () => {
    expect(idempotencyKeySchema.parse("req_2026-12-27:001.abc")).toBe(
      "req_2026-12-27:001.abc"
    );
    expect(() => idempotencyKeySchema.parse("short")).toThrow();
    expect(() => idempotencyKeySchema.parse("a".repeat(129))).toThrow();
    expect(() => idempotencyKeySchema.parse("bad key with spaces")).toThrow();
  });

  it("validates route param schemas", () => {
    expect(orderIdParamSchema.parse({ id: VALID_ID })).toEqual({ id: VALID_ID });
    expect(() => orderIdParamSchema.parse({ id: "invalid" })).toThrow();

    expect(
      orderStoreParamsSchema.parse({ id: VALID_ID, storeId: STORE_ID })
    ).toEqual({ id: VALID_ID, storeId: STORE_ID });
    expect(() =>
      orderStoreParamsSchema.parse({ id: VALID_ID, storeId: "bad" })
    ).toThrow();
  });

  it("validates order and store-order queries with clamped defaults", () => {
    expect(
      orderQuerySchema.parse({
        status: "partially_cancelled",
        storeId: STORE_ID,
        customerId: VALID_ID,
        search: "  GB-100  ",
        page: "2",
        limit: "25",
      })
    ).toEqual({
      status: "partially_cancelled",
      storeId: STORE_ID,
      customerId: VALID_ID,
      search: "GB-100",
      page: 2,
      limit: 25,
    });

    expect(storeOrderQuerySchema.parse({})).toEqual({ page: 1, limit: 10 });
    expect(() =>
      storeOrderQuerySchema.parse({ status: "partially_cancelled" })
    ).toThrow();
    expect(() => orderQuerySchema.parse({ limit: 101 })).toThrow();

    expect(
      customerOrderQuerySchema.parse({ status: "pending", page: "1", limit: "5" })
    ).toEqual({ status: "pending", page: 1, limit: 5 });
    expect(() =>
      customerOrderQuerySchema.parse({ customerId: VALID_ID })
    ).toThrow();
    expect(() =>
      customerOrderQuerySchema.parse({ storeId: STORE_ID })
    ).toThrow();
  });

  it("validates status update and cancel schemas", () => {
    expect(
      updateStoreOrderStatusSchema.parse({
        status: "confirmed",
        reason: "  Accepted by store  ",
      })
    ).toEqual({
      status: "confirmed",
      reason: "Accepted by store",
    });
    expect(() =>
      updateStoreOrderStatusSchema.parse({
        status: "confirmed",
        paymentStatus: "paid",
      })
    ).toThrow();
    expect(() =>
      updateStoreOrderStatusSchema.parse({ status: "partially_cancelled" })
    ).toThrow();

    expect(cancelOrderSchema.parse({ reason: "  Changed mind  " })).toEqual({
      reason: "Changed mind",
    });
    expect(cancelOrderSchema.parse({})).toEqual({});
    expect(() => cancelOrderSchema.parse({ reason: "x" })).toThrow();
  });
});
