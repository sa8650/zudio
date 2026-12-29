import { Hono } from "hono";
import type { AppEnv } from "../../env";
import { requirePermission } from "../../lib/session";

export const consoleDashboard = new Hono<AppEnv>();

const DAY = 86_400_000;
const DHAKA = 6 * 3_600_000;

/** Real figures from the database. Days follow Bangladesh time (UTC+6). Cancelled orders never count as revenue. */
consoleDashboard.get("/dashboard", async (c) => {
  requirePermission(c, "reports.view");
  const db = c.var.db;
  const now = Date.now();
  const startToday = Math.floor((now + DHAKA) / DAY) * DAY - DHAKA;
  const since30 = startToday - 29 * DAY;
  const [today, series, statuses, methods, top, counts, customers] = await Promise.all([
    db.one<{ orders: number; revenue: number; verified: number }>("SELECT COUNT(*) orders, COALESCE(SUM(CASE WHEN status <> 'cancelled' THEN total_minor ELSE 0 END),0) revenue, COALESCE(SUM(verified_paid_minor),0) verified FROM orders WHERE placed_at >= ?", startToday),
    db.all<{ day: string; orders: number; revenue: number }>(
      "SELECT date(placed_at / 1000 + 21600, 'unixepoch') day, COUNT(*) orders, COALESCE(SUM(CASE WHEN status <> 'cancelled' THEN total_minor ELSE 0 END),0) revenue FROM orders WHERE placed_at >= ? GROUP BY day ORDER BY day", since30),
    db.all<{ status: string; n: number }>("SELECT status, COUNT(*) n FROM orders GROUP BY status"),
    db.all<{ method: string; n: number }>("SELECT payment_method method, COUNT(*) n FROM orders WHERE placed_at >= ? AND status <> 'cancelled' GROUP BY payment_method", since30),
    db.all<{ product_name: string; units: number; revenue: number }>(
      "SELECT oi.product_name, SUM(oi.quantity) units, SUM(oi.line_total_minor) revenue FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.placed_at >= ? AND o.status <> 'cancelled' GROUP BY oi.product_name ORDER BY units DESC, revenue DESC LIMIT 5", since30),
    db.one<Record<string, number>>(
      `SELECT (SELECT COUNT(*) FROM payments WHERE status = 'pending') pendingPayments,
              (SELECT COUNT(*) FROM return_requests WHERE status IN ('requested','approved','received')) openReturns,
              (SELECT COUNT(*) FROM product_variants WHERE is_active = 1 AND stock_qty <= low_stock_threshold) lowStock,
              (SELECT COUNT(*) FROM reviews WHERE status = 'pending') pendingReviews,
              (SELECT COUNT(*) FROM support_tickets WHERE status <> 'closed') openTickets`),
    db.one<{ n: number }>("SELECT COUNT(*) n FROM users u WHERE u.email_verified_at IS NOT NULL AND u.created_at >= ? AND NOT EXISTS (SELECT 1 FROM admin_members am WHERE am.user_id = u.id)", since30),
  ]);
  return c.json({
    today: { orders: today?.orders ?? 0, revenue: today?.revenue ?? 0, verifiedPaid: today?.verified ?? 0 },
    series: series.map((s) => ({ ...s })),
    statusCounts: statuses,
    paymentMix: methods,
    topProducts: top,
    queues: counts ?? {},
    newCustomers30: customers?.n ?? 0,
    generatedAt: now,
  });
});
