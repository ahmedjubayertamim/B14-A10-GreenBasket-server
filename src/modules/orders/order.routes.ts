import { Router } from "express";

import type { createAuth } from "../../config/auth.js";
import {
  requireApprovedStoreManager,
  requireAuth,
  requireRole,
} from "../../middleware/auth.middleware.js";
import { orderController } from "./order.controller.js";

type AuthInstance = ReturnType<typeof createAuth>;

export const createOrderRoutes = (auth: AuthInstance) => {
  const router = Router();

  router.use(requireAuth(auth));

  // Customer endpoints (static paths must precede /:id)
  router.post("/", requireRole("customer"), orderController.createOrder);
  router.get("/me", requireRole("customer"), orderController.getCustomerOrders);
  router.get(
    "/me/:id",
    requireRole("customer"),
    orderController.getCustomerOrderById
  );
  router.patch(
    "/me/:id/cancel",
    requireRole("customer"),
    orderController.cancelCustomerOrder
  );

  // Store manager endpoints (isolated to manager's assigned storeId)
  router.get(
    "/store",
    requireRole("store_manager"),
    requireApprovedStoreManager,
    orderController.getStoreOrders
  );
  router.get(
    "/store/:id",
    requireRole("store_manager"),
    requireApprovedStoreManager,
    orderController.getStoreOrderById
  );
  router.patch(
    "/store/:id/status",
    requireRole("store_manager"),
    requireApprovedStoreManager,
    orderController.updateStoreOrderStatus
  );

  // Admin endpoints (cross-store management)
  router.get("/", requireRole("admin"), orderController.getAllOrdersForAdmin);
  router.get(
    "/:id",
    requireRole("admin"),
    orderController.getOrderByIdForAdmin
  );
  router.patch(
    "/:id/stores/:storeId/status",
    requireRole("admin"),
    orderController.updateStoreOrderStatusByAdmin
  );
  router.patch(
    "/:id/cancel",
    requireRole("admin"),
    orderController.cancelOrderByAdmin
  );

  return router;
};
