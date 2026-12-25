
import type { Request, Response, NextFunction } from "express";

import { storeService } from "./store.service.js";

import {
  createStoreSchema,
  updateStoreSchema,
} from "./store.validation.js";

export class StoreController {
  createStore = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const data = createStoreSchema.parse(req.body);

      const store = await storeService.createStore(data);

      res.status(201).json({
        success: true,
        message: "Store created successfully",
        data: store,
      });
    } catch (error) {
      next(error);
    }
  };

  getAllStores = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const result = await storeService.getAllStores({
        status: req.query.status as
          | "active"
          | "inactive"
          | "suspended"
          | undefined,
        search: req.query.search as string | undefined,
        page: Number(req.query.page) || 1,
        limit: Number(req.query.limit) || 10,
      });

      res.status(200).json({
        success: true,
        message: "Stores retrieved successfully",
        data: result.stores,
        pagination: {
          total: result.total,
          page: result.page,
          limit: result.limit,
          totalPages: Math.ceil(result.total / result.limit),
        },
      });
    } catch (error) {
      next(error);
    }
  };

  getStoreById = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const store = await storeService.getStoreById(
        req.params.id as string
      );

      res.status(200).json({
        success: true,
        message: "Store retrieved successfully",
        data: store,
      });
    } catch (error) {
      next(error);
    }
  };

  updateStore = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const data = updateStoreSchema.parse(req.body);

      const store = await storeService.updateStore(
        req.params.id as string,
        data
      );

      res.status(200).json({
        success: true,
        message: "Store updated successfully",
        data: store,
      });
    } catch (error) {
      next(error);
    }
  };

  deleteStore = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const result = await storeService.deleteStore(
        req.params.id as string
      );

      res.status(200).json({
        success: true,
        message: result.message,
      });
    } catch (error) {
      next(error);
    }
  };
}

export const storeController = new StoreController();
