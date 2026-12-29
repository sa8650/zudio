import { DEFAULT_SHOP, DEFAULT_SITE, mergeDeep, type ShopSettings, type SiteSettings } from "../../shared/settings";
import type { Db } from "./db";

export interface AllSettings { site: SiteSettings; shop: ShopSettings }

let cache: { value: AllSettings; expires: number } | null = null;

/** Cached for a few seconds. Pass fresh to see a change saved a moment ago. */
export async function getSettings(db: Db, fresh = false): Promise<AllSettings> {
  if (!fresh && cache && cache.expires > Date.now()) return cache.value;
  const siteRows = await db.all<{ key: string; value: string }>("SELECT key, value FROM site_settings");
  const shopRows = await db.all<{ key: string; value: string }>("SELECT key, value FROM shop_settings");
  const site = mergeDeep(DEFAULT_SITE, Object.fromEntries(siteRows.map((r) => [r.key, JSON.parse(r.value) as unknown])));
  const shop = mergeDeep(DEFAULT_SHOP, Object.fromEntries(shopRows.map((r) => [r.key, JSON.parse(r.value) as unknown])));
  const value = { site, shop };
  cache = { value, expires: Date.now() + 15_000 };
  return value;
}

export function clearSettingsCache(): void {
  cache = null;
}

export type SettingsTable = "site_settings" | "shop_settings";

/** Saves one group. Only that group is merged, so the other side can never be overwritten by mistake. */
export async function saveGroup(db: Db, table: SettingsTable, group: string, patch: unknown, actorId: string): Promise<void> {
  const defaults = table === "site_settings" ? DEFAULT_SITE : DEFAULT_SHOP;
  const row = await db.one<{ value: string }>(`SELECT value FROM ${table} WHERE key = ?`, group);
  const base = (defaults as unknown as Record<string, unknown>)[group];
  const next = mergeDeep(base, { ...(row ? (JSON.parse(row.value) as object) : {}), ...(patch as object) });
  await db.run(
    `INSERT INTO ${table} (key, value, updated_by, updated_at) VALUES (?,?,?,?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    group, JSON.stringify(next), actorId, Date.now(),
  );
  clearSettingsCache();
}
