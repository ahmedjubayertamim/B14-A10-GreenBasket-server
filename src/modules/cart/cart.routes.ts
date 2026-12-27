import { Router } from "express";

import type { createAuth } from "../../config/auth.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { cartController } from "./cart.controller.js";

type AuthInstance = ReturnType<typeof createAuth>;

export const createCartRoutes = (auth: AuthInstance) => {
  const router = Router();

  router.use(requireAuth(auth));
  router.use(requireRole("customer"));

  router.get("/", cartController.getCart);
  router.post("/items", cartController.addItem);
  router.patch("/items/:storeId/:productId", cartController.updateItemQuantity);
  router.delete("/items/:storeId/:productId", cartController.removeItem);
  router.delete("/", cartController.clearCart);
  router.post("/validate", cartController.validateCart);

  return router;
};
