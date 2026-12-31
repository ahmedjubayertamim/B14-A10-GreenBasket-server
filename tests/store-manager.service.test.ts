
import { describe, it, expect, vi, beforeEach } from "vitest";

import type { createAuth } from "../src/config/auth.js";

import { StoreManagerService } from "../src/modules/store-managers/store-manager.service.js";
import type { StoreManagerRepository } from "../src/modules/store-managers/store-manager.repository.js";
import type { StoreRepository } from "../src/modules/stores/store.repository.js";
import type { ManagerRecord } from "../src/modules/store-managers/store-manager.types.js";
import {
  createManagerSchema,
  managerQuerySchema,
  reassignManagerSchema,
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
  approvalStatus: "approved" as const,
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
      approvalStatus: "approved",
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

describe("StoreManagerService.reassignManager", () => {
  const TARGET_STORE_ID = "507f1f77bcf86cd799439022";
  const targetStore = {
    ...activeStore,
    _id: TARGET_STORE_ID,
    name: "Green Valley Store",
    slug: "green-valley-store",
  };

  let adminUpdateUser: ReturnType<typeof vi.fn>;
  let findManagerById: ReturnType<typeof vi.fn>;
  let findStoreById: ReturnType<typeof vi.fn>;
  let service: StoreManagerService;

  beforeEach(() => {
    adminUpdateUser = vi.fn().mockResolvedValue({
      ...createdUser,
      storeId: TARGET_STORE_ID,
    });
    findManagerById = vi.fn().mockResolvedValue(makeManagerRecord());
    findStoreById = vi.fn().mockResolvedValue({ ...targetStore });

    const auth = {
      api: { adminUpdateUser },
    } as unknown as AuthInstance;

    service = new StoreManagerService(
      auth,
      {
        findByEmail: vi.fn(),
        findById: findManagerById,
        findAll: vi.fn(),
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

  it("reassigns a manager to another active store via Better Auth adminUpdateUser", async () => {
    const manager = await service.reassignManager(
      adminActor,
      MANAGER_ID,
      { storeId: TARGET_STORE_ID },
      headers
    );

    expect(findManagerById).toHaveBeenCalledWith(MANAGER_ID);
    expect(findStoreById).toHaveBeenCalledWith(TARGET_STORE_ID);
    expect(adminUpdateUser).toHaveBeenCalledTimes(1);
    expect(adminUpdateUser).toHaveBeenCalledWith({
      body: {
        userId: MANAGER_ID,
        data: { storeId: TARGET_STORE_ID },
      },
      headers,
    });

    expect(manager).toEqual({
      ...safeManager,
      storeId: TARGET_STORE_ID,
    });
    expect(manager).not.toHaveProperty("password");
    expect(manager).not.toHaveProperty("passwordHash");
    expect(manager).not.toHaveProperty("banReason");
    expect(manager).not.toHaveProperty("banExpires");
  });

  it("forbids non-admin actors from reassigning managers", async () => {
    for (const actor of [managerActor, customerActor]) {
      await expect(
        service.reassignManager(
          actor,
          MANAGER_ID,
          { storeId: TARGET_STORE_ID },
          headers
        )
      ).rejects.toMatchObject({ statusCode: 403 });
    }

    expect(findManagerById).not.toHaveBeenCalled();
    expect(findStoreById).not.toHaveBeenCalled();
    expect(adminUpdateUser).not.toHaveBeenCalled();
  });

  it("returns 404 when the target manager does not exist", async () => {
    findManagerById.mockResolvedValueOnce(null);

    await expect(
      service.reassignManager(
        adminActor,
        MANAGER_ID,
        { storeId: TARGET_STORE_ID },
        headers
      )
    ).rejects.toMatchObject({
      statusCode: 404,
      message: "Manager not found",
    });

    expect(findStoreById).not.toHaveBeenCalled();
    expect(adminUpdateUser).not.toHaveBeenCalled();
  });

  it.each(["admin", "customer", "admin,store_manager"])(
    "rejects reassignment when target role is %s",
    async (role) => {
      findManagerById.mockResolvedValueOnce(makeManagerRecord({ role }));

      await expect(
        service.reassignManager(
          adminActor,
          MANAGER_ID,
          { storeId: TARGET_STORE_ID },
          headers
        )
      ).rejects.toMatchObject({
        statusCode: 403,
        message: "Only store manager accounts can be reassigned",
      });

      expect(findStoreById).not.toHaveBeenCalled();
      expect(adminUpdateUser).not.toHaveBeenCalled();
    }
  );

  it("returns 404 when the destination store does not exist", async () => {
    findStoreById.mockResolvedValueOnce(null);

    await expect(
      service.reassignManager(
        adminActor,
        MANAGER_ID,
        { storeId: TARGET_STORE_ID },
        headers
      )
    ).rejects.toMatchObject({
      statusCode: 404,
      message: "Store not found",
    });

    expect(adminUpdateUser).not.toHaveBeenCalled();
  });

  it.each(["inactive", "suspended"] as const)(
    "rejects reassignment to a %s store with HTTP 400",
    async (status) => {
      findStoreById.mockResolvedValueOnce({
        ...targetStore,
        status,
      });

      await expect(
        service.reassignManager(
          adminActor,
          MANAGER_ID,
          { storeId: TARGET_STORE_ID },
          headers
        )
      ).rejects.toMatchObject({
        statusCode: 400,
        message:
          "Cannot assign a manager to an inactive or suspended store",
      });

      expect(adminUpdateUser).not.toHaveBeenCalled();
    }
  );

  it("fails with HTTP 500 if Better Auth does not persist the new storeId", async () => {
    adminUpdateUser.mockResolvedValueOnce({
      ...createdUser,
      storeId: STORE_ID,
    });

    await expect(
      service.reassignManager(
        adminActor,
        MANAGER_ID,
        { storeId: TARGET_STORE_ID },
        headers
      )
    ).rejects.toMatchObject({
      statusCode: 500,
      message: "Unable to assign manager to the selected store",
    });
  });

  it("fails with HTTP 500 if Better Auth returns a modified role", async () => {
    adminUpdateUser.mockResolvedValueOnce({
      ...createdUser,
      role: "admin",
      storeId: TARGET_STORE_ID,
    });

    await expect(
      service.reassignManager(
        adminActor,
        MANAGER_ID,
        { storeId: TARGET_STORE_ID },
        headers
      )
    ).rejects.toMatchObject({
      statusCode: 500,
      message: "Unable to reassign manager",
    });
  });

  it("propagates Better Auth adminUpdateUser errors", async () => {
    const authError = Object.assign(new Error("Unauthorized"), {
      statusCode: 401,
    });
    adminUpdateUser.mockRejectedValueOnce(authError);

    await expect(
      service.reassignManager(
        adminActor,
        MANAGER_ID,
        { storeId: TARGET_STORE_ID },
        headers
      )
    ).rejects.toBe(authError);
  });

  it("rejects unauthorized role input in reassignManagerSchema", () => {
    const parsed = reassignManagerSchema.safeParse({
      storeId: TARGET_STORE_ID,
      role: "admin",
    });

    expect(parsed.success).toBe(false);
  });
});

describe("StoreManagerService.updateManagerStatus", () => {
  let banUser: ReturnType<typeof vi.fn>;
  let unbanUser: ReturnType<typeof vi.fn>;
  let findManagerById: ReturnType<typeof vi.fn>;
  let service: StoreManagerService;

  beforeEach(() => {
    banUser = vi.fn().mockResolvedValue({
      user: {
        ...createdUser,
        banned: true,
        banReason: "Policy violation",
        banExpires: null,
      },
    });
    unbanUser = vi.fn().mockResolvedValue({
      user: {
        ...createdUser,
        banned: false,
        banReason: null,
        banExpires: null,
      },
    });
    findManagerById = vi.fn().mockResolvedValue(makeManagerRecord());

    const auth = {
      api: { banUser, unbanUser },
    } as unknown as AuthInstance;

    service = new StoreManagerService(
      auth,
      {
        findByEmail: vi.fn(),
        findById: findManagerById,
        findAll: vi.fn(),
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

  it("deactivates a manager via Better Auth banUser with optional banReason", async () => {
    const manager = await service.updateManagerStatus(
      adminActor,
      MANAGER_ID,
      { status: "inactive", banReason: "Policy violation" },
      headers
    );

    expect(findManagerById).toHaveBeenCalledWith(MANAGER_ID);
    expect(banUser).toHaveBeenCalledTimes(1);
    expect(banUser).toHaveBeenCalledWith({
      body: {
        userId: MANAGER_ID,
        banReason: "Policy violation",
      },
      headers,
    });
    expect(unbanUser).not.toHaveBeenCalled();

    expect(manager).toEqual({
      ...safeManager,
      status: "inactive",
    });
    expect(manager).not.toHaveProperty("banReason");
    expect(manager).not.toHaveProperty("banExpires");
    expect(manager).not.toHaveProperty("password");
  });

  it("omits banReason when deactivating without a reason", async () => {
    await service.updateManagerStatus(
      adminActor,
      MANAGER_ID,
      { status: "inactive" },
      headers
    );

    expect(banUser).toHaveBeenCalledWith({
      body: { userId: MANAGER_ID },
      headers,
    });
  });

  it("activates a manager via Better Auth unbanUser", async () => {
    findManagerById.mockResolvedValueOnce(makeManagerRecord({ banned: true }));

    const manager = await service.updateManagerStatus(
      adminActor,
      MANAGER_ID,
      { status: "active", banReason: "Should not be forwarded" },
      headers
    );

    expect(unbanUser).toHaveBeenCalledTimes(1);
    expect(unbanUser).toHaveBeenCalledWith({
      body: { userId: MANAGER_ID },
      headers,
    });
    expect(banUser).not.toHaveBeenCalled();

    expect(manager).toEqual({
      ...safeManager,
      status: "active",
    });
    expect(manager).not.toHaveProperty("banReason");
    expect(manager).not.toHaveProperty("banExpires");
  });

  it("forbids non-admin actors from updating manager status", async () => {
    for (const actor of [managerActor, customerActor]) {
      await expect(
        service.updateManagerStatus(
          actor,
          MANAGER_ID,
          { status: "inactive" },
          headers
        )
      ).rejects.toMatchObject({ statusCode: 403 });
    }

    expect(findManagerById).not.toHaveBeenCalled();
    expect(banUser).not.toHaveBeenCalled();
    expect(unbanUser).not.toHaveBeenCalled();
  });

  it("returns 404 when the target manager does not exist", async () => {
    findManagerById.mockResolvedValueOnce(null);

    await expect(
      service.updateManagerStatus(
        adminActor,
        MANAGER_ID,
        { status: "inactive" },
        headers
      )
    ).rejects.toMatchObject({
      statusCode: 404,
      message: "Manager not found",
    });

    expect(banUser).not.toHaveBeenCalled();
    expect(unbanUser).not.toHaveBeenCalled();
  });

  it.each(["admin", "customer", "admin,store_manager"])(
    "rejects status update when target role is %s",
    async (role) => {
      findManagerById.mockResolvedValueOnce(makeManagerRecord({ role }));

      await expect(
        service.updateManagerStatus(
          adminActor,
          MANAGER_ID,
          { status: "inactive" },
          headers
        )
      ).rejects.toMatchObject({
        statusCode: 403,
        message: "Only store manager accounts can be updated",
      });

      expect(banUser).not.toHaveBeenCalled();
      expect(unbanUser).not.toHaveBeenCalled();
    }
  );

  it("preserves existing storeId if Better Auth omits it from the response", async () => {
    banUser.mockResolvedValueOnce({
      user: {
        ...createdUser,
        storeId: undefined,
        banned: true,
      },
    });

    const manager = await service.updateManagerStatus(
      adminActor,
      MANAGER_ID,
      { status: "inactive" },
      headers
    );

    expect(manager.storeId).toBe(STORE_ID);
    expect(manager.status).toBe("inactive");
  });

  it("fails with HTTP 500 if Better Auth banUser/unbanUser returns inconsistent state", async () => {
    banUser.mockResolvedValueOnce({
      user: { ...createdUser, banned: false },
    });

    await expect(
      service.updateManagerStatus(
        adminActor,
        MANAGER_ID,
        { status: "inactive" },
        headers
      )
    ).rejects.toMatchObject({
      statusCode: 500,
      message: "Unable to deactivate manager account",
    });

    unbanUser.mockResolvedValueOnce({
      user: { ...createdUser, banned: true },
    });

    await expect(
      service.updateManagerStatus(
        adminActor,
        MANAGER_ID,
        { status: "active" },
        headers
      )
    ).rejects.toMatchObject({
      statusCode: 500,
      message: "Unable to activate manager account",
    });
  });

  it("propagates Better Auth banUser errors", async () => {
    const authError = Object.assign(new Error("Forbidden"), {
      statusCode: 403,
    });
    banUser.mockRejectedValueOnce(authError);

    await expect(
      service.updateManagerStatus(
        adminActor,
        MANAGER_ID,
        { status: "inactive" },
        headers
      )
    ).rejects.toBe(authError);
  });
});

describe("StoreManagerService.deleteManager", () => {
  let removeUser: ReturnType<typeof vi.fn>;
  let findManagerById: ReturnType<typeof vi.fn>;
  let service: StoreManagerService;

  beforeEach(() => {
    removeUser = vi.fn().mockResolvedValue({ success: true });
    findManagerById = vi.fn().mockResolvedValue(makeManagerRecord());

    const auth = {
      api: { removeUser },
    } as unknown as AuthInstance;

    service = new StoreManagerService(
      auth,
      {
        findByEmail: vi.fn(),
        findById: findManagerById,
        findAll: vi.fn(),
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

  it("deletes a store manager via Better Auth removeUser", async () => {
    const result = await service.deleteManager(
      adminActor,
      MANAGER_ID,
      headers
    );

    expect(findManagerById).toHaveBeenCalledWith(MANAGER_ID);
    expect(removeUser).toHaveBeenCalledTimes(1);
    expect(removeUser).toHaveBeenCalledWith({
      body: { userId: MANAGER_ID },
      headers,
    });
    expect(result).toEqual({
      message: "Store manager deleted successfully",
    });
  });

  it("forbids non-admin actors from deleting managers", async () => {
    for (const actor of [managerActor, customerActor]) {
      await expect(
        service.deleteManager(actor, MANAGER_ID, headers)
      ).rejects.toMatchObject({ statusCode: 403 });
    }

    expect(findManagerById).not.toHaveBeenCalled();
    expect(removeUser).not.toHaveBeenCalled();
  });

  it("prevents an admin from deleting their own account", async () => {
    await expect(
      service.deleteManager(adminActor, adminActor.id, headers)
    ).rejects.toMatchObject({
      statusCode: 400,
      message: "You cannot delete your own account",
    });

    expect(findManagerById).not.toHaveBeenCalled();
    expect(removeUser).not.toHaveBeenCalled();
  });

  it("returns 404 when the target user is missing or not a manager", async () => {
    findManagerById.mockResolvedValueOnce(null);

    await expect(
      service.deleteManager(adminActor, MANAGER_ID, headers)
    ).rejects.toMatchObject({
      statusCode: 404,
      message: "Manager not found",
    });

    expect(removeUser).not.toHaveBeenCalled();
  });

  it.each(["admin", "customer", "admin,store_manager"])(
    "does not allow deleting an account with role %s",
    async (role) => {
      findManagerById.mockResolvedValueOnce(makeManagerRecord({ role }));

      await expect(
        service.deleteManager(adminActor, MANAGER_ID, headers)
      ).rejects.toMatchObject({
        statusCode: 403,
        message: "Only store manager accounts can be deleted",
      });

      expect(removeUser).not.toHaveBeenCalled();
    }
  );

  it("fails with HTTP 500 when Better Auth removeUser returns success: false", async () => {
    removeUser.mockResolvedValueOnce({ success: false });

    await expect(
      service.deleteManager(adminActor, MANAGER_ID, headers)
    ).rejects.toMatchObject({
      statusCode: 500,
      message: "Unable to delete manager account",
    });
  });

  it("propagates Better Auth removeUser errors", async () => {
    const authError = Object.assign(new Error("Delete failed"), {
      statusCode: 500,
    });
    removeUser.mockRejectedValueOnce(authError);

    await expect(
      service.deleteManager(adminActor, MANAGER_ID, headers)
    ).rejects.toBe(authError);
  });
});
