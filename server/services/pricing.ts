import { formatMoney } from "../../shared/domain";
import type { DeliveryZone, ShopSettings } from "../../shared/settings";
import { AppError } from "../lib/errors";

/** SQL that yields a variant's price right now: its sale price while the sale window is open, then any running promotion on its product. */
export function priceSql(variant: string, product: string, now: number): string {
  const base = `(CASE WHEN ${variant}.sale_price_minor IS NOT NULL AND (${variant}.sale_starts_at IS NULL OR ${variant}.sale_starts_at <= ${now}) AND (${variant}.sale_ends_at IS NULL OR ${variant}.sale_ends_at > ${now}) THEN ${variant}.sale_price_minor ELSE ${variant}.price_minor END)`;
  const promo = `COALESCE((SELECT MAX(pr.percent_off) FROM promotion_products pp JOIN promotions pr ON pr.id = pp.promotion_id WHERE pp.product_id = ${product}.id AND pr.is_active = 1 AND pr.starts_at <= ${now} AND pr.ends_at > ${now}), 0)`;
  return `(CASE WHEN ${promo} > 0 THEN MIN(${base}, (${base} * (100 - ${promo})) / 100) ELSE ${base} END)`;
}

export interface PriceInput {
  price_minor: number;
  sale_price_minor: number | null;
  sale_starts_at: number | null;
  sale_ends_at: number | null;
  promo_percent: number;
  compare_at_minor: number | null;
}

/** The same rule as priceSql, evaluated in code for carts and checkout. Prices are never taken from the browser. */
export function effectivePrice(row: PriceInput, now: number): { unit: number; original: number; reduced: boolean } {
  const saleOn = row.sale_price_minor !== null && (row.sale_starts_at === null || row.sale_starts_at <= now) && (row.sale_ends_at === null || row.sale_ends_at > now);
  const base = saleOn ? row.sale_price_minor! : row.price_minor;
  const unit = row.promo_percent > 0 ? Math.min(base, Math.floor((base * (100 - row.promo_percent)) / 100)) : base;
  const original = Math.max(row.compare_at_minor ?? 0, row.price_minor);
  return { unit, original: original > unit ? original : unit, reduced: unit < original };
}

export interface CouponRow {
  id: string; code: string; name: string; kind: "fixed" | "percent"; value: number; min_subtotal_minor: number; max_discount_minor: number | null;
  scope: "all" | "category" | "product"; scope_id: string; starts_at: number | null; ends_at: number | null; usage_limit: number | null;
  per_customer_limit: number | null; used_count: number; is_active: number;
}

export interface QuoteLine {
  variantId: string; productId: string; categoryId: string; parentCategoryId: string | null; quantity: number; unit: number; original: number; reduced: boolean; lineTotal: number; discount: number;
}

/** Share of a coupon for one line. Each line gets a fair part, and the last line takes the rounding. */
export function couponFor(coupon: CouponRow, lines: QuoteLine[], now: number, subtotal: number, phoneUsage: number): { discount: number; error: string | null; eligible: number } {
  const inScope = (l: QuoteLine) => coupon.scope === "all" || (coupon.scope === "product" ? l.productId === coupon.scope_id : l.categoryId === coupon.scope_id || l.parentCategoryId === coupon.scope_id);
  const eligible = lines.filter(inScope).reduce((sum, l) => sum + l.lineTotal, 0);
  if (!coupon.is_active) return { discount: 0, error: "This code is no longer active.", eligible };
  if (coupon.starts_at && coupon.starts_at > now) return { discount: 0, error: "This code is not active yet.", eligible };
  if (coupon.ends_at && coupon.ends_at <= now) return { discount: 0, error: "This code has expired.", eligible };
  if (coupon.usage_limit !== null && coupon.used_count >= coupon.usage_limit) return { discount: 0, error: "This code has been used up.", eligible };
  if (coupon.per_customer_limit !== null && phoneUsage >= coupon.per_customer_limit) return { discount: 0, error: "You have already used this code the maximum number of times.", eligible };
  if (subtotal < coupon.min_subtotal_minor) return { discount: 0, error: `Spend ${formatMoney(coupon.min_subtotal_minor)} or more to use this code.`, eligible };
  if (eligible <= 0) return { discount: 0, error: "This code does not apply to the items in your cart.", eligible };
  let discount = coupon.kind === "fixed" ? Math.min(coupon.value, eligible) : Math.floor((eligible * coupon.value) / 100);
  if (coupon.max_discount_minor !== null) discount = Math.min(discount, coupon.max_discount_minor);
  return { discount: Math.max(0, Math.min(discount, eligible)), error: null, eligible };
}

export function spreadDiscount(lines: QuoteLine[], coupon: CouponRow, discount: number): void {
  let left = discount;
  const eligible = lines.filter((l) => coupon.scope === "all" || (coupon.scope === "product" ? l.productId === coupon.scope_id : l.categoryId === coupon.scope_id || l.parentCategoryId === coupon.scope_id));
  const total = eligible.reduce((s, l) => s + l.lineTotal, 0);
  eligible.forEach((l, i) => {
    const share = i === eligible.length - 1 ? left : Math.floor((discount * l.lineTotal) / Math.max(total, 1));
    l.discount = Math.min(share, l.lineTotal);
    left -= l.discount;
  });
}

export interface ShippingQuote {
  method: "courier" | "pickup";
  zoneId: string;
  zoneName: string;
  service: "standard" | "express" | "pickup";
  fee: number | null;
  standardFee: number | null;
  freeApplied: boolean;
  eta: string;
  message: string;
}

/** Works out the delivery charge for a district and service. Pickup is free and only if the shop offers it. */
export function shippingFor(shop: ShopSettings, district: string, service: "standard" | "express" | "pickup", subtotalAfterDiscount: number): ShippingQuote | null {
  if (service === "pickup") {
    if (!shop.delivery.pickupEnabled) return null;
    return { method: "pickup", zoneId: "pickup", zoneName: "Store pickup", service, fee: 0, standardFee: 0, freeApplied: false, eta: shop.delivery.pickupHours || "Ready after confirmation", message: shop.delivery.pickupAddress };
  }
  const zone: DeliveryZone | undefined = shop.delivery.zones.find((z) => district && z.districts.includes(district)) ?? shop.delivery.zones.find((z) => z.districts.includes("*"));
  if (!zone) return null;
  if (!district) {
    return { method: "courier", zoneId: zone.id, zoneName: zone.name, service, fee: null, standardFee: null, freeApplied: false, eta: "", message: "Choose a district to see the delivery charge." };
  }
  // Settings hold whole taka; every amount the engine uses is paisa (minor units).
  const freeAbove = zone.freeAbove * 100;
  const freeApplied = service === "standard" && freeAbove > 0 && subtotalAfterDiscount >= freeAbove;
  const raw = (service === "express" ? zone.expressFee : zone.standardFee) * 100;
  return {
    method: "courier", zoneId: zone.id, zoneName: zone.name, service,
    fee: freeApplied ? 0 : raw, standardFee: zone.standardFee * 100, freeApplied,
    eta: service === "express" ? zone.expressEta : zone.standardEta,
    message: "",
  };
}

/** VAT is shown as included in the price, or added on top, depending on settings. */
export function vatFor(shop: ShopSettings, taxable: number): { vat: number; added: number } {
  const pct = shop.currency.vatPercent;
  if (pct <= 0) return { vat: 0, added: 0 };
  if (shop.currency.vatIncluded) return { vat: Math.round((taxable * pct) / (100 + pct)), added: 0 };
  const added = Math.round((taxable * pct) / 100);
  return { vat: added, added };
}

export function assertMoney(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new AppError(400, "AMOUNT", "The amount is not valid.");
}
