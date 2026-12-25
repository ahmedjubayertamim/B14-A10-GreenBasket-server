
import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";

import { env } from "./config/env.js";
import healthRoutes from "./routes/health.route.js";

import {
  notFound,
  globalErrorHandler,
} from "./middleware/error.middleware.js";

const app = express();

// Security middleware
app.use(helmet());

// CORS configuration
app.use(
  cors({
    origin: env.CLIENT_URL,
    credentials: true,
  })
);

// Request parsers
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Root route
app.get("/", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "Welcome to GreenBasket REST API",
    version: "1.0.0",
  });
});

// API routes
app.use("/api/health", healthRoutes);

// Error handling
app.use(notFound);
app.use(globalErrorHandler);

export default app;
