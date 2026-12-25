
import { describe, it, expect, vi, beforeEach } from "vitest";

import type { createAuth } from "../src/config/auth.js";

import { StoreManagerService } from "../src/modules/store-managers/store-manager.service.js";
import type { StoreManagerRepository } from "../src/modules/store-managers/store-manager.repository.js";
import type { StoreRepository } from "../src/modules/stores/store.repository.js";
import type { ManagerRecord } from "../src/modules/store-managers/store-manager.types.js";
import {
  createManagerSchema,
  managerQuerySchema,
} from "../src/modules/store-managers/store-manager.validation.js";

type AuthInstance = ReturnType<typeof createAuth>;

const STORE_ID = "507f1f77bcf86cd799439011";
const MANAGER_ID = "507f1f77bcf86cd799439012";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const activeStore = {
  _id: STORE_ID,
  name: "Fresh Market",
  slug: "fresh-market",
  email: "market@example.com",
  phone: "1234567",
  address: {
    street: "1 Main St",
    city: "Dhaka",
    district: "Dhaka",
    country: "Bangladesh",
  },
  status: "active" as const,
  createdAt: NOW,
  updatedAt: NOW,
};

const createInput = {
  name: "Alice Manager",
  email: "Alice@Example.com",
  password: "StrongPass123",
  storeId: STORE_ID,
};

const createdUser = {
  id: MANAGER_ID,
  name: "Alice Manager",
  email: "alice@example.com",
  role: "store_manager",
  storeId: STORE_ID,
  banned: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const headers = new Headers({ cookie: "better-auth.session_token=admin" });

const adminActor = { id: "507f1f77bcf86cd799439099", role: "admin" };
const managerActor = { id: MANAGER_ID, role: "store_manager", storeId: STORE_ID };
const customerActor = { id: "507f1f77bcf86cd799439098", role: "customer" };

const makeManagerRecord = (
  overrides: Partial<ManagerRecord> = {}
): ManagerRecord => ({
  _id: MANAGER_ID,
  name: "Alice Manager",
  email: "alice@example.com",
  role: "store_manager",
  storeId: STORE_ID,
  banned: false,
  banReason: null,
  banExpires: null,
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
});

const safeManager = {
  id: MANAGER_ID,
  name: "Alice Manager",
  email: "alice@example.com",
  role: "store_manager",
  storeId: STORE_ID,
  status: "active" as const,
  createdAt: NOW,
  updatedAt: NOW,
};

type StatusError = Error & { statusCode: number };

const getStatusCode = (error: unknown): number | undefined =>
  (error as StatusError | undefined)?.statusCode;

describe("StoreManagerService.createManager", () => {
  let createUser: ReturnType<typeof vi.fn>;
  let findByEmail: ReturnType<typeof vi.fn>;
  let findManagerById: ReturnType<typeof vi.fn>;
  let findAllManagers: ReturnType<typeof vi.fn>;
  let findStoreById: ReturnType<typeof vi.fn>;
  let service: StoreManagerService;

  beforeEach(() => {
    createUser = vi.fn().mockResolvedValue({ user: { ...createdUser } });
    findByEmail = vi.fn().mockResolvedValue(null);
    findManagerById = vi.fn().mockResolvedValue(makeManagerRecord());
    findAllManagers = vi.fn().mockResolvedValue({
      managers: [makeManagerRecord()],
      total: 1,
      page: 1,
      limit: 10,
    });
    findStoreById = vi.fn().mockResolvedValue({ ...activeStore });

    const auth = {
      api: { createUser },
    } as unknown as AuthInstance;

    service = new StoreManagerService(
      auth,
      {
        findByEmail,
        findById: findManagerById,
        findAll: findAllManagers,
      } as unknown as Pick<
        StoreManagerRepository,
        "findByEmail" | "findById" | "findAll"
      >,
      { findById: findStoreById } as unknown as Pick<
        StoreRepository,
        "findById"
      >
    );
  });

  it("creates a manager with server-assigned role and storeId via Better Auth", async () => {
    const manager = await service.createManager(createInput, headers);

    expect(findStoreById).toHaveBeenCalledWith(STORE_ID);
    expect(findByEmail).toHaveBeenCalledWith("alice@example.com");
    expect(createUser).toHaveBeenCalledTimes(1);
    expect(createUser).toHaveBeenCalledWith({
      body: {
        name: "Alice Manager",
        email: "alice@example.com",
        password: "StrongPass123",
        role: "store_manager",
        data: { storeId: STORE_ID },
      },
      headers,
    });

    expect(manager).toEqual({
      id: MANAGER_ID,
      name: "Alice Manager",
      email: "alice@example.com",
      role: "store_manager",
      storeId: STORE_ID,
      status: "active",
      createdAt: NOW,
      updatedAt: NOW,
    });

    expect(manager).not.toHaveProperty("password");
    expect(manager).not.toHaveProperty("passwordHash");
    expect(manager).not.toHaveProperty("account");
    expect(manager).not.toHaveProperty("session");
  });

  it("rejects duplicate manager email with HTTP 409 without calling Better Auth", async () => {
    findByEmail.mockResolvedValueOnce({
      _id: MANAGER_ID,
      ...createdUser,
    });

    await expect(
      service.createManager(createInput, headers)
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "A manager with this email already exists",
    });

    expect(createUser).not.toHaveBeenCalled();
  });

  it("maps Better Auth duplicate-email errors to HTTP 409", async () => {
    createUser.mockRejectedValueOnce({
      statusCode: 400,
      body: {
        code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL",
        message: "User already exists. Use another email.",
      },
      message: "User already exists. Use another email.",
    });

    await expect(
      service.createManager(createInput, headers)
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "An account with this email already exists",
    });
  });

  it("rejects a nonexistent store with HTTP 404", async () => {
    findStoreById.mockResolvedValueOnce(null);

    await expect(
      service.createManager(createInput, headers)
    ).rejects.toMatchObject({
      statusCode: 404,
      message: "Store not found",
    });

    expect(createUser).not.toHaveBeenCalled();
  });

  it.each(["inactive", "suspended"] as const)(
    "rejects assignment to a %s store with HTTP 400",
    async (status) => {
      findStoreById.mockResolvedValueOnce({
        ...activeStore,
        status,
      });

      await expect(
        service.createManager(createInput, headers)
      ).rejects.toMatchObject({
        statusCode: 400,
        message:
          "Cannot assign a manager to an inactive or suspended store",
      });

      expect(createUser).not.toHaveBeenCalled();
    }
  );

  it("fails if Better Auth does not persist the custom storeId field", async () => {
    createUser.mockResolvedValueOnce({
      user: { ...createdUser, storeId: undefined },
    });

    await expect(
      service.createManager(createInput, headers)
    ).rejects.toMatchObject({
      statusCode: 500,
      message: "Unable to assign manager to the selected store",
    });
  });

  it("does not accept privileged role input in the creation schema", () => {
    const parsed = createManagerSchema.safeParse({
      ...createInput,
      role: "admin",
    });

    expect(parsed.success).toBe(false);
  });

  it("exposes statusCode on service errors for the global error handler", async () => {
    findStoreById.mockResolvedValueOnce(null);

    try {
      await service.createManager(createInput, headers);
      expect.unreachable("Expected createManager to throw");
    } catch (error) {
      expect(getStatusCode(error)).toBe(404);
    }
  });
});

describe("StoreManagerService retrieval and filtering", () => {
  let service: StoreManagerService;
  let findById: ReturnType<typeof vi.fn>;
  let findAll: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    findById = vi.fn().mockResolvedValue(makeManagerRecord());
    findAll = vi.fn().mockResolvedValue({
      managers: [makeManagerRecord()],
      total: 1,
      page: 1,
      limit: 10,
    });

    const auth = { api: { createUser: vi.fn() } } as unknown as AuthInstance;

    service = new StoreManagerService(
      auth,
      {
        findByEmail: vi.fn(),
        findById,
        findAll,
      } as unknown as Pick<
        StoreManagerRepository,
        "findByEmail" | "findById" | "findAll"
      >,
      { findById: vi.fn() } as unknown as Pick<
        StoreRepository,
        "findById"
      >
    );
  });

  it("lists managers for an admin as safe Manager DTOs", async () => {
    findAll.mockResolvedValueOnce({
      managers: [
        makeManagerRecord(),
        makeManagerRecord({
          _id: "507f1f77bcf86cd799439013",
          name: "Bob Manager",
          email: "bob@example.com",
          banned: true,
        }),
      ],
      total: 2,
      page: 1,
      limit: 10,
    });

    const result = await service.getManagers(adminActor, {
      search: undefined,
      storeId: undefined,
      page: 1,
      limit: 10,
    });

    expect(findAll).toHaveBeenCalledWith({
      search: undefined,
      storeId: undefined,
      page: 1,
      limit: 10,
    });
    expect(result.total).toBe(2);
    expect(result.page).toBe(1);
    expect(result.limit).toBe(10);
    expect(result.managers).toEqual([
      safeManager,
      {
        ...safeManager,
        id: "507f1f77bcf86cd799439013",
        name: "Bob Manager",
        email: "bob@example.com",
        status: "inactive",
      },
    ]);

    for (const manager of result.managers) {
      expect(manager).not.toHaveProperty("password");
      expect(manager).not.toHaveProperty("banReason");
      expect(manager).not.toHaveProperty("banExpires");
    }
  });

  it("passes pagination options to the repository", async () => {
    await service.getManagers(adminActor, {
      search: undefined,
      storeId: undefined,
      page: 3,
      limit: 25,
    });

    expect(findAll).toHaveBeenCalledWith({
      search: undefined,
      storeId: undefined,
      page: 3,
      limit: 25,
    });
  });

  it("passes name/email search and storeId filters to the repository", async () => {
    const query = managerQuerySchema.parse({
      search: "alice",
      storeId: STORE_ID,
      page: "2",
      limit: "5",
    });

    await service.getManagers(adminActor, query);

    expect(findAll).toHaveBeenCalledWith({
      search: "alice",
      storeId: STORE_ID,
      page: 2,
      limit: 5,
    });
  });

  it("forbids non-admin actors from listing managers", async () => {
    await expect(
      service.getManagers(managerActor, {
        search: undefined,
        storeId: undefined,
        page: 1,
        limit: 10,
      })
    ).rejects.toMatchObject({ statusCode: 403 });

    expect(findAll).not.toHaveBeenCalled();
  });

  it("allows admin to retrieve any manager by ID", async () => {
    const targetId = "507f1f77bcf86cd799439013";
    findById.mockResolvedValueOnce(
      makeManagerRecord({ _id: targetId, name: "Bob Manager" })
    );

    const manager = await service.getManagerById(adminActor, targetId);

    expect(findById).toHaveBeenCalledWith(targetId);
    expect(manager).toEqual({ ...safeManager, id: targetId, name: "Bob Manager" });
    expect(manager).not.toHaveProperty("password");
  });

  it("allows a store manager to retrieve only their own profile", async () => {
    const manager = await service.getManagerById(managerActor, MANAGER_ID);

    expect(findById).toHaveBeenCalledWith(MANAGER_ID);
    expect(manager).toEqual(safeManager);
  });

  it("prevents a store manager from accessing another manager's private profile", async () => {
    const otherId = "507f1f77bcf86cd799439013";

    await expect(
      service.getManagerById(managerActor, otherId)
    ).rejects.toMatchObject({ statusCode: 403 });

    expect(findById).not.toHaveBeenCalled();
  });

  it("forbids customers from retrieving manager profiles", async () => {
    await expect(
      service.getManagerById(customerActor, MANAGER_ID)
    ).rejects.toMatchObject({ statusCode: 403 });

    expect(findById).not.toHaveBeenCalled();
  });

  it("returns own profile via getOwnProfile for a store manager", async () => {
    const manager = await service.getOwnProfile(managerActor);

    expect(findById).toHaveBeenCalledWith(MANAGER_ID);
    expect(manager).toEqual(safeManager);
  });

  it("forbids non-managers from using getOwnProfile", async () => {
    await expect(service.getOwnProfile(customerActor)).rejects.toMatchObject({
      statusCode: 403,
    });

    expect(findById).not.toHaveBeenCalled();
  });

  it("returns 404 for nonexistent managers", async () => {
    findById.mockResolvedValueOnce(null);

    await expect(
      service.getManagerById(adminActor, MANAGER_ID)
    ).rejects.toMatchObject({
      statusCode: 404,
      message: "Manager not found",
    });

    findById.mockResolvedValueOnce(null);

    await expect(
      service.getOwnProfile(managerActor)
    ).rejects.toMatchObject({
      statusCode: 404,
      message: "Manager not found",
    });
  });
});
