import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";

import { createApp } from "../src/app.js";
import type { createAuth } from "../src/config/auth.js";
import { cartService } from "../src/modules/cart/cart.service.js";

type AuthInstance = ReturnType<typeof createAuth>;

const CUSTOMER_ID = "507f1f77bcf86cd799439010";
const STORE_ID = "507f1f77bcf86cd799439011";
const PRODUCT_ID = "507f1f77bcf86cd799439012";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const makeSession = (id: string, role: string) => ({
  user: { id, role, storeId: null },
  session: { id: `session-${id}` },
});

const createMockAuth = () => {
  const getSession = vi.fn().mockResolvedValue(null);
  const auth = {
    handler: vi.fn(),
    options: {},
    api: { getSession },
  } as unknown as AuthInstance;
  return { auth, getSession };
};

const sampleCartView = {
  customerId: CUSTOMER_ID,
  storeGroups: [
    {
      storeId: STORE_ID,
      itemCount: 1,
      totalQuantity: 2,
      subtotal: "39.98",
      items: [
        {
          storeId: STORE_ID,
          productId: PRODUCT_ID,
          quantity: 2,
          unitPrice: "19.99",
          lineTotal: "39.98",
          addedAt: NOW,
          updatedAt: NOW,
        },
      ],
    },
  ],
  itemCount: 1,
  totalQuantity: 2,
  subtotal: "39.98",
  updatedAt: NOW,
};

describe("Cart routes (/api/cart)", () => {
  let mock: ReturnType<typeof createMockAuth>;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    mock = createMockAuth();
    app = createApp(mock.auth);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("requires authentication (401) and customer role (403)", async () => {
    expect((await request(app).get("/api/cart")).status).toBe(401);

    mock.getSession.mockResolvedValue(makeSession(CUSTOMER_ID, "admin"));
    expect((await request(app).get("/api/cart")).status).toBe(403);

    mock.getSession.mockResolvedValue(makeSession(CUSTOMER_ID, "store_manager"));
    expect((await request(app).post("/api/cart/items").send({})).status).toBe(403);
  });

  it("supports customer cart CRUD and validation endpoints", async () => {
    mock.getSession.mockResolvedValue(makeSession(CUSTOMER_ID, "customer"));
    vi.spyOn(cartService, "getCart").mockResolvedValue(sampleCartView);
    vi.spyOn(cartService, "addItem").mockResolvedValue(sampleCartView);
    vi.spyOn(cartService, "updateItemQuantity").mockResolvedValue(sampleCartView);
    vi.spyOn(cartService, "removeItem").mockResolvedValue({
      ...sampleCartView,
      storeGroups: [],
      itemCount: 0,
      totalQuantity: 0,
      subtotal: "0.00",
    });
    vi.spyOn(cartService, "clearCart").mockResolvedValue({
      ...sampleCartView,
      storeGroups: [],
      itemCount: 0,
      totalQuantity: 0,
      subtotal: "0.00",
    });
    vi.spyOn(cartService, "validateCart").mockResolvedValue({
      valid: true,
      cart: sampleCartView,
      issues: [],
    });

    const getRes = await request(app).get("/api/cart");
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.subtotal).toBe("39.98");

    const addRes = await request(app).post("/api/cart/items").send({
      storeId: STORE_ID,
      productId: PRODUCT_ID,
      quantity: 2,
    });
    expect(addRes.status).toBe(200);

    const invalidPriceRes = await request(app).post("/api/cart/items").send({
      storeId: STORE_ID,
      productId: PRODUCT_ID,
      quantity: 2,
      unitPrice: "0.01",
    });
    expect(invalidPriceRes.status).toBe(400);

    const patchRes = await request(app)
      .patch(`/api/cart/items/${STORE_ID}/${PRODUCT_ID}`)
      .send({ quantity: 3 });
    expect(patchRes.status).toBe(200);

    const valRes = await request(app).post("/api/cart/validate");
    expect(valRes.status).toBe(200);
    expect(valRes.body.data.valid).toBe(true);

    const delItemRes = await request(app).delete(
      `/api/cart/items/${STORE_ID}/${PRODUCT_ID}`
    );
    expect(delItemRes.status).toBe(200);

    const clearRes = await request(app).delete("/api/cart");
    expect(clearRes.status).toBe(200);
  });
});
