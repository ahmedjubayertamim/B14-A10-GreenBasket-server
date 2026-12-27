import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import * as database from "../src/config/database.js";
import { CategoryRepository } from "../src/modules/categories/category.repository.js";
import type { Category } from "../src/modules/categories/category.types.js";

const CATEGORY_ID = "507f1f77bcf86cd799439011";
const OTHER_CATEGORY_ID = "507f1f77bcf86cd799439012";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const sampleCategory: Category = {
  _id: CATEGORY_ID,
  name: "Fresh Produce",
  slug: "fresh-produce",
  description: "Fruits and vegetables",
  status: "active",
  createdAt: NOW,
  updatedAt: NOW,
};

describe("CategoryRepository", () => {
  let collection: Record<string, ReturnType<typeof vi.fn>>;
  let repo: CategoryRepository;

  beforeEach(() => {
    collection = {
      insertOne: vi.fn().mockResolvedValue({ insertedId: CATEGORY_ID }),
      findOne: vi.fn().mockResolvedValue(sampleCategory),
      findOneAndUpdate: vi.fn().mockResolvedValue(sampleCategory),
      deleteOne: vi.fn().mockResolvedValue({ deletedCount: 1 }),
      countDocuments: vi.fn().mockResolvedValue(0),
      find: vi.fn(),
    };

    vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: vi.fn().mockReturnValue(collection),
    } as never);

    repo = new CategoryRepository();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("creates a category with hex _id and normalized slug", async () => {
    const created = await repo.create({
      name: "Fresh Produce",
      slug: "  Fresh-Produce  ",
      status: "active",
    });

    expect(collection.insertOne).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Fresh Produce",
        slug: "fresh-produce",
        status: "active",
      })
    );
    expect(created._id).toMatch(/^[a-f0-9]{24}$/);
    expect(created.slug).toBe("fresh-produce");
    expect(created.createdAt).toBeInstanceOf(Date);
  });

  it("findById guards invalid ids without querying DB", async () => {
    const getDb = vi.spyOn(database, "getDatabase");
    expect(await repo.findById("not-an-id")).toBeNull();
    expect(await repo.findById("twelvebytes!")).toBeNull();
    expect(getDb).not.toHaveBeenCalled();

    expect(await repo.findById(CATEGORY_ID)).toEqual(sampleCategory);
    expect(collection.findOne).toHaveBeenCalledWith({ _id: CATEGORY_ID });
  });

  it("findBySlug normalizes slug", async () => {
    await repo.findBySlug("  FRESH-PRODUCE ");
    expect(collection.findOne).toHaveBeenCalledWith({ slug: "fresh-produce" });
  });

  it("findAll filters status and escapes search regex with pagination", async () => {
    const toArray = vi.fn().mockResolvedValue([sampleCategory]);
    const limit = vi.fn().mockReturnValue({ toArray });
    const skip = vi.fn().mockReturnValue({ limit });
    const sort = vi.fn().mockReturnValue({ skip });
    collection.find.mockReturnValue({ sort });
    collection.countDocuments.mockResolvedValue(1);

    const result = await repo.findAll({
      status: "active",
      search: "a+b(c)?",
      page: 2,
      limit: 25,
    });

    expect(collection.find).toHaveBeenCalledWith({
      status: "active",
      $or: [
        { name: { $regex: "a\\+b\\(c\\)\\?", $options: "i" } },
        { slug: { $regex: "a\\+b\\(c\\)\\?", $options: "i" } },
      ],
    });
    expect(sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(skip).toHaveBeenCalledWith(25);
    expect(limit).toHaveBeenCalledWith(25);
    expect(result).toEqual({
      categories: [sampleCategory],
      total: 1,
      page: 2,
      limit: 25,
    });
  });

  it("findAll clamps pagination bounds", async () => {
    const toArray = vi.fn().mockResolvedValue([]);
    const limit = vi.fn().mockReturnValue({ toArray });
    const skip = vi.fn().mockReturnValue({ limit });
    const sort = vi.fn().mockReturnValue({ skip });
    collection.find.mockReturnValue({ sort });

    const result = await repo.findAll({ page: 0, limit: 500 });

    expect(skip).toHaveBeenCalledWith(0);
    expect(limit).toHaveBeenCalledWith(100);
    expect(result.page).toBe(1);
    expect(result.limit).toBe(100);
  });

  it("update guards invalid ids and sets updatedAt", async () => {
    expect(await repo.update("bad", { name: "New" })).toBeNull();
    expect(collection.findOneAndUpdate).not.toHaveBeenCalled();

    const updated = await repo.update(CATEGORY_ID, {
      slug: "  NEW-SLUG ",
      status: "inactive",
    });

    expect(collection.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: CATEGORY_ID },
      {
        $set: {
          slug: "new-slug",
          status: "inactive",
          updatedAt: expect.any(Date),
        },
      },
      { returnDocument: "after" }
    );
    expect(updated).toEqual(sampleCategory);
  });

  it("delete guards invalid ids", async () => {
    expect(await repo.delete("twelvebytes!")).toBe(false);
    expect(collection.deleteOne).not.toHaveBeenCalled();

    expect(await repo.delete(CATEGORY_ID)).toBe(true);
    expect(collection.deleteOne).toHaveBeenCalledWith({
      _id: CATEGORY_ID,
      status: "inactive",
    });
  });

  it("existsBySlug normalizes and supports excludeId", async () => {
    collection.countDocuments.mockResolvedValue(1);

    expect(await repo.existsBySlug("  FRESH-PRODUCE ", CATEGORY_ID)).toBe(true);
    expect(collection.countDocuments).toHaveBeenCalledWith(
      { slug: "fresh-produce", _id: { $ne: CATEGORY_ID } },
      { limit: 1 }
    );

    expect(await repo.existsBySlug("fresh-produce", "invalid")).toBe(true);
    expect(collection.countDocuments).toHaveBeenLastCalledWith(
      { slug: "fresh-produce" },
      { limit: 1 }
    );

    expect(await repo.existsBySlug("fresh-produce", OTHER_CATEGORY_ID)).toBe(true);
  });
});
