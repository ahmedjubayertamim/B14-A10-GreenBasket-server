
import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";

import { toNodeHandler } from "better-auth/node";
import { rateLimit } from "express-rate-limit";
import type { createAuth } from "./config/auth.js";

import { env } from "./config/env.js";

import healthRoutes from "./routes/health.route.js";
import {
  createStorePublicRoutes,
  createStoreRoutes,
} from "./modules/stores/store.routes.js";
import { createStoreManagerRoutes } from "./modules/store-managers/store-manager.routes.js";
import {
  createPublicProductRoutes,
  createProductRoutes,
  createStoreProductRoutes,
  createStoreCatalogueRoutes,
} from "./modules/products/product.routes.js";
import {
  createCategoryPublicRoutes,
  createCategoryAdminMutationRoutes,
  createCategoryAdminReadRoutes,
} from "./modules/categories/category.routes.js";
import { createCartRoutes } from "./modules/cart/cart.routes.js";
import { createCustomerRoutes } from "./modules/customers/customer.routes.js";
import { createOrderRoutes } from "./modules/orders/order.routes.js";
import { createPaymentRoutes } from "./modules/payments/payment.routes.js";
import { createAdminRoutes } from "./modules/admin/admin.routes.js";
import { createUploadRoutes } from "./modules/uploads/upload.routes.js";

import {
  requireApprovedStoreManager,
  requireAuth,
  requireRole,
} from "./middleware/auth.middleware.js";

import {
  notFound,
  globalErrorHandler,
} from "./middleware/error.middleware.js";

type AuthInstance = ReturnType<typeof createAuth>;

export const createApp = (auth?: AuthInstance) => {
  const app = express();

  // Trust the first reverse-proxy hop in production / Vercel so rate limiting
  // and client IP checks work accurately behind reverse proxies.
  if (env.NODE_ENV === "production" || process.env.VERCEL === "1") {
    app.set("trust proxy", 1);
  }

  // Security middleware
  app.use(helmet());

  // CORS configuration
  app.use(
    cors({
      origin: env.CLIENT_URL,
      credentials: true,
    })
  );

  // Rate limit password-reset endpoints before Better Auth handles them
  if (auth) {
    const forgotPasswordLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 10,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        success: false,
        message: "Too many password reset requests; please try again later.",
      },
    });
    app.post("/api/auth/request-password-reset", forgotPasswordLimiter);
    app.post("/api/auth/reset-password", forgotPasswordLimiter);
  }

  // Better Auth handler MUST precede body parsers
  if (auth) {
    app.all("/api/auth/*splat", toNodeHandler(auth));
  }

  // Request parsers
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: true, limit: "1mb" }));
  app.use(cookieParser());

  // Root route
  app.get("/", (_req, res) => {
    res.status(200).json({
      success: true,
      message: "Welcome to GreenBasket REST API",
      version: "1.0.0",
    });
  });

  // Health routes
  app.use("/api/health", healthRoutes);

  // Public category catalogue (active categories only, no auth).
  app.use("/api/categories", createCategoryPublicRoutes());

  // Public store discovery & catalogue (no auth). Mounted before admin store routes.
  app.use("/api/stores", createStorePublicRoutes());
  app.use("/api/stores", createStoreCatalogueRoutes());

  // Store management routes (Admin only)
  if (auth) {
    app.use("/api/stores", createStoreRoutes(auth));
  }

  // Store manager routes (Admin and Store Manager)
  if (auth) {
    app.use("/api/store-managers", createStoreManagerRoutes(auth));
  }

  // Category management routes (Admin only)
  if (auth) {
    app.use("/api/categories", createCategoryAdminMutationRoutes(auth));
    app.use("/api/admin/categories", createCategoryAdminReadRoutes(auth));
  }

  // Super Admin dashboard & platform management routes (Admin only)
  if (auth) {
    app.use("/api/admin", createAdminRoutes(auth));
  }

  // Image upload routes (Admin and approved Store Managers)
  if (auth) {
    app.use("/api/uploads", createUploadRoutes(auth));
  }

  // Public global products catalogue (no auth). Mounted before admin /api/products routes.
  app.use("/api/products", createPublicProductRoutes());

  // Product management routes (Admin only)
  if (auth) {
    app.use("/api/products", createProductRoutes(auth));
  }

  // Store-product assignment/management routes (Admin + Store Manager; ownership in service)
  if (auth) {
    app.use("/api/store-products", createStoreProductRoutes(auth));
  }

  // Customer shopping cart routes (Customer only)
  if (auth) {
    app.use("/api/cart", createCartRoutes(auth));
  }

  // Customer management routes (Customer self-service + Admin management)
  if (auth) {
    app.use("/api/customers", createCustomerRoutes(auth));
  }

  // Order management routes (Customer checkout/history, Store Manager, Admin)
  if (auth) {
    app.use("/api/orders", createOrderRoutes(auth));
  }

  // Payment gateway routes (SSLCommerz init, order payment lookup, callbacks & IPN)
  app.use("/api/payments", createPaymentRoutes(auth));

  // Protected routes
  if (auth) {
    // Any authenticated user
    app.get(
      "/api/protected/me",
      requireAuth(auth),
      (_req, res) => {
        res.status(200).json({
          success: true,
          message: "Authenticated successfully",
          user: res.locals.authSession.user,
        });
      }
    );

    // Admin only
    app.get(
      "/api/protected/admin",
      requireAuth(auth),
      requireRole("admin"),
      (_req, res) => {
        res.status(200).json({
          success: true,
          message: "Admin access granted",
        });
      }
    );

    // Store Manager only
    app.get(
      "/api/protected/store-manager",
      requireAuth(auth),
      requireRole("store_manager"),
      requireApprovedStoreManager,
      (_req, res) => {
        res.status(200).json({
          success: true,
          message: "Store Manager access granted",
        });
      }
    );
  }

  // 404 and global error handling
  app.use(notFound);
  app.use(globalErrorHandler);

  return app;
};

// Default app instance for isolated API tests
const app = createApp();

export default app;
