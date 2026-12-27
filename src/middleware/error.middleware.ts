
import type {
  Request,
  Response,
  NextFunction,
} from "express";

import { ZodError } from "zod";

import { env } from "../config/env.js";

export const notFound = (
  req: Request,
  res: Response
): void => {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
};

export const globalErrorHandler = (
  error: unknown,
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  if (res.headersSent) {
    next(error);
    return;
  }

  // Zod validation error
  if (error instanceof ZodError) {
    const errors = error.issues.map((issue) => ({
      field: issue.path.join("."),
      message: issue.message,
    }));

    res.status(400).json({
      success: false,
      message: "Validation failed",
      errors,
    });

    return;
  }

  const err = error as Error & {
    status?: number;
    statusCode?: number;
    code?: number;
    keyPattern?: Record<string, unknown>;
    keyValue?: Record<string, unknown>;
  };

  // MongoDB duplicate-key error
  if (err?.code === 11000) {
    const duplicateFields = Object.keys(err.keyPattern ?? err.keyValue ?? {});
    const duplicateField = duplicateFields[0];
    const requestPath = req?.originalUrl ?? req?.url ?? "";

    // Keep the established store-specific message for store routes (and
    // middleware unit calls without a request path), while using accurate
    // product/store-product messages on product API routes.
    let message = "A record with this unique value already exists.";

    if (duplicateField === "slug") {
      if (!requestPath || requestPath.startsWith("/api/stores")) {
        message = "A store with this slug already exists.";
      } else if (requestPath.startsWith("/api/products")) {
        message = "A product with this slug already exists.";
      } else if (
        requestPath.startsWith("/api/categories") ||
        requestPath.startsWith("/api/admin/categories")
      ) {
        message = "A category with this slug already exists.";
      }
    } else if (
      duplicateField === "sku" &&
      requestPath.startsWith("/api/products")
    ) {
      message = "A product with this SKU already exists.";
    } else if (
      duplicateFields.includes("storeId") &&
      duplicateFields.includes("productId") &&
      requestPath.startsWith("/api/store-products")
    ) {
      message = "This product is already assigned to the store.";
    }

    res.status(409).json({
      success: false,
      message,
    });

    return;
  }

  const candidate = err?.statusCode ?? err?.status;

  const statusCode =
    typeof candidate === "number" &&
    Number.isInteger(candidate) &&
    candidate >= 400 &&
    candidate <= 599
      ? candidate
      : 500;

  console.error(error);

  res.status(statusCode).json({
    success: false,
    message:
      statusCode >= 500
        ? "Internal server error"
        : err?.message || "Request failed",

    ...(env.NODE_ENV === "development" && {
      stack: err?.stack,
    }),
  });
};
