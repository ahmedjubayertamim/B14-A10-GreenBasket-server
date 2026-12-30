import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
} from "vitest";
import request from "supertest";

import { createApp } from "../src/app.js";
import type { createAuth } from "../src/config/auth.js";
import { adminService } from "../src/modules/admin/admin.service.js";
import type { AdminOverviewData } from "../src/modules/admin/admin.types.js";

type AuthInstance = ReturnType<typeof createAuth>;

const ADMIN_ID = "507f1f77bcf86cd799439099";
const CUSTOMER_ID = "507f1f77bcf86cd799439098";
const MANAGER_ID = "507f1f77bcf86cd799439012";
const NOW = new Date("2026-12-30T10:00:00.000Z");

const makeSession = (id: string, role: string) => ({
  user: { id, role, storeId: null },
  session: { id: `session-${id}` },
});

const createMockAuth = () => {
  const getSession = vi.fn().mockResolvedValue(null);
  const auth = {
    handler: vi.fn(),
    options: {},
    api: { getSession },
  } as unknown as AuthInstance;
  return { auth, getSession };
};

const sampleOverview: AdminOverviewData = {
  rangeDays: 30,
  counts: {
    totalCustomers: 12,
    totalManagers: 3,
    totalStores: 4,
    totalProducts: 28,
    totalCategories: 6,
    totalOrders: 15,
    pendingOrders: 4,
    deliveredOrders: 9,
  },
  revenue: {
    totalVerifiedRevenue: "12500.50",
    currency: "BDT",
    paidTransactionsCount: 8,
  },
  revenueChart: [
    { date: "2026-12-29", revenue: "2500.00", transactions: 2 },
    { date: "2026-12-30", revenue: "10000.50", transactions: 6 },
  ],
  orderStatsChart: [
    { date: "2026-12-29", orders: 3, delivered: 2, cancelled: 0 },
    { date: "2026-12-30", orders: 5, delivered: 3, cancelled: 1 },
  ],
  orderStatusBreakdown: {
    pending: 4,
    delivered: 9,
    cancelled: 2,
  },
  recentOrders: [
    {
      id: "507f1f77bcf86cd799439021",
      orderNumber: "GB-20261230-001",
      customerName: "Ayesha Rahman",
      storeCount: 2,
      totalAmount: "1500.00",
      currency: "BDT",
      status: "pending",
      paymentStatus: "unpaid",
      createdAt: NOW,
    },
  ],
  recentTransactions: [
    {
      id: "507f1f77bcf86cd799439031",
      transactionId: "TXN-20261230-001",
      orderId: "507f1f77bcf86cd799439021",
      orderNumber: "GB-20261230-001",
      amount: "1500.00",
      currency: "BDT",
      paymentMethod: "sslcommerz",
      status: "paid",
      paidAt: NOW,
      createdAt: NOW,
    },
  ],
  recentUsers: [
    {
      id: CUSTOMER_ID,
      name: "Ayesha Rahman",
      email: "ayesha@example.com",
      role: "customer",
      banned: false,
      createdAt: NOW,
    },
  ],
  storePerformance: [
    {
      storeId: "507f1f77bcf86cd799439011",
      storeName: "Green Mart Dhanmondi",
      orderCount: 10,
      deliveredCount: 7,
      grossSales: "9500.00",
      currency: "BDT",
    },
  ],
};

describe("Admin overview endpoint (GET /api/admin/overview)", () => {
  let mockAuth: ReturnType<typeof createMockAuth>;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    mockAuth = createMockAuth();
    app = createApp(mockAuth.auth);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("rejects unauthenticated requests with 401", async () => {
    const res = await request(app).get("/api/admin/overview");

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it("rejects customer and store_manager roles with 403", async () => {
    mockAuth.getSession.mockResolvedValueOnce(
      makeSession(CUSTOMER_ID, "customer")
    );
    const customerRes = await request(app).get("/api/admin/overview");
    expect(customerRes.status).toBe(403);

    mockAuth.getSession.mockResolvedValueOnce(
      makeSession(MANAGER_ID, "store_manager")
    );
    const managerRes = await request(app).get("/api/admin/overview");
    expect(managerRes.status).toBe(403);
  });

  it("returns aggregated overview data for admin with default 30-day range", async () => {
    mockAuth.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    const spy = vi
      .spyOn(adminService, "getOverview")
      .mockResolvedValue(sampleOverview);

    const res = await request(app).get("/api/admin/overview");

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(spy).toHaveBeenCalledWith(30);
    expect(res.body.data.counts.totalCustomers).toBe(12);
    expect(res.body.data.counts.pendingOrders).toBe(4);
    expect(res.body.data.counts.deliveredOrders).toBe(9);
    expect(res.body.data.revenue.totalVerifiedRevenue).toBe("12500.50");
    expect(res.body.data.revenueChart).toHaveLength(2);
    expect(res.body.data.orderStatsChart).toHaveLength(2);
    expect(res.body.data.recentOrders).toHaveLength(1);
    expect(res.body.data.recentTransactions).toHaveLength(1);
    expect(res.body.data.recentUsers).toHaveLength(1);
    expect(res.body.data.storePerformance).toHaveLength(1);

    // Ensure no sensitive fields are exposed
    expect(res.body.data.recentUsers[0]).not.toHaveProperty("password");
    expect(res.body.data.recentUsers[0]).not.toHaveProperty("passwordHash");
    expect(res.body.data.recentTransactions[0]).not.toHaveProperty(
      "gatewaySessionKey"
    );
  });

  it("accepts valid days=7 and days=90 query parameters", async () => {
    mockAuth.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    const spy = vi
      .spyOn(adminService, "getOverview")
      .mockResolvedValue({ ...sampleOverview, rangeDays: 7 });

    const res7 = await request(app).get("/api/admin/overview?days=7");
    expect(res7.status).toBe(200);
    expect(spy).toHaveBeenCalledWith(7);

    const res90 = await request(app).get("/api/admin/overview?days=90");
    expect(res90.status).toBe(200);
    expect(spy).toHaveBeenCalledWith(90);
  });

  it("rejects invalid days query parameter with 400", async () => {
    mockAuth.getSession.mockResolvedValue(makeSession(ADMIN_ID, "admin"));
    const res = await request(app).get("/api/admin/overview?days=14");

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toBe("Validation failed");
  });
});
