import type { NextFunction, Request, Response } from "express";

import { adminService } from "./admin.service.js";
import { adminOverviewQuerySchema } from "./admin.validation.js";

export class AdminController {
  async getOverview(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const query = adminOverviewQuerySchema.parse(req.query);
      const data = await adminService.getOverview(query.days);

      res.status(200).json({
        success: true,
        message: "Admin overview retrieved successfully",
        data,
      });
    } catch (error) {
      next(error);
    }
  }
}

export const adminController = new AdminController();
