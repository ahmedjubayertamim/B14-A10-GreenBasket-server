import type { Request, Response, NextFunction } from "express";

import { categoryService, type CategoryActor } from "./category.service.js";
import {
  categoryIdParamSchema,
  categoryQuerySchema,
  createCategorySchema,
  updateCategorySchema,
} from "./category.validation.js";

type ControllerError = Error & { statusCode: number };

const createHttpError = (
  message: string,
  statusCode: number
): ControllerError => {
  const error = new Error(message) as ControllerError;
  error.statusCode = statusCode;
  return error;
};

const getActor = (res: Response): CategoryActor => {
  const session = res.locals.authSession as
    | {
        user?: {
          id?: unknown;
          role?: unknown;
        };
      }
    | undefined;

  const user = session?.user;

  if (!user || typeof user.id !== "string") {
    throw createHttpError("Authentication required", 401);
  }

  return {
    id: user.id,
    role: typeof user.role === "string" ? user.role : "",
  };
};

export class CategoryController {
  createCategory = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const data = createCategorySchema.parse(req.body);
      const category = await categoryService.createCategory(actor, data);

      res.status(201).json({
        success: true,
        message: "Category created successfully",
        data: category,
      });
    } catch (error) {
      next(error);
    }
  };

  getAllCategories = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const query = categoryQuerySchema.parse(req.query);
      const result = await categoryService.getAllCategories(actor, query);

      res.status(200).json({
        success: true,
        message: "Categories retrieved successfully",
        data: result.categories,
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

  getCategoryById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = categoryIdParamSchema.parse(req.params);
      const category = await categoryService.getCategoryById(actor, id);

      res.status(200).json({
        success: true,
        message: "Category retrieved successfully",
        data: category,
      });
    } catch (error) {
      next(error);
    }
  };

  getPublicCategories = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const query = categoryQuerySchema.parse(req.query);
      const result = await categoryService.getPublicCategories(query);

      res.status(200).json({
        success: true,
        message: "Categories retrieved successfully",
        data: result.categories,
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

  getPublicCategoryById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = categoryIdParamSchema.parse(req.params);
      const category = await categoryService.getPublicCategoryById(id);

      res.status(200).json({
        success: true,
        message: "Category retrieved successfully",
        data: category,
      });
    } catch (error) {
      next(error);
    }
  };

  updateCategory = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = categoryIdParamSchema.parse(req.params);
      const data = updateCategorySchema.parse(req.body);
      const category = await categoryService.updateCategory(actor, id, data);

      res.status(200).json({
        success: true,
        message: "Category updated successfully",
        data: category,
      });
    } catch (error) {
      next(error);
    }
  };

  deleteCategory = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = categoryIdParamSchema.parse(req.params);
      const result = await categoryService.deleteCategory(actor, id);

      res.status(200).json({
        success: true,
        message: result.message,
      });
    } catch (error) {
      next(error);
    }
  };
}

export const categoryController = new CategoryController();
