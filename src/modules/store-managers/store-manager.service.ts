
import type { createAuth } from "../../config/auth.js";
import { runExclusive } from "../../utils/keyed-lock.js";
import { normalizeObjectId } from "../../utils/object-id.js";
import { hasRole, isSingleRole } from "../../utils/roles.js";
import { storeLockKey } from "../../utils/store-status.js";

import {
  StoreRepository,
  storeRepository as defaultStoreRepository,
} from "../stores/store.repository.js";

import {
  StoreManagerRepository,
  storeManagerRepository,
} from "./store-manager.repository.js";

import type {
  CreateManagerDTO,
  ManagerQueryDTO,
  ReassignManagerDTO,
  RegisterManagerDTO,
  UpdateManagerApprovalDTO,
  UpdateManagerStatusDTO,
} from "./store-manager.validation.js";

import type {
  Manager,
  ManagerApprovalStatus,
  ManagerListResult,
  ManagerRecord,
  ManagerRole,
  ManagerStatus,
} from "./store-manager.types.js";

type AuthInstance = ReturnType<typeof createAuth>;

const MANAGER_ROLE: ManagerRole = "store_manager";

type CreatedManagerUser = {
  id: string;
  name: string;
  email: string;
  role?: string;
  storeId?: unknown;
  banned?: boolean | null;
  createdAt: Date;
  updatedAt: Date;
};

type ServiceError = Error & { statusCode: number };

const createServiceError = (
  message: string,
  statusCode: number
): ServiceError => {
  const error = new Error(message) as ServiceError;

  error.statusCode = statusCode;

  return error;
};

const isDuplicateEmailError = (error: unknown): boolean => {
  if (!error || typeof error !== "object") {
    return false;
  }

  const err = error as {
    code?: unknown;
    statusCode?: unknown;
    message?: unknown;
    body?: { code?: unknown; message?: unknown };
  };

  const code = err.body?.code ?? err.code;

  if (
    code === 11000 ||
    code === "USER_ALREADY_EXISTS" ||
    code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL"
  ) {
    return true;
  }

  return (
    typeof err.message === "string" &&
    err.message.toLowerCase().includes("already exists")
  );
};

/** Authenticated actor whose permissions are checked server-side. */
export interface ManagerActor {
  id: string;
  role: string;
  storeId?: string | null;
}

/** Single allow-listed mapper for every Manager response in this service. */
const toManager = (record: ManagerRecord): Manager => {
  const status: ManagerStatus = record.banned ? "inactive" : "active";
  const approvalStatus: ManagerApprovalStatus =
    record.approvalStatus ?? "approved";

  return {
    id: record._id,
    name: record.name,
    email: record.email,
    role: MANAGER_ROLE,
    storeId: record.storeId ? normalizeObjectId(record.storeId) : null,
    approvalStatus,
    status,
    createdAt: new Date(record.createdAt),
    updatedAt: new Date(record.updatedAt),
  };
};

const toManagerRecord = (
  user: CreatedManagerUser,
  expectedStoreId: string
): ManagerRecord => {
  if (!hasRole(user.role, [MANAGER_ROLE])) {
    throw createServiceError("Unable to create manager account", 500);
  }

  const storeId = normalizeObjectId(expectedStoreId);

  // Verify Better Auth persisted the server-assigned custom field.
  if (
    typeof user.storeId !== "string" ||
    normalizeObjectId(user.storeId) !== storeId
  ) {
    throw createServiceError(
      "Unable to assign manager to the selected store",
      500
    );
  }

  return {
    _id: user.id,
    name: user.name,
    email: user.email,
    role: MANAGER_ROLE,
    storeId,
    banned: Boolean(user.banned),
    banReason: null,
    banExpires: null,
    createdAt: new Date(user.createdAt),
    updatedAt: new Date(user.updatedAt),
  };
};

const assertAdmin = (actor: ManagerActor): void => {
  if (!hasRole(actor.role, ["admin"])) {
    throw createServiceError(
      "You do not have permission to access this resource",
      403
    );
  }
};

const isStoreManagerOnly = (role?: string): boolean =>
  isSingleRole(role, MANAGER_ROLE);

const toLifecycleManagerRecord = (
  user: CreatedManagerUser,
  storeId: string | undefined,
  failureMessage: string
): ManagerRecord => {
  if (!isStoreManagerOnly(user.role)) {
    throw createServiceError(failureMessage, 500);
  }

  return {
    _id: user.id,
    name: user.name,
    email: user.email,
    role: MANAGER_ROLE,
    storeId: storeId ? normalizeObjectId(storeId) : undefined,
    banned: Boolean(user.banned),
    banReason: null,
    banExpires: null,
    createdAt: new Date(user.createdAt),
    updatedAt: new Date(user.updatedAt),
  };
};

export class StoreManagerService {
  constructor(
    private readonly auth: AuthInstance,
    private readonly managerRepository: Pick<
      StoreManagerRepository,
      "findByEmail" | "findById" | "findAll"
    > &
      Partial<
        Pick<
          StoreManagerRepository,
          "markPendingManager" | "updateApprovalStatus"
        >
      > = storeManagerRepository,
    private readonly storeRepository: Pick<
      StoreRepository,
      "findById"
    > = defaultStoreRepository
  ) {}

  private async rollbackCreatedManager(
    userId: string,
    headers: Headers
  ): Promise<void> {
    if (typeof this.auth.api.removeUser !== "function") {
      return;
    }

    try {
      await this.auth.api.removeUser({ body: { userId }, headers });
    } catch (error) {
      console.error(
        `Failed to roll back manager account ${userId} after store became unavailable`,
        error
      );
    }
  }

  private async rollbackReassignment(
    userId: string,
    previousStoreId: string | undefined,
    headers: Headers
  ): Promise<void> {
    if (!previousStoreId) {
      return;
    }

    const canonicalStoreId = normalizeObjectId(previousStoreId);

    try {
      await this.auth.api.adminUpdateUser({
        body: {
          userId,
          data: { storeId: canonicalStoreId },
        },
        headers,
      });
    } catch (error) {
      console.error(
        `Failed to restore previous store assignment for manager ${userId}`,
        error
      );
    }
  }

  async registerManager(data: RegisterManagerDTO): Promise<Manager> {
    if (!this.managerRepository.markPendingManager) {
      throw createServiceError("Manager registration is unavailable", 500);
    }

    const email = data.email.trim().toLowerCase();

    let created: { user?: { id?: string } } | undefined;
    try {
      // Better Auth enforces defaultRole: "customer" and hashes the password.
      // No role, storeId, or approvalStatus is accepted from the client.
      created = (await this.auth.api.signUpEmail({
        body: {
          name: data.name,
          email,
          password: data.password,
        },
      })) as { user?: { id?: string } } | undefined;
    } catch (error) {
      if (isDuplicateEmailError(error)) {
        throw createServiceError(
          "An account with this email already exists",
          409
        );
      }

      throw error;
    }

    const userId = created?.user?.id;
    if (!userId) {
      throw createServiceError("Unable to register store manager account", 500);
    }

    const updated = await this.managerRepository.markPendingManager(userId);
    if (!updated) {
      throw createServiceError("Unable to register store manager account", 500);
    }

    return toManager(updated);
  }

  async updateManagerApproval(
    actor: ManagerActor,
    id: string,
    data: UpdateManagerApprovalDTO
  ): Promise<Manager> {
    assertAdmin(actor);

    if (!this.managerRepository.updateApprovalStatus) {
      throw createServiceError("Manager approval is unavailable", 500);
    }

    const existing = await this.managerRepository.findById(id);
    if (!existing) {
      throw createServiceError("Manager not found", 404);
    }

    if (!isStoreManagerOnly(existing.role)) {
      throw createServiceError(
        "Only store manager accounts can be approved or rejected",
        403
      );
    }

    const updated = await this.managerRepository.updateApprovalStatus(
      id,
      data.approvalStatus
    );
    if (!updated) {
      throw createServiceError("Unable to update manager approval status", 500);
    }

    return toManager(updated);
  }

  async createManager(
    data: CreateManagerDTO,
    headers: Headers
  ): Promise<Manager> {
    const storeId = normalizeObjectId(data.storeId);

    return runExclusive(storeLockKey(storeId), async () => {
      const store = await this.storeRepository.findById(storeId);

      if (!store) {
        throw createServiceError("Store not found", 404);
      }

      if (store.status !== "active") {
        throw createServiceError(
          "Cannot assign a manager to an inactive or suspended store",
          400
        );
      }

      const email = data.email.trim().toLowerCase();

      const existingManager = await this.managerRepository.findByEmail(
        email
      );

      if (existingManager) {
        throw createServiceError(
          "A manager with this email already exists",
          409
        );
      }

      let created: { user: CreatedManagerUser };

      try {
        // Role and storeId are always constructed server-side and never taken
        // from privileged client input. Better Auth hashes the password.
        created = await this.auth.api.createUser({
          body: {
            name: data.name,
            email,
            password: data.password,
            role: MANAGER_ROLE,
            data: { storeId },
          },
          headers,
        });
      } catch (error) {
        if (isDuplicateEmailError(error)) {
          throw createServiceError(
            "An account with this email already exists",
            409
          );
        }

        throw error;
      }

      const manager = toManager(toManagerRecord(created.user, storeId));

      // Re-verify after the Better Auth write: a concurrent store deletion or
      // deactivation must not leave a manager assigned to an unavailable store.
      const latestStore = await this.storeRepository.findById(storeId);

      if (!latestStore || latestStore.status !== "active") {
        await this.rollbackCreatedManager(created.user.id, headers);

        throw createServiceError(
          !latestStore
            ? "Store no longer exists"
            : "Cannot assign a manager to an inactive or suspended store",
          !latestStore ? 409 : 400
        );
      }

      return manager;
    });
  }

  async getManagers(
    actor: ManagerActor,
    query: ManagerQueryDTO
  ): Promise<ManagerListResult> {
    assertAdmin(actor);

    const result = await this.managerRepository.findAll(query);

    return {
      managers: result.managers.map(toManager),
      total: result.total,
      page: result.page,
      limit: result.limit,
    };
  }

  async getManagerById(
    actor: ManagerActor,
    id: string
  ): Promise<Manager> {
    const isAdmin = hasRole(actor.role, ["admin"]);
    const isManager = hasRole(actor.role, [MANAGER_ROLE]);

    if (!isAdmin && !isManager) {
      throw createServiceError(
        "You do not have permission to access this resource",
        403
      );
    }

    // Store ownership checks remain separate from role checks: identity
    // comparison is the only basis for a manager's private profile access.
    // ObjectId hex is case-insensitive, so normalize before comparing.
    if (isManager && !isAdmin && normalizeObjectId(actor.id) !== normalizeObjectId(id)) {
      throw createServiceError(
        "You do not have permission to access another manager's information",
        403
      );
    }

    const record = await this.managerRepository.findById(id);

    if (!record) {
      throw createServiceError("Manager not found", 404);
    }

    return toManager(record);
  }

  async getOwnProfile(actor: ManagerActor): Promise<Manager> {
    if (!isStoreManagerOnly(actor.role)) {
      throw createServiceError(
        "Only store managers can access this profile",
        403
      );
    }

    const record = await this.managerRepository.findById(actor.id);

    if (!record) {
      throw createServiceError("Manager not found", 404);
    }

    return toManager(record);
  }

  async reassignManager(
    actor: ManagerActor,
    id: string,
    data: ReassignManagerDTO,
    headers: Headers
  ): Promise<Manager> {
    const storeId = normalizeObjectId(data.storeId);

    return runExclusive(storeLockKey(storeId), async () => {
      assertAdmin(actor);

      const existing = await this.managerRepository.findById(id);

      if (!existing) {
        throw createServiceError("Manager not found", 404);
      }

      if (!isStoreManagerOnly(existing.role)) {
        throw createServiceError(
          "Only store manager accounts can be reassigned",
          403
        );
      }

      const store = await this.storeRepository.findById(storeId);

      if (!store) {
        throw createServiceError("Store not found", 404);
      }

      if (store.status !== "active") {
        throw createServiceError(
          "Cannot assign a manager to an inactive or suspended store",
          400
        );
      }

      // Only update storeId via Better Auth so hooks/validation apply and
      // role or other sensitive account fields can never be modified here.
      const updated = (await this.auth.api.adminUpdateUser({
        body: {
          userId: id,
          data: { storeId },
        },
        headers,
      })) as CreatedManagerUser | undefined;

      if (!updated) {
        throw createServiceError("Unable to reassign manager", 500);
      }

      if (
        typeof updated.storeId !== "string" ||
        normalizeObjectId(updated.storeId) !== storeId
      ) {
        throw createServiceError(
          "Unable to assign manager to the selected store",
          500
        );
      }

      // Re-verify after the Better Auth write and restore the prior assignment
      // if the destination store was deleted or deactivated concurrently.
      const latestStore = await this.storeRepository.findById(storeId);

      if (!latestStore || latestStore.status !== "active") {
        await this.rollbackReassignment(id, existing.storeId, headers);

        throw createServiceError(
          !latestStore
            ? "Store no longer exists"
            : "Cannot assign a manager to an inactive or suspended store",
          !latestStore ? 409 : 400
        );
      }

      return toManager(
        toLifecycleManagerRecord(
          updated,
          storeId,
          "Unable to reassign manager"
        )
      );
    });
  }

  async updateManagerStatus(
    actor: ManagerActor,
    id: string,
    data: UpdateManagerStatusDTO,
    headers: Headers
  ): Promise<Manager> {
    assertAdmin(actor);

    const existing = await this.managerRepository.findById(id);

    if (!existing) {
      throw createServiceError("Manager not found", 404);
    }

    if (!isStoreManagerOnly(existing.role)) {
      throw createServiceError(
        "Only store manager accounts can be updated",
        403
      );
    }

    if (data.status === "inactive") {
      const result = (await this.auth.api.banUser({
        body: {
          userId: id,
          ...(data.banReason !== undefined && {
            banReason: data.banReason,
          }),
        },
        headers,
      })) as { user?: CreatedManagerUser } | undefined;

      const user = result?.user;

      if (!user || user.banned !== true) {
        throw createServiceError(
          "Unable to deactivate manager account",
          500
        );
      }

      const storeId =
        typeof user.storeId === "string"
          ? user.storeId
          : existing.storeId;

      return toManager(
        toLifecycleManagerRecord(
          user,
          storeId,
          "Unable to deactivate manager account"
        )
      );
    }

    const result = (await this.auth.api.unbanUser({
      body: { userId: id },
      headers,
    })) as { user?: CreatedManagerUser } | undefined;

    const user = result?.user;

    if (!user || user.banned === true) {
      throw createServiceError(
        "Unable to activate manager account",
        500
      );
    }

    const storeId =
      typeof user.storeId === "string"
        ? user.storeId
        : existing.storeId;

    return toManager(
      toLifecycleManagerRecord(
        user,
        storeId,
        "Unable to activate manager account"
      )
    );
  }

  async deleteManager(
    actor: ManagerActor,
    id: string,
    headers: Headers
  ): Promise<{ message: string }> {
    assertAdmin(actor);

    if (normalizeObjectId(actor.id) === normalizeObjectId(id)) {
      throw createServiceError(
        "You cannot delete your own account",
        400
      );
    }

    const existing = await this.managerRepository.findById(id);

    if (!existing) {
      throw createServiceError("Manager not found", 404);
    }

    if (!isStoreManagerOnly(existing.role)) {
      throw createServiceError(
        "Only store manager accounts can be deleted",
        403
      );
    }

    const result = await this.auth.api.removeUser({
      body: { userId: id },
      headers,
    });

    if (!result?.success) {
      throw createServiceError("Unable to delete manager account", 500);
    }

    return {
      message: "Store manager deleted successfully",
    };
  }
}

export const createStoreManagerService = (
  auth: AuthInstance
): StoreManagerService => new StoreManagerService(auth);
