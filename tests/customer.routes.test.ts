import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";

import { createApp } from "../src/app.js";
import type { createAuth } from "../src/config/auth.js";
import {
  CustomerProfileConflictError,
  customerRepository,
} from "../src/modules/customers/customer.repository.js";

type AuthInstance = ReturnType<typeof createAuth>;

const CUSTOMER_ID = "507f1f77bcf86cd799439010";
const ADMIN_ID = "507f1f77bcf86cd799439099";
const ADDR_1 = "507f1f77bcf86cd799439011";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const makeSession = (id: string, role: string) => ({
  user: { id, role, storeId: null },
  session: { id: `session-${id}` },
});

const createMockAuth = () => {
  const getSession = vi.fn().mockResolvedValue(null);
  const banUser = vi.fn().mockResolvedValue({ user: { id: CUSTOMER_ID, banned: true } });
  const unbanUser = vi.fn().mockResolvedValue({ user: { id: CUSTOMER_ID, banned: false } });

  const auth = {
    handler: vi.fn(),
    options: {},
    api: { getSession, banUser, unbanUser },
  } as unknown as AuthInstance;

  return { auth, getSession, banUser, unbanUser };
};

const sampleAuthUser = {
  _id: CUSTOMER_ID,
  name: "Jane Doe",
  email: "jane@example.com",
  role: "customer",
  banned: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const sampleProfile = {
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

describe("Customer routes (/api/customers)", () => {
  let mock: ReturnType<typeof createMockAuth>;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    mock = createMockAuth();
    app = createApp(mock.auth);
    vi.spyOn(customerRepository, "findAuthUserById").mockResolvedValue(sampleAuthUser);
    vi.spyOn(customerRepository, "ensureProfile").mockResolvedValue(sampleProfile);
    vi.spyOn(customerRepository, "findProfileById").mockResolvedValue(sampleProfile);
    vi.spyOn(customerRepository, "findAllAuthUsers").mockResolvedValue({
      users: [sampleAuthUser],
      total: 1,
      page: 1,
      limit: 10,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("enforces authentication and role boundaries between customer and admin routes", async () => {
    expect((await request(app).get("/api/customers/me")).status).toBe(401);

    mock.getSession.mockResolvedValue(makeSession(CUSTOMER_ID, "customer"));
    expect((await request(app).get("/api/customers")).status).toBe(403);
    expect((await request(app).get(`/api/customers/${CUSTOMER_ID}`)).status).toBe(403);

    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    expect((await request(app).get("/api/customers/me")).status).toBe(403);
  });

  it("supports customer self-service profile and address endpoints", async () => {
    mock.getSession.mockResolvedValue(makeSession(CUSTOMER_ID, "customer"));
    vi.spyOn(customerRepository, "updateAuthUserName").mockResolvedValue({
      ...sampleAuthUser,
      name: "Jane Updated",
    });
    vi.spyOn(customerRepository, "updateProfilePhone").mockResolvedValue({
      ...sampleProfile,
      phone: "+1 555-0199",
    });
    vi.spyOn(customerRepository, "addAddress").mockResolvedValue(sampleProfile);
    vi.spyOn(customerRepository, "setDefaultAddress").mockResolvedValue(sampleProfile);
    vi.spyOn(customerRepository, "removeAddress").mockResolvedValue({
      ...sampleProfile,
      addresses: [],
    });

    const me = await request(app).get("/api/customers/me");
    expect(me.status).toBe(200);
    expect(me.body.data.defaultAddressId).toBe(ADDR_1);

    const forbiddenField = await request(app)
      .patch("/api/customers/me")
      .send({ name: "Jane", role: "admin" });
    expect(forbiddenField.status).toBe(400);

    const updated = await request(app)
      .patch("/api/customers/me")
      .send({ name: "Jane Updated", phone: "+1 555-0199" });
    expect(updated.status).toBe(200);

    const added = await request(app).post("/api/customers/me/addresses").send({
      label: "Home",
      recipientName: "Jane Doe",
      phone: "+1 555-0100",
      street: "123 Market St",
      city: "Dhaka",
      postalCode: "1205",
      country: "BD",
    });
    expect(added.status).toBe(201);

    const setDef = await request(app).patch(
      `/api/customers/me/addresses/${ADDR_1}/default`
    );
    expect(setDef.status).toBe(200);

    const delAddr = await request(app).delete(
      `/api/customers/me/addresses/${ADDR_1}`
    );
    expect(delAddr.status).toBe(200);
  });

  it("supports admin customer listing, lookup, and ban/unban", async () => {
    mock.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));

    const list = await request(app).get("/api/customers?status=active");
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);

    const one = await request(app).get(`/api/customers/${CUSTOMER_ID}`);
    expect(one.status).toBe(200);
    expect(one.body.data.addresses).toHaveLength(1);

    const ban = await request(app)
      .patch(`/api/customers/${CUSTOMER_ID}/status`)
      .send({ status: "banned", banReason: "Policy violation" });
    expect(ban.status).toBe(200);
    expect(mock.banUser).toHaveBeenCalledTimes(1);
  });

  it("returns HTTP 409 on profile version conflict and never leaks internal version field", async () => {
    mock.getSession.mockResolvedValue(makeSession(CUSTOMER_ID, "customer"));
    vi.spyOn(customerRepository, "ensureProfile").mockResolvedValue({
      ...sampleProfile,
      version: 4,
    });

    const me = await request(app).get("/api/customers/me");
    expect(me.status).toBe(200);
    expect(me.body.data).not.toHaveProperty("version");

    vi.spyOn(customerRepository, "addAddress").mockRejectedValueOnce(
      new CustomerProfileConflictError()
    );
    const conflict = await request(app).post("/api/customers/me/addresses").send({
      label: "Home",
      recipientName: "Jane Doe",
      phone: "+1 555-0100",
      street: "123 Market St",
      city: "Dhaka",
      postalCode: "1205",
      country: "BD",
    });
    expect(conflict.status).toBe(409);
    expect(conflict.body.message).toBe(
      "Customer profile was modified concurrently; retry the request"
    );
  });
});
