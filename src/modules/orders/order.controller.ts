import type { Request, Response, NextFunction } from "express";

import { orderService } from "./order.service.js";
import type { OrderActor } from "./order.types.js";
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
} from "./order.validation.js";

type ControllerError = Error & { statusCode: number };

const createHttpError = (
  message: string,
  statusCode: number
): ControllerError => {
  const error = new Error(message) as ControllerError;
  error.statusCode = statusCode;
  return error;
};

const getActor = (res: Response): OrderActor => {
  const session = res.locals.authSession as
    | {
        user?: {
          id?: unknown;
          role?: unknown;
          storeId?: unknown;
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
    storeId: typeof user.storeId === "string" ? user.storeId : null,
  };
};

export class OrderController {
  createOrder = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const body = createOrderSchema.parse(req.body ?? {});
      const rawHeaderKey = req.header("Idempotency-Key");
      const candidateKey = rawHeaderKey ?? body.idempotencyKey;

      if (!candidateKey) {
        throw createHttpError("Idempotency-Key header is required", 400);
      }

      const idempotencyKey = idempotencyKeySchema.parse(candidateKey);

      const result = await orderService.createOrder(actor, {
        ...(body.addressId !== undefined && { addressId: body.addressId }),
        ...(body.notes !== undefined && { notes: body.notes }),
        idempotencyKey,
      });

      res.status(result.replayed ? 200 : 201).json({
        success: true,
        message: result.replayed
          ? "Order retrieved from previous submission"
          : "Order created successfully",
        replayed: result.replayed,
        data: result.order,
      });
    } catch (error) {
      next(error);
    }
  };

  getCustomerOrders = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const query = customerOrderQuerySchema.parse(req.query);
      const result = await orderService.getCustomerOrders(actor, query);

      res.status(200).json({
        success: true,
        message: "Orders retrieved successfully",
        data: result.orders,
        pagination: {
          total: result.total,
          page: result.page,
          limit: result.limit,
          totalPages: Math.ceil(result.total / result.limit),
        },
      });
    } catch (error) {
      next(error);
    }
  };

  getCustomerOrderById = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = orderIdParamSchema.parse(req.params);
      const order = await orderService.getCustomerOrderById(actor, id);

      res.status(200).json({
        success: true,
        message: "Order retrieved successfully",
        data: order,
      });
    } catch (error) {
      next(error);
    }
  };

  cancelCustomerOrder = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = orderIdParamSchema.parse(req.params);
      const { reason } = cancelOrderSchema.parse(req.body ?? {});
      const order = await orderService.cancelCustomerOrder(actor, id, reason);

      res.status(200).json({
        success: true,
        message: "Order cancelled successfully",
        data: order,
      });
    } catch (error) {
      next(error);
    }
  };

  getStoreOrders = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const query = storeOrderQuerySchema.parse(req.query);
      const result = await orderService.getStoreOrders(actor, query);

      res.status(200).json({
        success: true,
        message: "Store orders retrieved successfully",
        data: result.orders,
        pagination: {
          total: result.total,
          page: result.page,
          limit: result.limit,
          totalPages: Math.ceil(result.total / result.limit),
        },
      });
    } catch (error) {
      next(error);
    }
  };

  getStoreOrderById = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = orderIdParamSchema.parse(req.params);
      const order = await orderService.getStoreOrderById(actor, id);

      res.status(200).json({
        success: true,
        message: "Store order retrieved successfully",
        data: order,
      });
    } catch (error) {
      next(error);
    }
  };

  updateStoreOrderStatus = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = orderIdParamSchema.parse(req.params);
      const { status, reason } = updateStoreOrderStatusSchema.parse(req.body);
      const order = await orderService.updateStoreOrderStatus(
        actor,
        id,
        status,
        reason
      );

      res.status(200).json({
        success: true,
        message: "Store order status updated successfully",
        data: order,
      });
    } catch (error) {
      next(error);
    }
  };

  getAllOrdersForAdmin = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const query = orderQuerySchema.parse(req.query);
      const result = await orderService.getAllOrdersForAdmin(actor, query);

      res.status(200).json({
        success: true,
        message: "Orders retrieved successfully",
        data: result.orders,
        pagination: {
          total: result.total,
          page: result.page,
          limit: result.limit,
          totalPages: Math.ceil(result.total / result.limit),
        },
      });
    } catch (error) {
      next(error);
    }
  };

  getOrderByIdForAdmin = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = orderIdParamSchema.parse(req.params);
      const order = await orderService.getOrderByIdForAdmin(actor, id);

      res.status(200).json({
        success: true,
        message: "Order retrieved successfully",
        data: order,
      });
    } catch (error) {
      next(error);
    }
  };

  updateStoreOrderStatusByAdmin = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id, storeId } = orderStoreParamsSchema.parse(req.params);
      const { status, reason } = updateStoreOrderStatusSchema.parse(req.body);
      const order = await orderService.updateStoreOrderStatusByAdmin(
        actor,
        id,
        storeId,
        status,
        reason
      );

      res.status(200).json({
        success: true,
        message: "Store order status updated successfully",
        data: order,
      });
    } catch (error) {
      next(error);
    }
  };

  cancelOrderByAdmin = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = orderIdParamSchema.parse(req.params);
      const { reason } = cancelOrderSchema.parse(req.body ?? {});
      const order = await orderService.cancelOrderByAdmin(actor, id, reason);

      res.status(200).json({
        success: true,
        message: "Order cancelled successfully",
        data: order,
      });
    } catch (error) {
      next(error);
    }
  };
}

export const orderController = new OrderController();
