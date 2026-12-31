
export type ManagerStatus = "active" | "inactive";

export type ManagerApprovalStatus = "pending" | "approved" | "rejected";

export type ManagerRole = "store_manager";

/**
 * Projection of Better Auth's `user` collection used by the repository.
 * Sensitive authentication records (credential accounts, password hashes,
 * sessions, tokens) live in separate collections and are never selected here.
 */
export interface ManagerRecord {
  _id: string;
  name: string;
  email: string;
  role: string;
  storeId?: string;
  approvalStatus?: ManagerApprovalStatus;
  banned?: boolean;
  banReason?: string | null;
  banExpires?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Safe, public-facing manager representation returned by the API. */
export interface Manager {
  id: string;
  name: string;
  email: string;
  role: ManagerRole;
  storeId: string | null;
  approvalStatus: ManagerApprovalStatus;
  status: ManagerStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateManagerInput {
  name: string;
  email: string;
  password: string;
  storeId: string;
}

export interface ManagerQuery {
  search?: string;
  storeId?: string;
  page?: number;
  limit?: number;
}

export interface ManagerRecordListResult {
  managers: ManagerRecord[];
  total: number;
  page: number;
  limit: number;
}

export interface ManagerListResult {
  managers: Manager[];
  total: number;
  page: number;
  limit: number;
}
