import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../../env";
import { newId } from "../../lib/crypto";
import { auditStmt } from "../../lib/audit";
import { badRequest, conflict, notFound } from "../../lib/errors";
import { assertAssets } from "../../lib/media";
import { paged, readPage } from "../../lib/db";
import { requirePermission, requireUser } from "../../lib/session";
import { notifyUser } from "../../lib/notify";
import { id, linkTarget, optionalText, readBody, text } from "../../lib/validate";

export const consoleMarketing = new Hono<AppEnv>();

const nullableTime = z.number().int().positive().nullable().optional().default(null);

// ---------------------------------------------------------------- coupons

const couponSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{2,19}$/, "Use 3 to 20 letters, digits or dashes."),
  name: text("Name", 2, 80),
  kind: z.enum(["percent", "fixed"]),
  value: z.number().int().positive().max(100000),
  minSubtotalMinor: z.number().int().min(0).max(100_000_000).default(0),
  maxDiscountMinor: z.number().int().positive().max(100_000_000).nullable().optional().default(null),
  scope: z.enum(["all", "product", "category"]),
  scopeId: z.string().max(60).nullable().optional().default(null),
  startsAt: nullableTime,
  endsAt: nullableTime,
  usageLimit: z.number().int().positive().max(1_000_000).nullable().optional().default(null),
  perCustomerLimit: z.number().int().positive().max(1000).nullable().optional().default(null),
  isActive: z.boolean().default(true),
}).superRefine((c, ctx) => {
  if (c.kind === "percent" && c.value > 100) ctx.addIssue({ code: "custom", path: ["value"], message: "A percentage cannot be above 100." });
  if (c.scope !== "all" && !c.scopeId) ctx.addIssue({ code: "custom", path: ["scopeId"], message: "Choose the product or category this code applies to." });
  if (c.startsAt && c.endsAt && c.endsAt <= c.startsAt) ctx.addIssue({ code: "custom", path: ["endsAt"], message: "The end must be after the start." });
});

async function checkScope(db: AppEnv["Variables"]["db"], scope: string, scopeId: string | null): Promise<void> {
  if (scope === "all") return;
  const table = scope === "product" ? "products" : "categories";
  if (!(await db.one(`SELECT id FROM ${table} WHERE id = ?`, scopeId ?? ""))) throw badRequest("The product or category for this code was not found.", "SCOPE");
}

consoleMarketing.get("/coupons", async (c) => {
  requirePermission(c, "marketing.manage");
  return c.json({ items: await c.var.db.all("SELECT *, (SELECT COUNT(*) FROM coupon_redemptions r WHERE r.coupon_id = coupons.id) redemptions FROM coupons ORDER BY created_at DESC LIMIT 200") });
});

consoleMarketing.post("/coupons", async (c) => {
  requirePermission(c, "marketing.manage");
  const actor = requireUser(c);
  const body = await readBody(c, couponSchema);
  await checkScope(c.var.db, body.scope, body.scopeId);
  const cid = newId("cpn");
  const now = Date.now();
  await c.var.db.batch([
    c.var.db.stmt("INSERT INTO coupons (id, code, name, kind, value, min_subtotal_minor, max_discount_minor, scope, scope_id, starts_at, ends_at, usage_limit, per_customer_limit, used_count, is_active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?)",
      cid, body.code, body.name, body.kind, body.value, body.minSubtotalMinor, body.maxDiscountMinor, body.scope, body.scope === "all" ? "" : body.scopeId, body.startsAt, body.endsAt, body.usageLimit, body.perCustomerLimit, body.isActive ? 1 : 0, now, now),
    auditStmt(c.var.db, actor.id, "coupon.created", "coupon", cid, body.code),
  ]).catch((err: unknown) => { if (err instanceof Error && /UNIQUE/.test(err.message)) throw conflict("A code with this name already exists.", "CODE_TAKEN"); throw err; });
  return c.json({ id: cid }, 201);
});

consoleMarketing.put("/coupons/:id", async (c) => {
  requirePermission(c, "marketing.manage");
  const actor = requireUser(c);
  const body = await readBody(c, couponSchema);
  await checkScope(c.var.db, body.scope, body.scopeId);
  const res = await c.var.db.batch([
    c.var.db.stmt("UPDATE coupons SET code=?, name=?, kind=?, value=?, min_subtotal_minor=?, max_discount_minor=?, scope=?, scope_id=?, starts_at=?, ends_at=?, usage_limit=?, per_customer_limit=?, is_active=?, updated_at=? WHERE id=?",
      body.code, body.name, body.kind, body.value, body.minSubtotalMinor, body.maxDiscountMinor, body.scope, body.scope === "all" ? "" : body.scopeId, body.startsAt, body.endsAt, body.usageLimit, body.perCustomerLimit, body.isActive ? 1 : 0, Date.now(), c.req.param("id")),
    auditStmt(c.var.db, actor.id, "coupon.updated", "coupon", c.req.param("id"), body.code),
  ]);
  if (!res[0]!.meta.changes) throw notFound("Coupon");
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- promotions

const promotionSchema = z.object({
  name: text("Name", 2, 100),
  description: optionalText(300),
  percentOff: z.number().int().min(1).max(90),
  startsAt: z.number().int().positive(),
  endsAt: z.number().int().positive(),
  isActive: z.boolean().default(true),
  productIds: z.array(id).max(500).default([]),
}).refine((p) => p.endsAt > p.startsAt, { path: ["endsAt"], message: "The end must be after the start." });

consoleMarketing.get("/promotions", async (c) => {
  requirePermission(c, "marketing.manage");
  const rows = await c.var.db.all<Record<string, unknown>>("SELECT * FROM promotions ORDER BY starts_at DESC LIMIT 200");
  const links = await c.var.db.all<{ promotion_id: string; product_id: string }>("SELECT promotion_id, product_id FROM promotion_products");
  return c.json({ items: rows.map((r) => ({ ...r, productIds: links.filter((l) => l.promotion_id === r.id).map((l) => l.product_id) })) });
});

async function savePromotion(c: { var: AppEnv["Variables"] }, pid: string, body: z.infer<typeof promotionSchema>, create: boolean, actor: string): Promise<void> {
  const db = c.var.db;
  const products = body.productIds.length ? await db.all<{ id: string }>(`SELECT id FROM products WHERE id IN (${body.productIds.map(() => "?").join(",")})`, ...body.productIds) : [];
  if (products.length !== new Set(body.productIds).size) throw badRequest("One of the products was not found.", "PRODUCT");
  const now = Date.now();
  const stmts = [
    create
      ? db.stmt("INSERT INTO promotions (id, name, description, percent_off, starts_at, ends_at, is_active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)", pid, body.name, body.description, body.percentOff, body.startsAt, body.endsAt, body.isActive ? 1 : 0, now, now)
      : db.stmt("UPDATE promotions SET name=?, description=?, percent_off=?, starts_at=?, ends_at=?, is_active=?, updated_at=? WHERE id=?", body.name, body.description, body.percentOff, body.startsAt, body.endsAt, body.isActive ? 1 : 0, now, pid),
    db.stmt("DELETE FROM promotion_products WHERE promotion_id = ?", pid),
    ...body.productIds.map((p) => db.stmt("INSERT INTO promotion_products (promotion_id, product_id) VALUES (?,?)", pid, p)),
    auditStmt(db, actor, create ? "promotion.created" : "promotion.updated", "promotion", pid, body.name),
  ];
  await db.batch(stmts);
}

consoleMarketing.post("/promotions", async (c) => {
  requirePermission(c, "marketing.manage");
  const body = await readBody(c, promotionSchema);
  const pid = newId("promo");
  await savePromotion(c, pid, body, true, requireUser(c).id);
  return c.json({ id: pid }, 201);
});

consoleMarketing.put("/promotions/:id", async (c) => {
  requirePermission(c, "marketing.manage");
  const body = await readBody(c, promotionSchema);
  const pid = c.req.param("id");
  if (!(await c.var.db.one("SELECT id FROM promotions WHERE id = ?", pid))) throw notFound("Promotion");
  await savePromotion(c, pid, body, false, requireUser(c).id);
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- homepage banners

const bannerSchema = z.object({
  title: text("Title", 2, 120),
  subtitle: optionalText(200),
  ctaLabel: optionalText(40),
  linkUrl: linkTarget,
  imageAssetId: z.string().max(60).nullable().optional().default(null),
  placement: z.enum(["hero", "promo", "category"]).default("hero"),
  position: z.number().int().min(0).max(99).default(0),
  isActive: z.boolean().default(true),
  startsAt: nullableTime,
  endsAt: nullableTime,
});

consoleMarketing.get("/banners", async (c) => {
  requirePermission(c, "content.manage");
  return c.json({ items: await c.var.db.all("SELECT b.*, m.object_key FROM homepage_banners b LEFT JOIN media_assets m ON m.id = b.image_asset_id ORDER BY b.placement, b.position") });
});

consoleMarketing.post("/banners", async (c) => {
  requirePermission(c, "content.manage");
  const body = await readBody(c, bannerSchema);
  await assertAssets(c, [body.imageAssetId], ["banner"]);
  const bid = newId("ban");
  const now = Date.now();
  await c.var.db.run("INSERT INTO homepage_banners (id, title, subtitle, cta_label, link_url, image_asset_id, placement, position, is_active, starts_at, ends_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
    bid, body.title, body.subtitle, body.ctaLabel, body.linkUrl, body.imageAssetId, body.placement, body.position, body.isActive ? 1 : 0, body.startsAt, body.endsAt, now, now);
  return c.json({ id: bid }, 201);
});

consoleMarketing.put("/banners/:id", async (c) => {
  requirePermission(c, "content.manage");
  const body = await readBody(c, bannerSchema);
  await assertAssets(c, [body.imageAssetId], ["banner"]);
  const changes = await c.var.db.run("UPDATE homepage_banners SET title=?, subtitle=?, cta_label=?, link_url=?, image_asset_id=?, placement=?, position=?, is_active=?, starts_at=?, ends_at=?, updated_at=? WHERE id=?",
    body.title, body.subtitle, body.ctaLabel, body.linkUrl, body.imageAssetId, body.placement, body.position, body.isActive ? 1 : 0, body.startsAt, body.endsAt, Date.now(), c.req.param("id"));
  if (!changes) throw notFound("Banner");
  return c.json({ ok: true });
});

consoleMarketing.delete("/banners/:id", async (c) => {
  requirePermission(c, "content.manage");
  await c.var.db.run("DELETE FROM homepage_banners WHERE id = ?", c.req.param("id"));
  return c.json({ ok: true });
});

consoleMarketing.get("/homepage-sections", async (c) => {
  requirePermission(c, "content.manage");
  return c.json({ items: await c.var.db.all("SELECT key, label, is_enabled, position FROM homepage_sections ORDER BY position") });
});

consoleMarketing.put("/homepage-sections/:key", async (c) => {
  requirePermission(c, "content.manage");
  const body = await readBody(c, z.object({ isEnabled: z.boolean(), position: z.number().int().min(0).max(99) }));
  const changes = await c.var.db.run("UPDATE homepage_sections SET is_enabled = ?, position = ?, updated_at = ? WHERE key = ?", body.isEnabled ? 1 : 0, body.position, Date.now(), c.req.param("key"));
  if (!changes) throw notFound("Section");
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- pages, FAQs, notices

consoleMarketing.get("/pages", async (c) => {
  requirePermission(c, "content.manage");
  return c.json({ items: await c.var.db.all("SELECT slug, title, body, seo_description, is_published, updated_at FROM content_pages ORDER BY slug") });
});

consoleMarketing.put("/pages/:slug", async (c) => {
  requirePermission(c, "content.manage");
  const slug = c.req.param("slug");
  if (!/^[a-z0-9-]{2,60}$/.test(slug)) throw badRequest("Invalid page address.", "SLUG");
  const body = await readBody(c, z.object({ title: text("Title", 2, 120), body: text("Body", 1, 20000), seoDescription: optionalText(160), isPublished: z.boolean() }));
  await c.var.db.run("INSERT INTO content_pages (slug, title, body, seo_description, is_published, updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT (slug) DO UPDATE SET title=excluded.title, body=excluded.body, seo_description=excluded.seo_description, is_published=excluded.is_published, updated_at=excluded.updated_at",
    slug, body.title, body.body, body.seoDescription, body.isPublished ? 1 : 0, Date.now());
  return c.json({ ok: true });
});

const faqSchema = z.object({ question: text("Question", 5, 200), answer: text("Answer", 5, 2000), position: z.number().int().min(0).max(999).default(0), isPublished: z.boolean().default(true) });
consoleMarketing.get("/faqs", async (c) => c.json({ items: await c.var.db.all("SELECT * FROM faqs ORDER BY position, created_at") }));
consoleMarketing.post("/faqs", async (c) => {
  requirePermission(c, "content.manage");
  const body = await readBody(c, faqSchema);
  const fid = newId("faq");
  const now = Date.now();
  await c.var.db.run("INSERT INTO faqs (id, question, answer, position, is_published, created_at, updated_at) VALUES (?,?,?,?,?,?,?)", fid, body.question, body.answer, body.position, body.isPublished ? 1 : 0, now, now);
  return c.json({ id: fid }, 201);
});
consoleMarketing.put("/faqs/:id", async (c) => {
  requirePermission(c, "content.manage");
  const body = await readBody(c, faqSchema);
  const changes = await c.var.db.run("UPDATE faqs SET question=?, answer=?, position=?, is_published=?, updated_at=? WHERE id=?", body.question, body.answer, body.position, body.isPublished ? 1 : 0, Date.now(), c.req.param("id"));
  if (!changes) throw notFound("FAQ");
  return c.json({ ok: true });
});
consoleMarketing.delete("/faqs/:id", async (c) => {
  requirePermission(c, "content.manage");
  await c.var.db.run("DELETE FROM faqs WHERE id = ?", c.req.param("id"));
  return c.json({ ok: true });
});

const noticeSchema = z.object({ message: text("Message", 3, 200), linkUrl: linkTarget, tone: z.enum(["info", "success", "warning"]).default("info"), startsAt: nullableTime, endsAt: nullableTime, isActive: z.boolean().default(true) });
consoleMarketing.get("/notices", async (c) => c.json({ items: await c.var.db.all("SELECT * FROM notices ORDER BY created_at DESC LIMIT 50") }));
consoleMarketing.post("/notices", async (c) => {
  requirePermission(c, "content.manage");
  const body = await readBody(c, noticeSchema);
  const nid = newId("ntc");
  const now = Date.now();
  await c.var.db.run("INSERT INTO notices (id, message, link_url, tone, starts_at, ends_at, is_active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)", nid, body.message, body.linkUrl, body.tone, body.startsAt, body.endsAt, body.isActive ? 1 : 0, now, now);
  return c.json({ id: nid }, 201);
});
consoleMarketing.delete("/notices/:id", async (c) => {
  requirePermission(c, "content.manage");
  await c.var.db.run("DELETE FROM notices WHERE id = ?", c.req.param("id"));
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- reviews

consoleMarketing.get("/reviews", async (c) => {
  requirePermission(c, "reviews.moderate");
  const q = c.req.query();
  const pg = readPage(q, 25, 100);
  const status = ["pending", "approved", "rejected"].includes(q.status ?? "") ? q.status : "pending";
  const total = await c.var.db.one<{ n: number }>("SELECT COUNT(*) n FROM reviews WHERE status = ?", status);
  const rows = await c.var.db.all<{ id: string; rating: number; title: string; body: string; status: string; moderation_note: string; created_at: number; product_name: string; product_slug: string; customer: string; order_no: string; photos: string }>(
    `SELECT r.id, r.rating, r.title, r.body, r.status, r.moderation_note, r.created_at, p.name product_name, p.slug product_slug, u.full_name customer, o.order_no,
            COALESCE((SELECT json_group_array(m.object_key) FROM review_images ri JOIN media_assets m ON m.id = ri.asset_id WHERE ri.review_id = r.id), '[]') photos
     FROM reviews r JOIN products p ON p.id = r.product_id JOIN users u ON u.id = r.user_id JOIN orders o ON o.id = r.order_id
     WHERE r.status = ? ORDER BY r.created_at DESC LIMIT ? OFFSET ?`, status, pg.pageSize, pg.offset);
  return c.json(paged(rows.map((r) => ({ ...r, photos: (JSON.parse(r.photos) as string[]).map((k) => `/media/${k}`) })), total?.n ?? 0, pg));
});

consoleMarketing.patch("/reviews/:id", async (c) => {
  requirePermission(c, "reviews.moderate");
  const actor = requireUser(c);
  const body = await readBody(c, z.object({ status: z.enum(["approved", "rejected", "pending"]), moderationNote: optionalText(300) }));
  const rid = c.req.param("id");
  const res = await c.var.db.batch([
    c.var.db.stmt("UPDATE reviews SET status = ?, moderation_note = ?, updated_at = ? WHERE id = ?", body.status, body.moderationNote, Date.now(), rid),
    auditStmt(c.var.db, actor.id, `review.${body.status}`, "review", rid, body.moderationNote || body.status),
  ]);
  if (!res[0]!.meta.changes) throw notFound("Review");
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- support

consoleMarketing.get("/support", async (c) => {
  requirePermission(c, "support.manage");
  const status = c.req.query("status");
  const rows = await c.var.db.all(`SELECT id, number, name, email, subject, status, source, created_at, updated_at FROM support_tickets ${status ? "WHERE status = ?" : ""} ORDER BY updated_at DESC LIMIT 200`, ...(status ? [status] : []));
  return c.json({ items: rows });
});

consoleMarketing.get("/support/:id", async (c) => {
  requirePermission(c, "support.manage");
  const ticket = await c.var.db.one("SELECT * FROM support_tickets WHERE id = ?", c.req.param("id"));
  if (!ticket) throw notFound("Ticket");
  return c.json({ ticket, messages: await c.var.db.all("SELECT author, body, created_at FROM support_messages WHERE ticket_id = ? ORDER BY created_at", c.req.param("id")) });
});

consoleMarketing.post("/support/:id/reply", async (c) => {
  requirePermission(c, "support.manage");
  const actor = requireUser(c);
  const body = await readBody(c, z.object({ message: text("Reply", 2, 2000), status: z.enum(["open", "awaiting_customer", "closed"]) }));
  const ticket = await c.var.db.one<{ id: string; user_id: string | null; number: string }>("SELECT id, user_id, number FROM support_tickets WHERE id = ?", c.req.param("id"));
  if (!ticket) throw notFound("Ticket");
  const now = Date.now();
  await c.var.db.batch([
    c.var.db.stmt("INSERT INTO support_messages (id, ticket_id, author, author_id, body, created_at) VALUES (?,?,'staff',?,?,?)", newId("msg"), ticket.id, actor.id, body.message, now),
    c.var.db.stmt("UPDATE support_tickets SET status = ?, updated_at = ? WHERE id = ?", body.status, now, ticket.id),
  ]);
  if (ticket.user_id) await notifyUser(c.var.db, ticket.user_id, "support", `Reply to ${ticket.number}`, body.message.slice(0, 120), "/account");
  return c.json({ ok: true }, 201);
});

