import { type Collection, type Filter } from "mongodb";

import { getDatabase } from "../../config/database.js";
import { isValidObjectId } from "../../utils/object-id.js";

import {
  CategoryGuardError,
  type BackfillReport,
  type CategoryGuard,
  type ReconciliationReport,
} from "./category-guard.types.js";

const COLLECTION = "category_guards";

export const CATEGORY_DELETE_REFERENCES_MESSAGE =
  "Cannot delete this category because products are assigned to it. Reassign or delete those products first.";

const UNAVAILABLE_MESSAGE =
  "Category reference state is unavailable; retry later";

const getCollection = (): Collection<CategoryGuard> => {
  return getDatabase().collection<CategoryGuard>(COLLECTION);
};

const assertGuardId = (categoryId: string): void => {
  if (!isValidObjectId(categoryId)) {
    throw new CategoryGuardError({
      code: "GUARD_BAD_ID",
      statusCode: 400,
      message: "Invalid category id format",
    });
  }
};

const assertValidGuard = (guard: CategoryGuard | null): CategoryGuard => {
  if (!guard) {
    throw new CategoryGuardError({
      code: "GUARD_MISSING",
      statusCode: 503,
      message: UNAVAILABLE_MESSAGE,
    });
  }

  if (
    !Number.isInteger(guard.refCount) ||
    guard.refCount < 0 ||
    (guard.state !== "active" &&
      guard.state !== "deleting" &&
      guard.state !== "deleted")
  ) {
    throw new CategoryGuardError({
      code: "GUARD_INVALID",
      statusCode: 503,
      message: UNAVAILABLE_MESSAGE,
    });
  }

  return guard;
};

const stateConflictError = (guard: CategoryGuard): CategoryGuardError => {
  if (guard.state === "deleting") {
    return new CategoryGuardError({
      code: "GUARD_DELETING",
      statusCode: 409,
      message: "Category reference state is changing; retry later",
    });
  }

  if (guard.state === "deleted") {
    return new CategoryGuardError({
      code: "GUARD_DELETED",
      statusCode: 404,
      message: "Category not found",
    });
  }

  return new CategoryGuardError({
    code: "GUARD_REFERENCES",
    statusCode: 409,
    message: CATEGORY_DELETE_REFERENCES_MESSAGE,
  });
};

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  (error as { code?: unknown }).code === 11000;

const isValidGuardRecord = (guard: CategoryGuard): boolean =>
  Number.isInteger(guard.refCount) &&
  guard.refCount >= 0 &&
  (guard.state === "active" ||
    guard.state === "deleting" ||
    guard.state === "deleted");

export interface ReconcileOptions {
  /**
   * When true, create missing guard documents from the actual product counts.
   * Operators should run this once before enabling guard enforcement on an
   * existing database; reconciliation defaults to false so it never writes
   * missing guards implicitly.
   */
  createMissing?: boolean;
  /**
   * When true, restores a `deleting` guard with zero references back to
   * `active`. Defaults to false so reconciliation never unlocks an in-flight
   * deletion automatically or solely because of age.
   */
  recoverStaleDeleting?: boolean;
  /**
   * When true, inspects and reports planned changes without writing to MongoDB.
   */
  dryRun?: boolean;
}

export interface BackfillOptions {
  dryRun?: boolean;
}

export class CategoryGuardRepository {
  async get(categoryId: string): Promise<CategoryGuard | null> {
    assertGuardId(categoryId);
    return getCollection().findOne({ _id: categoryId } as Filter<CategoryGuard>);
  }

  /**
   * Idempotently ensures an active guard exists for a newly created category.
   * Fails closed if an existing guard is deleting, deleted, or invalid.
   */
  async ensureActiveGuard(categoryId: string): Promise<CategoryGuard> {
    assertGuardId(categoryId);

    const result = await getCollection().findOneAndUpdate(
      { _id: categoryId } as Filter<CategoryGuard>,
      {
        $setOnInsert: {
          refCount: 0,
          state: "active",
          updatedAt: new Date(),
        },
      },
      { upsert: true, returnDocument: "after" }
    );

    const guard = assertValidGuard(result);
    if (guard.state !== "active") {
      throw stateConflictError(guard);
    }

    return guard;
  }

  /**
   * Atomically increments the guard reference count only while the category
   * guard is active. Missing or invalid guards fail closed.
   */
  async acquire(categoryId: string): Promise<CategoryGuard> {
    assertGuardId(categoryId);

    const result = await getCollection().findOneAndUpdate(
      {
        _id: categoryId,
        state: "active",
        refCount: { $gte: 0 },
      } as Filter<CategoryGuard>,
      {
        $inc: { refCount: 1 },
        $set: { updatedAt: new Date() },
      },
      { returnDocument: "after" }
    );

    if (!result) {
      const guard = await this.get(categoryId);
      if (!guard || guard.state === "active") {
        // Guard was missing or became invalid between the two reads.
        assertValidGuard(guard);
        throw new CategoryGuardError({
          code: "GUARD_INVALID",
          statusCode: 503,
          message: UNAVAILABLE_MESSAGE,
        });
      }
      throw stateConflictError(guard);
    }

    return assertValidGuard(result);
  }

  /**
   * Releases one reference. Never allows the count to drop below zero; a
   * missing or invalid guard fails closed so drift is surfaced and repaired by
   * reconciliation rather than silently ignored.
   */
  async release(categoryId: string): Promise<CategoryGuard> {
    assertGuardId(categoryId);

    const result = await getCollection().findOneAndUpdate(
      {
        _id: categoryId,
        state: { $in: ["active", "deleting"] },
        refCount: { $gt: 0 },
      } as Filter<CategoryGuard>,
      {
        $inc: { refCount: -1 },
        $set: { updatedAt: new Date() },
      },
      { returnDocument: "after" }
    );

    if (!result) {
      const guard = await this.get(categoryId);
      if (guard?.state === "deleted") {
        throw new CategoryGuardError({
          code: "GUARD_DELETED",
          statusCode: 409,
          message: "Category reference state is unavailable; retry later",
        });
      }
      assertValidGuard(guard);
      throw new CategoryGuardError({
        code: "GUARD_INVALID",
        statusCode: 503,
        message: UNAVAILABLE_MESSAGE,
      });
    }

    return assertValidGuard(result);
  }

  /**
   * Atomic transition that fences out new product assignments before a hard
   * category delete. Only succeeds when the guard is active with zero refs.
   */
  async beginDelete(categoryId: string): Promise<CategoryGuard> {
    assertGuardId(categoryId);

    const result = await getCollection().findOneAndUpdate(
      {
        _id: categoryId,
        state: "active",
        refCount: 0,
      } as Filter<CategoryGuard>,
      {
        $set: { state: "deleting", updatedAt: new Date() },
      },
      { returnDocument: "after" }
    );

    if (!result) {
      const valid = assertValidGuard(await this.get(categoryId));
      throw valid.state === "active"
        ? stateConflictError(valid)
        : new CategoryGuardError({
            code: valid.state === "deleted" ? "GUARD_DELETED" : "GUARD_DELETING",
            statusCode: valid.state === "deleted" ? 404 : 409,
            message:
              valid.state === "deleted"
                ? "Category not found"
                : "Category deletion is already in progress",
          });
    }

    return assertValidGuard(result);
  }

  /** Restores the active state after a failed hard-delete attempt. */
  async abortDelete(categoryId: string): Promise<CategoryGuard> {
    assertGuardId(categoryId);

    const result = await getCollection().findOneAndUpdate(
      {
        _id: categoryId,
        state: "deleting",
        refCount: 0,
      } as Filter<CategoryGuard>,
      {
        $set: { state: "active", updatedAt: new Date() },
      },
      { returnDocument: "after" }
    );

    if (!result) {
      throw new CategoryGuardError({
        code: "GUARD_INVALID",
        statusCode: 503,
        message: UNAVAILABLE_MESSAGE,
      });
    }

    return assertValidGuard(result);
  }

  /** Marks the guard as a deleted tombstone after category removal succeeds. */
  async completeDelete(categoryId: string): Promise<CategoryGuard> {
    assertGuardId(categoryId);

    const result = await getCollection().findOneAndUpdate(
      {
        _id: categoryId,
        state: "deleting",
        refCount: 0,
      } as Filter<CategoryGuard>,
      {
        $set: { state: "deleted", updatedAt: new Date() },
      },
      { returnDocument: "after" }
    );

    if (!result) {
      throw new CategoryGuardError({
        code: "GUARD_INVALID",
        statusCode: 503,
        message: UNAVAILABLE_MESSAGE,
      });
    }

    return assertValidGuard(result);
  }

  /**
   * Read-only with respect to `categories` and `products`. Repairs guard
   * documents only: corrects drifted reference counts, restores stale
   * `deleting` guards for categories that still exist, and tombstones guards
   * for categories that are gone. Uses CAS updates so concurrent product
   * operations cannot have their increments clobbered.
   */
  async reconcile(
    options: ReconcileOptions = {}
  ): Promise<ReconciliationReport> {
    const db = getDatabase();
    const now = new Date();

    const [productsByCategory, categoryDocs, guards] = await Promise.all([
      db
        .collection("products")
        .aggregate<{ _id: string; count: number }>([
          { $group: { _id: "$categoryId", count: { $sum: 1 } } },
        ])
        .toArray(),
      db
        .collection<{ _id: string }>("categories")
        .find({}, { projection: { _id: 1 } })
        .toArray(),
      getCollection().find({}).toArray(),
    ]);

    const actualCounts = new Map<string, number>();
    let productGroups = 0;

    for (const group of productsByCategory) {
      if (typeof group._id !== "string" || !isValidObjectId(group._id)) {
        continue;
      }
      productGroups += 1;
      actualCounts.set(group._id, group.count);
    }

    const existingCategoryIds = new Set<string>(
      categoryDocs
        .map((category) => category._id)
        .filter((id): id is string => typeof id === "string")
    );

    const report: ReconciliationReport = {
      dryRun: Boolean(options.dryRun),
      categoriesChecked: existingCategoryIds.size,
      productGroups,
      guardsCreated: 0,
      countsCorrected: 0,
      deletedMarked: 0,
      staleDeletingRecovered: 0,
      staleDeletingRemaining: 0,
    };

    const guardsById = new Map<string, CategoryGuard>();
    for (const guard of guards) {
      guardsById.set(guard._id, guard);
    }

    for (const categoryId of existingCategoryIds) {
      const expected = actualCounts.get(categoryId) ?? 0;
      const guard = guardsById.get(categoryId);

      if (!guard) {
        if (options.createMissing) {
          if (!options.dryRun) {
            const inserted: CategoryGuard = {
              _id: categoryId,
              refCount: expected,
              state: "active",
              updatedAt: now,
            };
            try {
              await getCollection().insertOne(inserted);
              report.guardsCreated += 1;
            } catch (error) {
              if (!isDuplicateKeyError(error)) {
                throw error;
              }
            }
          } else {
            report.guardsCreated += 1;
          }
        }
        continue;
      }

      if (!isValidGuardRecord(guard)) {
        report.staleDeletingRemaining += 1;
        continue;
      }

      if (guard.state === "deleted") {
        // Active category with a deleted tombstone fails closed; require manual
        // investigation rather than silently reactivating the guard.
        report.staleDeletingRemaining += 1;
        continue;
      }

      if (guard.state === "deleting") {
        const verifiedCount = await db
          .collection("products")
          .countDocuments({ categoryId });

        if (verifiedCount > 0) {
          // Do not release the fence while products still reference the category.
          if (guard.refCount !== verifiedCount) {
            if (!options.dryRun) {
              const updated = await getCollection().updateOne(
                {
                  _id: categoryId,
                  state: "deleting",
                  refCount: { $ne: verifiedCount },
                } as Filter<CategoryGuard>,
                { $set: { refCount: verifiedCount, updatedAt: now } }
              );
              if (updated.modifiedCount > 0) {
                report.countsCorrected += 1;
              }
            } else {
              report.countsCorrected += 1;
            }
          }
          report.staleDeletingRemaining += 1;
          continue;
        }

        if (guard.refCount !== 0) {
          if (!options.dryRun) {
            const resetCount = await getCollection().updateOne(
              {
                _id: categoryId,
                state: "deleting",
                refCount: { $ne: 0 },
              } as Filter<CategoryGuard>,
              { $set: { refCount: 0, updatedAt: now } }
            );
            if (resetCount.modifiedCount > 0) {
              report.countsCorrected += 1;
            }
          } else {
            report.countsCorrected += 1;
          }
        }

        if (!options.recoverStaleDeleting) {
          // Never unlock a deleting guard automatically; an in-flight delete
          // may still be running. Operators must pass recoverStaleDeleting.
          report.staleDeletingRemaining += 1;
          continue;
        }

        if (!options.dryRun) {
          const restored = await getCollection().updateOne(
            {
              _id: categoryId,
              state: "deleting",
              refCount: 0,
            } as Filter<CategoryGuard>,
            { $set: { state: "active", updatedAt: now } }
          );
          if (restored.modifiedCount > 0) {
            report.staleDeletingRecovered += 1;
          } else {
            report.staleDeletingRemaining += 1;
          }
        } else {
          report.staleDeletingRecovered += 1;
        }
        continue;
      }

      // Active guard: re-verify actual product references and correct count
      // drift with CAS on the observed refCount so concurrent acquire/release
      // operations are never clobbered.
      if (guard.refCount !== expected) {
        if (options.dryRun) {
          report.countsCorrected += 1;
          continue;
        }
        let repaired = false;
        for (let attempt = 0; attempt < 3 && !repaired; attempt += 1) {
          const [current, verifiedCount] = await Promise.all([
            this.get(categoryId),
            db.collection("products").countDocuments({ categoryId }),
          ]);
          if (
            !current ||
            current.state !== "active" ||
            !Number.isInteger(current.refCount) ||
            current.refCount < 0
          ) {
            break;
          }
          if (current.refCount === verifiedCount) {
            repaired = true;
            break;
          }
          const delta = verifiedCount - current.refCount;
          const result = await getCollection().updateOne(
            {
              _id: categoryId,
              state: "active",
              refCount: current.refCount,
            } as Filter<CategoryGuard>,
            {
              $inc: { refCount: delta },
              $set: { updatedAt: new Date() },
            }
          );
          if (result.modifiedCount > 0) {
            repaired = true;
          }
        }
        if (repaired) {
          report.countsCorrected += 1;
        } else {
          report.staleDeletingRemaining += 1;
        }
      }
    }

    for (const [categoryId, guard] of guardsById) {
      if (existingCategoryIds.has(categoryId)) {
        continue;
      }

      const expected = actualCounts.get(categoryId) ?? 0;
      if (guard.state === "deleted" && guard.refCount === 0) {
        continue;
      }

      if (expected > 0) {
        // Products still reference this category: keep the guard fenced off.
        report.staleDeletingRemaining += 1;
        continue;
      }

      if (!options.dryRun) {
        const result = await getCollection().updateOne(
          { _id: categoryId } as Filter<CategoryGuard>,
          { $set: { state: "deleted", refCount: 0, updatedAt: now } }
        );
        if (result.modifiedCount > 0) {
          report.deletedMarked += 1;
        }
      } else {
        report.deletedMarked += 1;
      }
    }

    return report;
  }

  /**
   * Operator-run backfill and crash-recovery for categories missing guards.
   * Creates only missing guards, never overwrites existing valid guards,
   * never modifies products or categories, and reports inconsistent records.
   */
  async backfillGuards(
    options: BackfillOptions = {}
  ): Promise<BackfillReport> {
    const dryRun = Boolean(options.dryRun);
    const db = getDatabase();
    const now = new Date();

    const [productsByCategory, categoryDocs, guards] = await Promise.all([
      db
        .collection("products")
        .aggregate<{ _id: string; count: number }>([
          { $group: { _id: "$categoryId", count: { $sum: 1 } } },
        ])
        .toArray(),
      db
        .collection<{ _id: string }>("categories")
        .find({}, { projection: { _id: 1 } })
        .toArray(),
      getCollection().find({}).toArray(),
    ]);

    const actualCounts = new Map<string, number>();
    for (const group of productsByCategory) {
      if (typeof group._id !== "string" || !isValidObjectId(group._id)) {
        continue;
      }
      actualCounts.set(group._id, group.count);
    }

    const existingCategoryIds = categoryDocs
      .map((category) => category._id)
      .filter((id): id is string => typeof id === "string" && isValidObjectId(id));

    const guardsById = new Map<string, CategoryGuard>();
    for (const guard of guards) {
      guardsById.set(guard._id, guard);
    }

    const report: BackfillReport = {
      dryRun,
      categoriesChecked: existingCategoryIds.length,
      existingGuards: guards.length,
      missingGuardsFound: 0,
      guardsCreated: 0,
      duplicateKeySkipped: 0,
      missingCategoryIds: [],
      inconsistentGuardIds: [],
    };

    for (const guard of guards) {
      if (!isValidGuardRecord(guard)) {
        report.inconsistentGuardIds.push(guard._id);
      }
    }

    for (const categoryId of existingCategoryIds) {
      const existingGuard = guardsById.get(categoryId);

      if (existingGuard) {
        if (
          existingGuard.state === "deleted" &&
          !report.inconsistentGuardIds.includes(categoryId)
        ) {
          report.inconsistentGuardIds.push(categoryId);
        }
        continue;
      }

      report.missingGuardsFound += 1;
      report.missingCategoryIds.push(categoryId);

      if (dryRun) {
        continue;
      }

      const expected = actualCounts.get(categoryId) ?? 0;
      const inserted: CategoryGuard = {
        _id: categoryId,
        refCount: expected,
        state: "active",
        updatedAt: now,
      };

      try {
        await getCollection().insertOne(inserted);
        report.guardsCreated += 1;
      } catch (error) {
        if (isDuplicateKeyError(error)) {
          report.duplicateKeySkipped += 1;
        } else {
          throw error;
        }
      }
    }

    return report;
  }
}

export const categoryGuardRepository = new CategoryGuardRepository();
