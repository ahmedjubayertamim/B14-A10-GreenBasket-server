import { Router } from "express";

import type { createAuth } from "../../config/auth.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { CustomerController } from "./customer.controller.js";
import { createCustomerService } from "./customer.service.js";

type AuthInstance = ReturnType<typeof createAuth>;

export const createCustomerRoutes = (auth: AuthInstance) => {
  const router = Router();
  const controller = new CustomerController(createCustomerService(auth));

  router.use(requireAuth(auth));

  // Customer self-service endpoints (must precede /:id)
  router.get("/me", requireRole("customer"), controller.getMyProfile);
  router.patch("/me", requireRole("customer"), controller.updateMyProfile);
  router.post(
    "/me/addresses",
    requireRole("customer"),
    controller.addAddress
  );
  router.patch(
    "/me/addresses/:addressId",
    requireRole("customer"),
    controller.updateAddress
  );
  router.patch(
    "/me/addresses/:addressId/default",
    requireRole("customer"),
    controller.setDefaultAddress
  );
  router.delete(
    "/me/addresses/:addressId",
    requireRole("customer"),
    controller.removeAddress
  );

  // Admin customer management endpoints
  router.get("/", requireRole("admin"), controller.getAllCustomers);
  router.get("/:id", requireRole("admin"), controller.getCustomerById);
  router.patch(
    "/:id/status",
    requireRole("admin"),
    controller.updateCustomerStatus
  );

  return router;
};
