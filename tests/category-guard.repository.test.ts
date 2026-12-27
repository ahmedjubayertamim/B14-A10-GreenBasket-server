import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import * as database from "../src/config/database.js";
import { CategoryGuardRepository } from "../src/modules/categories/category-guard.repository.js";
import { CategoryGuardError, type CategoryGuard } from "../src/modules/categories/category-guard.types.js";

const CAT_A = "507f1f77bcf86cd799439011";
const CAT_B = "507f1f77bcf86cd799439012";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const makeGuard = (
  _id: string,
  overrides: Partial<CategoryGuard> = {}
): CategoryGuard => ({
  _id,
  refCount: 0,
  state: "active",
  updatedAt: NOW,
  ...overrides,
});

describe("CategoryGuardRepository", () => {
  let guardsCol: Record<string, ReturnType<typeof vi.fn>>;
  let productsCol: Record<string, ReturnType<typeof vi.fn>>;
  let categoriesCol: Record<string, ReturnType<typeof vi.fn>>;
  let repo: CategoryGuardRepository;

  beforeEach(() => {
    guardsCol = {
      findOne: vi.fn().mockResolvedValue(null),
      findOneAndUpdate: vi.fn().mockResolvedValue(null),
      insertOne: vi.fn().mockResolvedValue({ insertedId: CAT_A }),
      updateOne: vi.fn().mockResolvedValue({ modifiedCount: 1 }),
      find: vi.fn().mockReturnValue({ toArray: vi.fn().mockResolvedValue([]) }),
    };

    productsCol = {
      aggregate: vi.fn().mockReturnValue({ toArray: vi.fn().mockResolvedValue([]) }),
      countDocuments: vi.fn().mockResolvedValue(0),
    };

    categoriesCol = {
      find: vi.fn().mockReturnValue({ toArray: vi.fn().mockResolvedValue([]) }),
    };

    vi.spyOn(database, "getDatabase").mockReturnValue({
      collection: vi.fn().mockImplementation((name: string) => {
        if (name === "category_guards") return guardsCol;
        if (name === "products") return productsCol;
        if (name === "categories") return categoriesCol;
        throw new Error(`Unexpected collection: ${name}`);
      }),
    } as never);

    repo = new CategoryGuardRepository();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("rejects invalid categoryId with GUARD_BAD_ID", async () => {
    await expect(repo.get("bad-id")).rejects.toMatchObject({
      name: "CategoryGuardError",
      code: "GUARD_BAD_ID",
      statusCode: 400,
    });
    await expect(repo.acquire("bad-id")).rejects.toMatchObject({
      code: "GUARD_BAD_ID",
      statusCode: 400,
    });
  });

  describe("ensureActiveGuard", () => {
    it("creates an active guard with refCount=0 and is idempotent", async () => {
      const active = makeGuard(CAT_A, { refCount: 0, state: "active" });
      guardsCol.findOneAndUpdate.mockResolvedValue(active);

      const first = await repo.ensureActiveGuard(CAT_A);
      const second = await repo.ensureActiveGuard(CAT_A);

      expect(first).toEqual(active);
      expect(second).toEqual(active);
      expect(guardsCol.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: CAT_A },
        {
          $setOnInsert: {
            refCount: 0,
            state: "active",
            updatedAt: expect.any(Date),
          },
        },
        { upsert: true, returnDocument: "after" }
      );
    });

    it("fails closed if existing guard is deleting or deleted", async () => {
      guardsCol.findOneAndUpdate.mockResolvedValueOnce(
        makeGuard(CAT_A, { state: "deleting" })
      );
      await expect(repo.ensureActiveGuard(CAT_A)).rejects.toMatchObject({
        code: "GUARD_DELETING",
        statusCode: 409,
      });

      guardsCol.findOneAndUpdate.mockResolvedValueOnce(
        makeGuard(CAT_A, { state: "deleted" })
      );
      await expect(repo.ensureActiveGuard(CAT_A)).rejects.toMatchObject({
        code: "GUARD_DELETED",
        statusCode: 404,
      });
    });
  });

  describe("acquire", () => {
    it("atomically increments refCount when guard is active", async () => {
      const updated = makeGuard(CAT_A, { refCount: 1, state: "active" });
      guardsCol.findOneAndUpdate.mockResolvedValue(updated);

      const result = await repo.acquire(CAT_A);

      expect(result).toEqual(updated);
      expect(guardsCol.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: CAT_A, state: "active", refCount: { $gte: 0 } },
        { $inc: { refCount: 1 }, $set: { updatedAt: expect.any(Date) } },
        { returnDocument: "after" }
      );
    });

    it("fails closed with GUARD_MISSING, GUARD_INVALID, GUARD_DELETING, and GUARD_DELETED", async () => {
      guardsCol.findOneAndUpdate.mockResolvedValue(null);

      guardsCol.findOne.mockResolvedValueOnce(null);
      await expect(repo.acquire(CAT_A)).rejects.toMatchObject({
        code: "GUARD_MISSING",
        statusCode: 503,
      });

      guardsCol.findOne.mockResolvedValueOnce(
        makeGuard(CAT_A, { refCount: -1, state: "active" })
      );
      await expect(repo.acquire(CAT_A)).rejects.toMatchObject({
        code: "GUARD_INVALID",
        statusCode: 503,
      });

      guardsCol.findOne.mockResolvedValueOnce(
        makeGuard(CAT_A, { state: "deleting" })
      );
      await expect(repo.acquire(CAT_A)).rejects.toMatchObject({
        code: "GUARD_DELETING",
        statusCode: 409,
      });

      guardsCol.findOne.mockResolvedValueOnce(
        makeGuard(CAT_A, { state: "deleted" })
      );
      await expect(repo.acquire(CAT_A)).rejects.toMatchObject({
        code: "GUARD_DELETED",
        statusCode: 404,
      });
    });
  });

  describe("release", () => {
    it("atomically decrements refCount when refCount > 0", async () => {
      const updated = makeGuard(CAT_A, { refCount: 0, state: "active" });
      guardsCol.findOneAndUpdate.mockResolvedValue(updated);

      const result = await repo.release(CAT_A);

      expect(result).toEqual(updated);
      expect(guardsCol.findOneAndUpdate).toHaveBeenCalledWith(
        {
          _id: CAT_A,
          state: { $in: ["active", "deleting"] },
          refCount: { $gt: 0 },
        },
        { $inc: { refCount: -1 }, $set: { updatedAt: expect.any(Date) } },
        { returnDocument: "after" }
      );
    });

    it("fails closed on missing, deleted, or zero-count guards", async () => {
      guardsCol.findOneAndUpdate.mockResolvedValue(null);

      guardsCol.findOne.mockResolvedValueOnce(null);
      await expect(repo.release(CAT_A)).rejects.toMatchObject({
        code: "GUARD_MISSING",
        statusCode: 503,
      });

      guardsCol.findOne.mockResolvedValueOnce(
        makeGuard(CAT_A, { state: "deleted" })
      );
      await expect(repo.release(CAT_A)).rejects.toMatchObject({
        code: "GUARD_DELETED",
        statusCode: 409,
      });

      guardsCol.findOne.mockResolvedValueOnce(
        makeGuard(CAT_A, { refCount: 0, state: "active" })
      );
      await expect(repo.release(CAT_A)).rejects.toMatchObject({
        code: "GUARD_INVALID",
        statusCode: 503,
      });
    });
  });

  describe("beginDelete / abortDelete / completeDelete", () => {
    it("transitions active(0) -> deleting -> active (abort) or deleted (complete)", async () => {
      guardsCol.findOneAndUpdate
        .mockResolvedValueOnce(makeGuard(CAT_A, { state: "deleting", refCount: 0 }))
        .mockResolvedValueOnce(makeGuard(CAT_A, { state: "active", refCount: 0 }))
        .mockResolvedValueOnce(makeGuard(CAT_A, { state: "deleted", refCount: 0 }));

      const deleting = await repo.beginDelete(CAT_A);
      expect(deleting.state).toBe("deleting");

      const aborted = await repo.abortDelete(CAT_A);
      expect(aborted.state).toBe("active");

      const completed = await repo.completeDelete(CAT_A);
      expect(completed.state).toBe("deleted");
    });

    it("beginDelete fails closed with GUARD_REFERENCES, GUARD_DELETING, GUARD_DELETED, GUARD_MISSING", async () => {
      guardsCol.findOneAndUpdate.mockResolvedValue(null);

      guardsCol.findOne.mockResolvedValueOnce(
        makeGuard(CAT_A, { state: "active", refCount: 2 })
      );
      await expect(repo.beginDelete(CAT_A)).rejects.toMatchObject({
        code: "GUARD_REFERENCES",
        statusCode: 409,
      });

      guardsCol.findOne.mockResolvedValueOnce(
        makeGuard(CAT_A, { state: "deleting", refCount: 0 })
      );
      await expect(repo.beginDelete(CAT_A)).rejects.toMatchObject({
        code: "GUARD_DELETING",
        statusCode: 409,
      });

      guardsCol.findOne.mockResolvedValueOnce(
        makeGuard(CAT_A, { state: "deleted", refCount: 0 })
      );
      await expect(repo.beginDelete(CAT_A)).rejects.toMatchObject({
        code: "GUARD_DELETED",
        statusCode: 404,
      });

      guardsCol.findOne.mockResolvedValueOnce(null);
      await expect(repo.beginDelete(CAT_A)).rejects.toMatchObject({
        code: "GUARD_MISSING",
        statusCode: 503,
      });
    });

    it("abortDelete and completeDelete throw GUARD_INVALID when conditional update fails", async () => {
      guardsCol.findOneAndUpdate.mockResolvedValue(null);

      await expect(repo.abortDelete(CAT_A)).rejects.toBeInstanceOf(CategoryGuardError);
      await expect(repo.abortDelete(CAT_A)).rejects.toMatchObject({
        code: "GUARD_INVALID",
        statusCode: 503,
      });
      await expect(repo.completeDelete(CAT_A)).rejects.toMatchObject({
        code: "GUARD_INVALID",
        statusCode: 503,
      });
    });
  });

  describe("reconcile & backfillGuards", () => {
    it("verifies actual product counts and repairs drifted active guard counts using CAS", async () => {
      productsCol.aggregate.mockReturnValue({
        toArray: vi.fn().mockResolvedValue([{ _id: CAT_A, count: 3 }]),
      });
      productsCol.countDocuments.mockResolvedValue(3);
      categoriesCol.find.mockReturnValue({
        toArray: vi.fn().mockResolvedValue([{ _id: CAT_A }]),
      });
      guardsCol.find.mockReturnValue({
        toArray: vi.fn().mockResolvedValue([makeGuard(CAT_A, { refCount: 1, state: "active" })]),
      });
      guardsCol.findOne.mockResolvedValue(makeGuard(CAT_A, { refCount: 1, state: "active" }));

      const report = await repo.reconcile();

      expect(productsCol.countDocuments).toHaveBeenCalledWith({ categoryId: CAT_A });
      expect(guardsCol.updateOne).toHaveBeenCalledWith(
        { _id: CAT_A, state: "active", refCount: 1 },
        { $inc: { refCount: 2 }, $set: { updatedAt: expect.any(Date) } }
      );
      expect(report).toMatchObject({
        categoriesChecked: 1,
        productGroups: 1,
        countsCorrected: 1,
        staleDeletingRecovered: 0,
        staleDeletingRemaining: 0,
      });
    });

    it("never unlocks a deleting guard by default even when product count is zero", async () => {
      productsCol.countDocuments.mockResolvedValue(0);
      categoriesCol.find.mockReturnValue({
        toArray: vi.fn().mockResolvedValue([{ _id: CAT_A }]),
      });
      guardsCol.find.mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          makeGuard(CAT_A, {
            refCount: 0,
            state: "deleting",
            updatedAt: new Date("2020-01-01T00:00:00.000Z"),
          }),
        ]),
      });

      const report = await repo.reconcile();

      expect(guardsCol.updateOne).not.toHaveBeenCalled();
      expect(report.staleDeletingRecovered).toBe(0);
      expect(report.staleDeletingRemaining).toBe(1);
    });

    it("recovers a deleting guard with zero verified refs only when recoverStaleDeleting=true", async () => {
      productsCol.countDocuments.mockResolvedValue(0);
      categoriesCol.find.mockReturnValue({
        toArray: vi.fn().mockResolvedValue([{ _id: CAT_A }]),
      });
      guardsCol.find.mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          makeGuard(CAT_A, { refCount: 0, state: "deleting" }),
        ]),
      });

      const report = await repo.reconcile({ recoverStaleDeleting: true });

      expect(guardsCol.updateOne).toHaveBeenCalledWith(
        { _id: CAT_A, state: "deleting", refCount: 0 },
        { $set: { state: "active", updatedAt: expect.any(Date) } }
      );
      expect(report.staleDeletingRecovered).toBe(1);
      expect(report.staleDeletingRemaining).toBe(0);
    });

    it("tombstones guards for missing categories when zero products reference them and is idempotent", async () => {
      categoriesCol.find.mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      });
      guardsCol.find
        .mockReturnValueOnce({
          toArray: vi.fn().mockResolvedValue([makeGuard(CAT_B, { refCount: 0, state: "active" })]),
        })
        .mockReturnValueOnce({
          toArray: vi.fn().mockResolvedValue([makeGuard(CAT_B, { refCount: 0, state: "deleted" })]),
        });

      const first = await repo.reconcile();
      expect(first.deletedMarked).toBe(1);

      guardsCol.updateOne.mockClear();
      const second = await repo.reconcile();
      expect(second.deletedMarked).toBe(0);
      expect(guardsCol.updateOne).not.toHaveBeenCalled();
    });

    it("backfillGuards creates missing guards with actual product counts", async () => {
      productsCol.aggregate.mockReturnValue({
        toArray: vi.fn().mockResolvedValue([{ _id: CAT_A, count: 4 }]),
      });
      categoriesCol.find.mockReturnValue({
        toArray: vi.fn().mockResolvedValue([{ _id: CAT_A }, { _id: CAT_B }]),
      });
      guardsCol.find.mockReturnValue({
        toArray: vi.fn().mockResolvedValue([]),
      });

      const report = await repo.backfillGuards();

      expect(report).toMatchObject({
        dryRun: false,
        categoriesChecked: 2,
        missingGuardsFound: 2,
        guardsCreated: 2,
        duplicateKeySkipped: 0,
        inconsistentGuardIds: [],
      });
      expect(guardsCol.insertOne).toHaveBeenCalledWith(
        expect.objectContaining({ _id: CAT_A, refCount: 4, state: "active" })
      );
      expect(guardsCol.insertOne).toHaveBeenCalledWith(
        expect.objectContaining({ _id: CAT_B, refCount: 0, state: "active" })
      );
    });

    it("backfillGuards dry-run performs zero writes and reports missing guards", async () => {
      productsCol.aggregate.mockReturnValue({
        toArray: vi.fn().mockResolvedValue([{ _id: CAT_A, count: 2 }]),
      });
      categoriesCol.find.mockReturnValue({
        toArray: vi.fn().mockResolvedValue([{ _id: CAT_A }, { _id: CAT_B }]),
      });
      guardsCol.find.mockReturnValue({
        toArray: vi.fn().mockResolvedValue([makeGuard(CAT_B, { refCount: 1, state: "active" })]),
      });

      const report = await repo.backfillGuards({ dryRun: true });

      expect(guardsCol.insertOne).not.toHaveBeenCalled();
      expect(guardsCol.updateOne).not.toHaveBeenCalled();
      expect(report).toEqual({
        dryRun: true,
        categoriesChecked: 2,
        existingGuards: 1,
        missingGuardsFound: 1,
        guardsCreated: 0,
        duplicateKeySkipped: 0,
        missingCategoryIds: [CAT_A],
        inconsistentGuardIds: [],
      });
    });

    it("backfillGuards preserves existing valid guards and handles E11000 duplicate-key races safely", async () => {
      categoriesCol.find.mockReturnValue({
        toArray: vi.fn().mockResolvedValue([{ _id: CAT_A }, { _id: CAT_B }]),
      });
      guardsCol.find.mockReturnValue({
        toArray: vi.fn().mockResolvedValue([makeGuard(CAT_B, { refCount: 5, state: "deleting" })]),
      });
      guardsCol.insertOne.mockRejectedValueOnce(
        Object.assign(new Error("E11000 duplicate key"), { code: 11000 })
      );

      const report = await repo.backfillGuards({ dryRun: false });

      expect(guardsCol.updateOne).not.toHaveBeenCalled();
      expect(guardsCol.insertOne).toHaveBeenCalledTimes(1);
      expect(report).toMatchObject({
        dryRun: false,
        missingGuardsFound: 1,
        guardsCreated: 0,
        duplicateKeySkipped: 1,
        inconsistentGuardIds: [],
      });
    });

    it("backfillGuards detects corrupted/inconsistent guards without overwriting them", async () => {
      categoriesCol.find.mockReturnValue({
        toArray: vi.fn().mockResolvedValue([{ _id: CAT_A }, { _id: CAT_B }]),
      });
      guardsCol.find.mockReturnValue({
        toArray: vi.fn().mockResolvedValue([
          makeGuard(CAT_A, { refCount: -2, state: "active" }),
          makeGuard(CAT_B, { refCount: 0, state: "deleted" }),
        ]),
      });

      const report = await repo.backfillGuards({ dryRun: false });

      expect(guardsCol.insertOne).not.toHaveBeenCalled();
      expect(guardsCol.updateOne).not.toHaveBeenCalled();
      expect(report.inconsistentGuardIds).toEqual([CAT_A, CAT_B]);
    });
  });
});
