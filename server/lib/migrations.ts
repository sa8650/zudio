import type { Db } from "./db";

const created = (name: string) => `SELECT 1 FROM sqlite_master WHERE name = '${name}'`;

/**
 * Finds what the last statement of each migration leaves behind, so a file that stopped halfway
 * counts as not applied. A new migration needs a line here; a test compares the list with the files.
 */
export const APPLIED: Record<string, string> = {
  "0001_foundation.sql": created("idx_notifications_user"),
  "0002_catalog.sql": created("review_images"),
  "0003_commerce.sql": created("idx_support_messages_ticket"),
  "0004_reference_data.sql": "SELECT 1 FROM counters WHERE name = 'ticket'",
};

/** Migration files that the connected database still needs, in the order they must run. */
export async function pendingMigrations(db: Db): Promise<string[]> {
  const pending: string[] = [];
  for (const [file, sql] of Object.entries(APPLIED)) {
    if (!(await db.one(sql).catch(() => null))) pending.push(file);
  }
  return pending;
}
