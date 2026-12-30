import {
  CustomerRepository,
  customerRepository as defaultCustomerRepository,
} from "../customers/customer.repository.js";
import {
  addDecimals,
  compareDecimals,
  multiplyDecimalByInt,
  roundDecimal,
} from "../../utils/decimal.js";
import { isValidObjectId } from "../../utils/object-id.js";
import { hasRole } from "../../utils/roles.js";

import {
  CategoryRepository,
  categoryRepository as defaultCategoryRepository,
} from "../categories/category.repository.js";
import {
  ProductRepository,
  productRepository as defaultProductRepository,
} from "../products/product.repository.js";
import {
  StoreProductRepository,
  storeProductRepository as defaultStoreProductRepository,
} from "../products/store-product.repository.js";
import {
  StoreRepository,
  storeRepository as defaultStoreRepository,
} from "../stores/store.repository.js";

import {
  CartRepository,
  cartRepository as defaultCartRepository,
} from "./cart.repository.js";
import type {
  AddCartItemInput,
  CartActor,
  CartItemView,
  CartRecord,
  CartStoreGroup,
  CartValidationIssue,
  CartValidationResult,
  CartView,
  UpdateCartItemInput,
} from "./cart.types.js";

type ServiceError = Error & { statusCode: number };

const createServiceError = (
  message: string,
  statusCode: number
): ServiceError => {
  const error = new Error(message) as ServiceError;
  error.statusCode = statusCode;
  return error;
};

export interface CartCustomerLookup {
  findCustomerStatusById(
    customerId: string
  ): Promise<{ _id: string; role: string; banned?: boolean } | null>;
}

const defaultCustomerLookup: CartCustomerLookup = {
  async findCustomerStatusById(customerId: string) {
    return defaultCustomerRepository.findAuthUserById(customerId);
  },
};

const wholeUnitsFromDecimal = (value: string): bigint => {
  const trimmed = value.trim();
  const [intPart = "0"] = trimmed.split(".");
  return BigInt(intPart);
};

const toCartView = (cart: CartRecord | null, customerId: string): CartView => {
  if (!cart || cart.items.length === 0) {
    return {
      customerId,
      storeGroups: [],
      itemCount: 0,
      totalQuantity: 0,
      subtotal: "0.00",
      updatedAt: cart?.updatedAt ?? new Date(0),
    };
  }

  const groupMap = new Map<string, CartItemView[]>();

  for (const item of cart.items) {
    const unitPrice = roundDecimal(item.unitPrice, 2);
    const lineTotal = multiplyDecimalByInt(unitPrice, item.quantity, 2);
    const view: CartItemView = {
      storeId: item.storeId,
      productId: item.productId,
      quantity: item.quantity,
      unitPrice,
      lineTotal,
      addedAt: item.addedAt,
      updatedAt: item.updatedAt,
    };

    const existing = groupMap.get(item.storeId);
    if (existing) {
      existing.push(view);
    } else {
      groupMap.set(item.storeId, [view]);
    }
  }

  const storeGroups: CartStoreGroup[] = [];
  let totalQuantity = 0;
  let cartSubtotal = "0.00";

  for (const [storeId, items] of groupMap) {
    let storeQuantity = 0;
    let storeSubtotal = "0.00";

    for (const item of items) {
      storeQuantity += item.quantity;
      storeSubtotal = addDecimals(storeSubtotal, item.lineTotal, 2);
    }

    totalQuantity += storeQuantity;
    cartSubtotal = addDecimals(cartSubtotal, storeSubtotal, 2);

    storeGroups.push({
      storeId,
      itemCount: items.length,
      totalQuantity: storeQuantity,
      subtotal: storeSubtotal,
      items,
    });
  }

  return {
    customerId,
    storeGroups,
    itemCount: cart.items.length,
    totalQuantity,
    subtotal: cartSubtotal,
    updatedAt: cart.updatedAt,
  };
};

export class CartService {
  constructor(
    private readonly cartRepository: Pick<
      CartRepository,
      | "findByCustomerId"
      | "upsertOrIncrementItem"
      | "updateItemQuantity"
      | "removeItem"
      | "clearCart"
      | "syncItemPrice"
    > = defaultCartRepository,
    private readonly storeProductRepository: Pick<
      StoreProductRepository,
      "findByStoreAndProduct"
    > = defaultStoreProductRepository,
    private readonly storeRepository: Pick<
      StoreRepository,
      "findById"
    > = defaultStoreRepository,
    private readonly productRepository: Pick<
      ProductRepository,
      "findById"
    > = defaultProductRepository,
    private readonly categoryRepository: Pick<
      CategoryRepository,
      "findById"
    > = defaultCategoryRepository,
    private readonly customerLookup: CartCustomerLookup = defaultCustomerLookup
  ) {}

  private async assertActiveCustomer(actor: CartActor): Promise<void> {
    if (!hasRole(actor.role, ["customer"])) {
      throw createServiceError(
        "Only customers can access shopping carts",
        403
      );
    }

    if (!isValidObjectId(actor.id)) {
      throw createServiceError("Invalid customer id format", 400);
    }

    const customer = await this.customerLookup.findCustomerStatusById(actor.id);
    if (!customer) {
      throw createServiceError("Customer account not found", 404);
    }

    if (customer.banned) {
      throw createServiceError("Customer account is suspended", 403);
    }
  }

  private async validatePurchasableItem(
    storeId: string,
    productId: string,
    quantity: number
  ) {
    if (!isValidObjectId(storeId)) {
      throw createServiceError("Invalid storeId format", 400);
    }
    if (!isValidObjectId(productId)) {
      throw createServiceError("Invalid productId format", 400);
    }

    const store = await this.storeRepository.findById(storeId);
    if (!store || store.status !== "active") {
      throw createServiceError("Store not found", 404);
    }

    const product = await this.productRepository.findById(productId);
    if (!product || product.status !== "active") {
      throw createServiceError("Product not found", 404);
    }

    const category = await this.categoryRepository.findById(product.categoryId);
    if (!category || category.status !== "active") {
      throw createServiceError("Product is not available in this store", 404);
    }

    const assignment = await this.storeProductRepository.findByStoreAndProduct(
      storeId,
      productId
    );
    if (!assignment) {
      throw createServiceError("Product is not available in this store", 404);
    }

    if (assignment.availability !== "available") {
      throw createServiceError("Product is currently unavailable", 409);
    }

    if (compareDecimals(assignment.stockQuantity, String(quantity)) < 0) {
      throw createServiceError(
        `Insufficient stock. Available: ${assignment.stockQuantity}`,
        409
      );
    }

    return assignment;
  }

  async getCart(actor: CartActor): Promise<CartView> {
    await this.assertActiveCustomer(actor);
    const cart = await this.cartRepository.findByCustomerId(actor.id);
    return toCartView(cart, actor.id);
  }

  async addItem(actor: CartActor, input: AddCartItemInput): Promise<CartView> {
    await this.assertActiveCustomer(actor);

    const assignment = await this.validatePurchasableItem(
      input.storeId,
      input.productId,
      input.quantity
    );

    const wholeStock = wholeUnitsFromDecimal(assignment.stockQuantity);
    const maxAllowedExisting = wholeStock - BigInt(input.quantity);
    if (maxAllowedExisting < 0n) {
      throw createServiceError(
        `Insufficient stock. Available: ${assignment.stockQuantity}`,
        409
      );
    }

    const maxAllowedNumber = Number(
      maxAllowedExisting > BigInt(Number.MAX_SAFE_INTEGER)
        ? BigInt(Number.MAX_SAFE_INTEGER)
        : maxAllowedExisting
    );

    const updated = await this.cartRepository.upsertOrIncrementItem(actor.id, {
      storeId: input.storeId,
      productId: input.productId,
      quantity: input.quantity,
      unitPrice: assignment.sellingPrice,
      maxAllowedExistingQuantity: maxAllowedNumber,
    });

    if (!updated) {
      throw createServiceError(
        `Insufficient stock. Available: ${assignment.stockQuantity}`,
        409
      );
    }

    return toCartView(updated, actor.id);
  }

  async updateItemQuantity(
    actor: CartActor,
    storeId: string,
    productId: string,
    input: UpdateCartItemInput
  ): Promise<CartView> {
    await this.assertActiveCustomer(actor);

    const assignment = await this.validatePurchasableItem(
      storeId,
      productId,
      input.quantity
    );

    const updated = await this.cartRepository.updateItemQuantity(actor.id, {
      storeId,
      productId,
      quantity: input.quantity,
      unitPrice: assignment.sellingPrice,
    });

    if (!updated) {
      throw createServiceError("Cart item not found", 404);
    }

    return toCartView(updated, actor.id);
  }

  async removeItem(
    actor: CartActor,
    storeId: string,
    productId: string
  ): Promise<CartView> {
    await this.assertActiveCustomer(actor);

    if (!isValidObjectId(storeId)) {
      throw createServiceError("Invalid storeId format", 400);
    }
    if (!isValidObjectId(productId)) {
      throw createServiceError("Invalid productId format", 400);
    }

    const updated = await this.cartRepository.removeItem(
      actor.id,
      storeId,
      productId
    );

    if (!updated) {
      throw createServiceError("Cart item not found", 404);
    }

    return toCartView(updated, actor.id);
  }

  async clearCart(actor: CartActor): Promise<CartView> {
    await this.assertActiveCustomer(actor);
    const cleared = await this.cartRepository.clearCart(actor.id);
    return toCartView(cleared, actor.id);
  }

  /**
   * Revalidates all cart items against current store, category, product,
   * availability, stock, and sellingPrice before checkout. Syncs updated prices
   * into the cart without reserving inventory.
   */
  async validateCart(actor: CartActor): Promise<CartValidationResult> {
    await this.assertActiveCustomer(actor);

    const cart = await this.cartRepository.findByCustomerId(actor.id);
    if (!cart || cart.items.length === 0) {
      return {
        valid: true,
        cart: toCartView(cart, actor.id),
        issues: [],
      };
    }

    const issues: CartValidationIssue[] = [];
    let pricesSynced = false;

    for (const item of cart.items) {
      const store = await this.storeRepository.findById(item.storeId);
      if (!store) {
        issues.push({
          storeId: item.storeId,
          productId: item.productId,
          code: "STORE_NOT_FOUND",
          message: "Store no longer exists",
        });
        continue;
      }

      if (store.status !== "active") {
        issues.push({
          storeId: item.storeId,
          productId: item.productId,
          code: "STORE_INACTIVE",
          message: "Store is currently inactive",
        });
        continue;
      }

      const product = await this.productRepository.findById(item.productId);
      if (!product) {
        issues.push({
          storeId: item.storeId,
          productId: item.productId,
          code: "PRODUCT_NOT_FOUND",
          message: "Product no longer exists",
        });
        continue;
      }

      if (product.status !== "active") {
        issues.push({
          storeId: item.storeId,
          productId: item.productId,
          code: "PRODUCT_INACTIVE",
          message: "Product is no longer active",
        });
        continue;
      }

      const category = await this.categoryRepository.findById(product.categoryId);
      if (!category || category.status !== "active") {
        issues.push({
          storeId: item.storeId,
          productId: item.productId,
          code: "CATEGORY_INACTIVE",
          message: "Product category is currently inactive",
        });
        continue;
      }

      const assignment =
        await this.storeProductRepository.findByStoreAndProduct(
          item.storeId,
          item.productId
        );
      if (!assignment) {
        issues.push({
          storeId: item.storeId,
          productId: item.productId,
          code: "ASSIGNMENT_NOT_FOUND",
          message: "Product is no longer offered by this store",
        });
        continue;
      }

      if (assignment.availability !== "available") {
        issues.push({
          storeId: item.storeId,
          productId: item.productId,
          code: "ITEM_UNAVAILABLE",
          message: "Product is currently unavailable",
        });
      }

      if (compareDecimals(assignment.stockQuantity, String(item.quantity)) < 0) {
        issues.push({
          storeId: item.storeId,
          productId: item.productId,
          code: "INSUFFICIENT_STOCK",
          message: "Requested quantity exceeds available stock",
          requestedQuantity: item.quantity,
          availableStock: assignment.stockQuantity,
        });
      }

      if (compareDecimals(item.unitPrice, assignment.sellingPrice) !== 0) {
        await this.cartRepository.syncItemPrice(
          actor.id,
          item.storeId,
          item.productId,
          assignment.sellingPrice
        );
        pricesSynced = true;
        issues.push({
          storeId: item.storeId,
          productId: item.productId,
          code: "PRICE_CHANGED",
          message: "Item price has been updated to the latest store price",
          previousUnitPrice: roundDecimal(item.unitPrice, 2),
          currentUnitPrice: roundDecimal(assignment.sellingPrice, 2),
        });
      }
    }

    const latestCart = pricesSynced
      ? await this.cartRepository.findByCustomerId(actor.id)
      : cart;

    return {
      valid: issues.length === 0,
      cart: toCartView(latestCart, actor.id),
      issues,
    };
  }
}

export const cartService = new CartService();
