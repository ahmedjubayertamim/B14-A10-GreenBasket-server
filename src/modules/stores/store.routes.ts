
import { Router } from "express";

import { storeController } from "./store.controller.js";

import {
  requireAuth,
  requireRole,
} from "../../middleware/auth.middleware.js";

import type { createAuth } from "../../config/auth.js";

type AuthInstance = ReturnType<typeof createAuth>;

// Public active-store discovery endpoints (no auth). Mounted at /api/stores
// BEFORE admin store routes so /public and /public/:id never hit /:id.
export const createStorePublicRoutes = () => {
  const router = Router();

  router.get("/public", storeController.getPublicStores);
  router.get("/public/:id", storeController.getPublicStoreById);

  return router;
};

export const createStoreRoutes = (auth: AuthInstance) => {
  const router = Router();

  // All store management routes require authentication
  // and admin privileges.
  router.use(requireAuth(auth));
  router.use(requireRole("admin"));

  router.post("/", storeController.createStore);

  router.get("/", storeController.getAllStores);

  router.get("/:id", storeController.getStoreById);

  router.patch("/:id", storeController.updateStore);

  router.delete("/:id", storeController.deleteStore);

  return router;
};
