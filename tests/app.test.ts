
import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
} from "vitest";
import request from "supertest";

import app, { createApp } from "../src/app.js";
import type { createAuth } from "../src/config/auth.js";
import { storeRepository } from "../src/modules/stores/store.repository.js";
import { storeManagerRepository } from "../src/modules/store-managers/store-manager.repository.js";
import type { ManagerRecord } from "../src/modules/store-managers/store-manager.types.js";

type AuthInstance = ReturnType<typeof createAuth>;

const STORE_ID = "507f1f77bcf86cd799439011";
const NEW_STORE_ID = "507f1f77bcf86cd799439015";
const MANAGER_ID = "507f1f77bcf86cd799439012";
const OTHER_MANAGER_ID = "507f1f77bcf86cd799439013";
const ADMIN_ID = "507f1f77bcf86cd799439099";
const CUSTOMER_ID = "507f1f77bcf86cd799439098";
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

const makeSession = (
  id: string,
  role: string,
  storeId?: string
) => ({
  user: { id, role, storeId: storeId ?? null },
  session: { id: `session-${id}` },
});

const createMockAuth = () => {
  const getSession = vi.fn().mockResolvedValue(null);
  const createUser = vi.fn();
  const adminUpdateUser = vi.fn();
  const banUser = vi.fn();
  const unbanUser = vi.fn();
  const removeUser = vi.fn();

  const auth = {
    handler: vi.fn(),
    options: {},
    api: {
      getSession,
      createUser,
      adminUpdateUser,
      banUser,
      unbanUser,
      removeUser,
    },
  } as unknown as AuthInstance;

  return {
    auth,
    mocks: {
      getSession,
      createUser,
      adminUpdateUser,
      banUser,
      unbanUser,
      removeUser,
    },
  };
};

describe("GreenBasket API", () => {
  it("should return welcome message from root route", async () => {
    const response = await request(app).get("/");

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(response.body.message).toBe(
      "Welcome to GreenBasket REST API"
    );
  });

  it("should report database as disconnected when not connected", async () => {
    const response = await request(app).get("/api/health");

    expect(response.status).toBe(503);
    expect(response.body.success).toBe(false);
    expect(response.body.data.status).toBe("unavailable");
    expect(response.body.data.database).toBe("disconnected");
  });

  it("should return 404 for unknown routes", async () => {
    const response = await request(app).get("/api/unknown");

    expect(response.status).toBe(404);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toContain("Route not found");
  });

  it("should not mount store manager routes when auth is not provided", async () => {
    const response = await request(app).get("/api/store-managers");

    expect(response.status).toBe(404);
    expect(response.body.success).toBe(false);
    expect(response.body.message).toContain("Route not found");
  });

  it("should include security headers", async () => {
    const response = await request(app).get("/");

    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["x-frame-options"]).toBeDefined();
  });

  it("should allow requests from the configured frontend origin", async () => {
    const response = await request(app)
      .get("/")
      .set("Origin", "http://localhost:3000");

    expect(response.headers["access-control-allow-origin"]).toBe(
      "http://localhost:3000"
    );

    expect(response.headers["access-control-allow-credentials"]).toBe(
      "true"
    );
  });
});

describe("Authenticated Express App Integration", () => {
  let mockAuth: ReturnType<typeof createMockAuth>;
  let authedApp: ReturnType<typeof createApp>;

  beforeEach(() => {
    mockAuth = createMockAuth();
    authedApp = createApp(mockAuth.auth);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("Existing Store routes (/api/stores)", () => {
    it("should reject unauthenticated requests with 401", async () => {
      const response = await request(authedApp).get("/api/stores");

      expect(response.status).toBe(401);
      expect(response.body.success).toBe(false);
    });

    it("should reject non-admin users with 403", async () => {
      mockAuth.mocks.getSession.mockResolvedValue(
        makeSession(CUSTOMER_ID, "customer")
      );

      const response = await request(authedApp).get("/api/stores");

      expect(response.status).toBe(403);
      expect(response.body.success).toBe(false);
    });

    it("should allow admin to list stores", async () => {
      mockAuth.mocks.getSession.mockResolvedValue(
        makeSession(ADMIN_ID, "admin")
      );
      vi.spyOn(storeRepository, "findAll").mockResolvedValue({
        stores: [activeStore],
        total: 1,
        page: 1,
        limit: 10,
      });

      const response = await request(authedApp).get("/api/stores");

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveLength(1);
      expect(response.body.pagination.total).toBe(1);
    });

    it("should return 400 with field errors for invalid POST /api/stores body", async () => {
      mockAuth.mocks.getSession.mockResolvedValue(
        makeSession(ADMIN_ID, "admin")
      );

      const response = await request(authedApp)
        .post("/api/stores")
        .send({ name: "A" });

      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
      expect(response.body.message).toBe("Validation failed");
      expect(Array.isArray(response.body.errors)).toBe(true);
      expect(response.body.errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: "name" }),
          expect.objectContaining({ field: "slug" }),
          expect.objectContaining({ field: "email" }),
          expect.objectContaining({ field: "phone" }),
          expect.objectContaining({ field: "address" }),
        ])
      );
      expect(response.body.stack).toBeUndefined();
    });

    it("should return 400 with field errors for invalid PATCH /api/stores/:id body", async () => {
      mockAuth.mocks.getSession.mockResolvedValue(
        makeSession(ADMIN_ID, "admin")
      );

      const invalidFieldsRes = await request(authedApp)
        .patch(`/api/stores/${STORE_ID}`)
        .send({ status: "archived", slug: "INVALID SLUG!" });

      expect(invalidFieldsRes.status).toBe(400);
      expect(invalidFieldsRes.body.success).toBe(false);
      expect(invalidFieldsRes.body.message).toBe("Validation failed");
      expect(invalidFieldsRes.body.errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: "slug" }),
          expect.objectContaining({ field: "status" }),
        ])
      );

      const emptyBodyRes = await request(authedApp)
        .patch(`/api/stores/${STORE_ID}`)
        .send({});

      expect(emptyBodyRes.status).toBe(400);
      expect(emptyBodyRes.body.success).toBe(false);
      expect(emptyBodyRes.body.message).toBe("Validation failed");
      expect(emptyBodyRes.body.errors).toEqual([
        { field: "", message: "At least one field must be provided" },
      ]);
    });

    it("should allow valid POST /api/stores and PATCH /api/stores/:id requests", async () => {
      mockAuth.mocks.getSession.mockResolvedValue(
        makeSession(ADMIN_ID, "admin")
      );
      vi.spyOn(storeRepository, "findBySlug").mockResolvedValue(null);
      vi.spyOn(storeRepository, "create").mockResolvedValue(activeStore);
      vi.spyOn(storeRepository, "findById").mockResolvedValue(activeStore);
      vi.spyOn(storeRepository, "update").mockResolvedValue({
        ...activeStore,
        name: "Fresh Market Updated",
      });

      const createRes = await request(authedApp)
        .post("/api/stores")
        .send({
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
        });

      expect(createRes.status).toBe(201);
      expect(createRes.body.success).toBe(true);
      expect(createRes.body.data._id).toBe(STORE_ID);

      const updateRes = await request(authedApp)
        .patch(`/api/stores/${STORE_ID}`)
        .send({ name: "Fresh Market Updated" });

      expect(updateRes.status).toBe(200);
      expect(updateRes.body.success).toBe(true);
      expect(updateRes.body.data.name).toBe("Fresh Market Updated");
    });

    it("should not expose sensitive submitted values in ZodError responses", async () => {
      mockAuth.mocks.getSession.mockResolvedValue(
        makeSession(ADMIN_ID, "admin")
      );

      const secretValue = "MySuperSecretValue123!";
      const response = await request(authedApp)
        .post("/api/stores")
        .send({
          name: "Valid Name",
          slug: secretValue,
          email: secretValue,
        });

      expect(response.status).toBe(400);
      expect(JSON.stringify(response.body)).not.toContain(secretValue);
    });

    it("should return standardized 400 for invalid Store query params and IDs", async () => {
      mockAuth.mocks.getSession.mockResolvedValue(
        makeSession(ADMIN_ID, "admin")
      );

      const queryRes = await request(authedApp).get(
        "/api/stores?status=invalid&page=0"
      );
      expect(queryRes.status).toBe(400);
      expect(queryRes.body.success).toBe(false);
      expect(queryRes.body.message).toBe("Validation failed");
      expect(queryRes.body.errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: "status" }),
          expect.objectContaining({ field: "page" }),
        ])
      );

      const getIdRes = await request(authedApp).get("/api/stores/not-an-id");
      const patchIdRes = await request(authedApp)
        .patch("/api/stores/not-an-id")
        .send({ name: "Valid Name" });
      const deleteIdRes = await request(authedApp).delete(
        "/api/stores/not-an-id"
      );

      for (const res of [getIdRes, patchIdRes, deleteIdRes]) {
        expect(res.status).toBe(400);
        expect(res.body.success).toBe(false);
        expect(res.body.message).toBe("Validation failed");
        expect(res.body.errors).toEqual(
          expect.arrayContaining([expect.objectContaining({ field: "id" })])
        );
      }
    });
  });

  describe("Store Manager routes (/api/store-managers)", () => {
    it.each([
      ["post", "/api/store-managers"],
      ["get", "/api/store-managers"],
      ["get", "/api/store-managers/me"],
      ["get", `/api/store-managers/${MANAGER_ID}`],
      ["patch", `/api/store-managers/${MANAGER_ID}/store`],
      ["patch", `/api/store-managers/${MANAGER_ID}/status`],
      ["delete", `/api/store-managers/${MANAGER_ID}`],
    ] as const)(
      "should return 401 without authentication for %s %s",
      async (method, path) => {
        const response = await request(authedApp)[method](path);

        expect(response.status).toBe(401);
        expect(response.body.success).toBe(false);
      }
    );

    it.each([
      ["post", "/api/store-managers"],
      ["get", "/api/store-managers"],
      ["get", "/api/store-managers/me"],
      ["get", `/api/store-managers/${MANAGER_ID}`],
      ["patch", `/api/store-managers/${MANAGER_ID}/store`],
      ["patch", `/api/store-managers/${MANAGER_ID}/status`],
      ["delete", `/api/store-managers/${MANAGER_ID}`],
    ] as const)(
      "should reject customer access with 403 for %s %s",
      async (method, path) => {
        mockAuth.mocks.getSession.mockResolvedValue(
          makeSession(CUSTOMER_ID, "customer")
        );

        const response = await request(authedApp)[method](path);

        expect(response.status).toBe(403);
        expect(response.body.success).toBe(false);
      }
    );

    it("should allow admin to create, list, inspect, reassign, update status, and delete managers", async () => {
      mockAuth.mocks.getSession.mockResolvedValue(
        makeSession(ADMIN_ID, "admin")
      );

      vi.spyOn(storeRepository, "findById").mockResolvedValue({
        ...activeStore,
      });
      vi.spyOn(storeManagerRepository, "findByEmail").mockResolvedValue(null);
      vi.spyOn(storeManagerRepository, "findAll").mockResolvedValue({
        managers: [managerRecord],
        total: 1,
        page: 1,
        limit: 10,
      });
      vi.spyOn(storeManagerRepository, "findById").mockResolvedValue(
        managerRecord
      );

      mockAuth.mocks.createUser.mockResolvedValue({
        user: {
          id: MANAGER_ID,
          name: "Alice Manager",
          email: "alice@example.com",
          role: "store_manager",
          storeId: STORE_ID,
          banned: false,
          createdAt: NOW,
          updatedAt: NOW,
        },
      });

      const createRes = await request(authedApp)
        .post("/api/store-managers")
        .send({
          name: "Alice Manager",
          email: "Alice@Example.com",
          password: "StrongPass123",
          storeId: STORE_ID,
        });

      expect(createRes.status).toBe(201);
      expect(createRes.body.success).toBe(true);
      expect(createRes.body.data.id).toBe(MANAGER_ID);
      expect(createRes.body.data.password).toBeUndefined();

      const listRes = await request(authedApp).get(
        "/api/store-managers?page=1&limit=10"
      );

      expect(listRes.status).toBe(200);
      expect(listRes.body.data).toHaveLength(1);
      expect(listRes.body.pagination).toEqual({
        total: 1,
        page: 1,
        limit: 10,
        totalPages: 1,
      });

      const getRes = await request(authedApp).get(
        `/api/store-managers/${MANAGER_ID}`
      );

      expect(getRes.status).toBe(200);
      expect(getRes.body.data.id).toBe(MANAGER_ID);

      mockAuth.mocks.adminUpdateUser.mockResolvedValue({
        id: MANAGER_ID,
        name: "Alice Manager",
        email: "alice@example.com",
        role: "store_manager",
        storeId: NEW_STORE_ID,
        banned: false,
        createdAt: NOW,
        updatedAt: NOW,
      });

      const reassignRes = await request(authedApp)
        .patch(`/api/store-managers/${MANAGER_ID}/store`)
        .send({ storeId: NEW_STORE_ID });

      expect(reassignRes.status).toBe(200);
      expect(reassignRes.body.data.storeId).toBe(NEW_STORE_ID);

      mockAuth.mocks.banUser.mockResolvedValue({
        user: {
          id: MANAGER_ID,
          name: "Alice Manager",
          email: "alice@example.com",
          role: "store_manager",
          storeId: STORE_ID,
          banned: true,
          createdAt: NOW,
          updatedAt: NOW,
        },
      });

      const statusRes = await request(authedApp)
        .patch(`/api/store-managers/${MANAGER_ID}/status`)
        .send({ status: "inactive", banReason: "Leave" });

      expect(statusRes.status).toBe(200);
      expect(statusRes.body.data.status).toBe("inactive");

      mockAuth.mocks.removeUser.mockResolvedValue({ success: true });

      const deleteRes = await request(authedApp).delete(
        `/api/store-managers/${MANAGER_ID}`
      );

      expect(deleteRes.status).toBe(200);
      expect(deleteRes.body.success).toBe(true);
    });

    it("should reject admin access to /api/store-managers/me with 403", async () => {
      mockAuth.mocks.getSession.mockResolvedValue(
        makeSession(ADMIN_ID, "admin")
      );

      const response = await request(authedApp).get("/api/store-managers/me");

      expect(response.status).toBe(403);
      expect(response.body.success).toBe(false);
    });

    it("should return standardized 400 for invalid manager IDs and extra fields", async () => {
      mockAuth.mocks.getSession.mockResolvedValue(
        makeSession(ADMIN_ID, "admin")
      );

      const response = await request(authedApp).get(
        "/api/store-managers/not-an-object-id"
      );

      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
      expect(response.body.message).toBe("Validation failed");
      expect(response.body.errors).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: "id" })])
      );

      const massAssignRes = await request(authedApp)
        .post("/api/store-managers")
        .send({
          name: "Alice Manager",
          email: "alice@example.com",
          password: "StrongPassword123",
          storeId: STORE_ID,
          role: "admin",
        });

      expect(massAssignRes.status).toBe(400);
      expect(massAssignRes.body.success).toBe(false);
      expect(massAssignRes.body.message).toBe("Validation failed");
      expect(Array.isArray(massAssignRes.body.errors)).toBe(true);
    });

    it("should allow store manager to access only their own profile and ID", async () => {
      mockAuth.mocks.getSession.mockResolvedValue(
        makeSession(MANAGER_ID, "store_manager", STORE_ID)
      );
      vi.spyOn(storeManagerRepository, "findById").mockResolvedValue(
        managerRecord
      );

      const meRes = await request(authedApp).get("/api/store-managers/me");
      expect(meRes.status).toBe(200);
      expect(meRes.body.data.id).toBe(MANAGER_ID);

      const ownIdRes = await request(authedApp).get(
        `/api/store-managers/${MANAGER_ID}`
      );
      expect(ownIdRes.status).toBe(200);
      expect(ownIdRes.body.data.id).toBe(MANAGER_ID);

      const otherIdRes = await request(authedApp).get(
        `/api/store-managers/${OTHER_MANAGER_ID}`
      );
      expect(otherIdRes.status).toBe(403);

      for (const [method, path] of [
        ["post", "/api/store-managers"],
        ["get", "/api/store-managers"],
        ["patch", `/api/store-managers/${MANAGER_ID}/store`],
        ["patch", `/api/store-managers/${MANAGER_ID}/status`],
        ["delete", `/api/store-managers/${MANAGER_ID}`],
      ] as const) {
        const res = await request(authedApp)[method](path);
        expect(res.status).toBe(403);
      }
    });

    it("should accept uppercase own manager ID (case-insensitive ObjectId)", async () => {
      mockAuth.mocks.getSession.mockResolvedValue(
        makeSession(MANAGER_ID, "store_manager", STORE_ID)
      );
      vi.spyOn(storeManagerRepository, "findById").mockResolvedValue(
        managerRecord
      );

      const response = await request(authedApp).get(
        `/api/store-managers/${MANAGER_ID.toUpperCase()}`
      );

      expect(response.status).toBe(200);
      expect(response.body.data.id).toBe(MANAGER_ID);
    });

    it("should honor comma-separated admin roles consistently with Better Auth", async () => {
      mockAuth.mocks.getSession.mockResolvedValue(
        makeSession(ADMIN_ID, "admin,store_manager")
      );
      vi.spyOn(storeManagerRepository, "findAll").mockResolvedValue({
        managers: [managerRecord],
        total: 1,
        page: 1,
        limit: 10,
      });

      const response = await request(authedApp).get("/api/store-managers");

      expect(response.status).toBe(200);
      expect(response.body.data).toHaveLength(1);
    });

    it("should return 409 for duplicate manager email and 404/400 for invalid stores", async () => {
      mockAuth.mocks.getSession.mockResolvedValue(
        makeSession(ADMIN_ID, "admin")
      );

      vi.spyOn(storeRepository, "findById").mockResolvedValue({
        ...activeStore,
      });
      vi.spyOn(storeManagerRepository, "findByEmail").mockResolvedValue(
        managerRecord
      );

      const duplicate = await request(authedApp)
        .post("/api/store-managers")
        .send({
          name: "Alice Manager",
          email: "alice@example.com",
          password: "StrongPass123",
          storeId: STORE_ID,
        });
      expect(duplicate.status).toBe(409);
      expect(mockAuth.mocks.createUser).not.toHaveBeenCalled();

      vi.spyOn(storeRepository, "findById").mockResolvedValueOnce(null);
      const missingStore = await request(authedApp)
        .post("/api/store-managers")
        .send({
          name: "Bob Manager",
          email: "bob@example.com",
          password: "StrongPass123",
          storeId: NEW_STORE_ID,
        });
      expect(missingStore.status).toBe(404);

      vi.spyOn(storeRepository, "findById").mockResolvedValueOnce({
        ...activeStore,
        status: "suspended",
      });
      const suspendedStore = await request(authedApp)
        .post("/api/store-managers")
        .send({
          name: "Bob Manager",
          email: "bob@example.com",
          password: "StrongPass123",
          storeId: STORE_ID,
        });
      expect(suspendedStore.status).toBe(400);

      vi.spyOn(storeManagerRepository, "findById").mockResolvedValue(
        managerRecord
      );
      vi.spyOn(storeRepository, "findById").mockResolvedValueOnce(null);
      const reassignMissing = await request(authedApp)
        .patch(`/api/store-managers/${MANAGER_ID}/store`)
        .send({ storeId: NEW_STORE_ID });
      expect(reassignMissing.status).toBe(404);
    });

    it("should reject invalid status/list payloads and unknown managers with 400/404", async () => {
      mockAuth.mocks.getSession.mockResolvedValue(
        makeSession(ADMIN_ID, "admin")
      );

      const invalidStatus = await request(authedApp)
        .patch(`/api/store-managers/${MANAGER_ID}/status`)
        .send({ status: "suspended" });
      expect(invalidStatus.status).toBe(400);

      const invalidReassign = await request(authedApp)
        .patch(`/api/store-managers/${MANAGER_ID}/store`)
        .send({ storeId: "invalid" });
      expect(invalidReassign.status).toBe(400);

      const invalidQuery = await request(authedApp).get(
        "/api/store-managers?limit=500"
      );
      expect(invalidQuery.status).toBe(400);

      vi.spyOn(storeManagerRepository, "findById").mockResolvedValue(null);
      const missingManager = await request(authedApp).get(
        `/api/store-managers/${MANAGER_ID}`
      );
      expect(missingManager.status).toBe(404);
    });

    it("should never expose private auth fields in manager responses", async () => {
      mockAuth.mocks.getSession.mockResolvedValue(
        makeSession(MANAGER_ID, "store_manager", STORE_ID)
      );
      vi.spyOn(storeManagerRepository, "findById").mockResolvedValue({
        ...managerRecord,
        banReason: "Internal reason",
        banExpires: NOW,
      });

      const response = await request(authedApp).get("/api/store-managers/me");

      expect(response.status).toBe(200);
      expect(response.body.data).not.toHaveProperty("password");
      expect(response.body.data).not.toHaveProperty("passwordHash");
      expect(response.body.data).not.toHaveProperty("banReason");
      expect(response.body.data).not.toHaveProperty("banExpires");
    });
  });
});
