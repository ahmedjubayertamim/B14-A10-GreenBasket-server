import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Db } from "mongodb";

import { initializeIndexes } from "../src/config/database.js";

interface MockOptions {
  invalidSlugCount?: number;
  duplicateSlugs?: Array<{ _id: string; count: number }>;
  createIndexError?: Error & { code?: number };
}

const createMockDb = (options: MockOptions = {}) => {
  const createIndex = vi
    .fn()
    .mockImplementation(async (_spec: unknown, indexOptions?: { name?: string }) => {
      if (options.createIndexError && indexOptions?.name === "unique_category_slug") {
        throw options.createIndexError;
      }
      return "index_name";
    });
  const countDocuments = vi
    .fn()
    .mockResolvedValue(options.invalidSlugCount ?? 0);
  const toArray = vi.fn().mockResolvedValue(options.duplicateSlugs ?? []);
  const aggregate = vi.fn().mockReturnValue({ toArray });
  const categoriesCollection = { createIndex, countDocuments, aggregate };
  const otherCreateIndex = vi.fn().mockResolvedValue("index_name");
  const guardCreateIndex = vi.fn().mockResolvedValue("index_name");
  const otherCollection = { createIndex: otherCreateIndex };
  const guardCollection = { createIndex: guardCreateIndex };

  const db = {
    collection: vi.fn().mockImplementation((name: string) =>
      name === "categories"
        ? categoriesCollection
        : name === "category_guards"
          ? guardCollection
          : otherCollection
    ),
  } as unknown as Db;

  return {
    db,
    createIndex,
    countDocuments,
    aggregate,
    toArray,
    otherCreateIndex,
    guardCreateIndex,
  };
};

describe("initializeIndexes — category unique slug safety", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("creates unique_category_slug when existing category slugs are valid and unique", async () => {
    const mock = createMockDb();

    await initializeIndexes(mock.db);

    expect(mock.countDocuments).toHaveBeenCalledWith({
      $or: [
        { slug: { $exists: false } },
        { slug: null },
        { slug: "" },
        { slug: { $not: { $type: "string" } } },
      ],
    });
    expect(mock.aggregate).toHaveBeenCalledWith([
      { $group: { _id: "$slug", count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $limit: 1 },
    ]);
    expect(mock.createIndex).toHaveBeenCalledWith(
      { slug: 1 },
      { unique: true, name: "unique_category_slug" }
    );
    expect(mock.createIndex).toHaveBeenCalledWith(
      { status: 1, createdAt: -1 },
      { name: "category_status_createdAt_idx" }
    );
    expect(mock.guardCreateIndex).toHaveBeenCalledWith(
      { state: 1 },
      { name: "category_guard_state_idx" }
    );
    expect(mock.otherCreateIndex).toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("skips unique_category_slug without modifying records when missing or invalid slugs exist", async () => {
    const mock = createMockDb({ invalidSlugCount: 2 });

    await initializeIndexes(mock.db);

    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("Skipping unique_category_slug index")
    );
    expect(mock.aggregate).not.toHaveBeenCalled();
    expect(mock.createIndex).not.toHaveBeenCalledWith(
      { slug: 1 },
      expect.objectContaining({ name: "unique_category_slug" })
    );
    expect(mock.createIndex).toHaveBeenCalledWith(
      { status: 1, createdAt: -1 },
      { name: "category_status_createdAt_idx" }
    );
    expect(mock.guardCreateIndex).toHaveBeenCalledWith(
      { state: 1 },
      { name: "category_guard_state_idx" }
    );
    expect(mock.otherCreateIndex).toHaveBeenCalled();
  });

  it("skips unique_category_slug without modifying records when duplicate slugs exist", async () => {
    const mock = createMockDb({
      duplicateSlugs: [{ _id: "fresh-produce", count: 3 }],
    });

    await initializeIndexes(mock.db);

    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('duplicate category slug "fresh-produce"')
    );
    expect(mock.createIndex).not.toHaveBeenCalledWith(
      { slug: 1 },
      expect.objectContaining({ name: "unique_category_slug" })
    );
    expect(mock.createIndex).toHaveBeenCalledWith(
      { status: 1, createdAt: -1 },
      { name: "category_status_createdAt_idx" }
    );
  });

  it("continues startup if a duplicate-key race occurs during unique index creation", async () => {
    const mock = createMockDb({
      createIndexError: Object.assign(new Error("E11000 duplicate key"), {
        code: 11000,
      }),
    });

    await initializeIndexes(mock.db);

    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("duplicate category slugs were written")
    );
    expect(mock.otherCreateIndex).toHaveBeenCalled();
  });

  it("rethrows unexpected index creation errors", async () => {
    const failure = new Error("connection lost");
    const mock = createMockDb({ createIndexError: failure });

    await expect(initializeIndexes(mock.db)).rejects.toBe(failure);
  });
});
