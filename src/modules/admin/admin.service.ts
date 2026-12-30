import { getDatabase } from "../../config/database.js";
import type { OrderDocument } from "../orders/order.types.js";
import type { PaymentDocument } from "../payments/payment.types.js";
import type {
  AdminOrderChartPoint,
  AdminOverviewData,
  AdminRecentOrder,
  AdminRecentTransaction,
  AdminRecentUser,
  AdminRevenueChartPoint,
  AdminStorePerformance,
} from "./admin.types.js";

const DEFAULT_CURRENCY = "BDT";
const RECENT_LIMIT = 5;
const TOP_STORES_LIMIT = 6;

const formatDateKey = (date: Date): string => date.toISOString().slice(0, 10);

const toFixedAmount = (value: unknown): string => {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value.toFixed(2);
  }
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed.toFixed(2) : "0.00";
  }
  if (value && typeof value === "object" && "toString" in value) {
    const parsed = Number(value.toString());
    return Number.isFinite(parsed) ? parsed.toFixed(2) : "0.00";
  }
  return "0.00";
};

const buildDateKeys = (days: number, now: Date): string[] => {
  const keys: string[] = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i)
    );
    keys.push(formatDateKey(d));
  }
  return keys;
};

const getRangeStart = (days: number, now: Date): Date =>
  new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - (days - 1)
    )
  );

export class AdminService {
  async getOverview(days = 30): Promise<AdminOverviewData> {
    const db = getDatabase();
    const now = new Date();
    const rangeStart = getRangeStart(days, now);
    const dateKeys = buildDateKeys(days, now);

    const userCollection = db.collection("user");
    const storesCollection = db.collection("stores");
    const productsCollection = db.collection("products");
    const categoriesCollection = db.collection("categories");
    const ordersCollection = db.collection<OrderDocument>("orders");
    const paymentsCollection = db.collection<PaymentDocument>("payments");

    const [
      totalCustomers,
      totalManagers,
      totalStores,
      totalProducts,
      totalCategories,
      orderCountsAgg,
      revenueAgg,
      revenueSeriesAgg,
      orderSeriesAgg,
      recentOrderDocs,
      recentPaymentDocs,
      recentUserDocs,
      storePerfAgg,
    ] = await Promise.all([
      userCollection.countDocuments({ role: "customer" }),
      userCollection.countDocuments({ role: "store_manager" }),
      storesCollection.countDocuments({}),
      productsCollection.countDocuments({}),
      categoriesCollection.countDocuments({}),
      ordersCollection
        .aggregate<{ _id: string; count: number }>([
          { $group: { _id: "$status", count: { $sum: 1 } } },
        ])
        .toArray(),
      paymentsCollection
        .aggregate<{
          _id: null;
          total: unknown;
          count: number;
          currency: string | null;
        }>([
          { $match: { status: "paid" } },
          {
            $group: {
              _id: null,
              total: { $sum: "$amount" },
              count: { $sum: 1 },
              currency: { $first: "$currency" },
            },
          },
        ])
        .toArray(),
      paymentsCollection
        .aggregate<{ _id: string; total: unknown; count: number }>([
          {
            $match: {
              status: "paid",
              paidAt: { $gte: rangeStart },
            },
          },
          {
            $group: {
              _id: {
                $dateToString: { format: "%Y-%m-%d", date: "$paidAt" },
              },
              total: { $sum: "$amount" },
              count: { $sum: 1 },
            },
          },
          { $sort: { _id: 1 } },
        ])
        .toArray(),
      ordersCollection
        .aggregate<{
          _id: string;
          orders: number;
          delivered: number;
          cancelled: number;
        }>([
          { $match: { createdAt: { $gte: rangeStart } } },
          {
            $group: {
              _id: {
                $dateToString: { format: "%Y-%m-%d", date: "$createdAt" },
              },
              orders: { $sum: 1 },
              delivered: {
                $sum: { $cond: [{ $eq: ["$status", "delivered"] }, 1, 0] },
              },
              cancelled: {
                $sum: {
                  $cond: [
                    {
                      $in: ["$status", ["cancelled", "partially_cancelled"]],
                    },
                    1,
                    0,
                  ],
                },
              },
            },
          },
          { $sort: { _id: 1 } },
        ])
        .toArray(),
      ordersCollection
        .find(
          {},
          {
            projection: {
              _id: 1,
              orderNumber: 1,
              "customerSnapshot.name": 1,
              storeOrders: 1,
              totalAmount: 1,
              currency: 1,
              status: 1,
              paymentStatus: 1,
              createdAt: 1,
            },
          }
        )
        .sort({ createdAt: -1 })
        .limit(RECENT_LIMIT)
        .toArray(),
      paymentsCollection
        .find(
          {},
          {
            projection: {
              _id: 1,
              transactionId: 1,
              orderId: 1,
              orderNumber: 1,
              amount: 1,
              currency: 1,
              paymentMethod: 1,
              status: 1,
              paidAt: 1,
              createdAt: 1,
            },
          }
        )
        .sort({ createdAt: -1 })
        .limit(RECENT_LIMIT)
        .toArray(),
      userCollection
        .find(
          {},
          {
            projection: {
              _id: 1,
              name: 1,
              email: 1,
              role: 1,
              banned: 1,
              createdAt: 1,
            },
          }
        )
        .sort({ createdAt: -1 })
        .limit(RECENT_LIMIT)
        .toArray(),
      ordersCollection
        .aggregate<{
          _id: string;
          storeName: string | null;
          orderCount: number;
          deliveredCount: number;
          grossSales: unknown;
          currency: string | null;
        }>([
          { $unwind: "$storeOrders" },
          {
            $match: {
              "storeOrders.status": { $ne: "cancelled" },
            },
          },
          {
            $group: {
              _id: "$storeOrders.storeId",
              storeName: { $first: "$storeOrders.storeName" },
              orderCount: { $sum: 1 },
              deliveredCount: {
                $sum: {
                  $cond: [{ $eq: ["$storeOrders.status", "delivered"] }, 1, 0],
                },
              },
              grossSales: { $sum: "$storeOrders.subtotal" },
              currency: { $first: "$currency" },
            },
          },
          { $sort: { grossSales: -1 } },
          { $limit: TOP_STORES_LIMIT },
        ])
        .toArray(),
    ]);

    // Order status counts
    const orderStatusBreakdown: Record<string, number> = {};
    let totalOrders = 0;
    let pendingOrders = 0;
    let deliveredOrders = 0;

    for (const row of orderCountsAgg) {
      orderStatusBreakdown[row._id] = row.count;
      totalOrders += row.count;
      if (row._id === "pending") {
        pendingOrders = row.count;
      } else if (row._id === "delivered") {
        deliveredOrders = row.count;
      }
    }

    // Verified revenue (strictly from paid payment records)
    const revSummary = revenueAgg[0];
    const currency = revSummary?.currency ?? DEFAULT_CURRENCY;

    // Daily chart buckets
    const revenueMap = new Map(revenueSeriesAgg.map((row) => [row._id, row]));
    const revenueChart: AdminRevenueChartPoint[] = dateKeys.map((date) => {
      const point = revenueMap.get(date);
      return {
        date,
        revenue: toFixedAmount(point?.total ?? 0),
        transactions: point?.count ?? 0,
      };
    });

    const orderSeriesMap = new Map(
      orderSeriesAgg.map((row) => [row._id, row])
    );
    const orderStatsChart: AdminOrderChartPoint[] = dateKeys.map((date) => {
      const point = orderSeriesMap.get(date);
      return {
        date,
        orders: point?.orders ?? 0,
        delivered: point?.delivered ?? 0,
        cancelled: point?.cancelled ?? 0,
      };
    });

    const recentOrders: AdminRecentOrder[] = recentOrderDocs.map((doc) => ({
      id: doc._id,
      orderNumber: doc.orderNumber,
      customerName: doc.customerSnapshot?.name ?? "Customer",
      storeCount: Array.isArray(doc.storeOrders) ? doc.storeOrders.length : 0,
      totalAmount: toFixedAmount(doc.totalAmount),
      currency: doc.currency ?? DEFAULT_CURRENCY,
      status: doc.status,
      paymentStatus: doc.paymentStatus,
      createdAt: doc.createdAt,
    }));

    const recentTransactions: AdminRecentTransaction[] = recentPaymentDocs.map(
      (doc) => ({
        id: doc._id,
        transactionId: doc.transactionId,
        orderId: doc.orderId,
        orderNumber: doc.orderNumber,
        amount: toFixedAmount(doc.amount),
        currency: doc.currency ?? DEFAULT_CURRENCY,
        paymentMethod: doc.paymentMethod,
        status: doc.status,
        paidAt: doc.paidAt ?? null,
        createdAt: doc.createdAt,
      })
    );

    const recentUsers: AdminRecentUser[] = recentUserDocs.map((doc) => ({
      id:
        typeof doc._id === "string"
          ? doc._id
          : (doc._id?.toString?.() ?? ""),
      name: typeof doc.name === "string" ? doc.name : "User",
      email: typeof doc.email === "string" ? doc.email : "",
      role: typeof doc.role === "string" ? doc.role : "customer",
      banned: Boolean(doc.banned),
      createdAt: doc.createdAt instanceof Date ? doc.createdAt : now,
    }));

    const storePerformance: AdminStorePerformance[] = storePerfAgg.map(
      (row) => ({
        storeId: row._id,
        storeName: row.storeName ?? "Store",
        orderCount: row.orderCount,
        deliveredCount: row.deliveredCount,
        grossSales: toFixedAmount(row.grossSales),
        currency: row.currency ?? DEFAULT_CURRENCY,
      })
    );

    return {
      rangeDays: days,
      counts: {
        totalCustomers,
        totalManagers,
        totalStores,
        totalProducts,
        totalCategories,
        totalOrders,
        pendingOrders,
        deliveredOrders,
      },
      revenue: {
        totalVerifiedRevenue: toFixedAmount(revSummary?.total ?? 0),
        currency,
        paidTransactionsCount: revSummary?.count ?? 0,
      },
      revenueChart,
      orderStatsChart,
      orderStatusBreakdown,
      recentOrders,
      recentTransactions,
      recentUsers,
      storePerformance,
    };
  }
}

export const adminService = new AdminService();
