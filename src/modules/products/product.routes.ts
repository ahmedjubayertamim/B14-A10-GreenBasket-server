import { Router } from "express";

import type { createAuth } from "../../config/auth.js";
import {
  requireApprovedStoreManager,
  requireAuth,
  requireRole,
} from "../../middleware/auth.middleware.js";
import { productController } from "./product.controller.js";

type AuthInstance = ReturnType<typeof createAuth>;

// Public/customer global products catalogue (no auth). Mounted under /api/products.
export const createPublicProductRoutes = () => {
  const router = Router();

  router.get("/public", productController.getPublicProducts);

  return router;
};

export const createProductRoutes = (auth: AuthInstance) => {
  const router = Router();

  // Global product catalogue management is admin-only.
  router.use(requireAuth(auth));
  router.use(requireRole("admin"));

  router.post("/", productController.createProduct);
  router.get("/", productController.getAllProducts);
  router.get("/:id", productController.getProductById);
  router.patch("/:id", productController.updateProduct);
  router.patch("/:id/archive", productController.archiveProduct);
  router.delete("/:id", productController.deleteProduct);

  return router;
};

export const createStoreProductRoutes = (auth: AuthInstance) => {
  const router = Router();

  // Store-product management: authenticated admin or store manager.
  // Fine-grained store ownership is enforced in ProductService.
  router.use(requireAuth(auth));
  router.use(requireRole("admin", "store_manager"));
  router.use(requireApprovedStoreManager);

  router.post(
    "/assign-all",
    requireRole("admin"),
    productController.assignProductToAllStores
  );
  router.post("/", productController.assignProductToStore);
  router.get("/", productController.getStoreProducts);
  router.get("/:id", productController.getStoreProductById);
  router.patch("/:id", productController.updateStoreProduct);
  router.patch("/:id/pricing", productController.updateStoreProductPricing);
  router.patch("/:id/inventory", productController.updateStoreProductInventory);
  router.patch("/:id/availability", productController.updateStoreProductAvailability);
  router.patch("/:id/featured", productController.updateStoreProductFeatured);
  router.delete("/:id", productController.removeStoreProduct);

  return router;
};

// Public/customer catalogue endpoints (no auth). Mounted under /api/stores.
export const createStoreCatalogueRoutes = () => {
  const router = Router();

  router.get("/:storeId/products", productController.getStoreProductsForCustomer);
  router.get("/:storeId/products/:productId", productController.getStoreProductForCustomer);

  return router;
};
