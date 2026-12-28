
import type { Request, Response, NextFunction } from "express";

import { storeService } from "./store.service.js";

import {
  createStoreSchema,
  publicStoreQuerySchema,
  storeIdParamSchema,
  storeQuerySchema,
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
      const query = storeQuerySchema.parse(req.query);

      const result = await storeService.getAllStores(query);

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

  getPublicStores = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const query = publicStoreQuerySchema.parse(req.query);

      const result = await storeService.getPublicStores(query);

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

  getPublicStoreById = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const { id } = storeIdParamSchema.parse(req.params);

      const store = await storeService.getPublicStoreById(id);

      res.status(200).json({
        success: true,
        message: "Store retrieved successfully",
        data: store,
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
      const { id } = storeIdParamSchema.parse(req.params);

      const store = await storeService.getStoreById(id);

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
      const { id } = storeIdParamSchema.parse(req.params);
      const data = updateStoreSchema.parse(req.body);

      const store = await storeService.updateStore(id, data);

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
      const { id } = storeIdParamSchema.parse(req.params);

      const result = await storeService.deleteStore(id);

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
