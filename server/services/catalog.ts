import { CONDITIONS, MAIN_CATEGORY_SLUGS, USED_GRADE_LABEL, type UsedGrade } from "../../shared/domain";
import { MAX_PAGE_SIZE } from "../../shared/domain";
import type { Db } from "../lib/db";
import { likeTerm } from "../lib/db";
import { priceSql, effectivePrice } from "./pricing";

export const SORTS = ["newest", "price_asc", "price_desc", "popular", "best_sellers", "rating"] as const;
export type Sort = (typeof SORTS)[number];

export interface ListFilters {
  q?: string; category?: string; condition?: string; brand?: string; minPrice?: number; maxPrice?: number; inStock?: boolean; sort?: Sort;
  badge?: string; specs?: Record<string, string[]>; page: number; pageSize: number;
}

export interface CardRow {
  id: string; slug: string; name: string; model: string; condition: "new" | "used"; used_grade: string; badge: string;
  is_new_arrival: number; is_best_seller: number; is_featured: number; category_slug: string; category_name: string; parent_slug: string | null;
  brand_name: string | null; brand_slug: string | null; image_key: string | null; min_price: number | null; max_compare: number | null;
  stock: number | null; sold: number; rating_avg: number | null; rating_count: number; published_at: number | null; summary: string; warranty_months: number;
  battery_health: number | null; has_sale: number;
}

export interface Card {
  id: string; slug: string; name: string; model: string; condition: "new" | "used"; usedGrade: string | null; usedGradeLabel: string | null; badge: string;
  isNewArrival: boolean; isBestSeller: boolean; isFeatured: boolean; category: { slug: string; name: string; parentSlug: string | null };
  brand: { name: string; slug: string } | null; imageUrl: string | null; price: number | null; compareAt: number | null; onSale: boolean;
  inStock: boolean; lowStock: boolean; rating: { average: number | null; count: number }; summary: string; batteryHealth: number | null; warrantyMonths: number;
}

const cardOf = (r: CardRow): Card => ({
  id: r.id, slug: r.slug, name: r.name, model: r.model, condition: r.condition, usedGrade: r.used_grade || null,
  usedGradeLabel: r.used_grade ? USED_GRADE_LABEL[r.used_grade as UsedGrade] ?? null : null,
  badge: r.badge, isNewArrival: Boolean(r.is_new_arrival), isBestSeller: Boolean(r.is_best_seller), isFeatured: Boolean(r.is_featured),
  category: { slug: r.category_slug, name: r.category_name, parentSlug: r.parent_slug },
  brand: r.brand_name && r.brand_slug ? { name: r.brand_name, slug: r.brand_slug } : null,
  imageUrl: r.image_key ? `/media/${r.image_key}` : null,
  price: r.min_price, compareAt: r.max_compare !== null && r.min_price !== null && r.max_compare > r.min_price ? r.max_compare : null,
  onSale: Boolean(r.has_sale) || (r.max_compare !== null && r.min_price !== null && r.max_compare > r.min_price),
  inStock: (r.stock ?? 0) > 0, lowStock: (r.stock ?? 0) > 0 && (r.stock ?? 0) <= 2,
  rating: { average: r.rating_avg === null ? null : Math.round(r.rating_avg * 10) / 10, count: r.rating_count },
  summary: r.summary, batteryHealth: r.battery_health, warrantyMonths: r.warranty_months,
});
export { cardOf };

/** Columns for a product card. The clock is a number interpolated into the SQL, so no placeholders can drift out of order. */
function cardSelect(now: number): string {
  const t = Math.trunc(now);
  return `
  p.id, p.slug, p.name, p.model, p.condition, p.used_grade, p.badge, p.is_new_arrival, p.is_best_seller, p.is_featured, p.published_at, p.created_at, p.summary, p.warranty_months, p.battery_health,
  k.slug category_slug, k.name category_name, pk.slug parent_slug, b.name brand_name, b.slug brand_slug,
  COALESCE(pm.object_key, (SELECT m.object_key FROM product_images pi JOIN media_assets m ON m.id = pi.asset_id WHERE pi.product_id = p.id ORDER BY pi.position LIMIT 1)) image_key,
  (SELECT MIN(${priceSql("v", "p", t)}) FROM product_variants v WHERE v.product_id = p.id AND v.is_active = 1) min_price,
  (SELECT MAX(COALESCE(v.compare_at_minor, v.price_minor)) FROM product_variants v WHERE v.product_id = p.id AND v.is_active = 1) max_compare,
  (SELECT SUM(v.stock_qty) FROM product_variants v WHERE v.product_id = p.id AND v.is_active = 1) stock,
  (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.product_id = p.id AND o.status NOT IN ('cancelled')) sold,
  (SELECT AVG(r.rating) FROM reviews r WHERE r.product_id = p.id AND r.status = 'approved') rating_avg,
  (SELECT COUNT(*) FROM reviews r WHERE r.product_id = p.id AND r.status = 'approved') rating_count,
  ((SELECT COUNT(*) FROM promotion_products pp JOIN promotions pr ON pr.id = pp.promotion_id WHERE pp.product_id = p.id AND pr.is_active = 1 AND pr.starts_at <= ${t} AND pr.ends_at > ${t}) +
  (SELECT COUNT(*) FROM product_variants v WHERE v.product_id = p.id AND v.is_active = 1 AND v.sale_price_minor IS NOT NULL AND (v.sale_starts_at IS NULL OR v.sale_starts_at <= ${t}) AND (v.sale_ends_at IS NULL OR v.sale_ends_at > ${t}))) has_sale`;
}

const JOINS = `FROM products p JOIN categories k ON k.id = p.category_id LEFT JOIN categories pk ON pk.id = k.parent_id LEFT JOIN brands b ON b.id = p.brand_id LEFT JOIN media_assets pm ON pm.id = p.primary_image_id`;

export async function listProducts(db: Db, f: ListFilters, now: number, includeHidden = false): Promise<{ items: Card[]; total: number }> {
  const select = cardSelect(now);
  const where: string[] = [includeHidden ? "1 = 1" : "p.status = 'published'"];
  const args: (string | number)[] = [];
  if (f.category) {
    where.push("(k.slug = ? OR pk.slug = ?)");
    args.push(f.category, f.category);
  }
  if (f.condition && (CONDITIONS as readonly string[]).includes(f.condition)) {
    where.push("p.condition = ?");
    args.push(f.condition);
  }
  if (f.brand) {
    where.push(`b.slug IN (SELECT value FROM json_each(?))`);
    args.push(JSON.stringify(f.brand.split(",").slice(0, 20)));
  }
  if (f.q) {
    const term = likeTerm(f.q);
    where.push(`(p.name LIKE ? ESCAPE '\\' OR p.model LIKE ? ESCAPE '\\' OR b.name LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM product_variants sv WHERE sv.product_id = p.id AND sv.sku LIKE ? ESCAPE '\\'))`);
    args.push(term, term, term, term);
  }
  if (f.badge === "sale") where.push(`(EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.is_active = 1 AND v.sale_price_minor IS NOT NULL AND (v.sale_starts_at IS NULL OR v.sale_starts_at <= ${Math.trunc(now)}) AND (v.sale_ends_at IS NULL OR v.sale_ends_at > ${Math.trunc(now)})))`);
  if (f.badge === "new") where.push("p.is_new_arrival = 1");
  if (f.badge === "best") where.push("p.is_best_seller = 1");
  if (f.badge === "featured") where.push("p.is_featured = 1");
  if (f.inStock) where.push("EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.is_active = 1 AND v.stock_qty > 0)");
  for (const [key, values] of Object.entries(f.specs ?? {})) {
    if (!values.length) continue;
    where.push(`EXISTS (SELECT 1 FROM product_specs ps WHERE ps.product_id = p.id AND ps.spec_key = ? AND ps.value_text IN (SELECT value FROM json_each(?)))`);
    args.push(key, JSON.stringify(values));
  }
  const priceWhere = (min?: number, max?: number) => {
    const parts: string[] = [];
    if (min !== undefined) { parts.push("listed.min_price >= ?"); args.push(min); }
    if (max !== undefined) { parts.push("listed.min_price <= ?"); args.push(max); }
    return parts;
  };
  const having = priceWhere(f.minPrice, f.maxPrice);
  const order: Record<Sort, string> = {
    newest: "COALESCE(listed.published_at, 0) DESC, listed.created_at DESC, listed.id",
    price_asc: "listed.min_price ASC, listed.id",
    price_desc: "listed.min_price DESC, listed.id",
    popular: "listed.sold DESC, listed.is_featured DESC, COALESCE(listed.published_at, 0) DESC, listed.id",
    best_sellers: "listed.is_best_seller DESC, listed.sold DESC, COALESCE(listed.published_at, 0) DESC, listed.id",
    rating: "listed.rating_avg DESC, listed.rating_count DESC, listed.id",
  };
  const sort = f.sort && order[f.sort] ? f.sort : "newest";
  const whereSql = where.join(" AND ");
  const outer = `SELECT * FROM (SELECT ${select} ${JOINS} WHERE ${whereSql}) AS listed ${having.length ? `WHERE ${having.join(" AND ")}` : ""}`;
  const countRow = await db.one<{ n: number }>(`SELECT COUNT(*) n FROM (${outer}) AS counted`, ...args);
  const rows = await db.all<CardRow>(`${outer} ORDER BY ${order[sort]} LIMIT ? OFFSET ?`, ...args, f.pageSize, (f.page - 1) * f.pageSize);
  return { items: rows.map(cardOf), total: countRow?.n ?? 0 };
}

export async function productDetail(db: Db, slug: string, now: number, includeHidden = false) {
  const row = await db.one<Record<string, unknown> & { id: string; status: string; category_id: string; brand_id: string | null }>(
    `SELECT p.*, p.condition_notes AS used_notes, k.slug category_slug, k.name category_name, k.parent_id parent_category_id, pk.slug parent_slug, pk.name parent_name, b.name brand_name, b.slug brand_slug, b.description brand_description,
            (SELECT AVG(r.rating) FROM reviews r WHERE r.product_id = p.id AND r.status = 'approved') rating_avg,
            (SELECT COUNT(*) FROM reviews r WHERE r.product_id = p.id AND r.status = 'approved') rating_count,
            (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.product_id = p.id AND o.status NOT IN ('cancelled')) sold
     FROM products p JOIN categories k ON k.id = p.category_id LEFT JOIN categories pk ON pk.id = k.parent_id LEFT JOIN brands b ON b.id = p.brand_id WHERE p.slug = ?`, slug);
  if (!row || (!includeHidden && row.status !== "published")) return null;
  const [images, variants, specs, reviews, related] = await Promise.all([
    db.all<{ id: string; alt_text: string; object_key: string; position: number }>(
      "SELECT pi.id, pi.alt_text, m.object_key, pi.position FROM product_images pi JOIN media_assets m ON m.id = pi.asset_id WHERE pi.product_id = ? ORDER BY pi.position, pi.created_at", row.id),
    db.all<Record<string, unknown>>(
      `SELECT v.id, v.sku, v.label, v.color, v.storage, v.ram, v.price_minor, v.compare_at_minor, v.sale_price_minor, v.sale_starts_at, v.sale_ends_at, v.stock_qty, v.low_stock_threshold, v.is_active, v.position,
              ${priceSql("v", "p", now)} effective, m.object_key image_key
       FROM product_variants v JOIN products p ON p.id = v.product_id LEFT JOIN media_assets m ON m.id = v.image_asset_id WHERE v.product_id = ? ORDER BY v.position, v.created_at`, row.id),
    db.all<{ key: string; label: string; unit: string; value_type: string; value_text: string; value_num: number | null; is_comparable: number; position: number }>(
      `SELECT sd.key, sd.label, sd.unit, sd.value_type, ps.value_text, ps.value_num, cs.is_comparable, cs.position
       FROM product_specs ps JOIN spec_definitions sd ON sd.key = ps.spec_key JOIN category_specs cs ON cs.spec_key = sd.key AND cs.category_id = ?
       WHERE ps.product_id = ? AND ps.value_text <> '' ORDER BY cs.position`, row.category_id, row.id),
    db.all<{ id: string; rating: number; title: string; body: string; created_at: number; name: string; photos: string }>(
      `SELECT r.id, r.rating, r.title, r.body, r.created_at, substr(u.full_name, 1, 1) || '.' name,
              COALESCE((SELECT json_group_array(ri.asset_id) FROM review_images ri WHERE ri.review_id = r.id), '[]') photos
       FROM reviews r JOIN users u ON u.id = r.user_id WHERE r.product_id = ? AND r.status = 'approved' ORDER BY r.created_at DESC LIMIT 10`, row.id),
    db.all<CardRow>(
      `SELECT ${cardSelect(now)} FROM products p JOIN categories k ON k.id = p.category_id LEFT JOIN categories pk ON pk.id = k.parent_id LEFT JOIN brands b ON b.id = p.brand_id LEFT JOIN media_assets pm ON pm.id = p.primary_image_id WHERE p.status = 'published' AND p.id <> ? AND (k.id = ? OR k.parent_id = ? OR k.parent_id = ?) ORDER BY p.is_featured DESC, COALESCE(p.published_at, 0) DESC LIMIT 4`,
      row.id, row.category_id, row.category_id, String(row.parent_category_id ?? "")),
  ]);
  return { row, images, variants, specs, reviews, related: related.map(cardOf) };
}

export const variantPrice = (v: { price_minor: number; sale_price_minor: number | null; sale_starts_at: number | null; sale_ends_at: number | null; compare_at_minor: number | null }, now: number) =>
  effectivePrice({ ...v, promo_percent: 0 }, now);

export async function categoryTree(db: Db) {
  const rows = await db.all<{ id: string; parent_id: string | null; name: string; slug: string; description: string; position: number; count: number }>(
    `SELECT k.id, k.parent_id, k.name, k.slug, k.description, k.position,
            (SELECT COUNT(*) FROM products p WHERE p.status = 'published' AND (p.category_id = k.id OR p.category_id IN (SELECT c2.id FROM categories c2 WHERE c2.parent_id = k.id))) count
     FROM categories k WHERE k.is_active = 1 ORDER BY k.position, k.name`);
  const mains = rows.filter((r) => !r.parent_id && (MAIN_CATEGORY_SLUGS as readonly string[]).includes(r.slug));
  return mains.map((m) => ({ ...m, children: rows.filter((r) => r.parent_id === m.id).map((x) => ({ id: x.id, name: x.name, slug: x.slug, count: x.count })) }));
}

export async function brandList(db: Db) {
  return db.all<{ id: string; name: string; slug: string; description: string; is_featured: number; logo_key: string | null; count: number }>(
    `SELECT b.id, b.name, b.slug, b.description, b.is_featured, m.object_key logo_key,
            (SELECT COUNT(*) FROM products p WHERE p.brand_id = b.id AND p.status = 'published') count
     FROM brands b LEFT JOIN media_assets m ON m.id = b.logo_asset_id WHERE b.is_active = 1 ORDER BY b.is_featured DESC, count DESC, b.name`);
}

export const clampPage = (n: unknown, fallback: number) => Math.min(Math.max(Math.trunc(Number(n)) || fallback, 1), 500);
export const clampSize = (n: unknown, fallback = 24) => Math.min(Math.max(Math.trunc(Number(n)) || fallback, 1), MAX_PAGE_SIZE);

/** Cards for a list of product ids, in the order given. Unpublished products drop out. */
export async function productCards(db: Db, ids: string[], now: number): Promise<Card[]> {
  if (!ids.length) return [];
  const rows = await db.all<CardRow>(`SELECT ${cardSelect(now)} ${JOINS} WHERE p.status = 'published' AND p.id IN (${ids.map(() => "?").join(",")})`, ...ids);
  const byId = new Map(rows.map((r) => [r.id, cardOf(r)] as const));
  return ids.flatMap((i) => byId.get(i) ?? []);
}
