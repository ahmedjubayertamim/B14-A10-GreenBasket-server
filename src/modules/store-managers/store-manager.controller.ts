import type { Request, Response, NextFunction } from "express";
import { fromNodeHeaders } from "better-auth/node";
import type { z } from "zod";

import {
  type ManagerActor,
  StoreManagerService,
} from "./store-manager.service.js";

import {
  createManagerSchema,
  managerIdParamSchema,
  managerQuerySchema,
  reassignManagerSchema,
  updateManagerStatusSchema,
} from "./store-manager.validation.js";

type ControllerError = Error & { statusCode: number };

const createHttpError = (
  message: string,
  statusCode: number
): ControllerError => {
  const error = new Error(message) as ControllerError;

  error.statusCode = statusCode;

  return error;
};

const parseWithSchema = <TSchema extends z.ZodType>(
  schema: TSchema,
  input: unknown
): z.infer<TSchema> => {
  const result = schema.safeParse(input);

  if (!result.success) {
    const message =
      result.error.issues
        .map((issue) =>
          issue.path.length > 0
            ? `${issue.path.join(".")}: ${issue.message}`
            : issue.message
        )
        .join("; ") || "Invalid request data";

    throw createHttpError(message, 400);
  }

  return result.data;
};

const getActor = (res: Response): ManagerActor => {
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

export class StoreManagerController {
  constructor(private readonly service: StoreManagerService) {}

  createManager = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const data = parseWithSchema(createManagerSchema, req.body);

      const manager = await this.service.createManager(
        data,
        fromNodeHeaders(req.headers)
      );

      res.status(201).json({
        success: true,
        message: "Store manager created successfully",
        data: manager,
      });
    } catch (error) {
      next(error);
    }
  };

  getManagers = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const query = parseWithSchema(managerQuerySchema, req.query);

      const result = await this.service.getManagers(actor, query);

      res.status(200).json({
        success: true,
        message: "Store managers retrieved successfully",
        data: result.managers,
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

  getOwnProfile = async (
    _req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);

      const manager = await this.service.getOwnProfile(actor);

      res.status(200).json({
        success: true,
        message: "Store manager profile retrieved successfully",
        data: manager,
      });
    } catch (error) {
      next(error);
    }
  };

  getManagerById = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = parseWithSchema(managerIdParamSchema, req.params);

      const manager = await this.service.getManagerById(actor, id);

      res.status(200).json({
        success: true,
        message: "Store manager retrieved successfully",
        data: manager,
      });
    } catch (error) {
      next(error);
    }
  };

  reassignManager = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = parseWithSchema(managerIdParamSchema, req.params);
      const data = parseWithSchema(reassignManagerSchema, req.body);

      const manager = await this.service.reassignManager(
        actor,
        id,
        data,
        fromNodeHeaders(req.headers)
      );

      res.status(200).json({
        success: true,
        message: "Store manager reassigned successfully",
        data: manager,
      });
    } catch (error) {
      next(error);
    }
  };

  updateManagerStatus = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = parseWithSchema(managerIdParamSchema, req.params);
      const data = parseWithSchema(updateManagerStatusSchema, req.body);

      const manager = await this.service.updateManagerStatus(
        actor,
        id,
        data,
        fromNodeHeaders(req.headers)
      );

      res.status(200).json({
        success: true,
        message: "Store manager status updated successfully",
        data: manager,
      });
    } catch (error) {
      next(error);
    }
  };

  deleteManager = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = parseWithSchema(managerIdParamSchema, req.params);

      const result = await this.service.deleteManager(
        actor,
        id,
        fromNodeHeaders(req.headers)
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

export const createStoreManagerController = (
  service: StoreManagerService
): StoreManagerController => new StoreManagerController(service);
