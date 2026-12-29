import { Hono } from "hono";
import { z } from "zod";
import { DELIVERY_STATES, ORDER_STATUSES, STAFF_CANCEL_REASONS, type OrderStatus } from "../../../shared/domain";
import type { AppEnv } from "../../env";
import { notFound, badRequest } from "../../lib/errors";
import { servePrivateAsset } from "../../lib/media";
import { readPage, paged, likeTerm } from "../../lib/db";
import { requirePermission, requireUser } from "../../lib/session";
import { getSettings } from "../../lib/settings";
import { notifyUser } from "../../lib/notify";
import { readBody, text, optionalText } from "../../lib/validate";
import { cancelOrder, decidePayment, decideReturn, eventStatement, moveStatus, orderCore, recordCodCollection, refundOrder, saveShipment } from "../../services/orders";
import { orderView } from "../../services/views";

export const consoleOrders = new Hono<AppEnv>();

const orderNotice = (no: string, to: OrderStatus): { title: string; body: string } => ({
  title: `Order ${no} is now ${to.replace(/_/g, " ")}`,
  body: "Open your order to see the latest details.",
});

consoleOrders.get("/orders", async (c) => {
  requirePermission(c, "orders.view");
  const q = c.req.query();
  const pg = readPage(q, 25, 100);
  const where: string[] = ["1 = 1"];
  const args: (string | number)[] = [];
  if (q.status && (ORDER_STATUSES as readonly string[]).includes(q.status)) { where.push("o.status = ?"); args.push(q.status); }
  if (q.payment) { where.push("o.payment_status = ?"); args.push(q.payment); }
  if (q.q) { where.push("(o.order_no LIKE ? ESCAPE '\\' OR o.customer_phone LIKE ? ESCAPE '\\' OR o.customer_name LIKE ? ESCAPE '\\')"); const t = likeTerm(q.q); args.push(t, t, t); }
  const from = Number(q.from); const to = Number(q.to);
  if (Number.isFinite(from) && from > 0) { where.push("o.placed_at >= ?"); args.push(from); }
  if (Number.isFinite(to) && to > 0) { where.push("o.placed_at < ?"); args.push(to); }
  const whereSql = where.join(" AND ");
  const total = await c.var.db.one<{ n: number }>(`SELECT COUNT(*) n FROM orders o WHERE ${whereSql}`, ...args);
  const rows = await c.var.db.all<Record<string, unknown>>(
    `SELECT o.id, o.order_no, o.invoice_no, o.status, o.payment_method, o.payment_status, o.total_minor, o.verified_paid_minor, o.customer_name, o.customer_phone, o.district, o.service, o.placed_at,
            (SELECT COUNT(*) FROM payments p WHERE p.order_id = o.id AND p.status = 'pending') pending_payments
     FROM orders o WHERE ${whereSql} ORDER BY o.placed_at DESC LIMIT ? OFFSET ?`, ...args, pg.pageSize, pg.offset);
  return c.json(paged(rows, total?.n ?? 0, pg));
});

consoleOrders.get("/orders/:ref", async (c) => {
  requirePermission(c, "orders.view");
  const ref = c.req.param("ref");
  const order = await orderCore(c.var.db, "id = ? OR order_no = ?", ref, ref.toUpperCase()).catch(() => null);
  if (!order) throw notFound("Order");
  const { shop } = await getSettings(c.var.db);
  const view = await orderView(c.var.db, order, "staff", shop);
  const notes = await c.var.db.all("SELECT id, kind, title, note, actor_type, created_at FROM order_events WHERE order_id = ? AND visible_to_customer = 0 ORDER BY created_at", order.id);
  return c.json({ ...view, internalNotes: notes, orderId: order.id });
});

consoleOrders.post("/orders/:id/status", async (c) => {
  requirePermission(c, "orders.manage");
  const actor = requireUser(c);
  const body = await readBody(c, z.object({ to: z.enum(ORDER_STATUSES), note: optionalText(300) }));
  const order = await moveStatus(c, c.req.param("id"), body.to, { type: "staff", id: actor.id }, body.note, true);
  if (order.user_id) await notifyUser(c.var.db, order.user_id, "order", orderNotice(order.order_no, body.to).title, orderNotice(order.order_no, body.to).body, `/account/orders/${order.order_no}`);
  return c.json({ status: order.status });
});

consoleOrders.post("/orders/:id/note", async (c) => {
  requirePermission(c, "orders.view");
  const actor = requireUser(c);
  const body = await readBody(c, z.object({ note: text("Note", 1, 500) }));
  const order = await orderCore(c.var.db, "id = ?", c.req.param("id"));
  await c.var.db.batch([eventStatement(c.var.db, order.id, { type: "staff", id: actor.id }, "note", order.status, order.status, "Internal note", body.note, false)]);
  return c.json({ ok: true }, 201);
});

consoleOrders.post("/orders/:id/cancel", async (c) => {
  requirePermission(c, "orders.manage");
  const actor = requireUser(c);
  const body = await readBody(c, z.object({ reason: z.enum(STAFF_CANCEL_REASONS), note: optionalText(300) }));
  const reason = body.note ? `${body.reason}. ${body.note}` : body.reason;
  const order = await cancelOrder(c, c.req.param("id"), { type: "staff", id: actor.id }, reason, false);
  if (order.user_id) await notifyUser(c.var.db, order.user_id, "order", `Order ${order.order_no} was cancelled`, reason, `/account/orders/${order.order_no}`);
  return c.json({ status: order.status });
});

// ------------------------------------------------------------ payments

consoleOrders.get("/payments", async (c) => {
  requirePermission(c, "payments.verify");
  const status = c.req.query("status") === "all" ? null : "pending";
  const rows = await c.var.db.all<Record<string, unknown>>(
    `SELECT p.id, p.order_id, p.kind, p.method, p.amount_minor, p.reference, p.sender_number, p.status, p.note, p.submitted_at, p.decided_at, p.proof_asset_id,
            o.order_no, o.total_minor, o.verified_paid_minor, o.advance_required_minor, o.customer_name, o.customer_phone
     FROM payments p JOIN orders o ON o.id = p.order_id ${status ? "WHERE p.status = ?" : "WHERE 1 = 1"} ORDER BY p.submitted_at DESC LIMIT 200`, ...(status ? [status] : []));
  return c.json({ items: rows.map((r) => ({ ...r, hasProof: Boolean(r.proof_asset_id) })) });
});

consoleOrders.get("/payments/:paymentId/proof", async (c) => {
  requirePermission(c, "payments.verify");
  const row = await c.var.db.one<{ proof_asset_id: string | null }>("SELECT proof_asset_id FROM payments WHERE id = ?", c.req.param("paymentId"));
  if (!row?.proof_asset_id) throw notFound("Proof");
  return servePrivateAsset(c, row.proof_asset_id);
});

consoleOrders.post("/orders/:id/payments/:paymentId", async (c) => {
  requirePermission(c, "payments.verify");
  const actor = requireUser(c);
  const body = await readBody(c, z.object({
    decision: z.enum(["verify", "reject"]),
    amount: z.number().int().positive().max(100_000_000).optional(),
    note: optionalText(300),
  }));
  const order = await decidePayment(c, c.req.param("id"), c.req.param("paymentId"), body.decision, { type: "staff", id: actor.id }, body.amount, body.note);
  if (order.user_id) await notifyUser(c.var.db, order.user_id, "payment", body.decision === "verify" ? `Payment received for ${order.order_no}` : `Payment for ${order.order_no} needs attention`, body.decision === "verify" ? "We have confirmed your payment." : body.note || "Please check the payment details and submit again.", `/account/orders/${order.order_no}`);
  return c.json({ status: order.status, paymentStatus: order.payment_status, verifiedPaid: order.verified_paid_minor });
});

consoleOrders.post("/orders/:id/cod", async (c) => {
  requirePermission(c, "payments.verify");
  const actor = requireUser(c);
  const body = await readBody(c, z.object({ amount: z.number().int().positive().max(100_000_000).optional() }));
  await recordCodCollection(c, c.req.param("id"), { type: "staff", id: actor.id }, body.amount);
  return c.json({ ok: true });
});

// ------------------------------------------------------------ delivery

consoleOrders.put("/orders/:id/shipment", async (c) => {
  requirePermission(c, "delivery.manage");
  const actor = requireUser(c);
  const body = await readBody(c, z.object({
    method: z.enum(["courier", "pickup"]),
    courierId: optionalText(40),
    consignmentNo: optionalText(60),
    shipmentDate: z.number().int().positive().nullable().optional().default(null),
    deliveryState: z.enum(DELIVERY_STATES),
    eta: optionalText(60),
  }));
  if (body.method === "courier" && body.courierId) {
    const { shop } = await getSettings(c.var.db);
    if (!shop.delivery.couriers.some((k) => k.id === body.courierId)) throw badRequest("Choose a courier from Shop Settings.", "COURIER");
  }
  await saveShipment(c, c.req.param("id"), { type: "staff", id: actor.id }, body);
  return c.json({ ok: true });
});

// ------------------------------------------------------------ returns & refunds

consoleOrders.get("/returns", async (c) => {
  requirePermission(c, "refunds.manage");
  const status = c.req.query("status");
  const rows = await c.var.db.all<Record<string, unknown>>(
    `SELECT r.id, r.order_id, r.reason, r.details, r.status, r.refund_minor, r.restock, r.evidence_asset_id, r.created_at, r.updated_at, o.order_no, o.total_minor, o.verified_paid_minor, o.refunded_minor, o.customer_name
     FROM return_requests r JOIN orders o ON o.id = r.order_id ${status ? "WHERE r.status = ?" : "WHERE 1 = 1"} ORDER BY r.created_at DESC LIMIT 200`, ...(status ? [status] : []));
  return c.json({ items: rows.map((r) => ({ ...r, hasEvidence: Boolean(r.evidence_asset_id) })) });
});

consoleOrders.get("/returns/:id/evidence", async (c) => {
  requirePermission(c, "refunds.manage");
  const row = await c.var.db.one<{ evidence_asset_id: string | null }>("SELECT evidence_asset_id FROM return_requests WHERE id = ?", c.req.param("id"));
  if (!row?.evidence_asset_id) throw notFound("Evidence");
  return servePrivateAsset(c, row.evidence_asset_id);
});

consoleOrders.post("/orders/:id/returns/:action", async (c) => {
  requirePermission(c, "refunds.manage");
  const actor = requireUser(c);
  const action = c.req.param("action");
  if (!["approve", "reject", "receive"].includes(action)) throw notFound("Action");
  const body = await readBody(c, z.object({ restock: z.boolean().optional() }));
  const order = await decideReturn(c, c.req.param("id"), { type: "staff", id: actor.id }, action as "approve" | "reject" | "receive", body.restock);
  if (order.user_id) await notifyUser(c.var.db, order.user_id, "return", `Return for ${order.order_no}: ${action === "approve" ? "approved" : action === "reject" ? "not approved" : "item received"}`, "Open your order for details.", `/account/orders/${order.order_no}`);
  return c.json({ status: order.status });
});

consoleOrders.post("/orders/:id/refund", async (c) => {
  requirePermission(c, "refunds.manage");
  const actor = requireUser(c);
  const body = await readBody(c, z.object({ amount: z.number().int().positive().max(100_000_000), note: text("Note", 3, 300) }));
  await refundOrder(c, c.req.param("id"), { type: "staff", id: actor.id }, body.amount, body.note);
  return c.json({ ok: true });
});

