import { Decimal128, type Collection, type Filter } from "mongodb";

import { getDatabase } from "../../config/database.js";
import { isValidObjectId } from "../../utils/object-id.js";

import type {
  CartDocument,
  CartItemDocument,
  CartItemRecord,
  CartRecord,
} from "./cart.types.js";

const toDecimal128 = (value: string): Decimal128 =>
  Decimal128.fromString(value.trim());

const toCartItemRecord = (item: CartItemDocument): CartItemRecord => ({
  storeId: item.storeId,
  productId: item.productId,
  quantity: item.quantity,
  unitPrice: item.unitPrice.toString(),
  addedAt: item.addedAt,
  updatedAt: item.updatedAt,
});

const toCartRecord = (doc: CartDocument): CartRecord => ({
  _id: doc._id,
  customerId: doc._id,
  items: doc.items.map(toCartItemRecord),
  createdAt: doc.createdAt,
  updatedAt: doc.updatedAt,
});

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  (error as { code?: unknown }).code === 11000;

const getCollection = (): Collection<CartDocument> =>
  getDatabase().collection<CartDocument>("carts");

export interface UpsertCartItemParams {
  storeId: string;
  productId: string;
  quantity: number;
  unitPrice: string;
  maxAllowedExistingQuantity?: number;
}

export class CartRepository {
  async findByCustomerId(customerId: string): Promise<CartRecord | null> {
    if (!isValidObjectId(customerId)) {
      return null;
    }

    const doc = await getCollection().findOne({
      _id: customerId,
    } as Filter<CartDocument>);

    return doc ? toCartRecord(doc) : null;
  }

  async ensureCart(customerId: string): Promise<CartRecord> {
    if (!isValidObjectId(customerId)) {
      throw new Error("Invalid customer id format");
    }

    const now = new Date();
    let doc: CartDocument | null = null;
    try {
      doc = await getCollection().findOneAndUpdate(
        { _id: customerId } as Filter<CartDocument>,
        {
          $setOnInsert: {
            _id: customerId,
            items: [],
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true, returnDocument: "after" }
      );
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        const existing = await this.findByCustomerId(customerId);
        if (existing) {
          return existing;
        }
      } else {
        throw error;
      }
    }

    if (!doc) {
      throw new Error("Failed to initialize cart");
    }

    return toCartRecord(doc);
  }

  /**
   * Atomically increments an existing (storeId, productId) item or inserts a
   * new item if absent, preventing duplicate entries and lost updates.
   * Returns null if an existing item's quantity would exceed `maxAllowedExistingQuantity`.
   */
  async upsertOrIncrementItem(
    customerId: string,
    params: UpsertCartItemParams
  ): Promise<CartRecord | null> {
    if (!isValidObjectId(customerId)) {
      return null;
    }

    const now = new Date();
    const unitPrice = toDecimal128(params.unitPrice);

    const elemMatchFilter: Record<string, unknown> = {
      storeId: params.storeId,
      productId: params.productId,
    };
    if (params.maxAllowedExistingQuantity !== undefined) {
      elemMatchFilter.quantity = { $lte: params.maxAllowedExistingQuantity };
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const incremented = await getCollection().findOneAndUpdate(
        {
          _id: customerId,
          items: { $elemMatch: elemMatchFilter },
        } as Filter<CartDocument>,
        {
          $inc: { "items.$.quantity": params.quantity },
          $set: {
            "items.$.unitPrice": unitPrice,
            "items.$.updatedAt": now,
            updatedAt: now,
          },
        },
        { returnDocument: "after" }
      );

      if (incremented) {
        return toCartRecord(incremented);
      }

      // Check if the item already exists (which means maxAllowedExistingQuantity blocked it).
      const existing = await this.findByCustomerId(customerId);
      if (
        existing?.items.some(
          (item) =>
            item.storeId === params.storeId && item.productId === params.productId
        )
      ) {
        return null;
      }

      if (!existing) {
        await this.ensureCart(customerId);
      }

      const pushed = await getCollection().findOneAndUpdate(
        {
          _id: customerId,
          items: {
            $not: {
              $elemMatch: {
                storeId: params.storeId,
                productId: params.productId,
              },
            },
          },
        } as Filter<CartDocument>,
        {
          $push: {
            items: {
              storeId: params.storeId,
              productId: params.productId,
              quantity: params.quantity,
              unitPrice,
              addedAt: now,
              updatedAt: now,
            },
          },
          $set: { updatedAt: now },
        },
        { returnDocument: "after" }
      );

      if (pushed) {
        return toCartRecord(pushed);
      }
      // Concurrent insert won the race; retry loop will atomically $inc.
    }

    return null;
  }

  async updateItemQuantity(
    customerId: string,
    params: {
      storeId: string;
      productId: string;
      quantity: number;
      unitPrice: string;
    }
  ): Promise<CartRecord | null> {
    if (!isValidObjectId(customerId)) {
      return null;
    }

    const now = new Date();
    const updated = await getCollection().findOneAndUpdate(
      {
        _id: customerId,
        items: {
          $elemMatch: {
            storeId: params.storeId,
            productId: params.productId,
          },
        },
      } as Filter<CartDocument>,
      {
        $set: {
          "items.$.quantity": params.quantity,
          "items.$.unitPrice": toDecimal128(params.unitPrice),
          "items.$.updatedAt": now,
          updatedAt: now,
        },
      },
      { returnDocument: "after" }
    );

    return updated ? toCartRecord(updated) : null;
  }

  async removeItem(
    customerId: string,
    storeId: string,
    productId: string
  ): Promise<CartRecord | null> {
    if (!isValidObjectId(customerId)) {
      return null;
    }

    const now = new Date();
    const updated = await getCollection().findOneAndUpdate(
      {
        _id: customerId,
        items: { $elemMatch: { storeId, productId } },
      } as Filter<CartDocument>,
      {
        $pull: { items: { storeId, productId } },
        $set: { updatedAt: now },
      },
      { returnDocument: "after" }
    );

    return updated ? toCartRecord(updated) : null;
  }

  async clearCart(customerId: string): Promise<CartRecord> {
    if (!isValidObjectId(customerId)) {
      throw new Error("Invalid customer id format");
    }

    const now = new Date();
    let doc: CartDocument | null = null;
    try {
      doc = await getCollection().findOneAndUpdate(
        { _id: customerId } as Filter<CartDocument>,
        {
          $set: { items: [], updatedAt: now },
          $setOnInsert: { _id: customerId, createdAt: now },
        },
        { upsert: true, returnDocument: "after" }
      );
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        // Do not overwrite items inserted by a concurrent cold-start request.
        const existing = await this.findByCustomerId(customerId);
        if (existing) {
          return existing;
        }
      } else {
        throw error;
      }
    }

    if (!doc) {
      throw new Error("Failed to clear cart");
    }

    return toCartRecord(doc);
  }

  async syncItemPrice(
    customerId: string,
    storeId: string,
    productId: string,
    unitPrice: string
  ): Promise<CartRecord | null> {
    if (!isValidObjectId(customerId)) {
      return null;
    }

    const now = new Date();
    const updated = await getCollection().findOneAndUpdate(
      {
        _id: customerId,
        items: { $elemMatch: { storeId, productId } },
      } as Filter<CartDocument>,
      {
        $set: {
          "items.$.unitPrice": toDecimal128(unitPrice),
          "items.$.updatedAt": now,
          updatedAt: now,
        },
      },
      { returnDocument: "after" }
    );

    return updated ? toCartRecord(updated) : null;
  }
}

export const cartRepository = new CartRepository();
