import { Hono } from "hono";
import { CUSTOMER_CANCEL_REASONS, MAX_LINE_QUANTITY, PAYMENT_METHODS, RETURN_REASONS, type PaymentMethod } from "../../shared/domain";
import type { AppEnv, Ctx } from "../env";
import { keyedHash, randomToken, safeEqualText } from "../lib/crypto";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors";
import { assertAssets, servePrivateAsset } from "../lib/media";
import { limit } from "../lib/ratelimit";
import { getSettings } from "../lib/settings";
import { deliveryAddress, id, optionalPhone, readBody, reference, text, z } from "../lib/validate";
import { notifyStaff } from "../lib/notify";
import { addToCart, adoptCouponCode, findCart, NO_CART, quoteCart, setQuantity } from "../services/cart";
import { cancelOrder, orderCore, placeOrder, requestReturn, submitPayment, type OrderRow } from "../services/orders";
import { orderView } from "../services/views";

export const shop = new Hono<AppEnv>();

const destination = (c: Ctx) => {
  const q = c.req.query();
  return { district: q.district ?? "", service: (q.service === "express" || q.service === "pickup" ? q.service : "standard") as "standard" | "express" | "pickup", phone: q.phone ?? "" };
};

const cartReply = async (c: Ctx, withDestination = true) => {
  const cart = await findCart(c, false);
  const quote = cart ? await quoteCart(c, cart, withDestination ? destination(c) : {}) : NO_CART;
  return c.json({ ...quote, cartId: cart?.id ?? null });
};

// --------------------------------------------------------------- cart

shop.get("/cart", (c) => cartReply(c));

shop.post("/cart/items", async (c) => {
  const body = await readBody(c, z.object({ variantId: id, quantity: z.number().int().min(1).max(MAX_LINE_QUANTITY).default(1), replace: z.boolean().default(false) }));
  await addToCart(c, body.variantId, body.quantity, body.replace);
  return c.json({ ok: true }, 201);
});

shop.patch("/cart/items/:variantId", async (c) => {
  const body = await readBody(c, z.object({ quantity: z.number().int().min(0).max(MAX_LINE_QUANTITY) }));
  await setQuantity(c, c.req.param("variantId"), body.quantity);
  return cartReply(c);
});

shop.delete("/cart", async (c) => {
  const cart = await findCart(c, false);
  if (cart) await c.var.db.batch([c.var.db.stmt("DELETE FROM cart_items WHERE cart_id = ?", cart.id), c.var.db.stmt("UPDATE carts SET coupon_code = '' WHERE id = ?", cart.id)]);
  return cartReply(c);
});

shop.put("/cart/coupon", async (c) => {
  const body = await readBody(c, z.object({ code: text("Coupon code", 2, 40).transform((v) => v.toUpperCase()) }));
  const cart = await findCart(c, true);
  await limit(c, "coupon", cart!.id);
  const quote = await quoteCart(c, cart, { ...destination(c), couponCode: body.code });
  if (!quote.coupon) throw badRequest("This code is not valid.", "COUPON_INVALID");
  if (quote.coupon.error) throw badRequest(quote.coupon.error, "COUPON_UNAVAILABLE");
  await adoptCouponCode(c.var.db, cart!.id, body.code);
  return cartReply(c);
});

shop.delete("/cart/coupon", async (c) => {
  const cart = await findCart(c, false);
  if (cart) await adoptCouponCode(c.var.db, cart.id, "");
  return cartReply(c);
});

// --------------------------------------------------------------- checkout

shop.get("/checkout", async (c) => {
  const cart = await findCart(c, false);
  const quote = cart ? await quoteCart(c, cart, destination(c)) : NO_CART;
  const { shop: s } = await getSettings(c.var.db);
  const methods = PAYMENT_METHODS.filter((m) => {
    if (m === "cod") return s.payments.cod.enabled;
    if (m === "bank") return s.payments.bank.enabled && Boolean(s.payments.bank.accountNumber);
    return s.payments[m].enabled && Boolean(s.payments[m].number);
  }).map((m) => ({
    method: m,
    instructions: m === "cod" ? s.payments.cod.instructions : m === "bank" ? s.payments.bank.instructions : s.payments[m].instructions,
    number: m === "cod" ? "" : m === "bank" ? s.payments.bank.accountNumber : s.payments[m].number,
    accountType: m === "bank" ? "" : m === "cod" ? "" : s.payments[m].accountType,
    bankName: m === "bank" ? s.payments.bank.bankName : "", accountName: m === "bank" ? s.payments.bank.accountName : "", branch: m === "bank" ? s.payments.bank.branch : "",
  }));
  const shippingFee = quote.deliveryFee ?? 0;
  const codAdvance = s.payments.codAdvanceMode === "none" ? 0 : s.payments.codAdvanceMode === "delivery_fee" ? Math.min(shippingFee, quote.total) : Math.min(s.payments.codAdvanceCustom * 100, quote.total);
  const manualAdvance = s.payments.advanceMode === "partial" ? Math.min(quote.total, Math.ceil((quote.total * s.payments.partialPercent) / 100)) : s.payments.advanceMode === "custom" ? Math.min(quote.total, s.payments.customMinimum * 100) : quote.total;
  const savedAddresses = c.var.user ? await c.var.db.all<Record<string, unknown>>("SELECT id, label, full_name, phone, address_line, district, area, postal_code, instructions, is_default FROM user_addresses WHERE user_id = ? ORDER BY is_default DESC, created_at DESC", c.var.user.id) : [];
  return c.json({
    quote, methods, savedAddresses,
    advance: {
      mode: s.payments.advanceMode, codMode: s.payments.codAdvanceMode, codAmount: codAdvance, manualAmount: manualAdvance,
      customMinimum: s.payments.customMinimum * 100, partialPercent: s.payments.partialPercent, requireSenderNumber: s.payments.requireSenderNumber,
    },
    account: c.var.user ? { fullName: c.var.user.fullName, email: c.var.user.email, phone: c.var.user.phone ?? "" } : null,
  });
});

const placeSchema = z.object({
  idempotencyKey: z.string().regex(/^[\w-]{16,64}$/, "The order could not be identified. Refresh and try again."),
  address: deliveryAddress,
  email: z.union([z.literal(""), z.email("Enter a valid email address.")]).optional().default(""),
  service: z.enum(["standard", "express", "pickup"]),
  paymentMethod: z.enum(PAYMENT_METHODS as unknown as [PaymentMethod, ...PaymentMethod[]]),
  advanceMethod: z.enum(["", "bkash", "nagad", "rocket", "bank"]).optional().default(""),
  advanceAmount: z.number().int().nonnegative().optional(),
  transactionReference: reference.optional().default(""),
  senderNumber: optionalPhone,
  expectedTotal: z.number().int().nonnegative(),
  notes: z.string().trim().max(500, "Keep order notes under 500 characters.").optional().default(""),
});

shop.post("/checkout", async (c) => {
  const body = await readBody(c, placeSchema);
  await limit(c, "checkout", c.var.user?.id ?? body.address.phone);
  const { address, ...rest } = body;
  const result = await placeOrder(c, {
    idempotencyKey: body.idempotencyKey,
    fullName: address.fullName, phone: address.phone, addressLine: address.addressLine, district: address.district, area: address.area,
    postalCode: address.postalCode, instructions: address.instructions,
    email: rest.email, service: rest.service, paymentMethod: rest.paymentMethod, advanceMethod: rest.advanceMethod, advanceAmount: rest.advanceAmount,
    transactionReference: rest.transactionReference, senderNumber: rest.senderNumber, expectedTotal: rest.expectedTotal, notes: rest.notes,
  });
  if (!result.duplicate) {
    await notifyStaff(c.var.db, "orders.view", "order", `New order ${result.orderNo}`, `${body.address.fullName} · ${result.total} ${"BDT"}`, `/console/orders/${result.orderNo}`);
  }
  return c.json({ orderNo: result.orderNo, invoiceNo: result.invoiceNo, status: result.status, total: result.total, accessToken: result.accessToken, duplicate: result.duplicate }, result.duplicate ? 200 : 201);
});

// --------------------------------------------------------------- order access

/** Account orders need their owner. Guest orders need the secret token that checkout or lookup issued. */
export async function customerOrder(c: Ctx, orderNo: string): Promise<OrderRow> {
  const order = await orderCore(c.var.db, "order_no = ?", orderNo.toUpperCase()).catch(() => null);
  if (!order) throw notFound("Order");
  if (order.user_id) {
    if (order.user_id !== c.var.user?.id) throw notFound("Order");
    return order;
  }
  const token = c.req.header("x-order-token") ?? c.req.query("token") ?? "";
  if (!token || !order.guest_access_hash || !safeEqualText(order.guest_access_hash, await keyedHash(c.env, "order-token", token))) throw notFound("Order");
  return order;
}

shop.post("/orders/lookup", async (c) => {
  const body = await readBody(c, z.object({ orderNo: text("Order number", 6, 30).transform((v) => v.toUpperCase()), phone: z.string().trim().min(11, "Enter the mobile number used for the order.").max(20) }));
  await limit(c, "order_lookup", body.orderNo);
  const digits = body.phone.replace(/\D/g, "").slice(-11);
  const row = await c.var.db.one<{ user_id: string | null; order_no: string; guest_access_hash: string | null }>("SELECT user_id, order_no, guest_access_hash FROM orders WHERE order_no = ? AND customer_phone = ?", body.orderNo, digits);
  if (!row) throw notFound("Order with that number and mobile number");
  if (row.user_id) throw forbidden("This order belongs to an account. Sign in to view it.", "ACCOUNT_ORDER");
  // A guest's token is issued once, at checkout. Lookup re-issues it only by proving the phone number, and the old token stops working.
  const token = randomToken();
  await c.var.db.run("UPDATE orders SET guest_access_hash = ? WHERE order_no = ?", await keyedHash(c.env, "order-token", token), row.order_no);
  return c.json({ orderNo: row.order_no, accessToken: token });
});

shop.get("/orders/:orderNo", async (c) => {
  const order = await customerOrder(c, c.req.param("orderNo"));
  const { shop: s } = await getSettings(c.var.db);
  return c.json(await orderView(c.var.db, order, "customer", s));
});

shop.post("/orders/:orderNo/cancel", async (c) => {
  const order = await customerOrder(c, c.req.param("orderNo"));
  const body = await readBody(c, z.object({ reason: z.enum(CUSTOMER_CANCEL_REASONS), note: z.string().trim().max(300).optional().default("") }));
  const reason = `${body.reason}${body.note ? `. ${body.note}` : ""}`;
  await cancelOrder(c, order.id, { type: "customer", id: c.var.user?.id ?? null }, reason, true);
  return c.json({ ok: true });
});

shop.post("/orders/:orderNo/payments", async (c) => {
  const order = await customerOrder(c, c.req.param("orderNo"));
  await limit(c, "payment", order.order_no);
  const body = await readBody(c, z.object({
    kind: z.enum(["advance", "balance"]),
    method: z.enum(["bkash", "nagad", "rocket", "bank", "cod"]),
    amount: z.number().int().positive().optional(),
    reference: reference.refine((v) => v.length >= 4, "Enter the transaction ID from your payment."),
    senderNumber: optionalPhone,
    proofId: z.string().max(60).nullable().optional().default(null),
  }));
  await assertAssets(c, [body.proofId], ["payment_proof"]);
  if (body.kind === "balance" && order.advance_required_minor > order.verified_paid_minor) throw conflict("Pay the advance first.", "ADVANCE_DUE");
  await submitPayment(c, order, { ...body, reference: body.reference.toUpperCase(), proofAssetId: body.proofId }, { type: "customer", id: c.var.user?.id ?? null });
  await notifyStaff(c.var.db, "payments.verify", "payment", `Payment submitted for ${order.order_no}`, `${body.method} · ${body.reference.toUpperCase()}`, "/console/payments");
  return c.json({ ok: true });
});

shop.get("/orders/:orderNo/proof/:proofId", async (c) => {
  const order = await customerOrder(c, c.req.param("orderNo"));
  const owns = await c.var.db.one<{ id: string }>("SELECT id FROM payments WHERE id = ? AND order_id = ?", c.req.param("proofId"), order.id);
  if (!owns) throw notFound("File");
  return servePrivateAsset(c, (await c.var.db.one<{ proof_asset_id: string | null }>("SELECT proof_asset_id FROM payments WHERE id = ?", owns.id))?.proof_asset_id ?? null);
});

shop.post("/orders/:orderNo/return", async (c) => {
  const order = await customerOrder(c, c.req.param("orderNo"));
  const body = await readBody(c, z.object({ reason: z.enum(RETURN_REASONS), details: z.string().trim().min(10, "Describe the problem in a few words.").max(1000), evidenceId: z.string().max(60).nullable().optional().default(null) }));
  await assertAssets(c, [body.evidenceId], ["evidence"]);
  await requestReturn(c, order.id, { type: "customer", id: c.var.user?.id ?? null }, body.reason, body.details, body.evidenceId);
  return c.json({ ok: true });
});

