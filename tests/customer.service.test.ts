import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { CustomerService } from "../src/modules/customers/customer.service.js";
import type {
  CustomerAuthRecord,
  CustomerProfileRecord,
} from "../src/modules/customers/customer.types.js";

const CUSTOMER_ID = "507f1f77bcf86cd799439010";
const ADDR_1 = "507f1f77bcf86cd799439011";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const customerActor = { id: CUSTOMER_ID, role: "customer" };
const adminActor = { id: "507f1f77bcf86cd799439099", role: "admin" };

const authUser: CustomerAuthRecord = {
  _id: CUSTOMER_ID,
  name: "Jane Doe",
  email: "jane@example.com",
  role: "customer",
  banned: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const baseProfile: CustomerProfileRecord = {
  _id: CUSTOMER_ID,
  phone: "+1 555-0100",
  addresses: [
    {
      id: ADDR_1,
      label: "Home",
      recipientName: "Jane Doe",
      phone: "+1 555-0100",
      street: "123 Market St",
      city: "Dhaka",
      postalCode: "1205",
      country: "BD",
      isDefault: true,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ],
  createdAt: NOW,
  updatedAt: NOW,
};

describe("CustomerService", () => {
  let authApi: {
    banUser: ReturnType<typeof vi.fn>;
    unbanUser: ReturnType<typeof vi.fn>;
  };
  let repo: {
    findAuthUserById: ReturnType<typeof vi.fn>;
    findAllAuthUsers: ReturnType<typeof vi.fn>;
    updateAuthUserName: ReturnType<typeof vi.fn>;
    findProfileById: ReturnType<typeof vi.fn>;
    ensureProfile: ReturnType<typeof vi.fn>;
    updateProfilePhone: ReturnType<typeof vi.fn>;
    addAddress: ReturnType<typeof vi.fn>;
    updateAddress: ReturnType<typeof vi.fn>;
    setDefaultAddress: ReturnType<typeof vi.fn>;
    removeAddress: ReturnType<typeof vi.fn>;
  };
  let service: CustomerService;

  beforeEach(() => {
    authApi = {
      banUser: vi.fn().mockResolvedValue({ user: { ...authUser, banned: true } }),
      unbanUser: vi.fn().mockResolvedValue({ user: { ...authUser, banned: false } }),
    };

    repo = {
      findAuthUserById: vi.fn().mockResolvedValue(authUser),
      findAllAuthUsers: vi.fn().mockResolvedValue({
        users: [authUser],
        total: 1,
        page: 1,
        limit: 10,
      }),
      updateAuthUserName: vi.fn().mockResolvedValue({ ...authUser, name: "Jane Updated" }),
      findProfileById: vi.fn().mockResolvedValue(baseProfile),
      ensureProfile: vi.fn().mockResolvedValue(baseProfile),
      updateProfilePhone: vi.fn().mockResolvedValue({ ...baseProfile, phone: "+1 555-0199" }),
      addAddress: vi.fn().mockResolvedValue(baseProfile),
      updateAddress: vi.fn().mockResolvedValue(baseProfile),
      setDefaultAddress: vi.fn().mockResolvedValue(baseProfile),
      removeAddress: vi.fn().mockResolvedValue({ ...baseProfile, addresses: [] }),
    };

    service = new CustomerService(authApi, repo as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("retrieves and updates own customer profile and addresses", async () => {
    const profile = await service.getMyProfile(customerActor);
    expect(profile.id).toBe(CUSTOMER_ID);
    expect(profile.defaultAddressId).toBe(ADDR_1);

    const updated = await service.updateMyProfile(customerActor, {
      name: "Jane Updated",
      phone: "+1 555-0199",
    });
    expect(updated.name).toBe("Jane Updated");
    expect(updated.phone).toBe("+1 555-0199");

    await service.setDefaultAddress(customerActor, ADDR_1);
    expect(repo.setDefaultAddress).toHaveBeenCalledWith(CUSTOMER_ID, ADDR_1);

    const removed = await service.removeAddress(customerActor, ADDR_1);
    expect(removed.addresses).toEqual([]);
  });

  it("blocks banned customers and non-customer actors from self-service endpoints", async () => {
    await expect(service.getMyProfile(adminActor)).rejects.toMatchObject({
      statusCode: 403,
    });

    repo.findAuthUserById.mockResolvedValueOnce({ ...authUser, banned: true });
    await expect(service.getMyProfile(customerActor)).rejects.toMatchObject({
      statusCode: 403,
      message: "Customer account is suspended",
    });
  });

  it("enforces admin role for customer listing, lookup, and ban/unban via Better Auth", async () => {
    await expect(service.getAllCustomers(customerActor, {})).rejects.toMatchObject({
      statusCode: 403,
    });

    const list = await service.getAllCustomers(adminActor, { status: "active" });
    expect(list.customers).toHaveLength(1);
    expect(list.customers[0].status).toBe("active");

    repo.findAuthUserById.mockResolvedValueOnce(authUser).mockResolvedValueOnce({
      ...authUser,
      banned: true,
      banReason: "Abuse",
    });
    const banned = await service.updateCustomerStatus(
      adminActor,
      CUSTOMER_ID,
      { status: "banned", banReason: "Abuse" },
      {}
    );
    expect(authApi.banUser).toHaveBeenCalledWith({
      body: { userId: CUSTOMER_ID, banReason: "Abuse" },
      headers: expect.any(Headers),
    });
    expect(banned.status).toBe("banned");

    await service.updateCustomerStatus(
      adminActor,
      CUSTOMER_ID,
      { status: "active" },
      {}
    );
    expect(authApi.unbanUser).toHaveBeenCalledWith({
      body: { userId: CUSTOMER_ID },
      headers: expect.any(Headers),
    });
  });

  it("resolves delivery address for order integration", async () => {
    const resolved = await service.resolveDeliveryAddressForOrder(CUSTOMER_ID);
    expect(resolved.deliveryAddress.id).toBe(ADDR_1);

    repo.findProfileById.mockResolvedValueOnce({ ...baseProfile, addresses: [] });
    await expect(
      service.resolveDeliveryAddressForOrder(CUSTOMER_ID)
    ).rejects.toMatchObject({
      statusCode: 400,
      message: "No delivery address configured",
    });
  });
});
