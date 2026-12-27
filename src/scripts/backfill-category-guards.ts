import {
  connectDatabase,
  disconnectDatabase,
} from "../config/database.js";
import { categoryGuardRepository } from "../modules/categories/category-guard.repository.js";

const parseMode = (args: string[]): "dry-run" | "apply" | null => {
  const hasDryRun = args.includes("--dry-run");
  const hasApply = args.includes("--apply");

  if (hasDryRun === hasApply) {
    return null;
  }

  return hasDryRun ? "dry-run" : "apply";
};

const runBackfill = async (): Promise<void> => {
  const mode = parseMode(process.argv.slice(2));

  if (!mode) {
    console.error(
      "Usage: npx tsx src/scripts/backfill-category-guards.ts (--dry-run | --apply)"
    );
    process.exitCode = 1;
    return;
  }

  const dryRun = mode === "dry-run";

  try {
    await connectDatabase();
    const report = await categoryGuardRepository.backfillGuards({ dryRun });

    console.log("\nCategory Guard Backfill Summary:");
    console.log(JSON.stringify(report, null, 2));

    if (report.inconsistentGuardIds.length > 0) {
      console.error(
        `Detected ${report.inconsistentGuardIds.length} inconsistent guard record(s). Manual inspection required.`
      );
      process.exitCode = 1;
    }
  } catch (error) {
    console.error("Category guard backfill failed:", error);
    process.exitCode = 1;
  } finally {
    await disconnectDatabase();
  }
};

void runBackfill();
