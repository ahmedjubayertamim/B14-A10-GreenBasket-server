import { Router } from "express";

import type { createAuth } from "../../config/auth.js";

import {
  requireAuth,
  requireRole,
} from "../../middleware/auth.middleware.js";

import { createStoreManagerService } from "./store-manager.service.js";
import { createStoreManagerController } from "./store-manager.controller.js";

type AuthInstance = ReturnType<typeof createAuth>;

export const createStoreManagerRoutes = (auth: AuthInstance) => {
  const router = Router();
  const service = createStoreManagerService(auth);
  const controller = createStoreManagerController(service);

  // All store manager routes require authentication.
  router.use(requireAuth(auth));

  router.post("/", requireRole("admin"), controller.createManager);

  router.get("/", requireRole("admin"), controller.getManagers);

  // Register /me before /:id so "me" is not matched as a manager ID.
  router.get("/me", requireRole("store_manager"), controller.getOwnProfile);

  router.get(
    "/:id",
    requireRole("admin", "store_manager"),
    controller.getManagerById
  );

  router.patch(
    "/:id/store",
    requireRole("admin"),
    controller.reassignManager
  );

  router.patch(
    "/:id/status",
    requireRole("admin"),
    controller.updateManagerStatus
  );

  router.delete("/:id", requireRole("admin"), controller.deleteManager);

  return router;
};
