import { ORDER_STATUS_LABEL, ORDER_TRANSITIONS, PAYMENT_LABEL, PRE_DISPATCH, RETURNABLE_STATUSES, formatMoney, type OrderStatus, type PaymentMethod, type PaymentStatus } from "../../shared/domain";
import type { ShopSettings } from "../../shared/settings";
import type { Ctx } from "../env";
import { keyedHash, newId, randomToken } from "../lib/crypto";
import type { Db } from "../lib/db";
import { background, sendEmail, templates } from "../lib/email";
import { AppError, badRequest, conflict, isConstraintError, notFound } from "../lib/errors";
import { auditStmt } from "../lib/audit";
import { getSettings } from "../lib/settings";
import { findCart, quoteCart, assertPaymentMethod, type CartRow, type CartQuote } from "./cart";

export interface Actor { type: "customer" | "staff" | "system"; id: string | null }

export interface OrderRow {
  id: string; order_no: string; invoice_no: string; user_id: string | null; checkout_key: string; guest_access_hash: string | null; status: OrderStatus;
  payment_method: PaymentMethod; payment_status: PaymentStatus; advance_method: string; advance_required_minor: number;
  subtotal_minor: number; discount_minor: number; delivery_fee_minor: number; vat_minor: number; total_minor: number;
  verified_paid_minor: number; refunded_minor: number; coupon_id: string | null; coupon_code: string;
  customer_name: string; customer_phone: string; customer_email: string; delivery_method: "courier" | "pickup"; delivery_zone: string; service: string;
  address_line: string; district: string; area: string; postal_code: string; delivery_instructions: string; order_notes: string;
  stock_state: string; cancel_reason: string; cancelled_at: number | null; placed_at: number; updated_at: number;
}

export const orderCore = (db: Db, where: string, ...params: (string | number)[]) =>
  db.one<OrderRow>(`SELECT * FROM orders WHERE ${where}`, ...params).then((o) => {
    if (!o) throw notFound("Order");
    return o;
  });

const newCode = (prefix: string, seq: number, width: number, year = false): string => `${prefix}${year ? new Date().getFullYear().toString().slice(2) : ""}-${String(seq).padStart(width, "0")}`;

async function nextCounter(db: Db, name: string): Promise<number> {
  const row = await db.one<{ value: number }>("UPDATE counters SET value = value + 1 WHERE name = ? RETURNING value", name);
  if (!row) throw new AppError(503, "NOT_CONFIGURED", "Order numbers are not set up. Apply the database migrations.");
  return row.value;
}

/** Minimum advance a customer must pay before the shop prepares the order. */
export function advanceFor(shop: ShopSettings, method: PaymentMethod, total: number, shippingFee: number, input: { advanceAmount?: number; codAdvance: boolean }): number {
  if (input.codAdvance) {
    if (shop.payments.codAdvanceMode === "none") return 0;
    if (shop.payments.codAdvanceMode === "delivery_fee") return Math.min(shippingFee, total);
    return Math.min(shop.payments.codAdvanceCustom * 100, total);
  }
  if (method === "cod") return 0;
  const mode = shop.payments.advanceMode;
  if (mode === "partial") return Math.min(total, Math.ceil((total * shop.payments.partialPercent) / 100));
  if (mode === "custom") {
    const amount = input.advanceAmount ?? 0;
    const minimum = shop.payments.customMinimum * 100;
    if (amount < minimum || amount > total) throw badRequest(`Enter an advance between ${formatMoney(minimum)} and ${formatMoney(total)}.`, "ADVANCE_AMOUNT");
    return amount;
  }
  return total;
}

export interface PlaceInput {
  idempotencyKey: string;
  fullName: string; phone: string; addressLine: string; district: string; area: string; postalCode: string; instructions: string;
  email: string; service: "standard" | "express" | "pickup"; paymentMethod: PaymentMethod;
  advanceMethod: "" | PaymentMethod; advanceAmount?: number; transactionReference: string; senderNumber: string; expectedTotal: number; notes: string;
}

export interface PlaceResult { id: string; orderNo: string; invoiceNo: string; status: OrderStatus; total: number; accessToken: string | null; duplicate: boolean }

/** Places an order atomically. Stock, coupon usage, the cart and the order are one D1 batch, so either all of it happens or none. */
export async function placeOrder(c: Ctx, input: PlaceInput): Promise<PlaceResult> {
  const { db } = c.var;
  const existing = await db.one<{ id: string; order_no: string; invoice_no: string; status: OrderStatus; total_minor: number }>("SELECT id, order_no, invoice_no, status, total_minor FROM orders WHERE checkout_key = ?", input.idempotencyKey);
  if (existing) return { id: existing.id, orderNo: existing.order_no, invoiceNo: existing.invoice_no, status: existing.status, total: existing.total_minor, accessToken: null, duplicate: true };

  const { shop } = await getSettings(db);
  assertPaymentMethod(shop, input.paymentMethod);
  const cart: CartRow | null = await findCart(c, false);
  if (!cart) throw badRequest("Your cart is empty.", "CART_EMPTY");
  const quote: CartQuote = await quoteCart(c, cart, { district: input.district, service: input.service, couponCode: cart.coupon_code, phone: input.phone });
  if (!quote.lines.length) throw badRequest("Your cart is empty.", "CART_EMPTY");
  if (!quote.ready) {
    const first = quote.lines.find((l) => l.problem);
    throw conflict(first?.problem ?? "Some items changed. Review your cart.", "CART_CHANGED", { lines: quote.lines.filter((l) => l.problem).map((l) => ({ variantId: l.variantId, problem: l.problem, available: l.available })) });
  }
  if (quote.coupon?.error) throw conflict(`${quote.coupon.error} Remove the code to continue.`, "COUPON_UNAVAILABLE");
  if (!quote.shipping || quote.deliveryFee === null) throw badRequest("We cannot deliver to this district yet. Choose another district or contact us.", "DELIVERY_UNAVAILABLE");
  if (quote.total !== input.expectedTotal) throw conflict("Prices or delivery charges changed. Review your order and try again.", "PRICE_CHANGED", { total: quote.total });

  // Payment plan. Advance is required when the method is a manual one, or when cash on delivery has an advance rule.
  const codAdvance = input.paymentMethod === "cod" && shop.payments.codAdvanceMode !== "none";
  const shippingFee = quote.deliveryFee ?? 0;
  const advance = advanceFor(shop, input.paymentMethod, quote.total, shippingFee, { advanceAmount: input.advanceAmount, codAdvance });
  const advanceMethod = codAdvance ? input.advanceMethod : input.paymentMethod === "cod" ? "" : input.paymentMethod;
  if (advance > 0) {
    if (!advanceMethod || advanceMethod === "cod") throw badRequest("Choose how you will pay the advance.", "ADVANCE_METHOD");
    assertPaymentMethod(shop, advanceMethod);
  }
  if (input.paymentMethod !== "cod" && advance === 0) throw badRequest("Choose an advance amount.", "ADVANCE_AMOUNT");
  const reference = input.transactionReference.toUpperCase();
  const hasPayment = advance > 0 && reference !== "";
  if (hasPayment && shop.payments.requireSenderNumber && !input.senderNumber && input.paymentMethod !== "bank") throw badRequest("Enter the mobile number you sent the money from.", "SENDER_NUMBER");
  const status: OrderStatus = advance > 0 ? (hasPayment ? "payment_verification" : "awaiting_payment") : "pending";
  const paymentStatus: PaymentStatus = hasPayment ? "awaiting_verification" : advance > 0 ? "unpaid" : input.paymentMethod === "cod" ? "cod_due" : "unpaid";

  const orderSeq = await nextCounter(db, "order");
  const invoiceSeq = await nextCounter(db, "invoice");
  const id = newId("ord");
  const now = Date.now();
  const guestToken = c.var.user ? null : randomToken();
  const customerEmail = c.var.user?.email ?? input.email;
  const customerName = input.fullName;
  const orderNo = newCode(shop.orders.orderPrefix, orderSeq, 5, true);
  const invoiceNo = newCode(shop.orders.invoicePrefix, invoiceSeq, 6);
  const couponId = quote.coupon && !quote.coupon.error && quote.coupon.discount > 0 ? (await db.one<{ id: string }>("SELECT id FROM coupons WHERE code = ?", quote.coupon.code))?.id ?? null : null;
  const isPickup = input.service === "pickup";

  const statements = [
    db.stmt(
      `INSERT INTO orders (id, order_no, invoice_no, user_id, checkout_key, guest_access_hash, status, payment_method, payment_status, advance_method, advance_required_minor,
        subtotal_minor, discount_minor, delivery_fee_minor, vat_minor, total_minor, coupon_id, coupon_code, customer_name, customer_phone, customer_email,
        delivery_method, delivery_zone, service, address_line, district, area, postal_code, delivery_instructions, order_notes, placed_at, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, orderNo, invoiceNo, c.var.user?.id ?? null, input.idempotencyKey, guestToken ? await keyedHash(c.env, "order-token", guestToken) : null,
      status, input.paymentMethod, paymentStatus, advance > 0 ? advanceMethod : "", advance,
      quote.subtotal, quote.discount, quote.deliveryFee ?? 0, quote.vat, quote.total, couponId, quote.coupon && !quote.coupon.error ? quote.coupon.code : "",
      customerName, input.phone, customerEmail, isPickup ? "pickup" : "courier", quote.shipping.zoneId, input.service,
      isPickup ? "" : input.addressLine, isPickup ? "" : input.district, isPickup ? "" : input.area, input.postalCode, input.instructions, input.notes,
      now, now, now,
    ),
  ];
  for (const line of quote.lines) {
    const row = await db.one<{ sku: string; image_key: string | null; compare: number | null }>(
      "SELECT v.sku, COALESCE(m.object_key, pm.object_key) image_key, v.compare_at_minor compare FROM product_variants v JOIN products p ON p.id = v.product_id LEFT JOIN media_assets m ON m.id = v.image_asset_id LEFT JOIN media_assets pm ON pm.id = p.primary_image_id WHERE v.id = ?",
      line.variantId);
    statements.push(
      db.stmt(
        `INSERT INTO order_items (id, order_id, product_id, variant_id, product_name, product_slug, variant_label, sku, condition, used_grade, image_key, quantity, unit_price_minor, compare_at_minor, discount_minor, line_total_minor, warranty_months, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        newId("oit"), id, line.productId, line.variantId, line.productName, line.productSlug, line.variantLabel, row?.sku ?? line.sku, line.condition, line.usedGrade,
        row?.image_key ?? "", line.quantity, line.unit, row?.compare ?? null, line.discount, line.lineTotal - line.discount, line.warrantyMonths, now,
      ),
      db.stmt("UPDATE product_variants SET stock_qty = stock_qty - ?, updated_at = ? WHERE id = ?", line.quantity, now, line.variantId),
      db.stmt(
        "INSERT INTO inventory_movements (id, variant_id, delta, reason, order_id, actor_id, note, stock_after, created_at) VALUES (?,?,?,?,?,?,?,(SELECT stock_qty FROM product_variants WHERE id = ?),?)",
        newId("inv"), line.variantId, -line.quantity, "order", id, c.var.user?.id ?? null, orderNo, line.variantId, now,
      ),
    );
  }
  if (hasPayment) {
    statements.push(db.stmt(
      "INSERT INTO payments (id, order_id, kind, method, amount_minor, reference, sender_number, status, submitted_by, submitted_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      newId("pay"), id, "advance", advanceMethod, advance, reference, input.senderNumber, "submitted", c.var.user?.id ?? null, now, now,
    ));
  }
  statements.push(db.stmt(
    "INSERT INTO shipments (id, order_id, method, courier_id, courier_name, delivery_fee_minor, delivery_state, updated_at) VALUES (?,?,?,?,?,?,?,?)",
    newId("shp"), id, isPickup ? "pickup" : "courier", "", "", quote.deliveryFee ?? 0, "pending", now,
  ));
  if (couponId && quote.coupon) {
    statements.push(
      db.stmt("UPDATE coupons SET used_count = used_count + 1, updated_at = ? WHERE id = ?", now, couponId),
      db.stmt("INSERT INTO coupon_redemptions (id, coupon_id, order_id, user_id, customer_phone, discount_minor, created_at) VALUES (?,?,?,?,?,?,?)", newId("cpr"), couponId, id, c.var.user?.id ?? null, input.phone, quote.coupon.discount, now),
    );
  }
  statements.push(
    db.stmt("INSERT INTO order_events (id, order_id, actor_type, actor_id, kind, from_status, to_status, title, note, visible_to_customer, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      newId("evt"), id, "customer", c.var.user?.id ?? null, "status", "", status, "Order placed", "", 1, now),
  );
  if (hasPayment) statements.push(db.stmt("INSERT INTO order_events (id, order_id, actor_type, actor_id, kind, from_status, to_status, title, note, visible_to_customer, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    newId("evt"), id, "customer", c.var.user?.id ?? null, "payment", "", "awaiting_verification", "Payment reference submitted", `${PAYMENT_LABEL[advanceMethod as PaymentMethod]} advance, reference ${reference}`, 1, now));
  statements.push(db.stmt("DELETE FROM cart_items WHERE cart_id = ?", cart.id), db.stmt("UPDATE carts SET coupon_code = '', updated_at = ? WHERE id = ?", now, cart.id));

  try {
    await db.batch(statements);
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (isConstraintError(err, "checkout_key") || isConstraintError(err, "orders.checkout")) {
      const again = await db.one<{ id: string; order_no: string; invoice_no: string; status: OrderStatus; total_minor: number }>("SELECT id, order_no, invoice_no, status, total_minor FROM orders WHERE checkout_key = ?", input.idempotencyKey);
      if (again) return { id: again.id, orderNo: again.order_no, invoiceNo: again.invoice_no, status: again.status, total: again.total_minor, accessToken: null, duplicate: true };
    }
    if (/stock_qty|UNIQUE constraint failed: product_variants|CHECK constraint failed: stock/i.test(message)) throw conflict("Some items sold out just now. Review your cart.", "STOCK_CHANGED");
    if (/used_count|usage_limit/i.test(message)) throw conflict("This coupon has been used up. Remove it to continue.", "COUPON_UNAVAILABLE");
    if (/idx_payments_reference|payments\.method/i.test(message)) throw conflict("This transaction ID was already used for another order.", "REFERENCE_USED");
    throw err;
  }

  await notifyPlaced(c, id, orderNo, customerEmail, customerName, quote.total, input.paymentMethod, advance, status);
  await lowStockAlert(c, quote.lines.map((l) => l.variantId));
  return { id, orderNo, invoiceNo, status, total: quote.total, accessToken: guestToken, duplicate: false };
}

async function notifyPlaced(c: Ctx, id: string, orderNo: string, email: string, name: string, total: number, method: PaymentMethod, advance: number, status: OrderStatus): Promise<void> {
  const path = `/track-order?order=${encodeURIComponent(orderNo)}`;
  const { site, shop } = await getSettings(c.var.db);
  if (email) {
    background(c, () => sendEmail(c, email, name, "orderPlaced", templates.orderPlaced(name, orderNo, [["Total", formatMoney(total, { symbol: shop.currency.symbol, decimals: shop.currency.decimals })], ["Payment", PAYMENT_LABEL[method]], ["Status", ORDER_STATUS_LABEL[status]], ...(advance > 0 ? [["Advance due", formatMoney(advance, { symbol: shop.currency.symbol, decimals: shop.currency.decimals })] as [string, string]] : [])], path)));
  }
  if (site.general.notifyNewOrders) {
    const staff = shop.business.contactEmail || site.email.senderEmail;
    if (staff) background(c, () => sendEmail(c, staff, "Store team", "staffAlert", templates.staffAlert(`New order ${orderNo}`, [`${name} placed an order for ${formatMoney(total)}.`, `Payment: ${PAYMENT_LABEL[method]}.`], `/console/orders/${id}`)));
  }
}

async function lowStockAlert(c: Ctx, variantIds: string[]): Promise<void> {
  const { db } = c.var;
  const { site, shop } = await getSettings(db);
  if (!site.general.notifyLowStock) return;
  const low = await db.all<{ label: string; name: string; stock_qty: number; sku: string }>(
    `SELECT p.name, v.label, v.stock_qty, v.sku FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.id IN (SELECT value FROM json_each(?)) AND v.stock_qty <= v.low_stock_threshold`,
    JSON.stringify(variantIds),
  );
  const staff = shop.business.contactEmail || site.email.senderEmail;
  if (!low.length || !staff) return;
  const lines = low.map((r) => `${r.name}${r.label ? ` (${r.label})` : ""}, SKU ${r.sku}: ${r.stock_qty} left`);
  background(c, () => sendEmail(c, staff, "Store team", "staffAlert", templates.staffAlert("Low stock alert", lines, "/console/inventory")));
}

// ------------------------------------------------------------------ status and events

export function eventStatement(db: Db, orderId: string, actor: Actor, kind: "status" | "payment" | "delivery" | "refund" | "return" | "cancel" | "note" | "edit" | "email", from: string, to: string, title: string, note: string, visible: boolean) {
  return db.stmt(
    "INSERT INTO order_events (id, order_id, actor_type, actor_id, kind, from_status, to_status, title, note, visible_to_customer, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    newId("evt"), orderId, actor.type, actor.id, kind, from, to, title.slice(0, 120), note.slice(0, 500), visible ? 1 : 0, Date.now(),
  );
}

/** Keeps the stored payment status in step with the ledger. Only verified money counts. */
export async function syncPayment(db: Db, orderId: string): Promise<PaymentStatus> {
  await db.run(
    `UPDATE orders SET verified_paid_minor = (SELECT COALESCE(SUM(amount_minor), 0) FROM payments WHERE order_id = orders.id AND status = 'verified' AND kind <> 'refund'),
                       refunded_minor = (SELECT COALESCE(SUM(amount_minor), 0) FROM payments WHERE order_id = orders.id AND kind = 'refund' AND status = 'refunded')
     WHERE id = ?`, orderId);
  const o = await db.one<{ total_minor: number; verified_paid_minor: number; refunded_minor: number; payment_method: PaymentMethod; advance_required_minor: number; submitted: number; rejected: number }>(
    `SELECT o.total_minor, o.verified_paid_minor, o.refunded_minor, o.payment_method, o.advance_required_minor,
            (SELECT COUNT(*) FROM payments p WHERE p.order_id = o.id AND p.status = 'submitted') submitted,
            (SELECT COUNT(*) FROM payments p WHERE p.order_id = o.id AND p.status = 'rejected' AND p.kind IN ('advance', 'balance')) rejected
     FROM orders o WHERE o.id = ?`, orderId);
  if (!o) throw notFound("Order");
  let status: PaymentStatus;
  if (o.refunded_minor > 0 && o.refunded_minor >= o.verified_paid_minor) status = "refunded";
  else if (o.verified_paid_minor >= o.total_minor) status = "paid";
  else if (o.verified_paid_minor > 0) status = "partially_paid";
  else if (o.submitted > 0) status = "awaiting_verification";
  else if (o.rejected > 0) status = "failed";
  else if (o.payment_method === "cod" && o.advance_required_minor === 0) status = "cod_due";
  else status = "unpaid";
  await db.run("UPDATE orders SET payment_status = ?, updated_at = ? WHERE id = ?", status, Date.now(), orderId);
  return status;
}

/** Moves an order along a permitted edge. The guard makes two staff members who click at once unable to both win. */
export async function moveStatus(c: Ctx, orderId: string, to: OrderStatus, actor: Actor, note = "", visible = true): Promise<OrderRow> {
  const { db } = c.var;
  const order = await orderCore(db, "id = ?", orderId);
  if (order.status === to) return order;
  if (!ORDER_TRANSITIONS[order.status].includes(to)) throw conflict(`An order that is ${ORDER_STATUS_LABEL[order.status].toLowerCase()} cannot be marked ${ORDER_STATUS_LABEL[to].toLowerCase()}.`, "INVALID_TRANSITION");
  const changed = await db.run("UPDATE orders SET status = ?, updated_at = ? WHERE id = ? AND status = ?", to, Date.now(), orderId, order.status);
  if (changed !== 1) throw conflict("This order changed just now. Refresh and try again.", "CONCURRENT_UPDATE");
  await db.batch([eventStatement(db, orderId, actor, "status", order.status, to, `Status: ${ORDER_STATUS_LABEL[to]}`, note, visible)]);
  return { ...order, status: to };
}

const CUSTOMER_UPDATE: Partial<Record<OrderStatus, [string, string]>> = {
  confirmed: ["Your order is confirmed", "We have confirmed your order and will prepare it for dispatch."],
  processing: ["We are preparing your order", "Your items are being checked and packed."],
  ready_to_ship: ["Your order is ready to ship", "Your order is packed and waiting for the courier."],
  out_for_delivery: ["Your order is out for delivery", "The courier is on the way to your address."],
  delivered: ["Your order was delivered", "Thank you for shopping with us. You can request a return within the return period if needed."],
  cancelled: ["Your order was cancelled", "Your order was cancelled. If you paid anything, the shop will contact you about a refund."],
  refunded: ["Your refund was sent", "We have sent your refund. Check with your payment provider if it has not arrived."],
  returned: ["Your return was received", "We received the returned item and will process your refund."],
};

/** Customer emails for status changes. Failures are logged, never surfaced. */
export async function emailStatus(c: Ctx, order: OrderRow, to: OrderStatus): Promise<void> {
  const copy = CUSTOMER_UPDATE[to];
  if (!copy || !order.customer_email) return;
  const path = `/track-order?order=${encodeURIComponent(order.order_no)}`;
  background(c, () => sendEmail(c, order.customer_email, order.customer_name, "orderStatus", templates.orderStatus(order.customer_name, order.order_no, copy[0], copy[1], path), undefined));
}

// ------------------------------------------------------------------ payments

export interface PaymentInput { kind: "advance" | "balance"; method: PaymentMethod; amount?: number; reference: string; senderNumber: string; proofAssetId?: string | null }

/** Records a payment the customer claims to have made. It is not money until staff verify it. */
export async function submitPayment(c: Ctx, order: OrderRow, input: PaymentInput, actor: Actor): Promise<void> {
  const { db } = c.var;
  const { shop } = await getSettings(db);
  if (order.status === "cancelled" || order.status === "refunded") throw conflict("This order is closed, so no payment is needed.", "INVALID_TRANSITION");
  if (input.method !== "cod") assertPaymentMethod(shop, input.method);
  const owed = Math.max(0, order.total_minor - order.verified_paid_minor);
  const pending = await db.one<{ n: number }>("SELECT COUNT(*) n FROM payments WHERE order_id = ? AND status = 'submitted'", order.id);
  if (pending?.n) throw conflict("A payment for this order is already waiting to be checked.", "PAYMENT_PENDING");
  const needed = input.kind === "advance" ? Math.max(0, order.advance_required_minor - order.verified_paid_minor) : owed;
  if (needed <= 0) throw conflict(input.kind === "advance" ? "The advance is already paid." : "Nothing is left to pay.", "NOTHING_DUE");
  const amount = Math.min(input.amount ?? needed, needed);
  if (amount <= 0) throw badRequest("Enter an amount to pay.", "AMOUNT");
  const reference = input.reference.toUpperCase();
  if (!reference) throw badRequest("Enter the transaction ID from your payment.", "REFERENCE_REQUIRED");
  const now = Date.now();
  try {
    await db.batch([
      db.stmt(
        "INSERT INTO payments (id, order_id, kind, method, amount_minor, reference, sender_number, proof_asset_id, status, submitted_by, submitted_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        newId("pay"), order.id, input.kind, input.method, amount, reference, input.senderNumber, input.proofAssetId ?? null, "submitted", actor.id, now, now,
      ),
      eventStatement(db, order.id, actor, "payment", order.status, order.status, "Payment submitted for checking", `${PAYMENT_LABEL[input.method]}, reference ${reference}`, true),
    ]);
  } catch (err) {
    if (isConstraintError(err, "idx_payments_reference") || /UNIQUE constraint failed: payments/i.test(err instanceof Error ? err.message : "")) throw conflict("This transaction ID was already used for another order.", "REFERENCE_USED");
    throw err;
  }
  if (order.status === "awaiting_payment") await db.run("UPDATE orders SET status = 'payment_verification', updated_at = ? WHERE id = ? AND status = 'awaiting_payment'", now, order.id);
  await syncPayment(db, order.id);
  const { site } = await getSettings(db);
  const staff = shop.business.contactEmail || site.email.senderEmail;
  if (staff && site.general.notifyPaymentSubmitted) background(c, () => sendEmail(c, staff, "Store team", "staffAlert", templates.staffAlert(`Payment to check: ${order.order_no}`, [`${order.customer_name} submitted a ${PAYMENT_LABEL[input.method]} reference: ${reference}.`], `/console/orders/${order.id}`)));
  if (order.customer_email) background(c, () => sendEmail(c, order.customer_email, order.customer_name, "paymentSubmitted", templates.paymentSubmitted(order.customer_name, order.order_no, `/track-order?order=${encodeURIComponent(order.order_no)}`)));
}

/** Staff verify or reject a submitted payment. Verifying confirms the order once the advance is covered. */
export async function decidePayment(c: Ctx, orderId: string, paymentId: string, decision: "verify" | "reject", actor: Actor, amountOverride: number | undefined, note: string): Promise<OrderRow> {
  const { db } = c.var;
  const order = await orderCore(db, "id = ?", orderId);
  const payment = await db.one<{ id: string; amount_minor: number; kind: string; method: string; status: string }>("SELECT id, amount_minor, kind, method, status FROM payments WHERE id = ? AND order_id = ?", paymentId, orderId);
  if (!payment) throw notFound("Payment");
  if (payment.status !== "submitted") throw conflict("This payment was already decided.", "INVALID_TRANSITION");
  const now = Date.now();
  if (decision === "verify") {
    const amount = Math.min(amountOverride ?? payment.amount_minor, payment.amount_minor);
    if (amount <= 0) throw badRequest("The verified amount must be more than zero.", "AMOUNT");
    const changed = await db.run("UPDATE payments SET status = 'verified', amount_minor = ?, decided_by = ?, decided_at = ?, note = ? WHERE id = ? AND status = 'submitted'", amount, actor.id, now, note, paymentId);
    if (changed !== 1) throw conflict("This payment was already decided.", "INVALID_TRANSITION");
  } else {
    const changed = await db.run("UPDATE payments SET status = 'rejected', decided_by = ?, decided_at = ?, note = ? WHERE id = ? AND status = 'submitted'", actor.id, now, note, paymentId);
    if (changed !== 1) throw conflict("This payment was already decided.", "INVALID_TRANSITION");
  }
  await db.batch([eventStatement(db, orderId, actor, "payment", order.payment_status, decision === "verify" ? "verified" : "rejected", decision === "verify" ? "Payment verified" : "Payment rejected", note, true)]);
  const paymentStatus = await syncPayment(db, orderId);
  const after = await orderCore(db, "id = ?", orderId);
  if (decision === "verify" && (after.status === "awaiting_payment" || after.status === "payment_verification") && after.verified_paid_minor >= after.advance_required_minor) {
    await moveStatus(c, orderId, "confirmed", actor, "Advance verified", true);
  } else if (decision === "reject" && after.status === "payment_verification" && paymentStatus !== "awaiting_verification") {
    await db.run("UPDATE orders SET status = 'awaiting_payment', updated_at = ? WHERE id = ? AND status = 'payment_verification'", now, orderId);
  }
  if (decision === "verify" && after.customer_email) {
    background(c, () => sendEmail(c, after.customer_email, after.customer_name, "paymentVerified", templates.paymentVerified(after.customer_name, after.order_no, formatMoney(payment.amount_minor), `/track-order?order=${encodeURIComponent(after.order_no)}`)));
  }
  return orderCore(db, "id = ?", orderId);
}

/** Cash collected by the courier on delivery. */
export async function recordCodCollection(c: Ctx, orderId: string, actor: Actor, amount: number | undefined): Promise<void> {
  const { db } = c.var;
  const order = await orderCore(db, "id = ?", orderId);
  if (order.payment_method !== "cod") throw conflict("This order is not paid on delivery.", "INVALID_TRANSITION");
  const due = order.total_minor - order.verified_paid_minor;
  if (due <= 0) throw conflict("Nothing is left to collect.", "NOTHING_DUE");
  const collected = Math.min(amount ?? due, due);
  if (collected <= 0) throw badRequest("Enter the amount collected.", "AMOUNT");
  const now = Date.now();
  await db.batch([
    db.stmt("INSERT INTO payments (id, order_id, kind, method, amount_minor, status, submitted_by, decided_by, submitted_at, decided_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      newId("pay"), orderId, "cod_collection", "cod", collected, "verified", actor.id, actor.id, now, now, now),
    eventStatement(db, orderId, actor, "payment", order.payment_status, "collected", "Cash collected on delivery", formatMoney(collected), true),
  ]);
  await syncPayment(db, orderId);
}

// ------------------------------------------------------------------ cancellation and restock

async function restockLines(db: Db, orderId: string, actor: Actor, reason: "cancel" | "return", note: string) {
  const items = await db.all<{ variant_id: string; quantity: number }>("SELECT variant_id, quantity FROM order_items WHERE order_id = ?", orderId);
  const now = Date.now();
  return items.flatMap((item) => [
    db.stmt("UPDATE product_variants SET stock_qty = stock_qty + ?, updated_at = ? WHERE id = ?", item.quantity, now, item.variant_id),
    db.stmt("INSERT INTO inventory_movements (id, variant_id, delta, reason, order_id, actor_id, note, stock_after, created_at) VALUES (?,?,?,?,?,?,?,(SELECT stock_qty FROM product_variants WHERE id = ?),?)",
      newId("inv"), item.variant_id, item.quantity, reason, orderId, actor.id, note, item.variant_id, now),
  ]);
}

/** Cancels before dispatch. The status change is the lock: only the request that changes it restocks. */
export async function cancelOrder(c: Ctx, orderId: string, actor: Actor, reason: string, customerAllowed: boolean): Promise<OrderRow> {
  const { db } = c.var;
  const { shop } = await getSettings(db);
  const order = await orderCore(db, "id = ?", orderId);
  if (!PRE_DISPATCH.includes(order.status)) throw conflict("This order has already been dispatched. Request a return after delivery instead.", "INVALID_TRANSITION");
  if (actor.type === "customer" && (!customerAllowed || !shop.orders.customerCanCancel || !["pending", "awaiting_payment", "payment_verification"].includes(order.status))) {
    throw conflict("This order is already being prepared. Contact us to cancel it.", "CANCEL_NOT_ALLOWED");
  }
  const now = Date.now();
  const changed = await db.run("UPDATE orders SET status = 'cancelled', cancel_reason = ?, cancelled_at = ?, stock_state = 'released', updated_at = ? WHERE id = ? AND status = ? AND stock_state = 'reserved'", reason, now, now, orderId, order.status);
  if (changed !== 1) throw conflict("This order changed just now. Refresh and try again.", "CONCURRENT_UPDATE");
  const statements = [eventStatement(db, orderId, actor, "cancel", order.status, "cancelled", "Order cancelled", reason, true)];
  if (shop.inventory.restockOnCancel) statements.push(...(await restockLines(db, orderId, actor, "cancel", reason)));
  statements.push(auditStmt(db, actor.id, "order.cancel", "order", orderId, `Cancelled ${order.order_no}: ${reason}`));
  await db.batch(statements);
  await emailStatus(c, order, "cancelled");
  return { ...order, status: "cancelled" };
}

// ------------------------------------------------------------------ returns and refunds

export async function requestReturn(c: Ctx, orderId: string, actor: Actor, reason: string, details: string, evidenceId: string | null): Promise<void> {
  const { db } = c.var;
  const { shop } = await getSettings(db);
  const order = await orderCore(db, "id = ?", orderId);
  if (!RETURNABLE_STATUSES.includes(order.status)) throw conflict("Returns can be requested only after delivery.", "INVALID_TRANSITION");
  if (actor.type === "customer") {
    const shipment = await db.one<{ delivered_at: number | null }>("SELECT delivered_at FROM shipments WHERE order_id = ?", orderId);
    const deliveredAt = shipment?.delivered_at ?? order.placed_at;
    if (Date.now() - deliveredAt > shop.warranty.returnDays * 86_400_000) throw conflict(`The ${shop.warranty.returnDays}-day return period for this order has ended.`, "RETURN_WINDOW");
  }
  const existing = await db.one<{ id: string }>("SELECT id FROM return_requests WHERE order_id = ? AND status IN ('requested', 'approved', 'received')", orderId);
  if (existing) throw conflict("A return is already open for this order.", "RETURN_OPEN");
  const now = Date.now();
  const changed = await db.run("UPDATE orders SET status = 'return_requested', updated_at = ? WHERE id = ? AND status IN ('delivered', 'completed')", now, orderId);
  if (changed !== 1) throw conflict("This order changed just now. Refresh and try again.", "CONCURRENT_UPDATE");
  await db.batch([
    db.stmt("INSERT INTO return_requests (id, order_id, reason, details, status, evidence_asset_id, requested_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)", newId("ret"), orderId, reason, details, "requested", evidenceId, actor.id, now, now),
    eventStatement(db, orderId, actor, "return", order.status, "return_requested", "Return requested", reason, true),
  ]);
  if (order.customer_email) background(c, () => sendEmail(c, order.customer_email, order.customer_name, "returnUpdate", templates.returnUpdate(order.customer_name, order.order_no, "Return request received", "We received your return request and will confirm it shortly.", `/track-order?order=${encodeURIComponent(order.order_no)}`)));
}

/** Staff approve, reject, mark as received (restocking if the shop does so), and refund. */
export async function decideReturn(c: Ctx, orderId: string, actor: Actor, action: "approve" | "reject" | "receive", restock: boolean | undefined): Promise<OrderRow> {
  const { db } = c.var;
  const { shop } = await getSettings(db);
  const order = await orderCore(db, "id = ?", orderId);
  const ret = await db.one<{ id: string; status: string }>("SELECT id, status FROM return_requests WHERE order_id = ? AND status IN ('requested', 'approved', 'received') ORDER BY created_at DESC LIMIT 1", orderId);
  if (!ret) throw notFound("Return");
  const now = Date.now();
  if (action === "approve") {
    if (ret.status !== "requested") throw conflict("This return is not waiting for approval.", "INVALID_TRANSITION");
    await db.batch([db.stmt("UPDATE return_requests SET status = 'approved', decided_by = ?, updated_at = ? WHERE id = ?", actor.id, now, ret.id), eventStatement(db, orderId, actor, "return", order.status, "approved", "Return approved", "", true)]);
    return order;
  }
  if (action === "reject") {
    if (ret.status !== "requested") throw conflict("This return is not waiting for approval.", "INVALID_TRANSITION");
    const changed = await db.run("UPDATE orders SET status = 'completed', updated_at = ? WHERE id = ? AND status = 'return_requested'", now, orderId);
    if (changed !== 1) throw conflict("This order changed just now. Refresh and try again.", "CONCURRENT_UPDATE");
    await db.batch([db.stmt("UPDATE return_requests SET status = 'rejected', decided_by = ?, updated_at = ? WHERE id = ?", actor.id, now, ret.id), eventStatement(db, orderId, actor, "return", "return_requested", "completed", "Return rejected", "", true)]);
    if (order.customer_email) background(c, () => sendEmail(c, order.customer_email, order.customer_name, "returnUpdate", templates.returnUpdate(order.customer_name, order.order_no, "Return not accepted", "We reviewed your return request and could not accept it. Contact us if you have questions.", `/track-order?order=${encodeURIComponent(order.order_no)}`)));
    return { ...order, status: "completed" };
  }
  if (ret.status !== "approved") throw conflict("Approve the return before marking the item as received.", "INVALID_TRANSITION");
  const doRestock = restock ?? shop.inventory.restockOnReturn;
  const changed = await db.run("UPDATE orders SET status = 'returned', updated_at = ? WHERE id = ? AND status = 'return_requested'", now, orderId);
  if (changed !== 1) throw conflict("This order changed just now. Refresh and try again.", "CONCURRENT_UPDATE");
  const statements = [
    db.stmt("UPDATE return_requests SET status = 'received', restock = ?, updated_at = ? WHERE id = ?", doRestock ? 1 : 0, now, ret.id),
    db.stmt("UPDATE order_items SET returned_quantity = quantity WHERE order_id = ?", orderId),
    eventStatement(db, orderId, actor, "return", "return_requested", "returned", "Item received back", doRestock ? "Stock returned to shelf" : "Stock not returned (damaged or unsellable)", true),
  ];
  if (doRestock) statements.push(...(await restockLines(db, orderId, actor, "return", "Returned item")));
  await db.batch(statements);
  if (order.customer_email) background(c, () => sendEmail(c, order.customer_email, order.customer_name, "returnUpdate", templates.returnUpdate(order.customer_name, order.order_no, "Return received", "We received your item. Your refund will be processed next.", `/track-order?order=${encodeURIComponent(order.order_no)}`)));
  return { ...order, status: "returned" };
}

export async function refundOrder(c: Ctx, orderId: string, actor: Actor, amount: number, note: string): Promise<void> {
  const { db } = c.var;
  const order = await orderCore(db, "id = ?", orderId);
  const available = order.verified_paid_minor - order.refunded_minor;
  if (amount <= 0 || amount > available) throw badRequest(available > 0 ? `Enter an amount up to ${formatMoney(available)}.` : "There is no verified payment to refund.", "REFUND_AMOUNT");
  const now = Date.now();
  const statements = [
    db.stmt("INSERT INTO payments (id, order_id, kind, method, amount_minor, status, note, submitted_by, decided_by, submitted_at, decided_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      newId("pay"), orderId, "refund", order.payment_method, amount, "refunded", note, actor.id, actor.id, now, now, now),
    eventStatement(db, orderId, actor, "refund", order.payment_status, "refunded", "Refund sent", `${formatMoney(amount)}${note ? `. ${note}` : ""}`, true),
  ];
  const fullyRefunded = order.refunded_minor + amount >= order.verified_paid_minor;
  if (fullyRefunded && order.status === "returned") statements.push(db.stmt("UPDATE orders SET status = 'refunded', updated_at = ? WHERE id = ? AND status = 'returned'", now, orderId));
  statements.push(auditStmt(db, actor.id, "order.refund", "order", orderId, `Refund ${formatMoney(amount)} on ${order.order_no}`));
  await db.batch(statements);
  await syncPayment(db, orderId);
  if (order.customer_email) background(c, () => sendEmail(c, order.customer_email, order.customer_name, "returnUpdate", templates.returnUpdate(order.customer_name, order.order_no, "Refund sent", `We sent a refund of ${formatMoney(amount)}. It can take a few working days to reach your account.`, `/track-order?order=${encodeURIComponent(order.order_no)}`)));
}

// ------------------------------------------------------------------ shipments

export async function saveShipment(c: Ctx, orderId: string, actor: Actor, input: { method: "courier" | "pickup"; courierId: string; consignmentNo: string; shipmentDate: number | null; deliveryState: string; eta: string }): Promise<void> {
  const { db } = c.var;
  const { shop } = await getSettings(db);
  const order = await orderCore(db, "id = ?", orderId);
  const courier = shop.delivery.couriers.find((x) => x.id === input.courierId);
  if (input.courierId && !courier) throw badRequest("Choose a courier from the list in Shop Settings.", "COURIER");
  const trackingUrl = courier && input.consignmentNo && courier.trackingUrl ? courier.trackingUrl.replace("{consignment}", encodeURIComponent(input.consignmentNo)) : "";
  const now = Date.now();
  const delivered = input.deliveryState === "delivered";
  await db.batch([
    db.stmt(
      `INSERT INTO shipments (id, order_id, method, courier_id, courier_name, consignment_no, tracking_url, shipment_date, delivery_fee_minor, delivery_state, delivered_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT (order_id) DO UPDATE SET method = excluded.method, courier_id = excluded.courier_id, courier_name = excluded.courier_name, consignment_no = excluded.consignment_no,
         tracking_url = excluded.tracking_url, shipment_date = excluded.shipment_date, delivery_state = excluded.delivery_state, delivered_at = COALESCE(shipments.delivered_at, excluded.delivered_at), updated_at = excluded.updated_at`,
      newId("shp"), orderId, input.method, input.courierId, courier?.name ?? "", input.consignmentNo, trackingUrl, input.shipmentDate, order.delivery_fee_minor, input.deliveryState, delivered ? now : null, now,
    ),
    eventStatement(db, orderId, actor, "delivery", order.status, input.deliveryState, "Delivery updated", [courier?.name, input.consignmentNo, input.eta].filter(Boolean).join(" · "), true),
  ]);
  const target: Partial<Record<string, OrderStatus>> = { shipped: "shipped", in_transit: "shipped", out_for_delivery: "out_for_delivery", delivered: "delivered" };
  const next = target[input.deliveryState];
  if (next && next !== order.status && ORDER_TRANSITIONS[order.status].includes(next)) {
    await moveStatus(c, orderId, next, actor, "", true);
    const updated = { ...order, status: next };
    await emailStatus(c, updated, next);
    if (next === "shipped" && order.customer_email) background(c, () => sendEmail(c, order.customer_email, order.customer_name, "shipment", templates.shipment(order.customer_name, order.order_no, courier?.name ?? "", input.consignmentNo, `/track-order?order=${encodeURIComponent(order.order_no)}`)));
  }
}

