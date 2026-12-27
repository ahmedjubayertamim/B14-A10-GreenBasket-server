import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ObjectId } from "mongodb";

import * as database from "../src/config/database.js";
import {
  CustomerProfileConflictError,
  CustomerRepository,
} from "../src/modules/customers/customer.repository.js";
import type {
  CustomerAddress,
  CustomerProfileRecord,
} from "../src/modules/customers/customer.types.js";

const CUSTOMER_ID = "507f1f77bcf86cd799439010";
const ADDR_1 = "507f1f77bcf86cd799439011";
const ADDR_2 = "507f1f77bcf86cd799439012";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const makeAddress = (
  id: string,
  overrides: Partial<CustomerAddress> = {}
): CustomerAddress => ({
  id,
  label: "Home",
  recipientName: "Jane",
  phone: "+1 555-0100",
  street: "123 St",
  city: "Dhaka",
  postalCode: "1205",
  country: "BD",
  isDefault: false,
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
});

const cloneProfile = (doc: CustomerProfileRecord): CustomerProfileRecord => ({
  ...doc,
  addresses: doc.addresses.map((addr) => ({ ...addr })),
});

const createDeferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

/**
 * In-memory atomic MongoDB simulator for `customer_profiles` that enforces
 * exact `_id`, `version`, and `version: { $exists: false }` CAS filters.
 */
const createInMemoryProfileCollection = (initial?: CustomerProfileRecord) => {
  let stored: CustomerProfileRecord | null = initial ? cloneProfile(initial) : null;

  const matchesFilter = (
    doc: CustomerProfileRecord | null,
    filter: Record<string, unknown>
  ): boolean => {
    if (!doc || doc._id !== filter._id) {
      return false;
    }

    if ("version" in filter) {
      const versionCond = filter.version;
      if (
        typeof versionCond === "object" &&
        versionCond !== null &&
        "$exists" in versionCond
      ) {
        const exists = (versionCond as { $exists: boolean }).$exists;
        return exists ? doc.version !== undefined : doc.version === undefined;
      }
      return doc.version === versionCond;
    }

    return true;
  };

  const applyUpdate = async (
    filter: Record<string, unknown>,
    update: {
      $setOnInsert?: Partial<CustomerProfileRecord>;
      $set?: Record<string, unknown>;
      $inc?: Record<string, number>;
    },
    options?: { upsert?: boolean; returnDocument?: "after" }
  ): Promise<CustomerProfileRecord | null> => {
    if (!stored) {
      if (!options?.upsert || !update.$setOnInsert) {
        return null;
      }
      stored = cloneProfile(update.$setOnInsert as CustomerProfileRecord);
      return cloneProfile(stored);
    }

    if (!matchesFilter(stored, filter)) {
      return null;
    }

    const next: CustomerProfileRecord = cloneProfile(stored);
    if (update.$set) {
      Object.assign(next, update.$set);
      if (Array.isArray(update.$set.addresses)) {
        next.addresses = (update.$set.addresses as CustomerAddress[]).map((a) => ({
          ...a,
        }));
      }
    }
    if (update.$inc?.version !== undefined) {
      next.version = (next.version ?? 0) + update.$inc.version;
    }

    stored = next;
    return cloneProfile(stored);
  };

  return {
    getStored: () => (stored ? cloneProfile(stored) : null),
    setStored: (doc: CustomerProfileRecord | null) => {
      stored = doc ? cloneProfile(doc) : null;
    },
    findOne: vi.fn().mockImplementation(async (filter: Record<string, unknown>) =>
      matchesFilter(stored, filter) && stored ? cloneProfile(stored) : null
    ),
    findOneAndUpdate: vi.fn().mockImplementation(applyUpdate),
  };
};

describe("CustomerRepository", () => {
  let userCol: Record<string, ReturnType<typeof vi.fn>>;
  let profileCol: Record<string, ReturnType<typeof vi.fn>>;
  let repo: CustomerRepository;

  beforeEach(() => {
    const toArray = vi.fn().mockResolvedValue([]);
    const limit = vi.fn().mockReturnValue({ toArray });
    const skip = vi.fn().mockReturnValue({ limit });
    const sort = vi.fn().mockReturnValue({ skip });

    userCol = {
      findOne: vi.fn().mockResolvedValue(null),
      find: vi.fn().mockReturnValue({ sort }),
      countDocuments: vi.fn().mockResolvedValue(0),
      findOneAndUpdate: vi.fn().mockResolvedValue(null),
    };

    profileCol = {
      findOne: vi.fn().mockResolvedValue(null),
      findOneAndUpdate: vi.fn().mockResolvedValue(null),
    };

    vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: vi.fn().mockImplementation((name: string) => {
        if (name === "user") return userCol;
        if (name === "customer_profiles") return profileCol;
        throw new Error(`Unexpected collection: ${name}`);
      }),
    } as never);

    repo = new CustomerRepository();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("findAuthUserById enforces ObjectId + customer role + explicit projection", async () => {
    expect(await repo.findAuthUserById("bad")).toBeNull();
    expect(userCol.findOne).not.toHaveBeenCalled();

    userCol.findOne.mockResolvedValueOnce({
      _id: new ObjectId(CUSTOMER_ID),
      name: "Jane Doe",
      email: "jane@example.com",
      role: "customer",
      banned: false,
      createdAt: NOW,
      updatedAt: NOW,
    });

    const user = await repo.findAuthUserById(CUSTOMER_ID);
    expect(user?._id).toBe(CUSTOMER_ID);
    expect(userCol.findOne).toHaveBeenCalledWith(
      { _id: expect.any(ObjectId), role: "customer" },
      { projection: expect.objectContaining({ _id: 1, email: 1, role: 1, banned: 1 }) }
    );
  });

  it("ensureProfile initializes profile idempotently with $setOnInsert and version 0", async () => {
    const profile = {
      _id: CUSTOMER_ID,
      addresses: [],
      version: 0,
      createdAt: NOW,
      updatedAt: NOW,
    };
    profileCol.findOneAndUpdate.mockResolvedValue(profile);

    const first = await repo.ensureProfile(CUSTOMER_ID);
    const second = await repo.ensureProfile(CUSTOMER_ID);

    expect(first).toEqual(profile);
    expect(second).toEqual(profile);
    expect(profileCol.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: CUSTOMER_ID },
      {
        $setOnInsert: {
          _id: CUSTOMER_ID,
          addresses: [],
          version: 0,
          createdAt: expect.any(Date),
          updatedAt: expect.any(Date),
        },
      },
      { upsert: true, returnDocument: "after" }
    );
  });

  it("ensureProfile recovers safely from a concurrent E11000 upsert race", async () => {
    const existing: CustomerProfileRecord = {
      _id: CUSTOMER_ID,
      addresses: [],
      version: 0,
      createdAt: NOW,
      updatedAt: NOW,
    };
    profileCol.findOneAndUpdate.mockRejectedValueOnce(
      Object.assign(new Error("E11000 duplicate key"), { code: 11000 })
    );
    profileCol.findOne.mockResolvedValueOnce(existing);

    const result = await repo.ensureProfile(CUSTOMER_ID);
    expect(result).toEqual(existing);
    expect(profileCol.findOne).toHaveBeenCalledWith({ _id: CUSTOMER_ID });
  });

  it("addAddress sets first address as default and updates default when requested", async () => {
    profileCol.findOneAndUpdate
      .mockResolvedValueOnce({
        _id: CUSTOMER_ID,
        version: 0,
        addresses: [makeAddress(ADDR_1, { isDefault: true })],
        createdAt: NOW,
        updatedAt: NOW,
      })
      .mockImplementationOnce(
        async (
          filter: Record<string, unknown>,
          update: {
            $set: { addresses: CustomerAddress[] };
            $inc: { version: number };
          }
        ) => {
          expect(filter).toEqual({ _id: CUSTOMER_ID, version: 0 });
          expect(update.$inc).toEqual({ version: 1 });
          return {
            _id: CUSTOMER_ID,
            version: 1,
            addresses: update.$set.addresses,
            createdAt: NOW,
            updatedAt: NOW,
          };
        }
      );

    const updated = await repo.addAddress(CUSTOMER_ID, {
      label: "Work",
      recipientName: "Jane",
      phone: "+1 555-0101",
      street: "456 Ave",
      city: "Dhaka",
      postalCode: "1206",
      country: "BD",
      isDefault: true,
    });

    expect(updated.version).toBe(1);
    expect(updated.addresses).toHaveLength(2);
    expect(updated.addresses[0].isDefault).toBe(false);
    expect(updated.addresses[1].isDefault).toBe(true);
  });

  it("removeAddress promotes next address to default if default was removed", async () => {
    profileCol.findOneAndUpdate
      .mockResolvedValueOnce({
        _id: CUSTOMER_ID,
        version: 1,
        addresses: [
          makeAddress(ADDR_1, { isDefault: true }),
          makeAddress(ADDR_2, { label: "Work", isDefault: false }),
        ],
        createdAt: NOW,
        updatedAt: NOW,
      })
      .mockImplementationOnce(
        async (
          filter: Record<string, unknown>,
          update: {
            $set: { addresses: CustomerAddress[] };
            $inc: { version: number };
          }
        ) => {
          expect(filter).toEqual({ _id: CUSTOMER_ID, version: 1 });
          expect(update.$inc).toEqual({ version: 1 });
          return {
            _id: CUSTOMER_ID,
            version: 2,
            addresses: update.$set.addresses,
            createdAt: NOW,
            updatedAt: NOW,
          };
        }
      );

    const updated = await repo.removeAddress(CUSTOMER_ID, ADDR_1);
    expect(updated?.version).toBe(2);
    expect(updated?.addresses).toHaveLength(1);
    expect(updated?.addresses[0].id).toBe(ADDR_2);
    expect(updated?.addresses[0].isDefault).toBe(true);
  });

  it("updateProfilePhone uses expected version CAS and increments version", async () => {
    const memCol = createInMemoryProfileCollection({
      _id: CUSTOMER_ID,
      addresses: [],
      version: 2,
      createdAt: NOW,
      updatedAt: NOW,
    });
    vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: vi.fn().mockReturnValue(memCol),
    } as never);

    const updated = await repo.updateProfilePhone(CUSTOMER_ID, "+1 555-0199");
    expect(updated.phone).toBe("+1 555-0199");
    expect(updated.version).toBe(3);
  });

  it("supports legacy documents without a version field using $exists: false CAS", async () => {
    const memCol = createInMemoryProfileCollection({
      _id: CUSTOMER_ID,
      addresses: [],
      createdAt: NOW,
      updatedAt: NOW,
    });
    vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: vi.fn().mockReturnValue(memCol),
    } as never);

    const updated = await repo.addAddress(CUSTOMER_ID, {
      label: "Home",
      recipientName: "Jane",
      phone: "+1 555-0100",
      street: "123 St",
      city: "Dhaka",
      postalCode: "1205",
      country: "BD",
    });

    expect(updated.version).toBe(1);
    expect(updated.addresses).toHaveLength(1);
    expect(updated.addresses[0].isDefault).toBe(true);
    expect(memCol.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: CUSTOMER_ID, version: { $exists: false } },
      expect.objectContaining({ $inc: { version: 1 } }),
      { returnDocument: "after" }
    );
  });

  it("fails closed with 503 when persisted version is invalid", async () => {
    profileCol.findOneAndUpdate.mockResolvedValueOnce({
      _id: CUSTOMER_ID,
      addresses: [],
      version: -1,
      createdAt: NOW,
      updatedAt: NOW,
    });

    await expect(
      repo.updateProfilePhone(CUSTOMER_ID, "+1 555-0199")
    ).rejects.toMatchObject({ statusCode: 503 });
  });

  it("throws CustomerProfileConflictError (409) when CAS retries are exhausted", async () => {
    const boundedRepo = new CustomerRepository({ maxWriteAttempts: 3 });
    const baseDoc: CustomerProfileRecord = {
      _id: CUSTOMER_ID,
      addresses: [makeAddress(ADDR_1, { isDefault: true })],
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
    };

    profileCol.findOneAndUpdate.mockImplementation(
      async (filter: Record<string, unknown>, update: { $setOnInsert?: unknown }) => {
        if (update.$setOnInsert) {
          return baseDoc;
        }
        // Always simulate another instance having bumped the version.
        expect(filter).toEqual({ _id: CUSTOMER_ID, version: 1 });
        return null;
      }
    );

    await expect(
      boundedRepo.addAddress(CUSTOMER_ID, {
        label: "Office",
        recipientName: "Jane",
        phone: "+1 555-0102",
        street: "789 Rd",
        city: "Dhaka",
        postalCode: "1207",
        country: "BD",
      })
    ).rejects.toThrow(CustomerProfileConflictError);

    // 3 attempts * (1 ensureProfile + 1 conditional update) = 6 calls
    expect(profileCol.findOneAndUpdate).toHaveBeenCalledTimes(6);
  });

  it("normalizes duplicate default addresses to a single default on mutation", async () => {
    const memCol = createInMemoryProfileCollection({
      _id: CUSTOMER_ID,
      version: 1,
      addresses: [
        makeAddress(ADDR_1, { isDefault: true }),
        makeAddress(ADDR_2, { label: "Work", isDefault: true }),
      ],
      createdAt: NOW,
      updatedAt: NOW,
    });
    vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: vi.fn().mockReturnValue(memCol),
    } as never);

    const updated = await repo.updateAddress(CUSTOMER_ID, ADDR_2, {
      city: "Chattogram",
    });

    expect(updated?.version).toBe(2);
    const defaults = updated?.addresses.filter((a) => a.isDefault) ?? [];
    expect(defaults).toHaveLength(1);
    expect(defaults[0].id).toBe(ADDR_1);
    expect(updated?.addresses.find((a) => a.id === ADDR_2)?.city).toBe("Chattogram");
  });
});

describe("CustomerRepository cross-instance optimistic concurrency", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("preserves both addresses under concurrent addAddress across instances with single default", async () => {
    const memCol = createInMemoryProfileCollection({
      _id: CUSTOMER_ID,
      addresses: [],
      version: 0,
      createdAt: NOW,
      updatedAt: NOW,
    });

    const firstWriteReached = createDeferred();
    const releaseFirstWrite = createDeferred();
    const origUpdate = memCol.findOneAndUpdate;
    let firstMutate = true;

    memCol.findOneAndUpdate = vi.fn().mockImplementation(async (filter, update, opts) => {
      if (!update.$setOnInsert && firstMutate) {
        firstMutate = false;
        firstWriteReached.resolve();
        await releaseFirstWrite.promise;
      }
      return origUpdate(filter, update, opts);
    });

    vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: vi.fn().mockReturnValue(memCol),
    } as never);

    const instance1 = new CustomerRepository();
    const instance2 = new CustomerRepository();

    const p1 = instance1.addAddress(CUSTOMER_ID, {
      label: "Home",
      recipientName: "Jane",
      phone: "+1 555-0100",
      street: "123 St",
      city: "Dhaka",
      postalCode: "1205",
      country: "BD",
      isDefault: true,
    });

    await firstWriteReached.promise;

    // Instance 2 reads version 0 and commits first (version 1).
    const p2 = instance2.addAddress(CUSTOMER_ID, {
      label: "Work",
      recipientName: "Jane",
      phone: "+1 555-0101",
      street: "456 Ave",
      city: "Dhaka",
      postalCode: "1206",
      country: "BD",
      isDefault: true,
    });
    await p2;

    // Instance 1 now tries version 0, conflicts, retries on version 1, and commits version 2.
    releaseFirstWrite.resolve();
    await p1;

    const finalDoc = memCol.getStored();
    expect(finalDoc?.version).toBe(2);
    expect(finalDoc?.addresses).toHaveLength(2);
    expect(finalDoc?.addresses.map((a) => a.label).sort()).toEqual(["Home", "Work"]);
    expect(finalDoc?.addresses.filter((a) => a.isDefault)).toHaveLength(1);
  });

  it("preserves non-conflicting field updates under concurrent updateAddress across instances", async () => {
    const memCol = createInMemoryProfileCollection({
      _id: CUSTOMER_ID,
      version: 1,
      addresses: [makeAddress(ADDR_1, { isDefault: true, label: "Home", city: "Dhaka" })],
      createdAt: NOW,
      updatedAt: NOW,
    });

    const firstWriteReached = createDeferred();
    const releaseFirstWrite = createDeferred();
    const origUpdate = memCol.findOneAndUpdate;
    let firstMutate = true;

    memCol.findOneAndUpdate = vi.fn().mockImplementation(async (filter, update, opts) => {
      if (!update.$setOnInsert && firstMutate) {
        firstMutate = false;
        firstWriteReached.resolve();
        await releaseFirstWrite.promise;
      }
      return origUpdate(filter, update, opts);
    });

    vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: vi.fn().mockReturnValue(memCol),
    } as never);

    const instance1 = new CustomerRepository();
    const instance2 = new CustomerRepository();

    const p1 = instance1.updateAddress(CUSTOMER_ID, ADDR_1, { label: "Primary Home" });
    await firstWriteReached.promise;

    const p2 = instance2.updateAddress(CUSTOMER_ID, ADDR_1, { city: "Sylhet" });
    await p2;

    releaseFirstWrite.resolve();
    await p1;

    const finalDoc = memCol.getStored();
    expect(finalDoc?.version).toBe(3);
    expect(finalDoc?.addresses[0].label).toBe("Primary Home");
    expect(finalDoc?.addresses[0].city).toBe("Sylhet");
    expect(finalDoc?.addresses.filter((a) => a.isDefault)).toHaveLength(1);
  });

  it("maintains exactly one default address under concurrent setDefaultAddress across instances", async () => {
    const memCol = createInMemoryProfileCollection({
      _id: CUSTOMER_ID,
      version: 1,
      addresses: [
        makeAddress(ADDR_1, { isDefault: true }),
        makeAddress(ADDR_2, { label: "Work", isDefault: false }),
      ],
      createdAt: NOW,
      updatedAt: NOW,
    });

    const firstWriteReached = createDeferred();
    const releaseFirstWrite = createDeferred();
    const origUpdate = memCol.findOneAndUpdate;
    let firstMutate = true;

    memCol.findOneAndUpdate = vi.fn().mockImplementation(async (filter, update, opts) => {
      if (!update.$setOnInsert && firstMutate) {
        firstMutate = false;
        firstWriteReached.resolve();
        await releaseFirstWrite.promise;
      }
      return origUpdate(filter, update, opts);
    });

    vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: vi.fn().mockReturnValue(memCol),
    } as never);

    const instance1 = new CustomerRepository();
    const instance2 = new CustomerRepository();

    const p1 = instance1.setDefaultAddress(CUSTOMER_ID, ADDR_2);
    await firstWriteReached.promise;

    const p2 = instance2.setDefaultAddress(CUSTOMER_ID, ADDR_1);
    await p2;

    releaseFirstWrite.resolve();
    await p1;

    const finalDoc = memCol.getStored();
    expect(finalDoc?.version).toBe(3);
    const defaults = finalDoc?.addresses.filter((a) => a.isDefault) ?? [];
    expect(defaults).toHaveLength(1);
    expect(defaults[0].id).toBe(ADDR_2);
  });

  it("handles concurrent removeAddress for different and identical addresses safely", async () => {
    const memCol = createInMemoryProfileCollection({
      _id: CUSTOMER_ID,
      version: 1,
      addresses: [
        makeAddress(ADDR_1, { isDefault: true }),
        makeAddress(ADDR_2, { label: "Work", isDefault: false }),
      ],
      createdAt: NOW,
      updatedAt: NOW,
    });

    const firstWriteReached = createDeferred();
    const releaseFirstWrite = createDeferred();
    const origUpdate = memCol.findOneAndUpdate;
    let firstMutate = true;

    memCol.findOneAndUpdate = vi.fn().mockImplementation(async (filter, update, opts) => {
      if (!update.$setOnInsert && firstMutate) {
        firstMutate = false;
        firstWriteReached.resolve();
        await releaseFirstWrite.promise;
      }
      return origUpdate(filter, update, opts);
    });

    vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: vi.fn().mockReturnValue(memCol),
    } as never);

    const instance1 = new CustomerRepository();
    const instance2 = new CustomerRepository();

    const p1 = instance1.removeAddress(CUSTOMER_ID, ADDR_1);
    await firstWriteReached.promise;

    const p2 = instance2.removeAddress(CUSTOMER_ID, ADDR_1);
    await expect(p2).resolves.toMatchObject({
      version: 2,
      addresses: [expect.objectContaining({ id: ADDR_2, isDefault: true })],
    });

    releaseFirstWrite.resolve();
    // Instance 1 retries against version 2, sees ADDR_1 already removed, and returns null.
    await expect(p1).resolves.toBeNull();

    const finalDoc = memCol.getStored();
    expect(finalDoc?.version).toBe(2);
    expect(finalDoc?.addresses).toHaveLength(1);
    expect(finalDoc?.addresses[0].id).toBe(ADDR_2);
    expect(finalDoc?.addresses[0].isDefault).toBe(true);
  });

  it("removes two different addresses concurrently without losing either deletion", async () => {
    const memCol = createInMemoryProfileCollection({
      _id: CUSTOMER_ID,
      version: 1,
      addresses: [
        makeAddress(ADDR_1, { isDefault: true }),
        makeAddress(ADDR_2, { label: "Work", isDefault: false }),
      ],
      createdAt: NOW,
      updatedAt: NOW,
    });

    const firstWriteReached = createDeferred();
    const releaseFirstWrite = createDeferred();
    const origUpdate = memCol.findOneAndUpdate;
    let firstMutate = true;

    memCol.findOneAndUpdate = vi.fn().mockImplementation(async (filter, update, opts) => {
      if (!update.$setOnInsert && firstMutate) {
        firstMutate = false;
        firstWriteReached.resolve();
        await releaseFirstWrite.promise;
      }
      return origUpdate(filter, update, opts);
    });

    vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: vi.fn().mockReturnValue(memCol),
    } as never);

    const instance1 = new CustomerRepository();
    const instance2 = new CustomerRepository();

    const p1 = instance1.removeAddress(CUSTOMER_ID, ADDR_1);
    await firstWriteReached.promise;

    const p2 = instance2.removeAddress(CUSTOMER_ID, ADDR_2);
    await p2;

    releaseFirstWrite.resolve();
    await p1;

    const finalDoc = memCol.getStored();
    expect(finalDoc?.version).toBe(3);
    expect(finalDoc?.addresses).toEqual([]);
  });
});
