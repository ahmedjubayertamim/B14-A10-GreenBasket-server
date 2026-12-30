import { Router } from "express";

import type { createAuth } from "../../config/auth.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { adminController } from "./admin.controller.js";

type AuthInstance = ReturnType<typeof createAuth>;

export const createAdminRoutes = (auth: AuthInstance) => {
  const router = Router();

  router.use(requireAuth(auth), requireRole("admin"));

  router.get("/overview", adminController.getOverview.bind(adminController));

  return router;
};
