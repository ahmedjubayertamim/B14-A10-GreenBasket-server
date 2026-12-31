import type { Request, Response, NextFunction } from "express";
import { z } from "zod";

import { productService, type ProductActor } from "./product.service.js";
import {
  createProductSchema,
  productIdParamSchema,
  productQuerySchema,
  updateProductSchema,
} from "./product.validation.js";
import {
  assignProductToAllStoresSchema,
  createStoreProductSchema,
  customerCatalogueQuerySchema,
  storeProductQuerySchema,
  updateStoreProductSchema,
} from "./store-product.validation.js";
import { objectIdSchema } from "../../utils/object-id.js";

type ControllerError = Error & { statusCode: number };

const createHttpError = (
  message: string,
  statusCode: number
): ControllerError => {
  const error = new Error(message) as ControllerError;
  error.statusCode = statusCode;
  return error;
};

const getActor = (res: Response): ProductActor => {
  const session = res.locals.authSession as
    | {
        user?: {
          id?: unknown;
          role?: unknown;
          storeId?: unknown;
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
    storeId: typeof user.storeId === "string" ? user.storeId : null,
  };
};

const storeProductIdParamSchema = z.strictObject({
  id: objectIdSchema,
});

const pricingSchema = z
  .strictObject({
    sellingPrice: createStoreProductSchema.shape.sellingPrice.optional(),
    costPrice: createStoreProductSchema.shape.costPrice.optional(),
  })
  .refine(
    (data) => data.sellingPrice !== undefined || data.costPrice !== undefined,
    { message: "At least one pricing field must be provided" }
  );

// Remove the create-only default on lowStockThreshold so an empty PATCH
// body cannot silently reset the threshold to "0".
const inventoryThresholdSchema = createStoreProductSchema.shape.lowStockThreshold.removeDefault();

const inventorySchema = z
  .strictObject({
    stockQuantity: createStoreProductSchema.shape.stockQuantity.optional(),
    lowStockThreshold: inventoryThresholdSchema.optional(),
  })
  .refine(
    (data) =>
      data.stockQuantity !== undefined || data.lowStockThreshold !== undefined,
    { message: "At least one inventory field must be provided" }
  );

const availabilitySchema = z.strictObject({
  availability: z.enum(["available", "out_of_stock", "unavailable"]),
});

const featuredSchema = z.strictObject({
  isFeatured: z.boolean(),
});

const storeCatalogueParamSchema = z.strictObject({
  storeId: objectIdSchema,
});

const storeCatalogueItemParamSchema = z.strictObject({
  storeId: objectIdSchema,
  productId: objectIdSchema,
});

export class ProductController {
  createProduct = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const data = createProductSchema.parse(req.body);
      const product = await productService.createProduct(actor, data);

      res.status(201).json({
        success: true,
        message: "Product created successfully",
        data: product,
      });
    } catch (error) {
      next(error);
    }
  };

  getAllProducts = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const query = productQuerySchema.parse(req.query);
      const result = await productService.getAllProducts(actor, query);

      res.status(200).json({
        success: true,
        message: "Products retrieved successfully",
        data: result.products,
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

  getProductById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = productIdParamSchema.parse(req.params);
      const product = await productService.getProductById(actor, id);

      res.status(200).json({
        success: true,
        message: "Product retrieved successfully",
        data: product,
      });
    } catch (error) {
      next(error);
    }
  };

  updateProduct = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = productIdParamSchema.parse(req.params);
      const data = updateProductSchema.parse(req.body);
      const product = await productService.updateProduct(actor, id, data);

      res.status(200).json({
        success: true,
        message: "Product updated successfully",
        data: product,
      });
    } catch (error) {
      next(error);
    }
  };

  archiveProduct = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = productIdParamSchema.parse(req.params);
      const product = await productService.archiveProduct(actor, id);

      res.status(200).json({
        success: true,
        message: "Product archived successfully",
        data: product,
      });
    } catch (error) {
      next(error);
    }
  };

  deleteProduct = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = productIdParamSchema.parse(req.params);
      const result = await productService.deleteProduct(actor, id);

      res.status(200).json({
        success: true,
        message: result.message,
      });
    } catch (error) {
      next(error);
    }
  };

  // Store-product management endpoints
  assignProductToAllStores = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const data = assignProductToAllStoresSchema.parse(req.body);
      const summary = await productService.assignProductToAllStores(actor, data);

      res.status(200).json({
        success: true,
        message: `Product assigned to ${summary.assignedCount} branch${summary.assignedCount === 1 ? "" : "es"}${summary.skippedCount > 0 ? ` (${summary.skippedCount} already assigned)` : ""}`,
        data: summary,
      });
    } catch (error) {
      next(error);
    }
  };

  assignProductToStore = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const data = createStoreProductSchema.parse(req.body);
      const assignment = await productService.assignProductToStore(actor, data);

      res.status(201).json({
        success: true,
        message: "Product assigned to store successfully",
        data: assignment,
      });
    } catch (error) {
      next(error);
    }
  };

  getStoreProducts = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const query = storeProductQuerySchema.parse(req.query);
      const result = await productService.getStoreProducts(actor, query);

      res.status(200).json({
        success: true,
        message: "Store products retrieved successfully",
        data: result.storeProducts,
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

  getStoreProductById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = storeProductIdParamSchema.parse(req.params);
      const assignment = await productService.getStoreProductByIdForActor(actor, id);

      res.status(200).json({
        success: true,
        message: "Store product retrieved successfully",
        data: assignment,
      });
    } catch (error) {
      next(error);
    }
  };

  updateStoreProduct = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = storeProductIdParamSchema.parse(req.params);
      const data = updateStoreProductSchema.parse(req.body);
      const assignment = await productService.updateStoreProduct(actor, id, data);

      res.status(200).json({
        success: true,
        message: "Store product updated successfully",
        data: assignment,
      });
    } catch (error) {
      next(error);
    }
  };

  updateStoreProductPricing = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = storeProductIdParamSchema.parse(req.params);
      const data = pricingSchema.parse(req.body);
      const assignment = await productService.updateStoreProductPricing(actor, id, data);

      res.status(200).json({
        success: true,
        message: "Store product pricing updated successfully",
        data: assignment,
      });
    } catch (error) {
      next(error);
    }
  };

  updateStoreProductInventory = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = storeProductIdParamSchema.parse(req.params);
      const data = inventorySchema.parse(req.body);
      const assignment = await productService.updateStoreProductInventory(actor, id, data);

      res.status(200).json({
        success: true,
        message: "Store product inventory updated successfully",
        data: assignment,
      });
    } catch (error) {
      next(error);
    }
  };

  updateStoreProductAvailability = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = storeProductIdParamSchema.parse(req.params);
      const data = availabilitySchema.parse(req.body);
      const assignment = await productService.updateStoreProductAvailability(actor, id, data.availability);

      res.status(200).json({
        success: true,
        message: "Store product availability updated successfully",
        data: assignment,
      });
    } catch (error) {
      next(error);
    }
  };

  updateStoreProductFeatured = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = storeProductIdParamSchema.parse(req.params);
      const data = featuredSchema.parse(req.body);
      const assignment = await productService.updateStoreProductFeatured(actor, id, data.isFeatured);

      res.status(200).json({
        success: true,
        message: "Store product featured status updated successfully",
        data: assignment,
      });
    } catch (error) {
      next(error);
    }
  };

  removeStoreProduct = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = storeProductIdParamSchema.parse(req.params);
      const result = await productService.removeStoreProduct(actor, id);

      res.status(200).json({
        success: true,
        message: result.message,
      });
    } catch (error) {
      next(error);
    }
  };

  // Public/customer catalogue endpoints
  getPublicProducts = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = productQuerySchema.parse(req.query);
      const { status: _ignoredStatus, ...query } = parsed;
      const result = await productService.getPublicProducts(query);

      res.status(200).json({
        success: true,
        message: "Products retrieved successfully",
        data: result.products,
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

  getStoreProductsForCustomer = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { storeId } = storeCatalogueParamSchema.parse(req.params);
      const query = customerCatalogueQuerySchema.parse({ ...req.query, storeId });
      const result = await productService.getStoreProductsForCustomer({
        ...query,
        storeId,
      });

      res.status(200).json({
        success: true,
        message: "Store products retrieved successfully",
        data: result.storeProducts,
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

  getStoreProductForCustomer = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { storeId, productId } = storeCatalogueItemParamSchema.parse(req.params);
      const product = await productService.getStoreProductForCustomer(storeId, productId);

      res.status(200).json({
        success: true,
        message: "Store product retrieved successfully",
        data: product,
      });
    } catch (error) {
      next(error);
    }
  };
}

export const productController = new ProductController();
