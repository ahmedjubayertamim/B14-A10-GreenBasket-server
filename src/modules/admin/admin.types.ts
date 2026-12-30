import type { OrderStatus, PaymentStatus } from "../orders/order.types.js";
import type { PaymentRecordStatus } from "../payments/payment.types.js";

export interface AdminOverviewCounts {
  totalCustomers: number;
  totalManagers: number;
  totalStores: number;
  totalProducts: number;
  totalCategories: number;
  totalOrders: number;
  pendingOrders: number;
  deliveredOrders: number;
}

export interface AdminOverviewRevenue {
  totalVerifiedRevenue: string;
  currency: string;
  paidTransactionsCount: number;
}

export interface AdminRevenueChartPoint {
  date: string;
  revenue: string;
  transactions: number;
}

export interface AdminOrderChartPoint {
  date: string;
  orders: number;
  delivered: number;
  cancelled: number;
}

export interface AdminRecentOrder {
  id: string;
  orderNumber: string;
  customerName: string;
  storeCount: number;
  totalAmount: string;
  currency: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  createdAt: Date;
}

export interface AdminRecentTransaction {
  id: string;
  transactionId: string;
  orderId: string;
  orderNumber: string;
  amount: string;
  currency: string;
  paymentMethod: string;
  status: PaymentRecordStatus;
  paidAt: Date | null;
  createdAt: Date;
}

export interface AdminRecentUser {
  id: string;
  name: string;
  email: string;
  role: string;
  banned: boolean;
  createdAt: Date;
}

export interface AdminStorePerformance {
  storeId: string;
  storeName: string;
  orderCount: number;
  deliveredCount: number;
  grossSales: string;
  currency: string;
}

export interface AdminOverviewData {
  rangeDays: number;
  counts: AdminOverviewCounts;
  revenue: AdminOverviewRevenue;
  revenueChart: AdminRevenueChartPoint[];
  orderStatsChart: AdminOrderChartPoint[];
  orderStatusBreakdown: Record<string, number>;
  recentOrders: AdminRecentOrder[];
  recentTransactions: AdminRecentTransaction[];
  recentUsers: AdminRecentUser[];
  storePerformance: AdminStorePerformance[];
}
