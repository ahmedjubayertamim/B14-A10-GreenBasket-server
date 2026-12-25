
import type { RequestHandler } from "express";
import { fromNodeHeaders } from "better-auth/node";

import type { createAuth } from "../config/auth.js";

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

    const userRole = session.user.role;

    if (!allowedRoles.includes(userRole)) {
      res.status(403).json({
        success: false,
        message: "You do not have permission to access this resource",
      });
      return;
    }

    next();
  };
};
