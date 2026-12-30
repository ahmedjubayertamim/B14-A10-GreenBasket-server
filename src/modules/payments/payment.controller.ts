import type { NextFunction, Request, Response } from "express";

import { paymentService } from "./payment.service.js";
import type { PaymentActor } from "./payment.types.js";
import {
  initSslCommerzPaymentSchema,
  paymentOrderParamSchema,
  sslCommerzCallbackSchema,
} from "./payment.validation.js";

type ControllerError = Error & { statusCode: number };

const createHttpError = (
  message: string,
  statusCode: number
): ControllerError => {
  const error = new Error(message) as ControllerError;
  error.statusCode = statusCode;
  return error;
};

const getActor = (res: Response): PaymentActor => {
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

export class PaymentController {
  initSslCommerz = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { orderId } = initSslCommerzPaymentSchema.parse(req.body ?? {});
      const result = await paymentService.initializeSslCommerzPayment(
        actor,
        orderId
      );

      res.status(200).json({
        success: true,
        message: "SSLCommerz payment session initialized",
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  getPaymentsForOrder = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { orderId } = paymentOrderParamSchema.parse(req.params);
      const payments = await paymentService.getPaymentsForOrder(actor, orderId);

      res.status(200).json({
        success: true,
        message: "Order payments retrieved successfully",
        data: payments,
      });
    } catch (error) {
      next(error);
    }
  };

  sslCommerzSuccess = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const payload = sslCommerzCallbackSchema.parse(req.body ?? {});
      const result = await paymentService.handleSuccessCallback(payload);

      // Browser POST callback: always redirect with HTTP 303 to backend-generated URL.
      res.redirect(303, result.redirectUrl);
    } catch (error) {
      next(error);
    }
  };

  sslCommerzFail = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const payload = sslCommerzCallbackSchema.parse(req.body ?? {});
      const result = await paymentService.handleFailCallback(payload);

      res.redirect(303, result.redirectUrl);
    } catch (error) {
      next(error);
    }
  };

  sslCommerzCancel = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const payload = sslCommerzCallbackSchema.parse(req.body ?? {});
      const result = await paymentService.handleCancelCallback(payload);

      res.redirect(303, result.redirectUrl);
    } catch (error) {
      next(error);
    }
  };

  sslCommerzIpn = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const payload = sslCommerzCallbackSchema.parse(req.body ?? {});
      const result = await paymentService.handleIpnCallback(payload);

      res.status(200).json({
        success: true,
        message: result.message,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };
}

export const paymentController = new PaymentController();
