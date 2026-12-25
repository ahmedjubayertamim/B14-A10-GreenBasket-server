
import { Router } from "express";
import { isDatabaseConnected } from "../config/database.js";

const router = Router();

router.get("/", (_req, res) => {
  const databaseConnected = isDatabaseConnected();

  res.status(databaseConnected ? 200 : 503).json({
    success: databaseConnected,
    message: databaseConnected
      ? "GreenBasket API is running"
      : "Database connection unavailable",
    data: {
      status: databaseConnected ? "healthy" : "unavailable",
      database: databaseConnected ? "connected" : "disconnected",
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
    },
  });
});

export default router;
