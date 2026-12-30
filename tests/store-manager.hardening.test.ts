import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import type { createAuth } from "../src/config/auth.js";
import { StoreManagerService } from "../src/modules/store-managers/store-manager.service.js";
import type { ManagerRecord } from "../src/modules/store-managers/store-manager.types.js";
import { StoreService } from "../src/modules/stores/store.service.js";
import { ProductService } from "../src/modules/products/product.service.js";
import { OrderService } from "../src/modules/orders/order.service.js";
import { MANAGER_INACTIVE_STORE_MESSAGE } from "../src/utils/store-status.js";

type AuthInstance = ReturnType<typeof createAuth>;

const STORE_ID = "507f1f77bcf86cd799439011";
const NEW_STORE_ID = "507f1f77bcf86cd799439022";
const MANAGER_ID = "507f1f77bcf86cd799439012";
const OTHER_MANAGER_ID = "507f1f77bcf86cd799439013";
const ADMIN_ID = "507f1f77bcf86cd799439099";
const PRODUCT_ID = "507f1f77bcf86cd799439014";
const ASSIGNMENT_ID = "507f1f77bcf86cd799439016";
const ORDER_ID = "507f1f77bcf86cd799439017";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const headers = new Headers({ cookie: "better-auth.session_token=admin" });

const activeStore = {
  _id: STORE_ID,
  name: "Fresh Market",
  slug: "fresh-market",
  email: "market@example.com",
  phone: "1234567",
  address: { street: "1 St", city: "Dhaka", district: "Dhaka", country: "BD" },
  status: "active" as const,
  createdAt: NOW,
  updatedAt: NOW,
};

const managerRecord: ManagerRecord = {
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

const createInput = {
  name: "Alice Manager",
  email: "Alice@Example.com",
  password: "StrongPass123",
  storeId: STORE_ID,
};

const adminActor = { id: ADMIN_ID, role: "admin" };
const managerActor = { id: MANAGER_ID, role: "store_manager", storeId: STORE_ID };

const createManagerService = (overrides: {
  createUser?: ReturnType<typeof vi.fn>;
  adminUpdateUser?: ReturnType<typeof vi.fn>;
  removeUser?: ReturnType<typeof vi.fn>;
  findById?: ReturnType<typeof vi.fn>;
  findByEmail?: ReturnType<typeof vi.fn>;
  findStoreById?: ReturnType<typeof vi.fn>;
} = {}) => {
  const auth = {
    api: {
      createUser: overrides.createUser ?? vi.fn().mockResolvedValue({ user: { ...createdUser } }),
      adminUpdateUser: overrides.adminUpdateUser ?? vi.fn().mockResolvedValue({
        ...createdUser,
        storeId: NEW_STORE_ID,
      }),
      removeUser: overrides.removeUser ?? vi.fn().mockResolvedValue({ success: true }),
    },
  } as unknown as AuthInstance;

  const service = new StoreManagerService(
    auth,
    {
      findById: overrides.findById ?? vi.fn().mockResolvedValue(managerRecord),
      findByEmail: overrides.findByEmail ?? vi.fn().mockResolvedValue(null),
      findAll: vi.fn().mockResolvedValue({ managers: [], total: 0, page: 1, limit: 10 }),
    } as never,
    {
      findById: overrides.findStoreById ?? vi.fn().mockResolvedValue({ ...activeStore }),
    } as never
  );

  return service;
};

describe("Store Manager hardening: identity and role unification", () => {
  it("accepts uppercase own ObjectId in getManagerById", async () => {
    const findById = vi.fn().mockResolvedValue(managerRecord);
    const service = createManagerService({ findById });

    const result = await service.getManagerById(managerActor, MANAGER_ID.toUpperCase());

    expect(result.id).toBe(MANAGER_ID);
    expect(findById).toHaveBeenCalledWith(MANAGER_ID.toUpperCase());
  });

  it("still forbids reading another manager's ID", async () => {
    const findById = vi.fn().mockResolvedValue(managerRecord);
    const service = createManagerService({ findById });

    await expect(
      service.getManagerById(managerActor, OTHER_MANAGER_ID)
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(findById).not.toHaveBeenCalled();
  });

  it("blocks self-deletion when the admin ID uses different ObjectId casing", async () => {
    const removeUser = vi.fn();
    const service = createManagerService({ removeUser });

    await expect(
      service.deleteManager(
        { id: ADMIN_ID.toUpperCase(), role: "admin" },
        ADMIN_ID,
        headers
      )
    ).rejects.toMatchObject({
      statusCode: 400,
      message: "You cannot delete your own account",
    });
    expect(removeUser).not.toHaveBeenCalled();
  });

  it("recognizes comma-separated admin roles for admin operations", async () => {
    const findAll = vi.fn().mockResolvedValue({
      managers: [managerRecord],
      total: 1,
      page: 1,
      limit: 10,
    });
    const service = createManagerService();
    (service as unknown as { managerRepository: { findAll: unknown } }).managerRepository.findAll = findAll;

    const result = await service.getManagers(
      { id: ADMIN_ID, role: "admin,store_manager" },
      { page: 1, limit: 10 }
    );

    expect(result.managers).toHaveLength(1);
    expect(findAll).toHaveBeenCalledTimes(1);
  });

  it("requires a single-role manager account for the manager profile endpoint", async () => {
    const service = createManagerService();

    await expect(
      service.getOwnProfile({ id: MANAGER_ID, role: "admin,store_manager" })
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("Store Manager hardening: assignment concurrency", () => {
  it("rolls back created users if the store disappears during creation", async () => {
    const removeUser = vi.fn().mockResolvedValue({ success: true });
    const findStoreById = vi
      .fn()
      .mockResolvedValueOnce({ ...activeStore })
      .mockResolvedValueOnce(null);
    const service = createManagerService({ removeUser, findStoreById });

    await expect(service.createManager(createInput, headers)).rejects.toMatchObject({
      statusCode: 409,
      message: "Store no longer exists",
    });
    expect(removeUser).toHaveBeenCalledWith({
      body: { userId: MANAGER_ID },
      headers,
    });
  });

  it("rolls back created users if the store is deactivated during creation", async () => {
    const removeUser = vi.fn().mockResolvedValue({ success: true });
    const findStoreById = vi
      .fn()
      .mockResolvedValueOnce({ ...activeStore })
      .mockResolvedValueOnce({ ...activeStore, status: "suspended" });
    const service = createManagerService({ removeUser, findStoreById });

    await expect(service.createManager(createInput, headers)).rejects.toMatchObject({
      statusCode: 400,
      message: "Cannot assign a manager to an inactive or suspended store",
    });
    expect(removeUser).toHaveBeenCalledTimes(1);
  });

  it("restores the previous store assignment if reassignment targets a deleted store", async () => {
    const adminUpdateUser = vi
      .fn()
      .mockResolvedValueOnce({ ...createdUser, storeId: NEW_STORE_ID })
      .mockResolvedValueOnce({ ...createdUser, storeId: STORE_ID });
    const findStoreById = vi
      .fn()
      .mockResolvedValueOnce({ ...activeStore, _id: NEW_STORE_ID })
      .mockResolvedValueOnce(null);
    const service = createManagerService({ adminUpdateUser, findStoreById });

    await expect(
      service.reassignManager(adminActor, MANAGER_ID, { storeId: NEW_STORE_ID }, headers)
    ).rejects.toMatchObject({
      statusCode: 409,
      message: "Store no longer exists",
    });
    expect(adminUpdateUser).toHaveBeenLastCalledWith({
      body: { userId: MANAGER_ID, data: { storeId: STORE_ID } },
      headers,
    });
  });

  it("restores the previous store assignment if the destination store is deactivated", async () => {
    const adminUpdateUser = vi
      .fn()
      .mockResolvedValueOnce({ ...createdUser, storeId: NEW_STORE_ID })
      .mockResolvedValueOnce({ ...createdUser, storeId: STORE_ID });
    const findStoreById = vi
      .fn()
      .mockResolvedValueOnce({ ...activeStore, _id: NEW_STORE_ID })
      .mockResolvedValueOnce({ ...activeStore, _id: NEW_STORE_ID, status: "inactive" });
    const service = createManagerService({ adminUpdateUser, findStoreById });

    await expect(
      service.reassignManager(adminActor, MANAGER_ID, { storeId: NEW_STORE_ID }, headers)
    ).rejects.toMatchObject({
      statusCode: 400,
      message: "Cannot assign a manager to an inactive or suspended store",
    });
    expect(adminUpdateUser).toHaveBeenCalledTimes(2);
  });

  it("serializes manager creation and store deletion on the same store", async () => {
    let releaseCreateUser!: () => void;
    const createUserGate = new Promise<void>((resolve) => {
      releaseCreateUser = resolve;
    });

    const createUser = vi.fn().mockImplementation(async () => {
      await createUserGate;
      return { user: { ...createdUser } };
    });

    let count = 0;
    const countByStoreId = vi.fn().mockImplementation(async () => count);
    const storeService = new StoreService(
      {
        findById: vi.fn().mockResolvedValue({ ...activeStore }),
        delete: vi.fn().mockResolvedValue(true),
      } as never,
      { countByStoreId } as never
    );

    const service = createManagerService({
      createUser,
      findStoreById: vi.fn().mockImplementation(async () => {
        count = 1;
        return { ...activeStore };
      }),
    });

    const creating = service.createManager(createInput, headers);
    const deleting = storeService.deleteStore(STORE_ID);

    releaseCreateUser();

    const [createResult, deleteResult] = await Promise.allSettled([creating, deleting]);

    expect(createResult.status).toBe("fulfilled");
    expect(deleteResult.status).toBe("rejected");
    expect((deleteResult as PromiseRejectedResult).reason).toMatchObject({
      statusCode: 409,
      message: "Cannot delete store while store managers are assigned",
    });
  });
});

describe("Store Manager hardening: product store-status enforcement", () => {
  let storeProductRepo: Record<string, ReturnType<typeof vi.fn>>;
  let productRepo: Record<string, ReturnType<typeof vi.fn>>;
  let storeRepo: { findById: ReturnType<typeof vi.fn> };
  let service: ProductService;

  const sampleAssignment = {
    _id: ASSIGNMENT_ID,
    storeId: STORE_ID,
    productId: PRODUCT_ID,
    sellingPrice: "120.50",
    costPrice: "90.00",
    stockQuantity: "10.000",
    lowStockThreshold: "2.000",
    availability: "available",
    isFeatured: false,
    createdAt: NOW,
    updatedAt: NOW,
  };

  beforeEach(() => {
    productRepo = {
      findById: vi.fn().mockResolvedValue({
        _id: PRODUCT_ID,
        status: "active",
      }),
    };
    storeProductRepo = {
      create: vi.fn().mockResolvedValue(sampleAssignment),
      findById: vi.fn().mockResolvedValue(sampleAssignment),
      findByStoreAndProduct: vi.fn().mockResolvedValue(sampleAssignment),
      findAll: vi.fn().mockResolvedValue({
        storeProducts: [sampleAssignment],
        total: 1,
        page: 1,
        limit: 10,
      }),
      update: vi.fn().mockResolvedValue(sampleAssignment),
      updatePricing: vi.fn().mockResolvedValue(sampleAssignment),
      updateInventory: vi.fn().mockResolvedValue(sampleAssignment),
      updateAvailability: vi.fn().mockResolvedValue(sampleAssignment),
      updateFeatured: vi.fn().mockResolvedValue(sampleAssignment),
      delete: vi.fn().mockResolvedValue(true),
      existsByStoreAndProduct: vi.fn().mockResolvedValue(false),
    };
    storeRepo = { findById: vi.fn().mockResolvedValue({ ...activeStore }) };

    service = new ProductService(
      productRepo as never,
      {} as never,
      storeProductRepo as never,
      storeRepo as never,
      {} as never
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(["inactive", "suspended"] as const)(
    "blocks every store-manager product operation for a %s store",
    async (status) => {
      storeRepo.findById.mockResolvedValue({ ...activeStore, status });

      const operations = [
        () => service.assignProductToStore(managerActor, { storeId: STORE_ID, productId: PRODUCT_ID }),
        () => service.getStoreProduct(managerActor, STORE_ID, PRODUCT_ID),
        () => service.getStoreProducts(managerActor, { storeId: STORE_ID }),
        () => service.updateStoreProduct(managerActor, ASSIGNMENT_ID, { isFeatured: true }),
        () => service.updateStoreProductPricing(managerActor, ASSIGNMENT_ID, { sellingPrice: "130.00" }),
        () => service.updateStoreProductInventory(managerActor, ASSIGNMENT_ID, { stockQuantity: "20.000" }),
        () => service.updateStoreProductAvailability(managerActor, ASSIGNMENT_ID, "out_of_stock"),
        () => service.updateStoreProductFeatured(managerActor, ASSIGNMENT_ID, true),
        () => service.removeStoreProduct(managerActor, ASSIGNMENT_ID),
      ];

      for (const operation of operations) {
        await expect(operation()).rejects.toMatchObject({
          statusCode: 403,
          message: MANAGER_INACTIVE_STORE_MESSAGE,
        });
      }

      expect(storeProductRepo.create).not.toHaveBeenCalled();
      expect(storeProductRepo.update).not.toHaveBeenCalled();
      expect(storeProductRepo.updatePricing).not.toHaveBeenCalled();
      expect(storeProductRepo.updateInventory).not.toHaveBeenCalled();
      expect(storeProductRepo.updateAvailability).not.toHaveBeenCalled();
      expect(storeProductRepo.updateFeatured).not.toHaveBeenCalled();
      expect(storeProductRepo.delete).not.toHaveBeenCalled();
    }
  );

  it("allows admins to manage products for an inactive store and supports comma-separated admin roles", async () => {
    storeRepo.findById.mockResolvedValue({ ...activeStore, status: "inactive" });

    const result = await service.getStoreProducts(
      { id: ADMIN_ID, role: "admin,store_manager" },
      { storeId: STORE_ID }
    );

    expect(result.storeProducts).toHaveLength(1);
  });
});

describe("Store Manager hardening: order store-status enforcement", () => {
  let orderRepo: Record<string, ReturnType<typeof vi.fn>>;
  let storeRepo: { findById: ReturnType<typeof vi.fn> };
  let service: OrderService;

  beforeEach(() => {
    orderRepo = {
      findAllForStore: vi.fn().mockResolvedValue({ orders: [], total: 0, page: 1, limit: 10 }),
      findByIdForStore: vi.fn().mockResolvedValue(null),
      findById: vi.fn().mockResolvedValue(null),
      updateStoreOrderStatusCas: vi.fn().mockResolvedValue(null),
    };
    storeRepo = { findById: vi.fn().mockResolvedValue({ ...activeStore }) };

    service = new OrderService(
      orderRepo as never,
      {} as never,
      {} as never,
      storeRepo as never,
      {} as never,
      {} as never,
      {} as never
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(["inactive", "suspended"] as const)(
    "blocks store-manager order operations for a %s store",
    async (status) => {
      storeRepo.findById.mockResolvedValue({ ...activeStore, status });

      await expect(service.getStoreOrders(managerActor)).rejects.toMatchObject({
        statusCode: 403,
        message: MANAGER_INACTIVE_STORE_MESSAGE,
      });
      await expect(
        service.getStoreOrderById(managerActor, ORDER_ID)
      ).rejects.toMatchObject({
        statusCode: 403,
        message: MANAGER_INACTIVE_STORE_MESSAGE,
      });
      await expect(
        service.updateStoreOrderStatus(managerActor, ORDER_ID, "confirmed")
      ).rejects.toMatchObject({
        statusCode: 403,
        message: MANAGER_INACTIVE_STORE_MESSAGE,
      });

      expect(orderRepo.findAllForStore).not.toHaveBeenCalled();
      expect(orderRepo.findByIdForStore).not.toHaveBeenCalled();
      expect(orderRepo.findById).not.toHaveBeenCalled();
    }
  );

  it("blocks manager order operations when the assigned store no longer exists", async () => {
    storeRepo.findById.mockResolvedValue(null);

    await expect(service.getStoreOrders(managerActor)).rejects.toMatchObject({
      statusCode: 403,
      message: MANAGER_INACTIVE_STORE_MESSAGE,
    });
  });

  it("allows a multi-role manager actor with an active store to read store orders", async () => {
    await expect(
      service.getStoreOrders({ id: MANAGER_ID, role: "admin,store_manager", storeId: STORE_ID })
    ).resolves.toMatchObject({ total: 0 });
  });
});
