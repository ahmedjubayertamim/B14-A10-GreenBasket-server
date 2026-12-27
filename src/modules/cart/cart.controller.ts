import type { Request, Response, NextFunction } from "express";

import { cartService } from "./cart.service.js";
import type { CartActor } from "./cart.types.js";
import {
  addCartItemSchema,
  cartItemParamsSchema,
  updateCartItemSchema,
} from "./cart.validation.js";

type ControllerError = Error & { statusCode: number };

const createHttpError = (
  message: string,
  statusCode: number
): ControllerError => {
  const error = new Error(message) as ControllerError;
  error.statusCode = statusCode;
  return error;
};

const getActor = (res: Response): CartActor => {
  const session = res.locals.authSession as
    | {
        user?: {
          id?: unknown;
          role?: unknown;
        };
      }
    | undefined;

  const user = session?.user;
  if (!user || typeof user.id !== "string") {
    throw createHttpError("Authentication required", 401);
  }

  return {
    id: user.id,
    role: typeof user.role === "string" ? user.role : "",
  };
};

export class CartController {
  getCart = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const cart = await cartService.getCart(actor);

      res.status(200).json({
        success: true,
        message: "Cart retrieved successfully",
        data: cart,
      });
    } catch (error) {
      next(error);
    }
  };

  addItem = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const data = addCartItemSchema.parse(req.body);
      const cart = await cartService.addItem(actor, data);

      res.status(200).json({
        success: true,
        message: "Item added to cart successfully",
        data: cart,
      });
    } catch (error) {
      next(error);
    }
  };

  updateItemQuantity = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { storeId, productId } = cartItemParamsSchema.parse(req.params);
      const data = updateCartItemSchema.parse(req.body);
      const cart = await cartService.updateItemQuantity(
        actor,
        storeId,
        productId,
        data
      );

      res.status(200).json({
        success: true,
        message: "Cart item updated successfully",
        data: cart,
      });
    } catch (error) {
      next(error);
    }
  };

  removeItem = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { storeId, productId } = cartItemParamsSchema.parse(req.params);
      const cart = await cartService.removeItem(actor, storeId, productId);

      res.status(200).json({
        success: true,
        message: "Cart item removed successfully",
        data: cart,
      });
    } catch (error) {
      next(error);
    }
  };

  clearCart = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const cart = await cartService.clearCart(actor);

      res.status(200).json({
        success: true,
        message: "Cart cleared successfully",
        data: cart,
      });
    } catch (error) {
      next(error);
    }
  };

  validateCart = async (
    _req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const result = await cartService.validateCart(actor);

      res.status(200).json({
        success: true,
        message: result.valid
          ? "Cart is valid for checkout"
          : "Cart requires attention before checkout",
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };
}

export const cartController = new CartController();
