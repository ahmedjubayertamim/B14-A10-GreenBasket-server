
import type { RequestHandler } from "express";
import { fromNodeHeaders } from "better-auth/node";

import type { createAuth } from "../config/auth.js";
import { hasRole } from "../utils/roles.js";

type AuthInstance = ReturnType<typeof createAuth>;

export const requireAuth = (auth: AuthInstance): RequestHandler => {
  return async (req, res, next) => {
    try {
      const session = await auth.api.getSession({
        headers: fromNodeHeaders(req.headers),
      });

      if (!session) {
        res.status(401).json({
          success: false,
          message: "Authentication required",
        });
        return;
      }

      res.locals.authSession = session;

      next();
    } catch (error) {
      next(error);
    }
  };
};

export const requireRole = (
  ...allowedRoles: string[]
): RequestHandler => {
  return (req, res, next) => {
    const session = res.locals.authSession;

    if (!session) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });
      return;
    }

    if (!hasRole(session.user.role, allowedRoles)) {
      res.status(403).json({
        success: false,
        message: "You do not have permission to access this resource",
      });
      return;
    }

    next();
  };
};

/**
 * Enforces that a `store_manager` is active (not banned), approved by an
 * admin (legacy records without `approvalStatus` remain approved), and
 * assigned to a store on every protected store-operations request.
 * Admins pass through unchanged for shared admin/manager routes.
 */
export const requireApprovedStoreManager: RequestHandler = (
  _req,
  res,
  next
) => {
  const session = res.locals.authSession;

  if (!session) {
    res.status(401).json({
      success: false,
      message: "Authentication required",
    });
    return;
  }

  if (hasRole(session.user.role, ["admin"])) {
    next();
    return;
  }

  if (!hasRole(session.user.role, ["store_manager"])) {
    res.status(403).json({
      success: false,
      message: "You do not have permission to access this resource",
    });
    return;
  }

  const user = session.user as {
    banned?: boolean | null;
    approvalStatus?: string | null;
    storeId?: string | null;
  };

  if (user.banned === true) {
    res.status(403).json({
      success: false,
      message: "Your Store Manager account is currently inactive",
    });
    return;
  }

  if (user.approvalStatus === "pending") {
    res.status(403).json({
      success: false,
      message: "Your Store Manager account is pending Admin approval",
    });
    return;
  }

  if (user.approvalStatus === "rejected") {
    res.status(403).json({
      success: false,
      message: "Your Store Manager application was not approved",
    });
    return;
  }

  if (typeof user.storeId !== "string" || user.storeId.trim().length === 0) {
    res.status(403).json({
      success: false,
      message: "No store is currently assigned to your Store Manager account",
    });
    return;
  }

  next();
};
