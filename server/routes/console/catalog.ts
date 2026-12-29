import { Hono } from "hono";
import { z } from "zod";
import { MAIN_CATEGORY_SLUGS, PRODUCT_STATUSES, type ProductStatus } from "../../../shared/domain";
import type { AppEnv, Ctx } from "../../env";
import { newId, randomCode } from "../../lib/crypto";
import { badRequest, conflict, notFound } from "../../lib/errors";
import { assertAssets } from "../../lib/media";
import { requirePermission, requireUser } from "../../lib/session";
import { audit, auditStmt } from "../../lib/audit";
import { id, minor, optionalText, readBody, text } from "../../lib/validate";
import { readPage, paged, likeTerm, type Db } from "../../lib/db";
import { mediaUrl } from "../../lib/media";

export const consoleCatalog = new Hono<AppEnv>();

const slugify = (v: string): string => v.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "item";
const slugPattern = z.string().trim().min(2).max(80).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lowercase letters, digits and single dashes.");
const sku = z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, "Use letters, digits, dots and dashes for the SKU.");
const nullableMinor = minor.nullable().optional().default(null);
const nullableTime = z.number().int().positive().nullable().optional().default(null);

const variantSchema = z.object({
  id: z.string().max(60).nullable().optional().default(null),
  sku,
  label: optionalText(80),
  color: optionalText(40),
  storage: optionalText(20),
  ram: optionalText(20),
  priceMinor: minor.min(1, "Enter a price above zero."),
  compareAtMinor: nullableMinor,
  salePriceMinor: nullableMinor,
  saleStartsAt: nullableTime,
  saleEndsAt: nullableTime,
  stockQty: z.number().int().min(0).max(100000).optional().default(0),
  lowStockThreshold: z.number().int().min(0).max(1000).default(2),
  isActive: z.boolean().default(true),
  imageAssetId: z.string().max(60).nullable().optional().default(null),
});

const productSchema = z.object({
  name: text("Product name", 3, 160),
  slug: slugPattern.optional(),
  model: optionalText(80),
  categoryId: id,
  brandId: id.nullable().optional().default(null),
  condition: z.enum(["new", "used"]),
  usedGrade: z.enum(["", "like_new", "good", "fair"]).default(""),
  batteryHealth: z.number().int().min(0).max(100).nullable().optional().default(null),
  conditionNotes: optionalText(1000),
  physicalCondition: optionalText(300),
  defects: optionalText(500),
  repairHistory: optionalText(500),
  hasOriginalBox: z.boolean().default(false),
  includedAccessories: optionalText(500),
  compatibility: optionalText(500),
  summary: optionalText(300),
  description: optionalText(8000),
  warrantyMonths: z.number().int().min(0).max(120).default(0),
  status: z.enum(PRODUCT_STATUSES),
  badge: z.enum(["", "new", "sale", "hot", "limited"]).default(""),
  isFeatured: z.boolean().default(false),
  isNewArrival: z.boolean().default(false),
  isBestSeller: z.boolean().default(false),
  seoTitle: optionalText(70),
  seoDescription: optionalText(160),
  images: z.array(z.object({ id: z.string().max(60), alt: optionalText(160) })).max(10).default([]),
  specs: z.record(z.string().max(40), z.string().trim().max(200)).default({}),
  variants: z.array(variantSchema).min(1, "Add at least one variant.").max(30),
});
export type ProductInput = z.infer<typeof productSchema>;

/** Rules that depend on more than one field. Returns the first problem as a readable message. */
function productProblem(p: ProductInput): string | null {
  if (p.condition === "new" && p.usedGrade) return "New products cannot have a used grade. Set the condition to used, or clear the grade.";
  if (p.condition === "used" && !p.usedGrade) return "Used products need a grade so buyers know what they are getting.";
  if (p.condition === "used" && !p.conditionNotes.trim()) return "Describe the condition of used products in the condition notes.";
  for (const v of p.variants) {
    if (v.salePriceMinor !== null && v.salePriceMinor >= v.priceMinor) return `The sale price of ${v.sku} must be lower than its price.`;
    if (v.compareAtMinor !== null && v.compareAtMinor < v.priceMinor) return `The compare-at price of ${v.sku} must not be lower than its price.`;
    if (v.saleStartsAt !== null && v.saleEndsAt !== null && v.saleEndsAt <= v.saleStartsAt) return `The sale of ${v.sku} must end after it starts.`;
  }
  const skus = p.variants.map((v) => v.sku.toLowerCase());
  if (new Set(skus).size !== skus.length) return "Two variants use the same SKU.";
  const ids = p.variants.map((v) => v.id).filter(Boolean);
  if (new Set(ids).size !== ids.length) return "A variant appears twice.";
  return null;
}

async function publishProblem(db: Db, p: ProductInput): Promise<string | null> {
  if (p.status !== "published") return null;
  if (!p.images.length) return "Add at least one photo before publishing.";
  if (!p.variants.some((v) => v.isActive)) return "Keep at least one variant active before publishing.";
  const cat = await db.one<{ parent_id: string | null }>("SELECT parent_id FROM categories WHERE id = ? AND is_active = 1", p.categoryId);
  if (!cat) return "Choose an active category.";
  return null;
}

/** Looks at the category's allowed specs and returns only those, checking numbers where the spec is numeric. */
async function validSpecs(db: Db, categoryId: string, specs: Record<string, string>): Promise<{ key: string; text: string; num: number | null }[] | string> {
  const allowed = await db.all<{ key: string; value_type: string; label: string }>(
    "SELECT sd.key, sd.value_type, sd.label FROM category_specs cs JOIN spec_definitions sd ON sd.key = cs.spec_key WHERE cs.category_id = ?", categoryId);
  const byKey = new Map(allowed.map((a) => [a.key, a]));
  const out: { key: string; text: string; num: number | null }[] = [];
  for (const [key, value] of Object.entries(specs)) {
    if (!value) continue;
    const def = byKey.get(key);
    if (!def) return `"${key}" is not a specification for this category.`;
    const num = def.value_type === "number" ? Number(value) : null;
    if (def.value_type === "number" && !Number.isFinite(num)) return `${def.label} must be a number.`;
    out.push({ key, text: value, num });
  }
  return out;
}

async function uniqueSlug(db: Db, base: string, exceptId: string | null): Promise<string> {
  const taken = await db.one<{ id: string }>("SELECT id FROM products WHERE slug = ? AND id <> ?", base, exceptId ?? "");
  return taken ? `${base}-${randomCode(4).toLowerCase()}` : base;
}

// ---------------------------------------------------------------- products

consoleCatalog.get("/products", async (c) => {
  requirePermission(c, "catalog.manage");
  const q = c.req.query();
  const pg = readPage(q, 25, 100);
  const where: string[] = ["1 = 1"];
  const args: (string | number)[] = [];
  if (q.status && (PRODUCT_STATUSES as readonly string[]).includes(q.status)) { where.push("p.status = ?"); args.push(q.status); }
  if (q.condition === "new" || q.condition === "used") { where.push("p.condition = ?"); args.push(q.condition); }
  if (q.q) { where.push("(p.name LIKE ? ESCAPE '\\' OR p.slug LIKE ? ESCAPE '\\' OR p.model LIKE ? ESCAPE '\\')"); const t = likeTerm(q.q); args.push(t, t, t); }
  if (q.stock === "out") where.push("COALESCE((SELECT SUM(stock_qty) FROM product_variants v WHERE v.product_id = p.id AND v.is_active = 1), 0) = 0");
  if (q.stock === "low") where.push("EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.is_active = 1 AND v.stock_qty <= v.low_stock_threshold)");
  const whereSql = where.join(" AND ");
  const total = await c.var.db.one<{ n: number }>(`SELECT COUNT(*) n FROM products p WHERE ${whereSql}`, ...args);
  const rows = await c.var.db.all<Record<string, unknown>>(
    `SELECT p.id, p.slug, p.name, p.model, p.status, p.condition, p.used_grade, p.badge, p.is_featured, p.updated_at, k.name category_name, b.name brand_name, m.object_key image_key,
            (SELECT COUNT(*) FROM product_variants v WHERE v.product_id = p.id) variant_count,
            (SELECT COALESCE(SUM(stock_qty),0) FROM product_variants v WHERE v.product_id = p.id AND v.is_active = 1) stock,
            (SELECT MIN(price_minor) FROM product_variants v WHERE v.product_id = p.id AND v.is_active = 1) price
     FROM products p JOIN categories k ON k.id = p.category_id LEFT JOIN brands b ON b.id = p.brand_id LEFT JOIN media_assets m ON m.id = p.primary_image_id
     WHERE ${whereSql} ORDER BY p.updated_at DESC LIMIT ? OFFSET ?`, ...args, pg.pageSize, pg.offset);
  return c.json(paged(rows.map(({ image_key, ...r }) => ({ ...r, imageUrl: mediaUrl(image_key as string | null) })), total?.n ?? 0, pg));
});

/** Everything the product editor needs in one request: the product, its categories, brands, and the specs allowed for its category. */
consoleCatalog.get("/products/:id", async (c) => {
  requirePermission(c, "catalog.manage");
  const pid = c.req.param("id");
  const p = await c.var.db.one<Record<string, unknown>>("SELECT * FROM products WHERE id = ?", pid);
  if (!p) throw notFound("Product");
  const [images, variants, specs, categories, brands, defs] = await Promise.all([
    c.var.db.all<{ id: string; alt_text: string; asset_id: string; object_key: string }>("SELECT pi.id, pi.alt_text, m.id asset_id, m.object_key FROM product_images pi JOIN media_assets m ON m.id = pi.asset_id WHERE pi.product_id = ? ORDER BY pi.position", pid),
    c.var.db.all<Record<string, unknown>>("SELECT * FROM product_variants WHERE product_id = ? ORDER BY position, created_at", pid),
    c.var.db.all<{ spec_key: string; value_text: string }>("SELECT spec_key, value_text FROM product_specs WHERE product_id = ?", pid),
    c.var.db.all<{ id: string; name: string; slug: string; parent_id: string | null; is_active: number }>("SELECT id, parent_id, name, slug, is_active FROM categories ORDER BY position, name"),
    c.var.db.all("SELECT id, name, slug, is_featured, is_active FROM brands ORDER BY name"),
    c.var.db.all<{ key: string; label: string; unit: string; value_type: string; choices: string; is_required: number; is_filterable: number; is_comparable: number }>(
      "SELECT sd.key, sd.label, sd.unit, sd.value_type, sd.choices, cs.is_required, cs.is_filterable, cs.is_comparable FROM category_specs cs JOIN spec_definitions sd ON sd.key = cs.spec_key WHERE cs.category_id = ? ORDER BY cs.position", p.category_id as string),
  ]);
  return c.json({
    product: p, images: images.map((i) => ({ id: i.id, assetId: i.asset_id, alt: i.alt_text, url: mediaUrl(i.object_key) })),
    variants, specs: Object.fromEntries(specs.map((s) => [s.spec_key, s.value_text])), categories, brands, specDefinitions: defs,
  });
});

async function saveProduct(c: Ctx, pid: string | null, body: ProductInput): Promise<string> {
  const { db } = c.var;
  const user = requireUser(c);
  const problem = productProblem(body) ?? (await publishProblem(db, body));
  if (problem) throw badRequest(problem, "PRODUCT_RULE");
  const cat = await db.one<{ id: string }>("SELECT id FROM categories WHERE id = ? AND is_active = 1", body.categoryId);
  if (!cat) throw badRequest("Choose an active category.", "CATEGORY");
  if (body.brandId && !(await db.one("SELECT id FROM brands WHERE id = ?", body.brandId))) throw badRequest("Choose a brand from the list.", "BRAND");
  const specs = await validSpecs(db, body.categoryId, body.specs);
  if (typeof specs === "string") throw badRequest(specs, "SPEC");
  await assertAssets(c, [...body.images.map((i) => i.id), ...body.variants.map((v) => v.imageAssetId)], ["product"]);

  const now = Date.now();
  const existing = pid ? await db.one<{ slug: string; created_at: number; status: string }>("SELECT slug, created_at, status FROM products WHERE id = ?", pid) : null;
  if (pid && !existing) throw notFound("Product");
  const id = pid ?? newId("prd");
  const slug = existing ? (body.slug ?? existing.slug) : await uniqueSlug(db, body.slug ?? slugify(body.name), null);
  if (existing && body.slug && body.slug !== existing.slug && (await db.one("SELECT id FROM products WHERE slug = ? AND id <> ?", body.slug, id))) throw conflict("Another product already uses this address.", "SLUG_TAKEN");
  const publishedAt = body.status === "published" ? (existing?.status === "published" ? undefined : now) : null;
  const primary = body.images[0]?.id ?? null;

  const stmts: D1PreparedStatement[] = [];
  const cols = [
    "slug", "name", "model", "category_id", "brand_id", "condition", "used_grade", "battery_health", "condition_notes", "physical_condition", "defects", "repair_history",
    "has_original_box", "included_accessories", "compatibility", "summary", "description", "warranty_months", "status", "badge", "is_featured", "is_new_arrival", "is_best_seller",
    "primary_image_id", "seo_title", "seo_description",
  ];
  const values = [slug, body.name, body.model, body.categoryId, body.brandId, body.condition, body.usedGrade, body.batteryHealth, body.conditionNotes, body.physicalCondition, body.defects, body.repairHistory,
    body.hasOriginalBox ? 1 : 0, body.includedAccessories, body.compatibility, body.summary, body.description, body.warrantyMonths, body.status as ProductStatus, body.badge, body.isFeatured ? 1 : 0, body.isNewArrival ? 1 : 0, body.isBestSeller ? 1 : 0,
    primary, body.seoTitle, body.seoDescription];
  if (existing) {
    stmts.push(db.stmt(`UPDATE products SET ${cols.map((k) => `${k} = ?`).join(", ")}, published_at = COALESCE(?, published_at), updated_at = ? WHERE id = ?`, ...values, publishedAt ?? null, now, id));
  } else {
    stmts.push(db.stmt(`INSERT INTO products (id, ${cols.join(", ")}, published_at, created_at, updated_at) VALUES (?, ${cols.map(() => "?").join(", ")}, ?, ?, ?)`, id, ...values, publishedAt ?? null, now, now));
  }
  stmts.push(db.stmt("DELETE FROM product_images WHERE product_id = ?", id));
  body.images.forEach((img, i) => stmts.push(db.stmt("INSERT INTO product_images (id, product_id, asset_id, alt_text, position, created_at) VALUES (?,?,?,?,?,?)", newId("pim"), id, img.id, img.alt, i, now)));
  stmts.push(db.stmt("DELETE FROM product_specs WHERE product_id = ?", id));
  for (const s of specs) stmts.push(db.stmt("INSERT INTO product_specs (product_id, spec_key, value_text, value_num) VALUES (?,?,?,?)", id, s.key, s.text, s.num));

  // Variants: existing ones are updated in place (stock is never written here), new ones start with a logged opening balance,
  // and any variant left out is deactivated rather than deleted, because orders may reference it.
  const keep = new Set<string>();
  const current = existing ? await db.all<{ id: string }>("SELECT id FROM product_variants WHERE product_id = ?", id) : [];
  const currentIds = new Set(current.map((v) => v.id));
  body.variants.forEach((v, position) => {
    if (v.id && !currentIds.has(v.id)) throw badRequest("A variant does not belong to this product.", "VARIANT_OWNER");
    const vid = v.id ?? newId("var");
    keep.add(vid);
    const common = [v.sku, v.label, v.color, v.storage, v.ram, v.priceMinor, v.compareAtMinor, v.salePriceMinor, v.saleStartsAt, v.saleEndsAt, v.lowStockThreshold, v.isActive ? 1 : 0, v.imageAssetId, position];
    if (v.id) {
      stmts.push(db.stmt("UPDATE product_variants SET sku=?, label=?, color=?, storage=?, ram=?, price_minor=?, compare_at_minor=?, sale_price_minor=?, sale_starts_at=?, sale_ends_at=?, low_stock_threshold=?, is_active=?, image_asset_id=?, position=?, updated_at=? WHERE id=? AND product_id=?", ...common, now, vid, id));
    } else {
      stmts.push(db.stmt("INSERT INTO product_variants (id, product_id, sku, label, color, storage, ram, price_minor, compare_at_minor, sale_price_minor, sale_starts_at, sale_ends_at, low_stock_threshold, is_active, image_asset_id, position, stock_qty, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)", vid, id, ...common, now, now));
      if (v.stockQty > 0) {
        stmts.push(db.stmt("UPDATE product_variants SET stock_qty = ? WHERE id = ?", v.stockQty, vid));
        stmts.push(db.stmt("INSERT INTO inventory_movements (id, variant_id, delta, reason, order_id, actor_id, note, stock_after, created_at) VALUES (?,?,?,'manual',NULL,?,'Opening stock',?,?)", newId("inv"), vid, v.stockQty, user.id, v.stockQty, now));
      }
    }
  });
  for (const v of current) if (!keep.has(v.id)) stmts.push(db.stmt("UPDATE product_variants SET is_active = 0, updated_at = ? WHERE id = ?", now, v.id));
  stmts.push(auditStmt(db, user.id, existing ? "product.updated" : "product.created", "product", id, `${body.name}${body.status === "published" ? " (published)" : ""}`));
  await db.batch(stmts);
  return id;
}


consoleCatalog.post("/products", async (c) => {
  requirePermission(c, "catalog.manage");
  const body = await readBody(c, productSchema);
  const id = await saveProduct(c, null, body);
  return c.json({ id }, 201);
});

consoleCatalog.put("/products/:id", async (c) => {
  requirePermission(c, "catalog.manage");
  const body = await readBody(c, productSchema);
  const id = await saveProduct(c, c.req.param("id"), body);
  return c.json({ id });
});

consoleCatalog.delete("/products/:id", async (c) => {
  requirePermission(c, "catalog.manage");
  const pid = c.req.param("id");
  const used = await c.var.db.one<{ n: number }>("SELECT COUNT(*) n FROM order_items WHERE product_id = ?", pid);
  if (used && used.n > 0) throw conflict("This product has been ordered, so it cannot be deleted. Hide it instead.", "PRODUCT_IN_USE");
  await c.var.db.batch([c.var.db.stmt("DELETE FROM products WHERE id = ?", pid), auditStmt(c.var.db, requireUser(c).id, "product.deleted", "product", pid, "Product deleted")]);
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- brands & categories

const brandSchema = z.object({ name: text("Brand name", 2, 60), slug: slugPattern.optional(), description: optionalText(500), logoAssetId: z.string().max(60).nullable().optional().default(null), isFeatured: z.boolean().default(false), isActive: z.boolean().default(true) });

consoleCatalog.get("/brands", async (c) => {
  requirePermission(c, "catalog.manage");
  return c.json({ items: await c.var.db.all<Record<string, unknown>>("SELECT b.*, (SELECT COUNT(*) FROM products p WHERE p.brand_id = b.id) product_count FROM brands b ORDER BY b.name") });
});

consoleCatalog.post("/brands", async (c) => {
  requirePermission(c, "catalog.manage");
  const body = await readBody(c, brandSchema);
  await assertAssets(c, [body.logoAssetId], ["brand"]);
  const bid = newId("brd");
  const now = Date.now();
  const slug = body.slug ?? slugify(body.name);
  if (await c.var.db.one("SELECT id FROM brands WHERE slug = ? OR name = ? COLLATE NOCASE", slug, body.name)) throw conflict("A brand with this name already exists.", "BRAND_TAKEN");
  await c.var.db.batch([
    c.var.db.stmt("INSERT INTO brands (id, name, slug, description, logo_asset_id, is_featured, is_active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)", bid, body.name, slug, body.description, body.logoAssetId, body.isFeatured ? 1 : 0, body.isActive ? 1 : 0, now, now),
    auditStmt(c.var.db, requireUser(c).id, "brand.created", "brand", bid, body.name),
  ]);
  return c.json({ id: bid }, 201);
});

consoleCatalog.put("/brands/:id", async (c) => {
  requirePermission(c, "catalog.manage");
  const body = await readBody(c, brandSchema);
  const bid = c.req.param("id");
  await assertAssets(c, [body.logoAssetId], ["brand"]);
  const changes = await c.var.db.run("UPDATE brands SET name = ?, slug = COALESCE(?, slug), description = ?, logo_asset_id = ?, is_featured = ?, is_active = ?, updated_at = ? WHERE id = ?",
    body.name, body.slug ?? null, body.description, body.logoAssetId, body.isFeatured ? 1 : 0, body.isActive ? 1 : 0, Date.now(), bid);
  if (!changes) throw notFound("Brand");
  return c.json({ ok: true });
});

consoleCatalog.get("/categories", async (c) => {
  requirePermission(c, "catalog.manage");
  const categories = await c.var.db.all<Record<string, unknown>>("SELECT id, parent_id, name, slug, description, position, is_active FROM categories ORDER BY position, name");
  const links = await c.var.db.all<{ category_id: string; spec_key: string; position: number; is_filterable: number; is_comparable: number; is_required: number }>("SELECT category_id, spec_key, position, is_filterable, is_comparable, is_required FROM category_specs ORDER BY position");
  const defs = await c.var.db.all("SELECT key, label, unit, value_type, choices, position FROM spec_definitions ORDER BY position, label");
  return c.json({ categories: categories.map((k) => ({ ...k, isMain: !k.parent_id && (MAIN_CATEGORY_SLUGS as readonly string[]).includes(k.slug as string), specs: links.filter((l) => l.category_id === k.id) })), specDefinitions: defs });
});

/** Only the five main categories exist at the top; staff add subcategories beneath them. */
consoleCatalog.post("/categories", async (c) => {
  requirePermission(c, "catalog.manage");
  const body = await readBody(c, z.object({ parentId: id, name: text("Name", 2, 60), description: optionalText(300), position: z.number().int().min(0).max(999).default(0) }));
  const parent = await c.var.db.one<{ parent_id: string | null }>("SELECT parent_id FROM categories WHERE id = ?", body.parentId);
  if (!parent || parent.parent_id) throw badRequest("Subcategories must sit under one of the main categories.", "CATEGORY_PARENT");
  const cid = newId("cat");
  const slug = slugify(body.name);
  if (await c.var.db.one("SELECT id FROM categories WHERE slug = ?", slug)) throw conflict("A category with this name already exists.", "CATEGORY_TAKEN");
  const now = Date.now();
  await c.var.db.run("INSERT INTO categories (id, parent_id, name, slug, description, position, is_active, created_at, updated_at) VALUES (?,?,?,?,?,?,1,?,?)", cid, body.parentId, body.name, slug, body.description, body.position, now, now);
  return c.json({ id: cid }, 201);
});

consoleCatalog.put("/categories/:id", async (c) => {
  requirePermission(c, "catalog.manage");
  const cid = c.req.param("id");
  const body = await readBody(c, z.object({
    name: text("Name", 2, 60), description: optionalText(300), position: z.number().int().min(0).max(999), isActive: z.boolean(),
    specs: z.array(z.object({ key: z.string().max(40), isFilterable: z.boolean(), isComparable: z.boolean(), isRequired: z.boolean(), position: z.number().int().min(0).max(999) })).max(40).optional(),
  }));
  const cat = await c.var.db.one<{ slug: string; parent_id: string | null }>("SELECT slug, parent_id FROM categories WHERE id = ?", cid);
  if (!cat) throw notFound("Category");
  const isMain = !cat.parent_id && (MAIN_CATEGORY_SLUGS as readonly string[]).includes(cat.slug);
  if (isMain && !body.isActive) throw badRequest("The main categories cannot be switched off.", "MAIN_CATEGORY");
  const stmts = [c.var.db.stmt("UPDATE categories SET name = ?, description = ?, position = ?, is_active = ?, updated_at = ? WHERE id = ?", body.name, body.description, body.position, body.isActive ? 1 : 0, Date.now(), cid)];
  if (body.specs) {
    const defs = await c.var.db.all<{ key: string }>("SELECT key FROM spec_definitions");
    const known = new Set(defs.map((d) => d.key));
    for (const s of body.specs) if (!known.has(s.key)) throw badRequest(`Unknown specification ${s.key}.`, "SPEC_UNKNOWN");
    stmts.push(c.var.db.stmt("DELETE FROM category_specs WHERE category_id = ?", cid));
    for (const s of body.specs) stmts.push(c.var.db.stmt("INSERT INTO category_specs (category_id, spec_key, position, is_filterable, is_comparable, is_required) VALUES (?,?,?,?,?,?)", cid, s.key, s.position, s.isFilterable ? 1 : 0, s.isComparable ? 1 : 0, s.isRequired ? 1 : 0));
  }
  await c.var.db.batch(stmts);
  return c.json({ ok: true });
});

consoleCatalog.post("/specs", async (c) => {
  requirePermission(c, "catalog.manage");
  const body = await readBody(c, z.object({ key: z.string().trim().min(2).max(40).regex(/^[a-z][a-z0-9_]*$/, "Use lowercase letters, digits and underscores."), label: text("Label", 2, 60), unit: optionalText(20), valueType: z.enum(["text", "number"]), position: z.number().int().min(0).max(999).default(0) }));
  if (await c.var.db.one("SELECT key FROM spec_definitions WHERE key = ?", body.key)) throw conflict("This specification already exists.", "SPEC_TAKEN");
  await c.var.db.run("INSERT INTO spec_definitions (key, label, unit, value_type, choices, position) VALUES (?,?,?,?,'[]',?)", body.key, body.label, body.unit, body.valueType, body.position);
  return c.json({ key: body.key }, 201);
});

// ---------------------------------------------------------------- inventory

consoleCatalog.get("/inventory", async (c) => {
  requirePermission(c, "catalog.manage");
  const q = c.req.query();
  const pg = readPage(q, 50, 200);
  const filter = q.filter === "low" ? "AND v.stock_qty <= v.low_stock_threshold" : q.filter === "out" ? "AND v.stock_qty = 0" : "";
  const search = q.q ? "AND (v.sku LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\')" : "";
  const args: (string | number)[] = q.q ? [likeTerm(q.q), likeTerm(q.q)] : [];
  const total = await c.var.db.one<{ n: number }>(`SELECT COUNT(*) n FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.is_active = 1 ${filter} ${search}`, ...args);
  const rows = await c.var.db.all<Record<string, unknown>>(`SELECT v.id variant_id, v.sku, v.label, v.stock_qty, v.low_stock_threshold, v.price_minor, p.id product_id, p.name product_name, p.condition, p.status
    FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.is_active = 1 ${filter} ${search} ORDER BY v.stock_qty ASC, p.name LIMIT ? OFFSET ?`, ...args, pg.pageSize, pg.offset);
  return c.json(paged(rows, total?.n ?? 0, pg));
});

consoleCatalog.get("/inventory/:variantId/movements", async (c) => {
  requirePermission(c, "catalog.manage");
  const rows = await c.var.db.all<Record<string, unknown>>("SELECT id, delta, reason, order_id, note, stock_after, actor_id, created_at FROM inventory_movements WHERE variant_id = ? ORDER BY created_at DESC LIMIT 100", c.req.param("variantId"));
  return c.json({ items: rows });
});

/** Changes stock by a logged amount. The update is conditional on the stock it read, so two staff cannot overwrite each other. */
consoleCatalog.post("/inventory/:variantId/adjust", async (c) => {
  requirePermission(c, "catalog.manage");
  const actor = requireUser(c);
  const body = await readBody(c, z.object({
    delta: z.number().int().min(-100000).max(100000).refine((v) => v !== 0, "Enter a change other than zero."),
    reason: z.enum(["manual", "stocktake"]),
    note: text("Note", 3, 200),
  }));
  const vid = c.req.param("variantId");
  const v = await c.var.db.one<{ stock_qty: number; sku: string }>("SELECT stock_qty, sku FROM product_variants WHERE id = ?", vid);
  if (!v) throw notFound("Variant");
  const next = v.stock_qty + body.delta;
  if (next < 0) throw conflict(`Only ${v.stock_qty} in stock, so this change would go below zero.`, "STOCK_NEGATIVE");
  const now = Date.now();
  const [upd] = await c.var.db.batch([
    c.var.db.stmt("UPDATE product_variants SET stock_qty = ?, updated_at = ? WHERE id = ? AND stock_qty = ?", next, now, vid, v.stock_qty),
    c.var.db.stmt("INSERT INTO inventory_movements (id, variant_id, delta, reason, order_id, actor_id, note, stock_after, created_at) SELECT ?, ?, ?, ?, NULL, ?, ?, stock_qty, ? FROM product_variants WHERE id = ? AND stock_qty = ?",
      newId("inv"), vid, body.delta, body.reason, actor.id, body.note, now, vid, next),
  ]);
  if (!upd!.meta.changes) throw conflict("Stock changed while you were editing. Refresh and try again.", "STOCK_CHANGED");
  await audit(c.var.db, actor.id, "inventory.adjusted", "variant", vid, `${v.sku}: ${body.delta > 0 ? "+" : ""}${body.delta} (${body.note})`);
  return c.json({ stock: next });
});

