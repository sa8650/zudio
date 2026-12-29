import { Hono } from "hono";
import { z } from "zod";
import { SHOP_GROUPS, SITE_GROUPS, mergeDeep, type ShopGroup, type SiteGroup, type ShopSettings } from "../../../shared/settings";
import type { AppEnv, Ctx } from "../../env";
import { inspectConfig } from "../../env";
import { AppError, badRequest, notFound } from "../../lib/errors";
import { readBody } from "../../lib/validate";
import { checkEmail, sendEmail, templates } from "../../lib/email";
import { pendingMigrations } from "../../lib/migrations";
import { requirePermission, requireUser } from "../../lib/session";
import { getSettings, saveGroup } from "../../lib/settings";
import { SHOP_SCHEMAS, SITE_SCHEMAS } from "../../lib/settings-schema";

export const consoleSettings = new Hono<AppEnv>();

const loose = (schemas: object) => schemas as Record<string, z.ZodObject>;

/** Site Settings: the website itself. Only settings.site may write here. */
consoleSettings.get("/settings/site", async (c) => {
  requirePermission(c, "settings.site");
  const { site } = await getSettings(c.var.db, true);
  return c.json({ site, groups: SITE_GROUPS });
});

consoleSettings.put("/settings/site/:group", async (c) => {
  requirePermission(c, "settings.site");
  const actor = requireUser(c);
  const group = c.req.param("group") as SiteGroup;
  if (!(SITE_GROUPS as readonly string[]).includes(group)) throw notFound("Settings group");
  const patch = await readPatch(c, loose(SITE_SCHEMAS)[group]!);
  await saveGroup(c.var.db, "site_settings", group, patch, actor.id);
  return c.json({ ok: true });
});

/** Shop Settings: the business, money, payments, delivery and policies. Only settings.shop may write here. */
consoleSettings.get("/settings/shop", async (c) => {
  requirePermission(c, "settings.shop");
  const { shop } = await getSettings(c.var.db, true);
  return c.json({ shop, groups: SHOP_GROUPS });
});

consoleSettings.put("/settings/shop/:group", async (c) => {
  requirePermission(c, "settings.shop");
  const actor = requireUser(c);
  const group = c.req.param("group") as ShopGroup;
  if (!(SHOP_GROUPS as readonly string[]).includes(group)) throw notFound("Settings group");
  const patch = await readPatch(c, loose(SHOP_SCHEMAS)[group]!);
  const { shop } = await getSettings(c.var.db, true);
  const merged = mergeDeep(shop, { [group]: { ...(shop[group] as object), ...patch } }) as ShopSettings;
  const problem = shopProblem(merged, group);
  if (problem) throw new AppError(422, "VALIDATION", problem, { fields: {} });
  await saveGroup(c.var.db, "shop_settings", group, patch, actor.id);
  return c.json({ ok: true });
});

async function readPatch(c: Ctx, schema: z.ZodObject): Promise<Record<string, unknown>> {
  return readBody(c, schema.partial().strict()) as Promise<Record<string, unknown>>;
}

/** Rules that span fields. Checkout depends on all of them, so a broken combination must not be saved. */
function shopProblem(s: ShopSettings, group: ShopGroup): string | null {
  if (group === "payments") {
    const p = s.payments;
    if (!p.cod.enabled && !p.bkash.enabled && !p.nagad.enabled && !p.rocket.enabled && !p.bank.enabled) return "Turn on at least one payment method.";
    for (const m of ["bkash", "nagad", "rocket"] as const) if (p[m].enabled && !p[m].number) return `Enter the number for ${m === "bkash" ? "bKash" : m === "nagad" ? "Nagad" : "Rocket"} before turning it on.`;
    if (p.bank.enabled && (!p.bank.accountNumber || !p.bank.bankName)) return "Enter the bank name and account number before turning bank transfer on.";
    if (p.codAdvanceMode === "custom" && p.codAdvanceCustom <= 0) return "Enter the advance amount for cash on delivery.";
  }
  if (group === "delivery") {
    const zones = s.delivery.zones;
    if (!zones.some((z) => z.districts.includes("*"))) return "One delivery zone must cover all other districts (use * as its district).";
    if (new Set(zones.map((z) => z.id)).size !== zones.length) return "Each delivery zone needs its own identifier.";
    if (new Set(s.delivery.couriers.map((k) => k.id)).size !== s.delivery.couriers.length) return "Each courier needs its own identifier.";
    if (s.delivery.pickupEnabled && !s.delivery.pickupAddress) return "Enter the pickup address before offering pickup.";
  }
  return null;
}

consoleSettings.post("/email/check", async (c) => {
  requirePermission(c, "settings.site");
  return c.json(await checkEmail(c));
});

consoleSettings.post("/email/test", async (c) => {
  requirePermission(c, "settings.site");
  const body = await readBody(c, z.object({ to: z.email("Enter a valid email address.") }));
  const { site } = await getSettings(c.var.db, true);
  if (!site.email.senderEmail) throw badRequest("Set the sender address in Site Settings first.", "NO_SENDER");
  const problem = await sendEmail(c, body.to, "Test", "test", templates.test(site.email.senderEmail));
  if (problem) throw badRequest(problem, "EMAIL_FAILED");
  return c.json({ ok: true });
});

consoleSettings.get("/health", async (c) => {
  requirePermission(c, "system.view");
  const { db } = c.var;
  const owner = await db.one("SELECT 1 FROM admin_members WHERE role_id = 'role_owner' LIMIT 1");
  const pending = await pendingMigrations(db).catch(() => ["unknown"]);
  const dayAgo = Date.now() - 86_400_000;
  const emailFailures = await db.one<{ n: number }>("SELECT COUNT(*) n FROM email_log WHERE created_at > ? AND status <> 'sent'", dayAgo).catch(() => ({ n: -1 }));
  const orders24 = await db.one<{ n: number }>("SELECT COUNT(*) n FROM orders WHERE placed_at > ?", dayAgo);
  let storage = true;
  try { await c.env.STORAGE.head("health-probe"); } catch { storage = false; }
  return c.json({
    database: { ok: true, pendingMigrations: pending },
    storage: { ok: storage },
    config: inspectConfig(c.env, Boolean(owner)),
    email: { failedLast24h: emailFailures?.n ?? 0 },
    activity: { ordersLast24h: orders24?.n ?? 0 },
    checkedAt: Date.now(),
  });
});

