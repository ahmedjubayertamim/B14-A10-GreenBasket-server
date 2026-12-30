import type { IncomingHttpHeaders } from "node:http";
import { fromNodeHeaders } from "better-auth/node";

import type { createAuth } from "../../config/auth.js";
import { isValidObjectId } from "../../utils/object-id.js";
import { hasRole } from "../../utils/roles.js";

import {
  CustomerRepository,
  customerRepository as defaultCustomerRepository,
} from "./customer.repository.js";
import type {
  CreateCustomerAddressInput,
  Customer,
  CustomerAccountStatus,
  CustomerActor,
  CustomerAddress,
  CustomerAuthRecord,
  CustomerListResult,
  CustomerProfileRecord,
  CustomerQuery,
  CustomerSummary,
  UpdateCustomerAddressInput,
  UpdateCustomerProfileInput,
  UpdateCustomerStatusInput,
} from "./customer.types.js";

type AuthInstance = ReturnType<typeof createAuth>;
type ServiceError = Error & { statusCode: number };

const createServiceError = (
  message: string,
  statusCode: number
): ServiceError => {
  const error = new Error(message) as ServiceError;
  error.statusCode = statusCode;
  return error;
};

const deriveStatus = (user: CustomerAuthRecord): CustomerAccountStatus =>
  user.banned ? "banned" : "active";

const toCustomerSummary = (user: CustomerAuthRecord): CustomerSummary => ({
  id: user._id,
  name: user.name,
  email: user.email,
  status: deriveStatus(user),
  ...(user.banReason !== undefined && { banReason: user.banReason }),
  ...(user.banExpires !== undefined && { banExpires: user.banExpires }),
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
});

const toCustomerDTO = (
  user: CustomerAuthRecord,
  profile: CustomerProfileRecord | null
): Customer => {
  const addresses = profile?.addresses ?? [];
  const defaultAddress =
    addresses.find((addr) => addr.isDefault) ?? addresses[0] ?? null;

  return {
    id: user._id,
    name: user.name,
    email: user.email,
    ...(profile?.phone !== undefined && { phone: profile.phone }),
    status: deriveStatus(user),
    ...(user.banReason !== undefined && { banReason: user.banReason }),
    ...(user.banExpires !== undefined && { banExpires: user.banExpires }),
    addresses,
    defaultAddressId: defaultAddress ? defaultAddress.id : null,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
};

export interface CustomerAuthApi {
  banUser(input: {
    body: { userId: string; banReason?: string };
    headers: Headers;
  }): Promise<unknown>;
  unbanUser(input: {
    body: { userId: string };
    headers: Headers;
  }): Promise<unknown>;
}

export class CustomerService {
  constructor(
    private readonly authApi?: CustomerAuthApi,
    private readonly customerRepository: Pick<
      CustomerRepository,
      | "findAuthUserById"
      | "findAllAuthUsers"
      | "updateAuthUserName"
      | "findProfileById"
      | "ensureProfile"
      | "updateProfilePhone"
      | "addAddress"
      | "updateAddress"
      | "setDefaultAddress"
      | "removeAddress"
    > = defaultCustomerRepository
  ) {}

  private assertAdmin(actor: CustomerActor): void {
    if (!hasRole(actor.role, ["admin"])) {
      throw createServiceError(
        "You do not have permission to manage customers",
        403
      );
    }
  }

  private async assertActiveCustomerActor(
    actor: CustomerActor
  ): Promise<CustomerAuthRecord> {
    if (!hasRole(actor.role, ["customer"])) {
      throw createServiceError(
        "Only customers can access customer profile resources",
        403
      );
    }

    if (!isValidObjectId(actor.id)) {
      throw createServiceError("Invalid customer id format", 400);
    }

    const user = await this.customerRepository.findAuthUserById(actor.id);
    if (!user) {
      throw createServiceError("Customer account not found", 404);
    }

    if (user.banned) {
      throw createServiceError("Customer account is suspended", 403);
    }

    return user;
  }

  // ── Customer self-service ────────────────────────────────────────────────

  async getMyProfile(actor: CustomerActor): Promise<Customer> {
    const user = await this.assertActiveCustomerActor(actor);
    const profile = await this.customerRepository.ensureProfile(user._id);
    return toCustomerDTO(user, profile);
  }

  async updateMyProfile(
    actor: CustomerActor,
    data: UpdateCustomerProfileInput
  ): Promise<Customer> {
    let user = await this.assertActiveCustomerActor(actor);

    if (data.name !== undefined) {
      const updatedUser = await this.customerRepository.updateAuthUserName(
        user._id,
        data.name
      );
      if (!updatedUser) {
        throw createServiceError("Customer account not found", 404);
      }
      user = updatedUser;
    }

    const profile =
      data.phone !== undefined
        ? await this.customerRepository.updateProfilePhone(user._id, data.phone)
        : await this.customerRepository.ensureProfile(user._id);

    return toCustomerDTO(user, profile);
  }

  async addAddress(
    actor: CustomerActor,
    data: CreateCustomerAddressInput
  ): Promise<Customer> {
    const user = await this.assertActiveCustomerActor(actor);
    const profile = await this.customerRepository.addAddress(user._id, data);
    return toCustomerDTO(user, profile);
  }

  async updateAddress(
    actor: CustomerActor,
    addressId: string,
    data: UpdateCustomerAddressInput
  ): Promise<Customer> {
    const user = await this.assertActiveCustomerActor(actor);
    if (!isValidObjectId(addressId)) {
      throw createServiceError("Invalid address id format", 400);
    }

    const profile = await this.customerRepository.updateAddress(
      user._id,
      addressId,
      data
    );
    if (!profile) {
      throw createServiceError("Delivery address not found", 404);
    }

    return toCustomerDTO(user, profile);
  }

  async setDefaultAddress(
    actor: CustomerActor,
    addressId: string
  ): Promise<Customer> {
    const user = await this.assertActiveCustomerActor(actor);
    if (!isValidObjectId(addressId)) {
      throw createServiceError("Invalid address id format", 400);
    }

    const profile = await this.customerRepository.setDefaultAddress(
      user._id,
      addressId
    );
    if (!profile) {
      throw createServiceError("Delivery address not found", 404);
    }

    return toCustomerDTO(user, profile);
  }

  async removeAddress(
    actor: CustomerActor,
    addressId: string
  ): Promise<Customer> {
    const user = await this.assertActiveCustomerActor(actor);
    if (!isValidObjectId(addressId)) {
      throw createServiceError("Invalid address id format", 400);
    }

    const profile = await this.customerRepository.removeAddress(
      user._id,
      addressId
    );
    if (!profile) {
      throw createServiceError("Delivery address not found", 404);
    }

    return toCustomerDTO(user, profile);
  }

  // ── Admin customer management ────────────────────────────────────────────

  async getAllCustomers(
    actor: CustomerActor,
    query: CustomerQuery = {}
  ): Promise<CustomerListResult> {
    this.assertAdmin(actor);
    const result = await this.customerRepository.findAllAuthUsers(query);

    return {
      customers: result.users.map(toCustomerSummary),
      total: result.total,
      page: result.page,
      limit: result.limit,
    };
  }

  async getCustomerById(actor: CustomerActor, id: string): Promise<Customer> {
    this.assertAdmin(actor);

    if (!isValidObjectId(id)) {
      throw createServiceError("Invalid customer id format", 400);
    }

    const user = await this.customerRepository.findAuthUserById(id);
    if (!user) {
      throw createServiceError("Customer not found", 404);
    }

    const profile = await this.customerRepository.findProfileById(user._id);
    return toCustomerDTO(user, profile);
  }

  async updateCustomerStatus(
    actor: CustomerActor,
    id: string,
    data: UpdateCustomerStatusInput,
    rawHeaders: IncomingHttpHeaders
  ): Promise<Customer> {
    this.assertAdmin(actor);

    if (!isValidObjectId(id)) {
      throw createServiceError("Invalid customer id format", 400);
    }

    const existing = await this.customerRepository.findAuthUserById(id);
    if (!existing) {
      throw createServiceError("Customer not found", 404);
    }

    if (!this.authApi) {
      throw createServiceError("Authentication service is unavailable", 503);
    }

    const headers = fromNodeHeaders(rawHeaders);

    if (data.status === "banned") {
      await this.authApi.banUser({
        body: {
          userId: id,
          ...(data.banReason !== undefined && { banReason: data.banReason }),
        },
        headers,
      });
    } else {
      await this.authApi.unbanUser({
        body: { userId: id },
        headers,
      });
    }

    const updated = await this.customerRepository.findAuthUserById(id);
    if (!updated) {
      throw createServiceError("Customer not found", 404);
    }

    const profile = await this.customerRepository.findProfileById(updated._id);
    return toCustomerDTO(updated, profile);
  }

  // ── Order integration helper ─────────────────────────────────────────────

  async resolveDeliveryAddressForOrder(
    customerId: string,
    addressId?: string
  ): Promise<{ customer: Customer; deliveryAddress: CustomerAddress }> {
    if (!isValidObjectId(customerId)) {
      throw createServiceError("Invalid customer id format", 400);
    }

    const user = await this.customerRepository.findAuthUserById(customerId);
    if (!user) {
      throw createServiceError("Customer account not found", 404);
    }
    if (user.banned) {
      throw createServiceError("Customer account is suspended", 403);
    }

    const profile = await this.customerRepository.findProfileById(user._id);
    const customer = toCustomerDTO(user, profile);

    const targetId = addressId ?? customer.defaultAddressId;
    if (!targetId) {
      throw createServiceError("No delivery address configured", 400);
    }

    const deliveryAddress = customer.addresses.find((a) => a.id === targetId);
    if (!deliveryAddress) {
      throw createServiceError("Delivery address not found", 404);
    }

    return { customer, deliveryAddress };
  }
}

export const createCustomerService = (auth: AuthInstance): CustomerService =>
  new CustomerService(auth.api as unknown as CustomerAuthApi);
