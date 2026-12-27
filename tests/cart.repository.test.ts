import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Decimal128 } from "mongodb";

import * as database from "../src/config/database.js";
import { CartRepository } from "../src/modules/cart/cart.repository.js";

const CUSTOMER_ID = "507f1f77bcf86cd799439010";
const STORE_ID = "507f1f77bcf86cd799439011";
const PRODUCT_ID = "507f1f77bcf86cd799439012";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const makeCartDoc = (quantity = 2, price = "19.99") => ({
  _id: CUSTOMER_ID,
  items: [
    {
      storeId: STORE_ID,
      productId: PRODUCT_ID,
      quantity,
      unitPrice: Decimal128.fromString(price),
      addedAt: NOW,
      updatedAt: NOW,
    },
  ],
  createdAt: NOW,
  updatedAt: NOW,
});

describe("CartRepository", () => {
  let col: Record<string, ReturnType<typeof vi.fn>>;
  let repo: CartRepository;

  beforeEach(() => {
    col = {
      findOne: vi.fn().mockResolvedValue(null),
      findOneAndUpdate: vi.fn().mockResolvedValue(null),
    };

    vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: vi.fn().mockReturnValue(col),
    } as never);

    repo = new CartRepository();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("findByCustomerId guards invalid ids and converts Decimal128 prices", async () => {
    expect(await repo.findByCustomerId("bad")).toBeNull();
    expect(col.findOne).not.toHaveBeenCalled();

    col.findOne.mockResolvedValueOnce(makeCartDoc(2, "19.99"));
    const cart = await repo.findByCustomerId(CUSTOMER_ID);

    expect(cart).toMatchObject({
      _id: CUSTOMER_ID,
      customerId: CUSTOMER_ID,
      items: [{ storeId: STORE_ID, productId: PRODUCT_ID, quantity: 2, unitPrice: "19.99" }],
    });
  });

  it("upsertOrIncrementItem atomically increments existing item when within maxAllowedExistingQuantity", async () => {
    col.findOneAndUpdate.mockResolvedValueOnce(makeCartDoc(5, "19.99"));

    const result = await repo.upsertOrIncrementItem(CUSTOMER_ID, {
      storeId: STORE_ID,
      productId: PRODUCT_ID,
      quantity: 3,
      unitPrice: "19.99",
      maxAllowedExistingQuantity: 7,
    });

    expect(result?.items[0].quantity).toBe(5);
    expect(col.findOneAndUpdate).toHaveBeenCalledWith(
      {
        _id: CUSTOMER_ID,
        items: {
          $elemMatch: {
            storeId: STORE_ID,
            productId: PRODUCT_ID,
            quantity: { $lte: 7 },
          },
        },
      },
      expect.objectContaining({
        $inc: { "items.$.quantity": 3, version: 1 },
      }),
      { returnDocument: "after" }
    );
  });

  it("upsertOrIncrementItem inserts new item with $not $elemMatch guard and retries on concurrent insert race", async () => {
    // 1st attempt: increment misses, findOne misses, ensureCart succeeds, push misses (race!),
    // 2nd attempt: increment succeeds!
    col.findOneAndUpdate
      .mockResolvedValueOnce(null) // attempt 1 increment
      .mockResolvedValueOnce({ _id: CUSTOMER_ID, items: [], createdAt: NOW, updatedAt: NOW }) // ensureCart
      .mockResolvedValueOnce(null) // attempt 1 push (concurrent insert won)
      .mockResolvedValueOnce(makeCartDoc(4, "19.99")); // attempt 2 increment
    col.findOne.mockResolvedValueOnce(null);

    const result = await repo.upsertOrIncrementItem(CUSTOMER_ID, {
      storeId: STORE_ID,
      productId: PRODUCT_ID,
      quantity: 2,
      unitPrice: "19.99",
    });

    expect(result?.items[0].quantity).toBe(4);
  });

  it("upsertOrIncrementItem returns null when existing item exceeds stock ceiling", async () => {
    col.findOneAndUpdate.mockResolvedValueOnce(null);
    col.findOne.mockResolvedValueOnce(makeCartDoc(8, "19.99"));

    const result = await repo.upsertOrIncrementItem(CUSTOMER_ID, {
      storeId: STORE_ID,
      productId: PRODUCT_ID,
      quantity: 3,
      unitPrice: "19.99",
      maxAllowedExistingQuantity: 7,
    });

    expect(result).toBeNull();
  });

  it("updateItemQuantity, removeItem, and clearCart use atomic single-document updates", async () => {
    col.findOneAndUpdate
      .mockResolvedValueOnce(makeCartDoc(5, "21.00"))
      .mockResolvedValueOnce({ _id: CUSTOMER_ID, items: [], createdAt: NOW, updatedAt: NOW })
      .mockResolvedValueOnce({ _id: CUSTOMER_ID, items: [], createdAt: NOW, updatedAt: NOW });

    const updated = await repo.updateItemQuantity(CUSTOMER_ID, {
      storeId: STORE_ID,
      productId: PRODUCT_ID,
      quantity: 5,
      unitPrice: "21.00",
    });
    expect(updated?.items[0].quantity).toBe(5);
    expect(updated?.items[0].unitPrice).toBe("21.00");

    const removed = await repo.removeItem(CUSTOMER_ID, STORE_ID, PRODUCT_ID);
    expect(removed?.items).toEqual([]);

    const cleared = await repo.clearCart(CUSTOMER_ID);
    expect(cleared.items).toEqual([]);
  });

  it("ensureCart recovers from E11000 duplicate-key race by re-reading and preserving existing items", async () => {
    const existingDoc = makeCartDoc(3, "14.50");
    col.findOneAndUpdate.mockRejectedValueOnce(
      Object.assign(new Error("E11000 duplicate key"), { code: 11000 })
    );
    col.findOne.mockResolvedValueOnce(existingDoc);

    const cart = await repo.ensureCart(CUSTOMER_ID);

    expect(col.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(col.findOne).toHaveBeenCalledWith({ _id: CUSTOMER_ID });
    expect(cart.items).toEqual([
      {
        storeId: STORE_ID,
        productId: PRODUCT_ID,
        quantity: 3,
        unitPrice: "14.50",
        addedAt: NOW,
        updatedAt: NOW,
      },
    ]);
  });

  it("clearCart recovers from E11000 duplicate-key race without overwriting concurrent cart items", async () => {
    const concurrentDoc = makeCartDoc(2, "19.99");
    col.findOneAndUpdate.mockRejectedValueOnce(
      Object.assign(new Error("E11000 duplicate key"), { code: 11000 })
    );
    col.findOne.mockResolvedValueOnce(concurrentDoc);

    const cart = await repo.clearCart(CUSTOMER_ID);

    // Must not issue a second write that could wipe the concurrently inserted items.
    expect(col.findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(col.findOne).toHaveBeenCalledWith({ _id: CUSTOMER_ID });
    expect(cart.items).toHaveLength(1);
    expect(cart.items[0].quantity).toBe(2);
    expect(cart.items[0].unitPrice).toBe("19.99");
  });

  it("ensureCart and clearCart rethrow non-duplicate-key errors", async () => {
    const networkError = new Error("connection lost");
    col.findOneAndUpdate.mockRejectedValueOnce(networkError);
    await expect(repo.ensureCart(CUSTOMER_ID)).rejects.toBe(networkError);

    const writeError = Object.assign(new Error("write failed"), { code: 50 });
    col.findOneAndUpdate.mockRejectedValueOnce(writeError);
    await expect(repo.clearCart(CUSTOMER_ID)).rejects.toBe(writeError);
  });

  it("removeOrderedItems removes ordered snapshot items while preserving newly added items and quantity increments", async () => {
    const OTHER_STORE = "507f1f77bcf86cd799439091";
    const OTHER_PRODUCT = "507f1f77bcf86cd799439092";
    const currentDoc = {
      _id: CUSTOMER_ID,
      version: 3,
      items: [
        {
          storeId: STORE_ID,
          productId: PRODUCT_ID,
          quantity: 5, // snapshot had 3; +2 added after snapshot
          unitPrice: Decimal128.fromString("19.99"),
          addedAt: NOW,
          updatedAt: NOW,
        },
        {
          storeId: OTHER_STORE,
          productId: OTHER_PRODUCT,
          quantity: 1, // added after snapshot
          unitPrice: Decimal128.fromString("5.00"),
          addedAt: NOW,
          updatedAt: NOW,
        },
      ],
      createdAt: NOW,
      updatedAt: NOW,
    };

    col.findOne.mockResolvedValueOnce(currentDoc);
    col.findOneAndUpdate.mockImplementationOnce(
      async (
        filter: Record<string, unknown>,
        update: { $set: { items: typeof currentDoc.items }; $inc: { version: number } }
      ) => {
        expect(filter).toEqual({ _id: CUSTOMER_ID, version: 3 });
        expect(update.$inc).toEqual({ version: 1 });
        expect(update.$set.items).toHaveLength(2);
        expect(update.$set.items[0].quantity).toBe(2); // 5 - 3
        expect(update.$set.items[1]).toMatchObject({
          storeId: OTHER_STORE,
          productId: OTHER_PRODUCT,
          quantity: 1,
        });
        return {
          ...currentDoc,
          version: 4,
          items: update.$set.items,
        };
      }
    );

    const updated = await repo.removeOrderedItems(CUSTOMER_ID, [
      { storeId: STORE_ID, productId: PRODUCT_ID, quantity: 3 },
    ]);

    expect(updated?.version).toBe(4);
    expect(updated?.items).toHaveLength(2);
    expect(updated?.items[0].quantity).toBe(2);
    expect(updated?.items[1].productId).toBe(OTHER_PRODUCT);
  });

  it("removeOrderedItems retries on CAS version conflict and supports legacy versionless carts", async () => {
    const legacyDoc = {
      ...makeCartDoc(2, "10.00"),
    };
    const nextDoc = {
      ...makeCartDoc(4, "10.00"),
      version: 1,
    };

    col.findOne
      .mockResolvedValueOnce(legacyDoc)
      .mockResolvedValueOnce(nextDoc);
    col.findOneAndUpdate
      .mockResolvedValueOnce(null) // conflict on legacy version
      .mockImplementationOnce(
        async (
          filter: Record<string, unknown>,
          update: { $set: { items: typeof nextDoc.items }; $inc: { version: number } }
        ) => {
          expect(filter).toEqual({ _id: CUSTOMER_ID, version: 1 });
          expect(update.$inc).toEqual({ version: 1 });
          expect(update.$set.items[0].quantity).toBe(2); // 4 - 2
          return { ...nextDoc, version: 2, items: update.$set.items };
        }
      );

    const result = await repo.removeOrderedItems(CUSTOMER_ID, [
      { storeId: STORE_ID, productId: PRODUCT_ID, quantity: 2 },
    ]);

    expect(col.findOneAndUpdate).toHaveBeenNthCalledWith(
      1,
      { _id: CUSTOMER_ID, version: { $exists: false } },
      expect.objectContaining({ $inc: { version: 1 } }),
      { returnDocument: "after" }
    );
    expect(result?.version).toBe(2);
    expect(result?.items[0].quantity).toBe(2);
  });

  it("removeOrderedItems fails closed with 503 on corrupted version and 409 on retry exhaustion", async () => {
    col.findOne.mockResolvedValueOnce({ ...makeCartDoc(2, "10.00"), version: -1 });
    await expect(
      repo.removeOrderedItems(CUSTOMER_ID, [
        { storeId: STORE_ID, productId: PRODUCT_ID, quantity: 1 },
      ])
    ).rejects.toMatchObject({ statusCode: 503 });

    col.findOne.mockResolvedValue({ ...makeCartDoc(2, "10.00"), version: 1 });
    col.findOneAndUpdate.mockResolvedValue(null);
    await expect(
      repo.removeOrderedItems(
        CUSTOMER_ID,
        [{ storeId: STORE_ID, productId: PRODUCT_ID, quantity: 1 }],
        2
      )
    ).rejects.toMatchObject({ statusCode: 409 });
  });
});
