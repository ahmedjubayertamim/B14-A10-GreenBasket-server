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
  ...(doc.version !== undefined && { version: doc.version }),
  createdAt: doc.createdAt,
  updatedAt: doc.updatedAt,
});

const DEFAULT_MAX_CLEANUP_ATTEMPTS = 5;

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  (error as { code?: unknown }).code === 11000;

const buildVersionFilter = (
  customerId: string,
  expectedVersion: number | undefined
): Filter<CartDocument> => {
  if (expectedVersion === undefined) {
    return {
      _id: customerId,
      version: { $exists: false },
    } as Filter<CartDocument>;
  }

  return {
    _id: customerId,
    version: expectedVersion,
  } as Filter<CartDocument>;
};

export interface OrderedCartItemRef {
  storeId: string;
  productId: string;
  quantity: number;
}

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
            version: 0,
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
          $inc: { "items.$.quantity": params.quantity, version: 1 },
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
          $inc: { version: 1 },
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
        $inc: { version: 1 },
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
        $inc: { version: 1 },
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
          $setOnInsert: { _id: customerId, version: 0, createdAt: now },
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
        $inc: { version: 1 },
      },
      { returnDocument: "after" }
    );

    return updated ? toCartRecord(updated) : null;
  }

  /**
   * Conditionally removes only the quantities included in a persisted order
   * using optimistic concurrency (`version` CAS + bounded retries).
   * Items added after the checkout snapshot (or extra quantity increments on
   * the same item) are strictly preserved.
   */
  async removeOrderedItems(
    customerId: string,
    orderedItems: OrderedCartItemRef[],
    maxAttempts = DEFAULT_MAX_CLEANUP_ATTEMPTS
  ): Promise<CartRecord | null> {
    if (!isValidObjectId(customerId)) {
      return null;
    }

    const orderedQtyMap = new Map<string, number>();
    for (const item of orderedItems) {
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        continue;
      }
      const key = `${item.storeId}:${item.productId}`;
      orderedQtyMap.set(key, (orderedQtyMap.get(key) ?? 0) + item.quantity);
    }

    if (orderedQtyMap.size === 0) {
      return this.findByCustomerId(customerId);
    }

    const attempts =
      Number.isInteger(maxAttempts) && maxAttempts >= 1
        ? maxAttempts
        : DEFAULT_MAX_CLEANUP_ATTEMPTS;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const current = await getCollection().findOne({
        _id: customerId,
      } as Filter<CartDocument>);

      if (!current || current.items.length === 0) {
        return current ? toCartRecord(current) : null;
      }

      if (
        current.version !== undefined &&
        (!Number.isInteger(current.version) || current.version < 0)
      ) {
        const error = new Error(
          "Cart version state is invalid; retry later"
        ) as Error & { statusCode: number };
        error.statusCode = 503;
        throw error;
      }

      const now = new Date();
      let changed = false;
      const nextItems: CartItemDocument[] = [];

      for (const item of current.items) {
        const key = `${item.storeId}:${item.productId}`;
        const orderedQty = orderedQtyMap.get(key);

        if (!orderedQty) {
          nextItems.push(item);
          continue;
        }

        changed = true;
        const remainingQty = item.quantity - orderedQty;
        if (remainingQty > 0) {
          nextItems.push({
            ...item,
            quantity: remainingQty,
            updatedAt: now,
          });
        }
      }

      if (!changed) {
        return toCartRecord(current);
      }

      const updated = await getCollection().findOneAndUpdate(
        buildVersionFilter(customerId, current.version),
        {
          $set: {
            items: nextItems,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { returnDocument: "after" }
      );

      if (updated) {
        return toCartRecord(updated);
      }
    }

    const error = new Error(
      "Cart was modified concurrently during cleanup"
    ) as Error & { statusCode: number };
    error.statusCode = 409;
    throw error;
  }
}

export const cartRepository = new CartRepository();
