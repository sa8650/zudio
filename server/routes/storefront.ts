import { Hono } from "hono";
import type { AppEnv, Ctx } from "../env";
import { notFound } from "../lib/errors";
import { limit } from "../lib/ratelimit";
import { getSettings } from "../lib/settings";
import { brandList, categoryTree, clampPage, clampSize, listProducts, productDetail, SORTS, type Sort } from "../services/catalog";
import { mediaUrl } from "../lib/media";

export const storefront = new Hono<AppEnv>();

const num = (v: string | undefined) => (v === undefined || v === "" ? undefined : Math.max(0, Math.trunc(Number(v))) || undefined);
const bool = (v: string | undefined) => v === "1" || v === "true";

function filtersOf(c: Ctx) {
  const q = c.req.query();
  return {
    q: (q.q ?? "").slice(0, 80),
    category: /^[a-z0-9-]{2,60}$/.test(q.category ?? "") ? q.category : undefined,
    condition: q.condition === "new" || q.condition === "used" ? q.condition : undefined,
    brand: (q.brand ?? "").replace(/[^a-z0-9,-]/g, "").slice(0, 200) || undefined,
    minPrice: num(q.minPrice), maxPrice: num(q.maxPrice),
    inStock: bool(q.inStock),
    sort: ((SORTS as readonly string[]).includes(q.sort ?? "") ? q.sort : "newest") as Sort,
    badge: ["sale", "new", "best", "featured"].includes(q.badge ?? "") ? q.badge : undefined,
    page: clampPage(q.page, 1), pageSize: clampSize(q.pageSize),
  };
}

storefront.get("/catalog/products", async (c) => {
  await limit(c, "search", c.req.header("cf-connecting-ip") ?? "anon");
  const f = filtersOf(c);
  const { items, total } = await listProducts(c.var.db, { ...f, page: f.page, pageSize: f.pageSize }, Date.now());
  return c.json({ items, total, page: f.page, pageSize: f.pageSize, pages: Math.max(1, Math.ceil(total / f.pageSize)) });
});

storefront.get("/catalog/products/:slug", async (c) => {
  const detail = await productDetail(c.var.db, c.req.param("slug"), Date.now());
  if (!detail) throw notFound("Product");
  const { row, images, variants, specs, reviews, related } = detail;
  return c.json({
    product: {
      id: row.id, slug: row.slug, name: row.name, model: row.model, condition: row.condition, usedGrade: row.used_grade || null,
      badge: row.badge, summary: row.summary, description: row.description, warrantyMonths: row.warranty_months,
      batteryHealth: row.battery_health, rating: { average: row.rating_avg === null ? null : Math.round(Number(row.rating_avg) * 10) / 10, count: row.rating_count },
      sold: row.sold, category: { slug: row.category_slug, name: row.category_name, parentSlug: row.parent_slug, parentName: row.parent_name },
      brand: row.brand_name ? { name: row.brand_name, slug: row.brand_slug, description: row.brand_description } : null,
      seoTitle: row.seo_title, seoDescription: row.seo_description, status: row.status, usedNotes: row.used_notes,
    },
    images: images.map((i) => ({ id: i.id, alt: i.alt_text, url: mediaUrl(i.object_key) })),
    variants: variants.map((v) => ({
      id: v.id, sku: v.sku, label: v.label, color: v.color, storage: v.storage, ram: v.ram, price: v.effective, compareAt: v.compare_at_minor,
      inStock: Number(v.stock_qty) > 0, lowStock: Number(v.stock_qty) > 0 && Number(v.stock_qty) <= Number(v.low_stock_threshold),
      imageUrl: mediaUrl((v.image_key as string) ?? null), onSale: Boolean(v.sale_price_minor), active: Boolean(v.is_active),
    })).filter((v) => v.active),
    specs: specs.map((s) => ({ key: s.key, label: s.label, unit: s.unit, value: s.value_text, comparable: Boolean(s.is_comparable) })),
    reviews: reviews.map((r) => ({ id: r.id, rating: r.rating, title: r.title, body: r.body, author: r.name, createdAt: r.created_at, photos: JSON.parse(r.photos || "[]") as string[] })),
    related,
  });
});

storefront.get("/catalog/categories", async (c) => c.json({ categories: await categoryTree(c.var.db) }));
storefront.get("/catalog/brands", async (c) => c.json({ brands: (await brandList(c.var.db)).map((b) => ({ ...b, logoUrl: mediaUrl(b.logo_key) })) }));

storefront.get("/home", async (c) => {
  const now = Date.now();
  const [featured, fresh, best, sale, categories, brands] = await Promise.all([
    listProducts(c.var.db, { ...base(), badge: "featured", pageSize: 8 }, now),
    listProducts(c.var.db, { ...base(), sort: "newest", badge: "new", pageSize: 8 }, now),
    listProducts(c.var.db, { ...base(), sort: "best_sellers", badge: "best", pageSize: 8 }, now),
    listProducts(c.var.db, { ...base(), badge: "sale", pageSize: 8 }, now),
    categoryTree(c.var.db),
    brandList(c.var.db),
  ]);
  const { site } = await getSettings(c.var.db);
  return c.json({
    banners: await c.var.db.all<{ id: string; title: string; subtitle: string; cta_label: string; link_url: string; object_key: string | null }>(
      `SELECT b.id, b.title, b.subtitle, b.cta_label, b.link_url, m.object_key FROM homepage_banners b LEFT JOIN media_assets m ON m.id = b.image_asset_id WHERE b.placement = 'hero' AND b.is_active = 1 AND (b.starts_at IS NULL OR b.starts_at <= ?) AND (b.ends_at IS NULL OR b.ends_at > ?) ORDER BY b.position LIMIT 6`, now, now)
      .then((rows) => rows.map((r) => ({ id: r.id, title: r.title, subtitle: r.subtitle, ctaLabel: r.cta_label, ctaLink: r.link_url, imageUrl: mediaUrl(r.object_key) }))),
    sections: { featured: featured.items, newArrivals: fresh.items, bestSellers: best.items, onSale: sale.items },
    categories, brands: brands.slice(0, 12).map((b) => ({ ...b, logoUrl: mediaUrl(b.logo_key) })),
    announcement: site.navigation.announcementEnabled ? { text: site.navigation.announcementText, link: site.navigation.announcementLink } : null,
  });
});

const base = () => ({ q: "", page: 1, pageSize: 8, sort: "newest" as Sort, inStock: false, specs: undefined });
