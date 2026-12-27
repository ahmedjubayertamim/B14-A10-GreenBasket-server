import { Router } from "express";

import type { createAuth } from "../../config/auth.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { categoryController } from "./category.controller.js";

type AuthInstance = ReturnType<typeof createAuth>;

// Public category endpoints (active categories only). Mounted at /api/categories.
export const createCategoryPublicRoutes = () => {
  const router = Router();

  router.get("/", categoryController.getPublicCategories);
  router.get("/:id", categoryController.getPublicCategoryById);

  return router;
};

// Admin category management endpoints. Mounted at /api/categories.
export const createCategoryAdminMutationRoutes = (auth: AuthInstance) => {
  const router = Router();

  router.use(requireAuth(auth));
  router.use(requireRole("admin"));

  router.post("/", categoryController.createCategory);
  router.patch("/:id", categoryController.updateCategory);
  router.delete("/:id", categoryController.deleteCategory);

  return router;
};

// Admin category read endpoints (includes inactive). Mounted at /api/admin/categories.
export const createCategoryAdminReadRoutes = (auth: AuthInstance) => {
  const router = Router();

  router.use(requireAuth(auth));
  router.use(requireRole("admin"));

  router.get("/", categoryController.getAllCategories);
  router.get("/:id", categoryController.getCategoryById);

  return router;
};
