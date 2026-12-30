import { Router } from "express";
import { rateLimit } from "express-rate-limit";

import type { createAuth } from "../../config/auth.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { paymentController } from "./payment.controller.js";

type AuthInstance = ReturnType<typeof createAuth>;

const browserCallbackLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many payment callback requests; please try again later.",
  },
});

// Higher limit for server-to-server IPN notifications so legitimate retries are not blocked.
const ipnCallbackLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many IPN requests; please try again later.",
  },
});

export const createPaymentRoutes = (auth?: AuthInstance) => {
  const router = Router();

  // SSLCommerz gateway callbacks & IPN (no session cookie; verified server-side)
  router.post(
    "/sslcommerz/success",
    browserCallbackLimiter,
    paymentController.sslCommerzSuccess
  );
  router.post(
    "/sslcommerz/fail",
    browserCallbackLimiter,
    paymentController.sslCommerzFail
  );
  router.post(
    "/sslcommerz/cancel",
    browserCallbackLimiter,
    paymentController.sslCommerzCancel
  );
  router.post(
    "/sslcommerz/ipn",
    ipnCallbackLimiter,
    paymentController.sslCommerzIpn
  );

  if (auth) {
    // Customer initiates payment for their own eligible order
    router.post(
      "/sslcommerz/init",
      requireAuth(auth),
      requireRole("customer"),
      paymentController.initSslCommerz
    );

    // Customer (own order) or Admin inspects payment history for an order
    router.get(
      "/orders/:orderId",
      requireAuth(auth),
      requireRole("customer", "admin"),
      paymentController.getPaymentsForOrder
    );
  }

  return router;
};
