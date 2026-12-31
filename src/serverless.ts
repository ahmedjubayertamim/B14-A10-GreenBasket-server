import type { IncomingMessage, ServerResponse } from "node:http";
import type { Express, Request, Response } from "express";

import {
  connectDatabase,
  getDatabase,
  getMongoClient,
} from "./config/database.js";
import { createAuth } from "./config/auth.js";
import { env } from "./config/env.js";
import { createApp } from "./app.js";

export interface ServerlessDependencies {
  connectDatabase: typeof connectDatabase;
  getDatabase: typeof getDatabase;
  getMongoClient: typeof getMongoClient;
  createAuth: typeof createAuth;
  createApp: typeof createApp;
}

const defaultDeps: ServerlessDependencies = {
  connectDatabase,
  getDatabase,
  getMongoClient,
  createAuth,
  createApp,
};

/**
 * Creates a lazy, cached Vercel serverless request handler.
 *
 * - Reuses MongoDB, Better Auth, and the Express app across warm invocations.
 * - Deduplicates concurrent cold-start initialization via a shared promise.
 * - Clears the cached promise on failure so the next invocation can recover.
 * - Never calls app.listen().
 */
export const createServerlessHandler = (
  deps: ServerlessDependencies = defaultDeps
) => {
  let appPromise: Promise<Express> | null = null;

  const getApp = (): Promise<Express> => {
    if (!appPromise) {
      appPromise = (async () => {
        try {
          await deps.connectDatabase();
          const auth = deps.createAuth(
            deps.getDatabase(),
            deps.getMongoClient()
          );
          return deps.createApp(auth);
        } catch (error) {
          appPromise = null;
          throw error;
        }
      })();
    }

    return appPromise;
  };

  return async (
    req: IncomingMessage | Request,
    res: ServerResponse | Response
  ): Promise<void> => {
    try {
      const app = await getApp();
      app(req as Request, res as Response);
    } catch (error) {
      console.error("Serverless initialization failed:", error);
      if (!res.headersSent) {
        const requestOrigin = req.headers.origin;
        if (requestOrigin && requestOrigin === env.CLIENT_URL) {
          res.setHeader("Access-Control-Allow-Origin", env.CLIENT_URL);
          res.setHeader("Access-Control-Allow-Credentials", "true");
          res.setHeader("Vary", "Origin");
        }
        res.statusCode = 503;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(
          JSON.stringify({
            success: false,
            message: "Service temporarily unavailable",
          })
        );
      }
    }
  };
};

const handler = createServerlessHandler();

export default handler;
