import { Hono } from "hono";
import { ORDER_STATUS_LABEL, type OrderStatus } from "../../shared/domain";
import { isArea } from "../../shared/locations";
import type { AppEnv, Ctx } from "../env";
import { hashPassword, newId, verifyPassword } from "../lib/crypto";
import { badRequest, conflict, notFound } from "../lib/errors";
import { assertAssets, mediaUrl } from "../lib/media";
import { limit } from "../lib/ratelimit";
import { requireUser } from "../lib/session";
import { getSettings } from "../lib/settings";
import { addressFields, id, phone, readBody, text, z as zod } from "../lib/validate";
import { productCards } from "../services/catalog";
import { customerOrder } from "./shop";
import { orderView } from "../services/views";

export const account = new Hono<AppEnv>();
account.use("*", async (c, next) => { requireUser(c); await next(); });

// ------------------------------------------------------------ overview & profile

account.get("/overview", async (c) => {
  const user = requireUser(c);
  const db = c.var.db;
  const counts = await db.one<Record<string, number>>(
    `SELECT (SELECT COUNT(*) FROM orders WHERE user_id = ?1) orders,
            (SELECT COUNT(*) FROM orders WHERE user_id = ?1 AND status NOT IN ('delivered','completed','returned','refunded','cancelled')) active,
            (SELECT COUNT(*) FROM wishlist_items WHERE user_id = ?1) wishlist,
            (SELECT COUNT(*) FROM notifications WHERE user_id = ?1 AND read_at IS NULL) unread`, user.id);
  const recent = await db.all<{ order_no: string; status: string; total_minor: number; placed_at: number; payment_status: string }>(
    "SELECT order_no, status, total_minor, placed_at, payment_status FROM orders WHERE user_id = ? ORDER BY placed_at DESC LIMIT 3", user.id);
  return c.json({ counts, recentOrders: recent.map((o) => ({ ...o, statusLabel: ORDER_STATUS_LABEL[o.status as OrderStatus] })) });
});

account.patch("/profile", async (c) => {
  const user = requireUser(c);
  const body = await readBody(c, zod.object({ fullName: text("Full name", 2, 100), phone: zod.union([zod.literal(""), phone]) }));
  await c.var.db.run("UPDATE users SET full_name = ?, phone = ?, updated_at = ? WHERE id = ?", body.fullName, body.phone || null, Date.now(), user.id);
  return c.json({ ok: true });
});

account.post("/password", async (c) => {
  const user = requireUser(c);
  const body = await readBody(c, zod.object({ currentPassword: zod.string().min(1, "Enter your current password.").max(128), newPassword: zod.string().min(10, "Use at least 10 characters.").max(128) }));
  await limit(c, "login", user.email);
  const row = await c.var.db.one<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = ?", user.id);
  if (!row || !(await verifyPassword(row.password_hash, body.currentPassword))) throw badRequest("Your current password is not correct.", "PASSWORD_WRONG");
  const now = Date.now();
  await c.var.db.batch([
    c.var.db.stmt("UPDATE users SET password_hash = ?, password_changed_at = ?, updated_at = ? WHERE id = ?", await hashPassword(c.env, body.newPassword), now, now, user.id),
    c.var.db.stmt("UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND id <> ? AND revoked_at IS NULL", now, user.id, user.sessionId),
  ]);
  return c.json({ ok: true });
});

// ------------------------------------------------------------ addresses

const addressBody = addressFields.extend({ label: text("Label", 1, 40), isDefault: zod.boolean().default(false) }).refine((a) => isArea(a.district, a.area), { path: ["area"], message: "Choose a city or upazila in this district." });

account.get("/addresses", async (c) => {
  const user = requireUser(c);
  return c.json({ addresses: await c.var.db.all("SELECT id, label, full_name, phone, address_line, district, area, postal_code, instructions, is_default FROM user_addresses WHERE user_id = ? ORDER BY is_default DESC, created_at", user.id) });
});

account.post("/addresses", async (c) => {
  const user = requireUser(c);
  const body = await readBody(c, addressBody);
  const count = await c.var.db.one<{ n: number }>("SELECT COUNT(*) n FROM user_addresses WHERE user_id = ?", user.id);
  if ((count?.n ?? 0) >= 10) throw conflict("Keep at most 10 addresses. Remove one first.", "ADDRESS_LIMIT");
  const now = Date.now();
  const addrId = newId("adr");
  const makeDefault = body.isDefault || !count?.n;
  await c.var.db.batch([
    ...(makeDefault ? [c.var.db.stmt("UPDATE user_addresses SET is_default = 0 WHERE user_id = ?", user.id)] : []),
    c.var.db.stmt("INSERT INTO user_addresses (id, user_id, label, full_name, phone, address_line, district, area, postal_code, instructions, is_default, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      addrId, user.id, body.label, body.fullName, body.phone, body.addressLine, body.district, body.area, body.postalCode, body.instructions, makeDefault ? 1 : 0, now, now),
  ]);
  return c.json({ id: addrId }, 201);
});

account.put("/addresses/:id", async (c) => {
  const user = requireUser(c);
  const body = await readBody(c, addressBody);
  const addrId = c.req.param("id");
  const owned = await c.var.db.one("SELECT id FROM user_addresses WHERE id = ? AND user_id = ?", addrId, user.id);
  if (!owned) throw notFound("Address");
  const now = Date.now();
  await c.var.db.batch([
    ...(body.isDefault ? [c.var.db.stmt("UPDATE user_addresses SET is_default = 0 WHERE user_id = ?", user.id)] : []),
    c.var.db.stmt("UPDATE user_addresses SET label=?, full_name=?, phone=?, address_line=?, district=?, area=?, postal_code=?, instructions=?, is_default=?, updated_at=? WHERE id=? AND user_id=?",
      body.label, body.fullName, body.phone, body.addressLine, body.district, body.area, body.postalCode, body.instructions, body.isDefault ? 1 : 0, now, addrId, user.id),
  ]);
  return c.json({ ok: true });
});

account.delete("/addresses/:id", async (c) => {
  const user = requireUser(c);
  const changes = await c.var.db.run("DELETE FROM user_addresses WHERE id = ? AND user_id = ?", c.req.param("id"), user.id);
  if (!changes) throw notFound("Address");
  return c.json({ ok: true });
});

// ------------------------------------------------------------ orders

account.get("/orders", async (c) => {
  const user = requireUser(c);
  const rows = await c.var.db.all<{ order_no: string; status: string; payment_status: string; total_minor: number; placed_at: number; items: number; first_name: string | null; first_image: string | null }>(
    `SELECT o.order_no, o.status, o.payment_status, o.total_minor, o.placed_at,
            (SELECT COALESCE(SUM(quantity),0) FROM order_items WHERE order_id = o.id) items,
            (SELECT product_name FROM order_items WHERE order_id = o.id ORDER BY created_at LIMIT 1) first_name,
            (SELECT image_key FROM order_items WHERE order_id = o.id ORDER BY created_at LIMIT 1) first_image
     FROM orders o WHERE o.user_id = ? ORDER BY o.placed_at DESC LIMIT 100`, user.id);
  return c.json({
    orders: rows.map((r) => ({ orderNo: r.order_no, status: r.status, statusLabel: ORDER_STATUS_LABEL[r.status as OrderStatus], paymentStatus: r.payment_status, total: r.total_minor, placedAt: r.placed_at, items: r.items, firstName: r.first_name, imageUrl: mediaUrl(r.first_image) })),
  });
});

account.get("/orders/:orderNo", async (c) => {
  const order = await customerOrder(c as Ctx, c.req.param("orderNo"));
  const { shop } = await getSettings(c.var.db);
  return c.json(await orderView(c.var.db, order, "customer", shop));
});

// ------------------------------------------------------------ reviews (verified purchases only)

/** Items from delivered orders that this customer has not reviewed yet. */
account.get("/reviewable", async (c) => {
  const user = requireUser(c);
  const rows = await c.var.db.all<{ order_item_id: string; order_no: string; product_id: string; product_name: string; product_slug: string; image_key: string | null }>(
    `SELECT oi.id order_item_id, o.order_no, oi.product_id, oi.product_name, oi.product_slug, oi.image_key
     FROM order_items oi JOIN orders o ON o.id = oi.order_id
     WHERE o.user_id = ? AND o.status IN ('delivered','completed') AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.order_item_id = oi.id)
     ORDER BY o.placed_at DESC LIMIT 50`, user.id);
  return c.json({ items: rows.map(({ image_key, ...r }) => ({ ...r, imageUrl: mediaUrl(image_key || null) })) });
});

account.get("/reviews", async (c) => {
  const user = requireUser(c);
  const rows = await c.var.db.all("SELECT r.id, r.product_id, p.name product_name, p.slug product_slug, r.rating, r.title, r.body, r.status, r.moderation_note, r.created_at FROM reviews r JOIN products p ON p.id = r.product_id WHERE r.user_id = ? ORDER BY r.created_at DESC", user.id);
  return c.json({ reviews: rows });
});

export const reviewRoutes = new Hono<AppEnv>();
reviewRoutes.post("/", async (c) => {
  const user = requireUser(c);
  await limit(c, "review", user.id);
  const body = await readBody(c, zod.object({
    orderItemId: id,
    rating: zod.number().int().min(1).max(5),
    title: text("Title", 2, 120),
    body: text("Review", 10, 2000),
    photoIds: zod.array(zod.string().max(60)).max(4).default([]),
  }));
  // Verified purchase: the item must belong to this customer's delivered order, and be reviewed only once.
  const item = await c.var.db.one<{ product_id: string; order_id: string; status: string }>(
    `SELECT oi.product_id, oi.order_id, o.status FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.id = ? AND o.user_id = ?`, body.orderItemId, user.id);
  if (!item) throw notFound("Purchase");
  if (!["delivered", "completed"].includes(item.status)) throw conflict("You can review an item after it is delivered.", "NOT_DELIVERED");
  await assertAssets(c, body.photoIds, ["review"]);
  const owned = body.photoIds.length ? await c.var.db.all<{ id: string }>(`SELECT id FROM media_assets WHERE owner_id = ? AND id IN (${body.photoIds.map(() => "?").join(",")})`, user.id, ...body.photoIds) : [];
  if (owned.length !== body.photoIds.length) throw badRequest("Some photos were not uploaded by you.", "PHOTO_OWNER");
  const now = Date.now();
  const reviewId = newId("rev");
  const already = await c.var.db.one("SELECT id FROM reviews WHERE order_item_id = ?", body.orderItemId);
  if (already) throw conflict("You have already reviewed this item.", "ALREADY_REVIEWED");
  await c.var.db.batch([
    c.var.db.stmt("INSERT INTO reviews (id, product_id, user_id, order_id, order_item_id, rating, title, body, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,'pending',?,?)",
      reviewId, item.product_id, user.id, item.order_id, body.orderItemId, body.rating, body.title, body.body, now, now),
    ...body.photoIds.map((asset, i) => c.var.db.stmt("INSERT INTO review_images (review_id, asset_id, position) VALUES (?,?,?)", reviewId, asset, i)),
  ]);
  return c.json({ id: reviewId, status: "pending" }, 201);
});

// ------------------------------------------------------------ wishlist

account.get("/wishlist", async (c) => {
  const user = requireUser(c);
  const rows = await c.var.db.all<{ product_id: string }>("SELECT product_id FROM wishlist_items WHERE user_id = ? ORDER BY created_at DESC", user.id);
  return c.json({ items: await productCards(c.var.db, rows.map((r) => r.product_id), Date.now()) });
});

account.post("/wishlist/:productId", async (c) => {
  const user = requireUser(c);
  const pid = c.req.param("productId");
  const exists = await c.var.db.one("SELECT id FROM products WHERE id = ? AND status = 'published'", pid);
  if (!exists) throw notFound("Product");
  await c.var.db.run("INSERT OR IGNORE INTO wishlist_items (user_id, product_id, created_at) VALUES (?,?,?)", user.id, pid, Date.now());
  return c.json({ ok: true }, 201);
});

account.delete("/wishlist/:productId", async (c) => {
  const user = requireUser(c);
  await c.var.db.run("DELETE FROM wishlist_items WHERE user_id = ? AND product_id = ?", user.id, c.req.param("productId"));
  return c.json({ ok: true });
});

// ------------------------------------------------------------ notifications

account.get("/notifications", async (c) => {
  const user = requireUser(c);
  const rows = await c.var.db.all("SELECT id, kind, title, body, link, read_at, created_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50", user.id);
  const unread = await c.var.db.one<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND read_at IS NULL", user.id);
  return c.json({ items: rows, unread: unread?.n ?? 0 });
});

account.post("/notifications/read-all", async (c) => {
  const user = requireUser(c);
  await c.var.db.run("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL", Date.now(), user.id);
  return c.json({ ok: true });
});

account.post("/notifications/:id/read", async (c) => {
  const user = requireUser(c);
  await c.var.db.run("UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL", Date.now(), c.req.param("id"), user.id);
  return c.json({ ok: true });
});

