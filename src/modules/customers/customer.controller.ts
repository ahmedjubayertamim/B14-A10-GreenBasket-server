import type { Request, Response, NextFunction } from "express";

import type { CustomerActor } from "./customer.types.js";
import type { CustomerService } from "./customer.service.js";
import {
  addressIdParamSchema,
  createCustomerAddressSchema,
  customerIdParamSchema,
  customerQuerySchema,
  updateCustomerAddressSchema,
  updateCustomerProfileSchema,
  updateCustomerStatusSchema,
} from "./customer.validation.js";

type ControllerError = Error & { statusCode: number };

const createHttpError = (
  message: string,
  statusCode: number
): ControllerError => {
  const error = new Error(message) as ControllerError;
  error.statusCode = statusCode;
  return error;
};

const getActor = (res: Response): CustomerActor => {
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

export class CustomerController {
  constructor(private readonly customerService: CustomerService) {}

  getMyProfile = async (
    _req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const customer = await this.customerService.getMyProfile(actor);

      res.status(200).json({
        success: true,
        message: "Customer profile retrieved successfully",
        data: customer,
      });
    } catch (error) {
      next(error);
    }
  };

  updateMyProfile = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const data = updateCustomerProfileSchema.parse(req.body);
      const customer = await this.customerService.updateMyProfile(actor, data);

      res.status(200).json({
        success: true,
        message: "Customer profile updated successfully",
        data: customer,
      });
    } catch (error) {
      next(error);
    }
  };

  addAddress = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const data = createCustomerAddressSchema.parse(req.body);
      const customer = await this.customerService.addAddress(actor, data);

      res.status(201).json({
        success: true,
        message: "Delivery address added successfully",
        data: customer,
      });
    } catch (error) {
      next(error);
    }
  };

  updateAddress = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { addressId } = addressIdParamSchema.parse(req.params);
      const data = updateCustomerAddressSchema.parse(req.body);
      const customer = await this.customerService.updateAddress(
        actor,
        addressId,
        data
      );

      res.status(200).json({
        success: true,
        message: "Delivery address updated successfully",
        data: customer,
      });
    } catch (error) {
      next(error);
    }
  };

  setDefaultAddress = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { addressId } = addressIdParamSchema.parse(req.params);
      const customer = await this.customerService.setDefaultAddress(
        actor,
        addressId
      );

      res.status(200).json({
        success: true,
        message: "Default delivery address updated successfully",
        data: customer,
      });
    } catch (error) {
      next(error);
    }
  };

  removeAddress = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { addressId } = addressIdParamSchema.parse(req.params);
      const customer = await this.customerService.removeAddress(
        actor,
        addressId
      );

      res.status(200).json({
        success: true,
        message: "Delivery address removed successfully",
        data: customer,
      });
    } catch (error) {
      next(error);
    }
  };

  getAllCustomers = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const query = customerQuerySchema.parse(req.query);
      const result = await this.customerService.getAllCustomers(actor, query);

      res.status(200).json({
        success: true,
        message: "Customers retrieved successfully",
        data: result.customers,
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

  getCustomerById = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = customerIdParamSchema.parse(req.params);
      const customer = await this.customerService.getCustomerById(actor, id);

      res.status(200).json({
        success: true,
        message: "Customer retrieved successfully",
        data: customer,
      });
    } catch (error) {
      next(error);
    }
  };

  updateCustomerStatus = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const actor = getActor(res);
      const { id } = customerIdParamSchema.parse(req.params);
      const data = updateCustomerStatusSchema.parse(req.body);
      const customer = await this.customerService.updateCustomerStatus(
        actor,
        id,
        data,
        req.headers
      );

      res.status(200).json({
        success: true,
        message: "Customer status updated successfully",
        data: customer,
      });
    } catch (error) {
      next(error);
    }
  };
}
