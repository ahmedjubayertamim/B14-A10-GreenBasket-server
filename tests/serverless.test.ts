import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
} from "vitest";
import http from "node:http";
import request from "supertest";
import type { Express, Request, Response } from "express";
import type { Db, MongoClient } from "mongodb";

import serverlessEntrypoint from "../api/index.js";
import { createServerlessHandler } from "../src/serverless.js";
import { createApp } from "../src/app.js";
import type { createAuth } from "../src/config/auth.js";

type AuthInstance = ReturnType<typeof createAuth>;

const createMockAuth = () => {
  const getSession = vi.fn().mockResolvedValue(null);
  const handler = vi.fn(async (_req: globalThis.Request) => {
    return new globalThis.Response(
      JSON.stringify({ ok: true, provider: "better-auth" }),
      {
        status: 200,
        headers: { "content-type": "application/json" },
      }
    );
  });

  const auth = {
    handler,
    options: {},
    api: { getSession },
  } as unknown as AuthInstance;

  return { auth, getSession, handler };
};

const createServerForHandler = (
  handler: (req: Request, res: Response) => Promise<void>
) =>
  http.createServer((req, res) => {
    void handler(req as Request, res as Response);
  });

describe("Vercel serverless entrypoint", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("exports a callable request handler from api/index.ts without starting a listener", () => {
    expect(typeof serverlessEntrypoint).toBe("function");
    expect(serverlessEntrypoint.length).toBe(2);
  });

  it("lazily initializes dependencies once and reuses them across warm invocations", async () => {
    const mockDb = {} as Db;
    const mockClient = {} as MongoClient;
    const { auth } = createMockAuth();

    const connectDatabase = vi.fn().mockResolvedValue(mockDb);
    const getDatabase = vi.fn().mockReturnValue(mockDb);
    const getMongoClient = vi.fn().mockReturnValue(mockClient);
    const createAuthFn = vi.fn().mockReturnValue(auth);
    const createAppFn = vi.fn().mockImplementation((a?: AuthInstance) =>
      createApp(a)
    );

    const handler = createServerlessHandler({
      connectDatabase,
      getDatabase,
      getMongoClient,
      createAuth: createAuthFn,
      createApp: createAppFn,
    });

    const server = createServerForHandler(handler);

    const first = await request(server).get("/");
    const second = await request(server).get("/");

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(connectDatabase).toHaveBeenCalledTimes(1);
    expect(getDatabase).toHaveBeenCalledTimes(1);
    expect(getMongoClient).toHaveBeenCalledTimes(1);
    expect(createAuthFn).toHaveBeenCalledWith(mockDb, mockClient);
    expect(createAuthFn).toHaveBeenCalledTimes(1);
    expect(createAppFn).toHaveBeenCalledWith(auth);
    expect(createAppFn).toHaveBeenCalledTimes(1);
  });

  it("deduplicates concurrent cold-start initialization via a shared promise", async () => {
    const mockDb = {} as Db;
    const mockClient = {} as MongoClient;
    const { auth } = createMockAuth();

    let resolveConnect!: (db: Db) => void;
    const connectPromise = new Promise<Db>((resolve) => {
      resolveConnect = resolve;
    });

    const connectDatabase = vi.fn().mockReturnValue(connectPromise);
    const getDatabase = vi.fn().mockReturnValue(mockDb);
    const getMongoClient = vi.fn().mockReturnValue(mockClient);
    const createAuthFn = vi.fn().mockReturnValue(auth);
    const createAppFn = vi.fn().mockImplementation((a?: AuthInstance) =>
      createApp(a)
    );

    const handler = createServerlessHandler({
      connectDatabase,
      getDatabase,
      getMongoClient,
      createAuth: createAuthFn,
      createApp: createAppFn,
    });

    const server = createServerForHandler(handler);

    const requests = Promise.all([
      request(server).get("/"),
      request(server).get("/"),
      request(server).get("/"),
    ]);

    // Allow all three HTTP requests to enter the handler before resolving DB connect
    await new Promise((resolve) => setTimeout(resolve, 25));
    resolveConnect(mockDb);

    const responses = await requests;

    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    }

    expect(connectDatabase).toHaveBeenCalledTimes(1);
    expect(createAuthFn).toHaveBeenCalledTimes(1);
    expect(createAppFn).toHaveBeenCalledTimes(1);
  });

  it("returns 503 without leaking error details on initialization failure and recovers on retry", async () => {
    const mockDb = {} as Db;
    const mockClient = {} as MongoClient;
    const { auth } = createMockAuth();

    const secretMessage = "mongodb+srv://user:supersecret@cluster.example.net";
    const connectDatabase = vi
      .fn()
      .mockRejectedValueOnce(new Error(`Connect failed: ${secretMessage}`))
      .mockResolvedValueOnce(mockDb);

    const createAppFn = vi.fn().mockImplementation((a?: AuthInstance) =>
      createApp(a)
    );

    const handler = createServerlessHandler({
      connectDatabase,
      getDatabase: vi.fn().mockReturnValue(mockDb),
      getMongoClient: vi.fn().mockReturnValue(mockClient),
      createAuth: vi.fn().mockReturnValue(auth),
      createApp: createAppFn,
    });

    const server = createServerForHandler(handler);

    const failed = await request(server)
      .get("/")
      .set("Origin", "http://localhost:3000");
    expect(failed.status).toBe(503);
    expect(failed.body).toEqual({
      success: false,
      message: "Service temporarily unavailable",
    });
    expect(failed.headers["access-control-allow-origin"]).toBe(
      "http://localhost:3000"
    );
    expect(failed.headers["access-control-allow-credentials"]).toBe("true");
    expect(JSON.stringify(failed.body)).not.toContain(secretMessage);

    const recovered = await request(server).get("/");
    expect(recovered.status).toBe(200);
    expect(recovered.body.success).toBe(true);
    expect(connectDatabase).toHaveBeenCalledTimes(2);
    expect(createAppFn).toHaveBeenCalledTimes(1);
  });

  it("mounts Better Auth routes at /api/auth/* through the serverless handler", async () => {
    const mockDb = {} as Db;
    const mockClient = {} as MongoClient;
    const { auth, handler: authHandler } = createMockAuth();

    const handler = createServerlessHandler({
      connectDatabase: vi.fn().mockResolvedValue(mockDb),
      getDatabase: vi.fn().mockReturnValue(mockDb),
      getMongoClient: vi.fn().mockReturnValue(mockClient),
      createAuth: vi.fn().mockReturnValue(auth),
      createApp: (a?: AuthInstance): Express => createApp(a),
    });

    const server = createServerForHandler(handler);

    const res = await request(server)
      .get("/api/auth/get-session")
      .set("Origin", "http://localhost:3000");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, provider: "better-auth" });
    expect(authHandler).toHaveBeenCalledTimes(1);
    expect(res.headers["access-control-allow-origin"]).toBe(
      "http://localhost:3000"
    );
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
  });

  it("preserves all existing API routes and auth boundaries in serverless mode", async () => {
    const mockDb = {} as Db;
    const mockClient = {} as MongoClient;
    const { auth } = createMockAuth();

    const handler = createServerlessHandler({
      connectDatabase: vi.fn().mockResolvedValue(mockDb),
      getDatabase: vi.fn().mockReturnValue(mockDb),
      getMongoClient: vi.fn().mockReturnValue(mockClient),
      createAuth: vi.fn().mockReturnValue(auth),
      createApp: (a?: AuthInstance): Express => createApp(a),
    });

    const server = createServerForHandler(handler);

    // Health route exists (503 here only because global database singleton is unmocked)
    const health = await request(server).get("/api/health");
    expect([200, 503]).toContain(health.status);
    expect(health.body.data).toHaveProperty("database");

    // Protected routes across all modules remain mounted and return 401 when unauthenticated
    for (const path of [
      "/api/customers/me",
      "/api/stores",
      "/api/products",
      "/api/orders",
      "/api/payments/orders/507f1f77bcf86cd799439011",
    ]) {
      const res = await request(server).get(path);
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    }

    // Unknown route still returns 404
    const notFound = await request(server).get("/api/does-not-exist");
    expect(notFound.status).toBe(404);
    expect(notFound.body.success).toBe(false);
  });
});
