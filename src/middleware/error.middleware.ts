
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
  _req: Request,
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
  };

  // MongoDB duplicate-key error
  if (err?.code === 11000) {
    const duplicateField = Object.keys(
      err.keyPattern ?? {}
    )[0];

    res.status(409).json({
      success: false,
      message:
        duplicateField === "slug"
          ? "A store with this slug already exists."
          : "A record with this unique value already exists.",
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
