import {
  ObjectId,
  type Collection,
  type Document,
  type Filter,
} from "mongodb";

import { getDatabase } from "../../config/database.js";
import { isValidObjectId } from "../../utils/object-id.js";

import type {
  CreateCustomerAddressInput,
  CustomerAddress,
  CustomerAuthRecord,
  CustomerProfileRecord,
  CustomerQuery,
  UpdateCustomerAddressInput,
} from "./customer.types.js";

interface CustomerUserDocument {
  _id: ObjectId;
  name: string;
  email: string;
  role: string;
  banned?: boolean;
  banReason?: string | null;
  banExpires?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const CUSTOMER_USER_PROJECTION: Document = {
  _id: 1,
  name: 1,
  email: 1,
  role: 1,
  banned: 1,
  banReason: 1,
  banExpires: 1,
  createdAt: 1,
  updatedAt: 1,
};

const CUSTOMER_ROLE = "customer";
const DEFAULT_MAX_WRITE_ATTEMPTS = 5;

export class CustomerProfileConflictError extends Error {
  readonly statusCode = 409;

  constructor(
    message = "Customer profile was modified concurrently; retry the request"
  ) {
    super(message);
    this.name = "CustomerProfileConflictError";
  }
}

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  (error as { code?: unknown }).code === 11000;

const assertValidVersion = (version: unknown): number | undefined => {
  if (version === undefined) {
    return undefined;
  }

  if (typeof version !== "number" || !Number.isInteger(version) || version < 0) {
    const error = new Error(
      "Customer profile version state is invalid; retry later"
    ) as Error & { statusCode: number };
    error.statusCode = 503;
    throw error;
  }

  return version;
};

const buildVersionFilter = (
  customerId: string,
  expectedVersion: number | undefined
): Filter<CustomerProfileRecord> => {
  if (expectedVersion === undefined) {
    return {
      _id: customerId,
      version: { $exists: false },
    } as Filter<CustomerProfileRecord>;
  }

  return {
    _id: customerId,
    version: expectedVersion,
  } as Filter<CustomerProfileRecord>;
};

const normalizeSingleDefault = (
  addresses: CustomerAddress[],
  preferredDefaultId?: string,
  timestamp?: Date
): CustomerAddress[] => {
  if (addresses.length === 0) {
    return [];
  }

  const preferredExists =
    preferredDefaultId !== undefined &&
    addresses.some((addr) => addr.id === preferredDefaultId);
  const existingDefault = addresses.find((addr) => addr.isDefault);
  const defaultId = preferredExists
    ? preferredDefaultId
    : (existingDefault?.id ?? addresses[0].id);

  return addresses.map((addr) => {
    const shouldBeDefault = addr.id === defaultId;
    if (addr.isDefault === shouldBeDefault) {
      return addr;
    }

    return {
      ...addr,
      isDefault: shouldBeDefault,
      ...(timestamp !== undefined && shouldBeDefault && { updatedAt: timestamp }),
    };
  });
};

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const toCustomerAuthRecord = (doc: CustomerUserDocument): CustomerAuthRecord => ({
  _id: doc._id.toHexString(),
  name: doc.name,
  email: doc.email,
  role: doc.role,
  banned: doc.banned,
  banReason: doc.banReason,
  banExpires: doc.banExpires,
  createdAt: doc.createdAt,
  updatedAt: doc.updatedAt,
});

const getUserCollection = (): Collection<CustomerUserDocument> =>
  getDatabase().collection<CustomerUserDocument>("user");

const getProfileCollection = (): Collection<CustomerProfileRecord> =>
  getDatabase().collection<CustomerProfileRecord>("customer_profiles");

export interface CustomerAuthListResult {
  users: CustomerAuthRecord[];
  total: number;
  page: number;
  limit: number;
}

export interface CustomerRepositoryOptions {
  maxWriteAttempts?: number;
}

export class CustomerRepository {
  private readonly maxWriteAttempts: number;

  constructor(options: CustomerRepositoryOptions = {}) {
    const candidate = options.maxWriteAttempts ?? DEFAULT_MAX_WRITE_ATTEMPTS;
    this.maxWriteAttempts =
      Number.isInteger(candidate) && candidate >= 1
        ? candidate
        : DEFAULT_MAX_WRITE_ATTEMPTS;
  }
  async findAuthUserById(id: string): Promise<CustomerAuthRecord | null> {
    if (!isValidObjectId(id)) {
      return null;
    }

    const doc = await getUserCollection().findOne(
      { _id: new ObjectId(id), role: CUSTOMER_ROLE } as Filter<CustomerUserDocument>,
      { projection: CUSTOMER_USER_PROJECTION }
    );

    return doc ? toCustomerAuthRecord(doc) : null;
  }

  async findAllAuthUsers(
    query: CustomerQuery = {}
  ): Promise<CustomerAuthListResult> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 10));

    const filter: Filter<CustomerUserDocument> = {
      role: CUSTOMER_ROLE,
    };

    if (query.status === "banned") {
      filter.banned = true;
    } else if (query.status === "active") {
      filter.banned = { $ne: true };
    }

    if (query.search) {
      const escaped = escapeRegex(query.search.trim());
      filter.$or = [
        { name: { $regex: escaped, $options: "i" } },
        { email: { $regex: escaped, $options: "i" } },
      ];
    }

    const collection = getUserCollection();
    const [docs, total] = await Promise.all([
      collection
        .find(filter, { projection: CUSTOMER_USER_PROJECTION })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      collection.countDocuments(filter),
    ]);

    return {
      users: docs.map(toCustomerAuthRecord),
      total,
      page,
      limit,
    };
  }

  async updateAuthUserName(
    id: string,
    name: string
  ): Promise<CustomerAuthRecord | null> {
    if (!isValidObjectId(id)) {
      return null;
    }

    const doc = await getUserCollection().findOneAndUpdate(
      { _id: new ObjectId(id), role: CUSTOMER_ROLE } as Filter<CustomerUserDocument>,
      { $set: { name, updatedAt: new Date() } },
      { returnDocument: "after", projection: CUSTOMER_USER_PROJECTION }
    );

    return doc ? toCustomerAuthRecord(doc) : null;
  }

  async findProfileById(
    customerId: string
  ): Promise<CustomerProfileRecord | null> {
    if (!isValidObjectId(customerId)) {
      return null;
    }

    return getProfileCollection().findOne({
      _id: customerId,
    } as Filter<CustomerProfileRecord>);
  }

  /**
   * Idempotently initializes a customer profile document without overwriting
   * existing profile data or duplicating records.
   */
  async ensureProfile(customerId: string): Promise<CustomerProfileRecord> {
    if (!isValidObjectId(customerId)) {
      throw new Error("Invalid customer id format");
    }

    const now = new Date();
    let doc: CustomerProfileRecord | null = null;
    try {
      doc = await getProfileCollection().findOneAndUpdate(
        { _id: customerId } as Filter<CustomerProfileRecord>,
        {
          $setOnInsert: {
            _id: customerId,
            addresses: [],
            version: 0,
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true, returnDocument: "after" }
      );
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        doc = await this.findProfileById(customerId);
      } else {
        throw error;
      }
    }

    if (!doc) {
      throw new Error("Failed to initialize customer profile");
    }

    return doc;
  }

  /**
   * Executes a profile mutation using MongoDB optimistic concurrency control
   * (`version` CAS filter + `$inc: { version: 1 }`) with bounded retries.
   * Safe across multiple Node.js instances without relying on in-process locks.
   */
  private async mutateProfile(
    customerId: string,
    buildMutation: (
      profile: CustomerProfileRecord,
      now: Date
    ) => { set: Record<string, unknown> } | null
  ): Promise<CustomerProfileRecord | null> {
    if (!isValidObjectId(customerId)) {
      throw new Error("Invalid customer id format");
    }

    for (let attempt = 0; attempt < this.maxWriteAttempts; attempt += 1) {
      const profile = await this.ensureProfile(customerId);
      const expectedVersion = assertValidVersion(profile.version);
      const now = new Date();
      const mutation = buildMutation(profile, now);

      if (mutation === null) {
        return null;
      }

      const updated = await getProfileCollection().findOneAndUpdate(
        buildVersionFilter(customerId, expectedVersion),
        {
          $set: {
            ...mutation.set,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { returnDocument: "after" }
      );

      if (updated) {
        return updated;
      }
    }

    throw new CustomerProfileConflictError();
  }

  async updateProfilePhone(
    customerId: string,
    phone: string
  ): Promise<CustomerProfileRecord> {
    const updated = await this.mutateProfile(customerId, () => ({
      set: { phone },
    }));

    if (!updated) {
      throw new Error("Failed to update customer profile");
    }

    return updated;
  }

  async addAddress(
    customerId: string,
    input: CreateCustomerAddressInput
  ): Promise<CustomerProfileRecord> {
    const updated = await this.mutateProfile(customerId, (profile, now) => {
      const newAddressId = new ObjectId().toHexString();
      const shouldBeDefault =
        Boolean(input.isDefault) || profile.addresses.length === 0;

      const candidateAddresses: CustomerAddress[] = [
        ...profile.addresses,
        {
          id: newAddressId,
          label: input.label,
          recipientName: input.recipientName,
          phone: input.phone,
          street: input.street,
          city: input.city,
          ...(input.state !== undefined && { state: input.state }),
          postalCode: input.postalCode,
          country: input.country,
          isDefault: shouldBeDefault,
          createdAt: now,
          updatedAt: now,
        },
      ];

      const nextAddresses = normalizeSingleDefault(
        candidateAddresses,
        shouldBeDefault ? newAddressId : undefined
      );

      return { set: { addresses: nextAddresses } };
    });

    if (!updated) {
      throw new Error("Failed to add customer address");
    }

    return updated;
  }

  async updateAddress(
    customerId: string,
    addressId: string,
    input: UpdateCustomerAddressInput
  ): Promise<CustomerProfileRecord | null> {
    if (!isValidObjectId(addressId)) {
      return null;
    }

    return this.mutateProfile(customerId, (profile, now) => {
      const index = profile.addresses.findIndex((a) => a.id === addressId);
      if (index === -1) {
        return null;
      }

      const candidateAddresses = profile.addresses.map((addr, idx) => {
        if (idx !== index) {
          return addr;
        }
        return {
          ...addr,
          ...(input.label !== undefined && { label: input.label }),
          ...(input.recipientName !== undefined && {
            recipientName: input.recipientName,
          }),
          ...(input.phone !== undefined && { phone: input.phone }),
          ...(input.street !== undefined && { street: input.street }),
          ...(input.city !== undefined && { city: input.city }),
          ...(input.state !== undefined && { state: input.state }),
          ...(input.postalCode !== undefined && {
            postalCode: input.postalCode,
          }),
          ...(input.country !== undefined && { country: input.country }),
          ...(input.isDefault !== undefined && { isDefault: input.isDefault }),
          updatedAt: now,
        };
      });

      const nextAddresses = normalizeSingleDefault(
        candidateAddresses,
        input.isDefault === true ? addressId : undefined
      );

      return { set: { addresses: nextAddresses } };
    });
  }

  async setDefaultAddress(
    customerId: string,
    addressId: string
  ): Promise<CustomerProfileRecord | null> {
    if (!isValidObjectId(addressId)) {
      return null;
    }

    return this.mutateProfile(customerId, (profile, now) => {
      if (!profile.addresses.some((a) => a.id === addressId)) {
        return null;
      }

      const nextAddresses = normalizeSingleDefault(
        profile.addresses,
        addressId,
        now
      );

      return { set: { addresses: nextAddresses } };
    });
  }

  async removeAddress(
    customerId: string,
    addressId: string
  ): Promise<CustomerProfileRecord | null> {
    if (!isValidObjectId(addressId)) {
      return null;
    }

    return this.mutateProfile(customerId, (profile, now) => {
      const target = profile.addresses.find((a) => a.id === addressId);
      if (!target) {
        return null;
      }

      const remaining = profile.addresses.filter((a) => a.id !== addressId);
      const nextAddresses = normalizeSingleDefault(remaining, undefined, now);

      return { set: { addresses: nextAddresses } };
    });
  }
}

export const customerRepository = new CustomerRepository();
