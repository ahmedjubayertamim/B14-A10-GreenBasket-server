export type CategoryGuardState = "active" | "deleting" | "deleted";

/**
 * Concurrency fence for a single category. Stored in `category_guards` with
 * `_id` equal to the category id string. All state changes are single-document
 * conditional updates so they are atomic on standalone MongoDB and replica sets.
 */
export interface CategoryGuard {
  _id: string;
  refCount: number;
  state: CategoryGuardState;
  updatedAt: Date;
}

export type CategoryGuardErrorCode =
  | "GUARD_MISSING"
  | "GUARD_INVALID"
  | "GUARD_DELETING"
  | "GUARD_DELETED"
  | "GUARD_REFERENCES"
  | "GUARD_BAD_ID";

export interface CategoryGuardErrorOptions {
  code: CategoryGuardErrorCode;
  statusCode: number;
  message: string;
}

/**
 * Fail-closed guard error. Carries `statusCode` so the existing global error
 * middleware maps it to an HTTP response without any new error plumbing.
 */
export class CategoryGuardError
  extends Error
  implements CategoryGuardErrorOptions
{
  readonly code: CategoryGuardErrorCode;
  readonly statusCode: number;

  constructor({ code, statusCode, message }: CategoryGuardErrorOptions) {
    super(message);
    this.name = "CategoryGuardError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface ReconciliationReport {
  dryRun?: boolean;
  categoriesChecked: number;
  productGroups: number;
  guardsCreated: number;
  countsCorrected: number;
  deletedMarked: number;
  staleDeletingRecovered: number;
  staleDeletingRemaining: number;
}

export interface BackfillReport {
  dryRun: boolean;
  categoriesChecked: number;
  existingGuards: number;
  missingGuardsFound: number;
  guardsCreated: number;
  duplicateKeySkipped: number;
  missingCategoryIds: string[];
  inconsistentGuardIds: string[];
}
