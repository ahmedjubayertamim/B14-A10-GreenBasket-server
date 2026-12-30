import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
} from "vitest";

const mongoMockState = vi.hoisted(() => ({
  constructorCalls: [] as Array<{ uri: string; options: unknown }>,
  connect: vi.fn(),
  close: vi.fn(),
  db: vi.fn(),
  command: vi.fn(),
  createIndex: vi.fn(),
  countDocuments: vi.fn(),
  aggregate: vi.fn(),
}));

vi.mock("mongodb", async (importOriginal) => {
  const actual = await importOriginal<typeof import("mongodb")>();

  class MockMongoClient {
    constructor(uri: string, options: unknown) {
      mongoMockState.constructorCalls.push({ uri, options });
    }
    connect = mongoMockState.connect;
    close = mongoMockState.close;
    db = mongoMockState.db;
  }

  return {
    ...actual,
    MongoClient: MockMongoClient,
  };
});

import { env } from "../src/config/env.js";
import {
  connectDatabase,
  disconnectDatabase,
  getDatabase,
  getMongoClient,
  isDatabaseConnected,
} from "../src/config/database.js";

describe("Database connection lifecycle (serverless)", () => {
  const originalUri = env.MONGODB_URI;

  beforeEach(async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});

    mongoMockState.constructorCalls.length = 0;
    mongoMockState.connect.mockReset().mockResolvedValue(undefined);
    mongoMockState.close.mockReset().mockResolvedValue(undefined);
    mongoMockState.command.mockReset().mockImplementation(async (cmd: { hello?: number }) => {
      if (cmd?.hello) {
        return { setName: "atlas-rs0" };
      }
      return { ok: 1 };
    });
    mongoMockState.createIndex.mockReset().mockResolvedValue("idx_name");
    mongoMockState.countDocuments.mockReset().mockResolvedValue(0);
    mongoMockState.aggregate.mockReset().mockReturnValue({
      toArray: vi.fn().mockResolvedValue([]),
    });

    const mockCollection = {
      createIndex: mongoMockState.createIndex,
      countDocuments: mongoMockState.countDocuments,
      aggregate: mongoMockState.aggregate,
    };
    const mockDb = {
      command: mongoMockState.command,
      collection: vi.fn().mockReturnValue(mockCollection),
    };
    mongoMockState.db.mockReset().mockReturnValue(mockDb);

    env.MONGODB_URI = "mongodb+srv://test:test@cluster.example.net/greenbasket";
    await disconnectDatabase();
  });

  afterEach(async () => {
    await disconnectDatabase();
    env.MONGODB_URI = originalUri;
    vi.restoreAllMocks();
  });

  it("reuses the existing connection and skips index re-initialization across warm calls", async () => {
    const db1 = await connectDatabase();
    const indexCallsAfterColdStart = mongoMockState.createIndex.mock.calls.length;

    const db2 = await connectDatabase();

    expect(db2).toBe(db1);
    expect(getDatabase()).toBe(db1);
    expect(getMongoClient()).toBeDefined();
    expect(isDatabaseConnected()).toBe(true);
    expect(mongoMockState.constructorCalls).toHaveLength(1);
    expect(mongoMockState.constructorCalls[0].options).toEqual({
      maxPoolSize: 5,
      minPoolSize: 0,
      serverSelectionTimeoutMS: 10000,
      connectTimeoutMS: 10000,
    });
    expect(mongoMockState.connect).toHaveBeenCalledTimes(1);
    expect(indexCallsAfterColdStart).toBeGreaterThan(0);
    expect(mongoMockState.createIndex).toHaveBeenCalledTimes(
      indexCallsAfterColdStart
    );
  });

  it("deduplicates concurrent cold-start calls with a shared connectingPromise", async () => {
    let resolveConnect!: () => void;
    mongoMockState.connect.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        resolveConnect = resolve;
      })
    );

    const p1 = connectDatabase();
    const p2 = connectDatabase();
    const p3 = connectDatabase();

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(mongoMockState.constructorCalls).toHaveLength(1);
    expect(mongoMockState.connect).toHaveBeenCalledTimes(1);

    resolveConnect();
    const [db1, db2, db3] = await Promise.all([p1, p2, p3]);

    expect(db1).toBe(db2);
    expect(db2).toBe(db3);
    expect(mongoMockState.constructorCalls).toHaveLength(1);
    expect(mongoMockState.connect).toHaveBeenCalledTimes(1);
  });

  it("closes failed clients, clears connectingPromise, and allows recovery on retry", async () => {
    const connectionError = new Error("Replica set unreachable");
    mongoMockState.connect
      .mockRejectedValueOnce(connectionError)
      .mockResolvedValueOnce(undefined);

    await expect(connectDatabase()).rejects.toThrow("Replica set unreachable");
    expect(mongoMockState.close).toHaveBeenCalledTimes(1);
    expect(isDatabaseConnected()).toBe(false);

    const db = await connectDatabase();
    expect(db).toBeDefined();
    expect(isDatabaseConnected()).toBe(true);
    expect(mongoMockState.constructorCalls).toHaveLength(2);
    expect(mongoMockState.connect).toHaveBeenCalledTimes(2);
  });

  it("fails safely when MONGODB_URI is not configured", async () => {
    env.MONGODB_URI = undefined;

    await expect(connectDatabase()).rejects.toThrow(
      "MONGODB_URI is not configured"
    );
    expect(mongoMockState.constructorCalls).toHaveLength(0);
    expect(isDatabaseConnected()).toBe(false);
  });
});
