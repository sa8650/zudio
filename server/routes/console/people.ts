import { Hono } from "hono";
import { z } from "zod";
import { PERMISSIONS, hasPermission } from "../../../shared/domain";
import type { AppEnv, Ctx } from "../../env";
import { newId } from "../../lib/crypto";
import { auditStmt } from "../../lib/audit";
import { conflict, badRequest, notFound } from "../../lib/errors";
import { paged, readPage, likeTerm } from "../../lib/db";
import { requirePermission, requireUser } from "../../lib/session";
import { email, optionalText, readBody, text, id } from "../../lib/validate";

export const consolePeople = new Hono<AppEnv>();

// ------------------------------------------------------------ customers

consolePeople.get("/customers", async (c) => {
  requirePermission(c, "customers.view");
  const q = c.req.query();
  const pg = readPage(q, 25, 100);
  const search = q.q ? "AND (u.email LIKE ? ESCAPE '\\' OR u.full_name LIKE ? ESCAPE '\\' OR u.phone LIKE ? ESCAPE '\\')" : "";
  const args: (string | number)[] = q.q ? [likeTerm(q.q), likeTerm(q.q), likeTerm(q.q)] : [];
  const base = `FROM users u WHERE u.email_verified_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM admin_members am WHERE am.user_id = u.id) ${search}`;
  const total = await c.var.db.one<{ n: number }>(`SELECT COUNT(*) n ${base}`, ...args);
  const rows = await c.var.db.all<Record<string, unknown>>(
    `SELECT u.id, u.email, u.full_name, u.phone, u.status, u.created_at, u.last_login_at,
            (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) orders,
            (SELECT COALESCE(SUM(o.total_minor),0) FROM orders o WHERE o.user_id = u.id AND o.status <> 'cancelled') spent ${base} ORDER BY u.created_at DESC LIMIT ? OFFSET ?`, ...args, pg.pageSize, pg.offset);
  return c.json(paged(rows, total?.n ?? 0, pg));
});

consolePeople.get("/customers/:id", async (c) => {
  requirePermission(c, "customers.view");
  const uid = c.req.param("id");
  const user = await c.var.db.one<Record<string, unknown>>("SELECT id, email, full_name, phone, status, status_reason, created_at, last_login_at FROM users WHERE id = ?", uid);
  if (!user) throw notFound("Customer");
  const [addresses, orders, reviews, wishlist] = await Promise.all([
    c.var.db.all("SELECT id, label, full_name, phone, address_line, district, area, postal_code, is_default FROM user_addresses WHERE user_id = ? ORDER BY is_default DESC", uid),
    c.var.db.all("SELECT order_no, status, payment_status, total_minor, placed_at FROM orders WHERE user_id = ? ORDER BY placed_at DESC LIMIT 25", uid),
    c.var.db.all("SELECT r.id, r.rating, r.title, r.status, p.name product_name FROM reviews r JOIN products p ON p.id = r.product_id WHERE r.user_id = ? ORDER BY r.created_at DESC LIMIT 25", uid),
    c.var.db.one<{ n: number }>("SELECT COUNT(*) n FROM wishlist_items WHERE user_id = ?", uid),
  ]);
  return c.json({ customer: user, addresses, orders, reviews, wishlistCount: wishlist?.n ?? 0 });
});

/** Suspending an account signs it out everywhere and blocks new sign-ins. Only people who manage staff may do this. */
consolePeople.patch("/customers/:id/status", async (c) => {
  requirePermission(c, "staff.manage");
  const actor = requireUser(c);
  const uid = c.req.param("id");
  const body = await readBody(c, z.object({ status: z.enum(["active", "suspended"]), reason: optionalText(200) }));
  if (uid === actor.id) throw badRequest("You cannot suspend your own account.", "SELF");
  const now = Date.now();
  const res = await c.var.db.batch([
    c.var.db.stmt("UPDATE users SET status = ?, status_reason = ?, updated_at = ? WHERE id = ? AND NOT EXISTS (SELECT 1 FROM admin_members WHERE user_id = ?)", body.status, body.status === "suspended" ? body.reason : "", now, uid, uid),
    c.var.db.stmt("UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND ? = 'suspended'", now, uid, body.status),
    auditStmt(c.var.db, actor.id, body.status === "suspended" ? "customer.suspended" : "customer.reinstated", "user", uid, body.reason || body.status),
  ]);
  if (!res[0]!.meta.changes) throw notFound("Customer");
  return c.json({ ok: true });
});

// ------------------------------------------------------------ roles & staff

const permissionList = z.array(z.enum(PERMISSIONS)).min(1, "Choose at least one permission.").max(PERMISSIONS.length);

consolePeople.get("/roles", async (c) => {
  requirePermission(c, "staff.manage");
  const roles = await c.var.db.all<{ id: string; name: string; description: string; permissions: string; is_system: number }>("SELECT id, name, description, permissions, is_system FROM admin_roles ORDER BY is_system DESC, name");
  const counts = await c.var.db.all<{ role_id: string; n: number }>("SELECT role_id, COUNT(*) n FROM admin_members GROUP BY role_id");
  return c.json({ roles: roles.map((r) => ({ ...r, permissions: JSON.parse(r.permissions) as string[], members: counts.find((k) => k.role_id === r.id)?.n ?? 0 })), permissions: PERMISSIONS });
});

consolePeople.post("/roles", async (c) => {
  requirePermission(c, "staff.manage");
  const actor = requireUser(c);
  const body = await readBody(c, z.object({ name: text("Role name", 2, 60), description: optionalText(200), permissions: permissionList }));
  const rid = newId("role");
  const now = Date.now();
  await c.var.db.batch([
    c.var.db.stmt("INSERT INTO admin_roles (id, name, description, permissions, is_system, created_at, updated_at) VALUES (?,?,?,?,0,?,?)", rid, body.name, body.description, JSON.stringify(body.permissions), now, now),
    auditStmt(c.var.db, actor.id, "role.created", "role", rid, body.name),
  ]).catch((err: unknown) => { if (err instanceof Error && /UNIQUE/.test(err.message)) throw conflict("A role with this name already exists.", "ROLE_TAKEN"); throw err; });
  return c.json({ id: rid }, 201);
});

consolePeople.put("/roles/:id", async (c) => {
  requirePermission(c, "staff.manage");
  const actor = requireUser(c);
  const rid = c.req.param("id");
  const role = await c.var.db.one<{ is_system: number }>("SELECT is_system FROM admin_roles WHERE id = ?", rid);
  if (!role) throw notFound("Role");
  if (role.is_system) throw badRequest("System roles cannot be edited.", "SYSTEM_ROLE");
  const body = await readBody(c, z.object({ name: text("Role name", 2, 60), description: optionalText(200), permissions: permissionList }));
  await c.var.db.batch([
    c.var.db.stmt("UPDATE admin_roles SET name = ?, description = ?, permissions = ?, updated_at = ? WHERE id = ?", body.name, body.description, JSON.stringify(body.permissions), Date.now(), rid),
    auditStmt(c.var.db, actor.id, "role.updated", "role", rid, body.name),
  ]);
  return c.json({ ok: true });
});

consolePeople.delete("/roles/:id", async (c) => {
  requirePermission(c, "staff.manage");
  const actor = requireUser(c);
  const rid = c.req.param("id");
  const role = await c.var.db.one<{ is_system: number }>("SELECT is_system FROM admin_roles WHERE id = ?", rid);
  if (!role) throw notFound("Role");
  if (role.is_system) throw badRequest("System roles cannot be deleted.", "SYSTEM_ROLE");
  const members = await c.var.db.one<{ n: number }>("SELECT COUNT(*) n FROM admin_members WHERE role_id = ?", rid);
  if (members?.n) throw conflict("Move the people in this role to another role first.", "ROLE_IN_USE");
  await c.var.db.batch([c.var.db.stmt("DELETE FROM admin_roles WHERE id = ?", rid), auditStmt(c.var.db, actor.id, "role.deleted", "role", rid, "Role deleted")]);
  return c.json({ ok: true });
});

consolePeople.get("/staff", async (c) => {
  requirePermission(c, "staff.manage");
  const rows = await c.var.db.all<Record<string, unknown>>(
    "SELECT am.user_id, u.email, u.full_name, am.role_id, r.name role_name, r.permissions, am.created_at FROM admin_members am JOIN users u ON u.id = am.user_id JOIN admin_roles r ON r.id = am.role_id ORDER BY am.created_at");
  return c.json({ items: rows.map((r) => ({ ...r, permissions: JSON.parse(r.permissions as string) as string[] })) });
});

/** Adds someone who already has a verified account. Only an owner can grant the owner role. */
consolePeople.post("/staff", async (c) => {
  requirePermission(c, "staff.manage");
  const actor = requireUser(c);
  const body = await readBody(c, z.object({ email, roleId: id }));
  const target = await c.var.db.one<{ id: string; email_verified_at: number | null }>("SELECT id, email_verified_at FROM users WHERE email = ?", body.email);
  if (!target?.email_verified_at) throw badRequest("That person needs a verified customer account first.", "NO_ACCOUNT");
  await grantRole(c, actor, target.id, body.roleId);
  return c.json({ ok: true }, 201);
});

consolePeople.put("/staff/:userId", async (c) => {
  requirePermission(c, "staff.manage");
  const actor = requireUser(c);
  const body = await readBody(c, z.object({ roleId: id }));
  await grantRole(c, actor, c.req.param("userId"), body.roleId);
  return c.json({ ok: true });
});

consolePeople.delete("/staff/:userId", async (c) => {
  requirePermission(c, "staff.manage");
  const actor = requireUser(c);
  const uid = c.req.param("userId");
  if (uid === actor.id) throw badRequest("You cannot remove your own access.", "SELF");
  await c.var.db.batch([
    c.var.db.stmt("DELETE FROM admin_members WHERE user_id = ? AND (role_id <> 'role_owner' OR (SELECT COUNT(*) FROM admin_members WHERE role_id = 'role_owner') > 1)", uid),
    auditStmt(c.var.db, actor.id, "staff.removed", "user", uid, "Staff access removed"),
  ]);
  return c.json({ ok: true });
});

async function grantRole(c: Ctx, actor: { id: string; permissions: string[] | null }, userId: string, roleId: string): Promise<void> {
  const db = c.var.db;
  const role = await db.one<{ id: string; permissions: string }>("SELECT id, permissions FROM admin_roles WHERE id = ?", roleId);
  if (!role) throw badRequest("Choose a role from the list.", "ROLE");
  // Only an owner can hand out the owner role, and the last owner can never lose it.
  if (role.id === "role_owner" && !hasPermission(actor.permissions, "*")) throw badRequest("Only an owner can make someone an owner.", "OWNER_ONLY");
  const current = await db.one<{ role_id: string }>("SELECT role_id FROM admin_members WHERE user_id = ?", userId);
  if (current?.role_id === "role_owner" && role.id !== "role_owner") {
    const owners = await db.one<{ n: number }>("SELECT COUNT(*) n FROM admin_members WHERE role_id = 'role_owner'");
    if ((owners?.n ?? 0) <= 1) throw badRequest("The store needs at least one owner.", "LAST_OWNER");
  }
  if (!(await db.one("SELECT id FROM users WHERE id = ? AND email_verified_at IS NOT NULL", userId))) throw notFound("Person");
  const now = Date.now();
  await db.batch([
    db.stmt("INSERT INTO admin_members (user_id, role_id, granted_by, created_at) VALUES (?,?,?,?) ON CONFLICT (user_id) DO UPDATE SET role_id = excluded.role_id, granted_by = excluded.granted_by", userId, role.id, actor.id, now),
    auditStmt(db, actor.id, "staff.role_set", "user", userId, `Role set to ${role.id}`),
  ]);
}

// ------------------------------------------------------------ audit & notifications

consolePeople.get("/audit", async (c) => {
  requirePermission(c, "audit.view");
  const pg = readPage(c.req.query(), 50, 200);
  const total = await c.var.db.one<{ n: number }>("SELECT COUNT(*) n FROM audit_logs");
  const rows = await c.var.db.all<Record<string, unknown>>("SELECT a.id, a.action, a.entity_type, a.entity_id, a.summary, a.created_at, u.email actor_email FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.created_at DESC LIMIT ? OFFSET ?", pg.pageSize, pg.offset);
  return c.json(paged(rows, total?.n ?? 0, pg));
});

