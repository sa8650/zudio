import { MAX_LINE_QUANTITY, PAYMENT_METHODS, type PaymentMethod } from "../../shared/domain";
import { getSettings } from "../lib/settings";
import type { Ctx } from "../env";
import { keyedHash, newId, randomToken } from "../lib/crypto";
import { badRequest, conflict, notFound } from "../lib/errors";
import { CART_COOKIE, readCookie, writeCookie } from "../lib/session";
import type { Db } from "../lib/db";
import { couponFor, effectivePrice, shippingFor, spreadDiscount, vatFor, type CouponRow, type QuoteLine, type ShippingQuote } from "./pricing";
import type { ShopSettings } from "../../shared/settings";

export interface CartRow { id: string; user_id: string | null; coupon_code: string }
const GUEST_CART_DAYS = 30;

/** Finds the caller's cart. Guests are identified by a random cookie; only its keyed hash is stored. */
export async function findCart(c: Ctx, create = false): Promise<CartRow | null> {
  const { db } = c.var;
  const user = c.var.user;
  const now = Date.now();
  if (user) {
    const row = await db.one<CartRow>("SELECT id, user_id, coupon_code FROM carts WHERE user_id = ?", user.id);
    if (row || !create) return row;
    const id = newId("crt");
    await db.run("INSERT INTO carts (id, user_id, coupon_code, created_at, updated_at) VALUES (?,?,'',?,?)", id, user.id, now, now);
    return { id, user_id: user.id, coupon_code: "" };
  }
  const token = readCookie(c, CART_COOKIE);
  if (token) {
    const row = await db.one<CartRow>("SELECT id, user_id, coupon_code FROM carts WHERE token_hash = ?", await keyedHash(c.env, "cart", token));
    if (row) return row;
  }
  if (!create) return null;
  const fresh = randomToken();
  const id = newId("crt");
  await db.run("INSERT INTO carts (id, token_hash, coupon_code, created_at, updated_at) VALUES (?,?,'',?,?)", id, await keyedHash(c.env, "cart", fresh), now, now);
  writeCookie(c, CART_COOKIE, fresh, GUEST_CART_DAYS * 86_400);
  return { id, user_id: null, coupon_code: "" };
}

/** At sign-in the guest's cart joins the account cart, so nothing the shopper picked is lost. */
export async function adoptGuestCart(c: Ctx, userId: string): Promise<number> {
  const token = readCookie(c, CART_COOKIE);
  if (!token) return 0;
  const { db } = c.var;
  const guest = await db.one<CartRow>("SELECT id, user_id, coupon_code FROM carts WHERE token_hash = ? AND user_id IS NULL", await keyedHash(c.env, "cart", token));
  if (!guest) return 0;
  const mine = await db.one<CartRow>("SELECT id, user_id, coupon_code FROM carts WHERE user_id = ?", userId);
  if (!mine) {
    await db.run("UPDATE carts SET user_id = ?, token_hash = NULL WHERE id = ?", userId, guest.id);
  } else {
    await db.batch([
      db.stmt("INSERT INTO cart_items (cart_id, variant_id, quantity, added_at) SELECT ?, variant_id, quantity, added_at FROM cart_items WHERE cart_id = ? ON CONFLICT (cart_id, variant_id) DO UPDATE SET quantity = MIN(20, cart_items.quantity + excluded.quantity)", mine.id, guest.id),
      db.stmt("DELETE FROM carts WHERE id = ?", guest.id),
    ]);
  }
  writeCookie(c, CART_COOKIE, "", 0);
  return 1;
}

export async function addToCart(c: Ctx, variantId: string, quantity: number, replace = false): Promise<void> {
  const { db } = c.var;
  const variant = await db.one<{ id: string; stock_qty: number; is_active: number; status: string }>(
    "SELECT v.id, v.stock_qty, v.is_active, p.status FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.id = ?", variantId);
  if (!variant || !variant.is_active || variant.status !== "published") throw notFound("This product");
  const cart = (await findCart(c, true))!;
  const current = await db.one<{ quantity: number }>("SELECT quantity FROM cart_items WHERE cart_id = ? AND variant_id = ?", cart.id, variantId);
  const wanted = Math.min(MAX_LINE_QUANTITY, replace ? quantity : (current?.quantity ?? 0) + quantity);
  if (wanted > variant.stock_qty) {
    throw conflict(variant.stock_qty > 0 ? `Only ${variant.stock_qty} left in stock.` : "This item is sold out.", "STOCK_LIMIT", { available: variant.stock_qty });
  }
  await db.batch([
    db.stmt("INSERT INTO cart_items (cart_id, variant_id, quantity, added_at) VALUES (?,?,?,?) ON CONFLICT (cart_id, variant_id) DO UPDATE SET quantity = excluded.quantity", cart.id, variantId, wanted, Date.now()),
    db.stmt("UPDATE carts SET updated_at = ? WHERE id = ?", Date.now(), cart.id),
  ]);
}

export async function setQuantity(c: Ctx, variantId: string, quantity: number): Promise<void> {
  const cart = await findCart(c);
  if (!cart) return;
  if (quantity === 0) {
    await c.var.db.run("DELETE FROM cart_items WHERE cart_id = ? AND variant_id = ?", cart.id, variantId);
    return;
  }
  const stock = await c.var.db.one<{ stock_qty: number }>("SELECT stock_qty FROM product_variants WHERE id = ?", variantId);
  if (!stock) throw notFound("This product");
  if (quantity > stock.stock_qty) throw conflict(stock.stock_qty > 0 ? `Only ${stock.stock_qty} left in stock.` : "This item is sold out.", "STOCK_LIMIT", { available: stock.stock_qty });
  await c.var.db.run("UPDATE cart_items SET quantity = ? WHERE cart_id = ? AND variant_id = ?", quantity, cart.id, variantId);
}

interface LineRow {
  variant_id: string; quantity: number; product_id: string; product_name: string; product_slug: string; condition: "new" | "used"; used_grade: string;
  category_id: string; parent_category_id: string | null; variant_label: string; sku: string; stock_qty: number; is_active: number; status: string;
  price_minor: number; sale_price_minor: number | null; sale_starts_at: number | null; sale_ends_at: number | null; promo_percent: number; compare_at_minor: number | null;
  image_key: string | null; warranty_months: number;
}

export async function cartLines(db: Db, cartId: string, now: number): Promise<LineRow[]> {
  return db.all<LineRow>(
    `SELECT ci.variant_id, ci.quantity, p.id product_id, p.name product_name, p.slug product_slug, p.condition, p.used_grade, p.category_id, k.parent_id parent_category_id,
            v.label variant_label, v.sku, v.stock_qty, v.is_active, p.status, v.price_minor, v.sale_price_minor, v.sale_starts_at, v.sale_ends_at, v.compare_at_minor,
            COALESCE((SELECT MAX(pr.percent_off) FROM promotion_products pp JOIN promotions pr ON pr.id = pp.promotion_id WHERE pp.product_id = p.id AND pr.is_active = 1 AND pr.starts_at <= ${now} AND pr.ends_at > ${now}), 0) promo_percent,
            m.object_key image_key, 0 warranty_months
     FROM cart_items ci
     JOIN product_variants v ON v.id = ci.variant_id
     JOIN products p ON p.id = v.product_id
     JOIN categories k ON k.id = p.category_id
     LEFT JOIN media_assets m ON m.id = COALESCE(v.image_asset_id, p.primary_image_id)
     WHERE ci.cart_id = ?
     ORDER BY ci.added_at`,
    cartId,
  );
}

export interface CartQuote {
  lines: (QuoteLine & {
    productName: string; productSlug: string; sku: string; variantLabel: string; condition: "new" | "used"; usedGrade: string;
    available: number; problem: string | null; imageUrl: string | null; warrantyMonths: number;
  })[];
  subtotal: number;
  discount: number;
  deliveryFee: number | null;
  vat: number;
  total: number;
  coupon: { code: string; name: string; discount: number; error: string | null } | null;
  shipping: ShippingQuote | null;
  deliveryNote: string;
  itemCount: number;
  ready: boolean;
}

export interface QuoteOptions { district?: string; service?: "standard" | "express" | "pickup"; couponCode?: string; phone?: string; forCheckout?: boolean }

/**
 * Prices the cart on the server. Quantities above stock and unpublished products are reported on
 * their lines, so the customer can fix them before paying.
 */
export async function quoteCart(c: Ctx, cart: CartRow | null, opts: QuoteOptions = {}): Promise<CartQuote> {
  const { db } = c.var;
  const now = Date.now();
  const { shop } = await getSettings(db);
  const rows = cart ? await cartLines(db, cart.id, now) : [];
  const lines = rows.map((r) => {
    const price = effectivePrice({ price_minor: r.price_minor, sale_price_minor: r.sale_price_minor, sale_starts_at: r.sale_starts_at, sale_ends_at: r.sale_ends_at, promo_percent: r.promo_percent, compare_at_minor: r.compare_at_minor }, now);
    let problem: string | null = null;
    if (!r.is_active || r.status !== "published") problem = "This item is no longer available.";
    else if (r.stock_qty <= 0) problem = "This item is sold out.";
    else if (r.quantity > r.stock_qty) problem = `Only ${r.stock_qty} left in stock.`;
    return {
      variantId: r.variant_id, productId: r.product_id, categoryId: r.category_id, parentCategoryId: r.parent_category_id, quantity: r.quantity,
      unit: price.unit, original: price.original, reduced: price.reduced, lineTotal: price.unit * r.quantity, discount: 0,
      productName: r.product_name, productSlug: r.product_slug, sku: r.sku, variantLabel: r.variant_label, condition: r.condition, usedGrade: r.used_grade,
      available: r.is_active && r.status === "published" ? r.stock_qty : 0, problem, imageUrl: r.image_key ? `/media/${r.image_key}` : null, warrantyMonths: r.warranty_months,
    };
  });
  const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
  const itemCount = lines.reduce((s, l) => s + l.quantity, 0);

  let coupon: CartQuote["coupon"] = null;
  let discount = 0;
  const code = (opts.couponCode ?? cart?.coupon_code ?? "").toUpperCase();
  if (code) {
    const row = await db.one<CouponRow>("SELECT * FROM coupons WHERE code = ?", code);
    if (!row) coupon = { code, name: "", discount: 0, error: "This code is not valid." };
    else {
      const usage = await db.one<{ n: number }>("SELECT COUNT(*) n FROM coupon_redemptions WHERE coupon_id = ? AND (customer_phone = ? OR (? IS NOT NULL AND user_id = ?))", row.id, opts.phone ?? "", c.var.user?.id ?? null, c.var.user?.id ?? null);
      const result = couponFor(row, lines, now, subtotal, usage?.n ?? 0);
      if (result.error) coupon = { code: row.code, name: row.name, discount: 0, error: result.error };
      else {
        discount = result.discount;
        spreadDiscount(lines, row, discount);
        coupon = { code: row.code, name: row.name, discount, error: null };
      }
    }
  }
  const afterDiscount = subtotal - discount;
  const shipping = shippingFor(shop, opts.district ?? "", opts.service ?? "standard", afterDiscount);
  const deliveryFee = shipping?.fee ?? null;
  const { vat, added } = vatFor(shop, afterDiscount);
  const total = afterDiscount + (deliveryFee ?? 0) + added;
  const ready = lines.length > 0 && lines.every((l) => !l.problem);
  return {
    lines, subtotal, discount, deliveryFee, vat, total, coupon, shipping,
    deliveryNote: shipping?.message ?? "",
    itemCount, ready,
  };
}

export async function adoptCouponCode(db: Db, cartId: string, code: string): Promise<void> {
  await db.run("UPDATE carts SET coupon_code = ?, updated_at = ? WHERE id = ?", code, Date.now(), cartId);
}

export const NO_CART: CartQuote = { lines: [], subtotal: 0, discount: 0, deliveryFee: null, vat: 0, total: 0, coupon: null, shipping: null, deliveryNote: "", itemCount: 0, ready: false };

export function assertPaymentMethod(shop: ShopSettings, method: PaymentMethod): void {
  if (!(PAYMENT_METHODS as readonly string[]).includes(method)) throw badRequest("Choose a payment method.", "PAYMENT_METHOD");
  if (method === "cod" && !shop.payments.cod.enabled) throw badRequest("Cash on delivery is not available right now.", "PAYMENT_DISABLED");
  if (method === "bank" && (!shop.payments.bank.enabled || !shop.payments.bank.accountNumber)) throw badRequest("Bank transfer is not available right now.", "PAYMENT_DISABLED");
  if (method !== "cod" && method !== "bank" && (!shop.payments[method].enabled || !shop.payments[method].number)) throw badRequest("This payment method is not available right now.", "PAYMENT_DISABLED");
}

