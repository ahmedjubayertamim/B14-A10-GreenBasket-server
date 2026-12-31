import type { Request, Response, NextFunction } from "express";
import { fromNodeHeaders } from "better-auth/node";

import {
  type ManagerActor,
  StoreManagerService,
} from "./store-manager.service.js";

import {
  createManagerSchema,
  managerIdParamSchema,
  managerQuerySchema,
  reassignManagerSchema,
  registerManagerSchema,
  updateManagerApprovalSchema,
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

  registerManager = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const data = registerManagerSchema.parse(req.body);

      const manager = await this.service.registerManager(data);

      res.status(201).json({
        success: true,
        message:
          "Your Store Manager account has been created and is pending Admin approval.",
        data: manager,
      });
    } catch (error) {
      next(error);
    }
  };

  updateManagerApproval = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = managerIdParamSchema.parse(req.params);
      const data = updateManagerApprovalSchema.parse(req.body);

      const manager = await this.service.updateManagerApproval(
        actor,
        id,
        data
      );

      res.status(200).json({
        success: true,
        message: `Store manager application ${data.approvalStatus}`,
        data: manager,
      });
    } catch (error) {
      next(error);
    }
  };

  createManager = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const data = createManagerSchema.parse(req.body);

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
      const query = managerQuerySchema.parse(req.query);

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
      const { id } = managerIdParamSchema.parse(req.params);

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
      const { id } = managerIdParamSchema.parse(req.params);
      const data = reassignManagerSchema.parse(req.body);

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
      const { id } = managerIdParamSchema.parse(req.params);
      const data = updateManagerStatusSchema.parse(req.body);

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
      const { id } = managerIdParamSchema.parse(req.params);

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
