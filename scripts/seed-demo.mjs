#!/usr/bin/env node
// Adds a small demo catalog to the LOCAL D1 database so the console and storefront have something to show.
// Local only: production data is never touched. Run `npm run db:migrate:local` first.
//
// The demo products are inserted as drafts with prices, variants and stock. Publishing needs at least one
// photo, and photos are uploaded through the console (Products > Photos), so the seed does not invent images.
import { spawnSync } from "node:child_process";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

if (process.argv.includes("--remote") || process.env.CLOUDFLARE_API_TOKEN) {
  console.error("db:seed:demo only seeds the local database. Remote data is never seeded by this script.");
  process.exit(1);
}

const now = Date.now();
const q = (value) => `'${String(value).replace(/'/g, "''")}'`;

const brands = [
  ["brd_demo_apple", "Apple", "apple"],
  ["brd_demo_samsung", "Samsung", "samsung"],
  ["brd_demo_lenovo", "Lenovo", "lenovo"],
  ["brd_demo_anker", "Anker", "anker"],
];

// condition: new items never carry a used grade; used items always carry one and battery health when known.
const products = [
  { id: "prd_demo_1", slug: "demo-iphone-15-128", name: "iPhone 15 128GB", model: "A3090", category: "cat_smartphones", brand: "brd_demo_apple", condition: "new", grade: "", battery: null, price: 12_499_900, stock: 6, sku: "DEMO-IP15-128", summary: "Brand new, sealed, with a one-year Apple warranty.", months: 12 },
  { id: "prd_demo_2", slug: "demo-galaxy-a54-used", name: "Galaxy A54 (used)", model: "SM-A546", category: "cat_smartphones", brand: "brd_demo_samsung", condition: "used", grade: "good", battery: 88, price: 2_950_000, stock: 2, sku: "DEMO-A54-USED", summary: "Tested and graded. Battery health 88 percent.", months: 3 },
  { id: "prd_demo_3", slug: "demo-thinkpad-t14-used", name: "ThinkPad T14 Gen 2 (used)", model: "20W0", category: "cat_laptops", brand: "brd_demo_lenovo", condition: "used", grade: "like_new", battery: 91, price: 3_650_000, stock: 1, sku: "DEMO-T14-USED", summary: "Like new. Original charger included.", months: 3 },
  { id: "prd_demo_4", slug: "demo-anker-100w-charger", name: "Anker 100W USB-C charger", model: "A2665", category: "cat_laptop_accessories", brand: "brd_demo_anker", condition: "new", grade: "", battery: null, price: 386_000, stock: 25, sku: "DEMO-ANK-100W", summary: "Charges laptops and phones from one port.", months: 18 },
];

const sql = [];
for (const [id, name, slug] of brands) {
  sql.push(`INSERT OR IGNORE INTO brands (id, name, slug, description, is_featured, is_active, created_at, updated_at) VALUES (${q(id)}, ${q(name)}, ${q(slug)}, '', 1, 1, ${now}, ${now})`);
}
for (const p of products) {
  sql.push(`INSERT OR IGNORE INTO products (id, slug, name, model, category_id, brand_id, condition, used_grade, battery_health, status, badge, is_featured, is_new_arrival, is_best_seller, summary, description, warranty_months, published_at, created_at, updated_at) VALUES (${q(p.id)}, ${q(p.slug)}, ${q(p.name)}, ${q(p.model)}, ${q(p.category)}, ${q(p.brand)}, ${q(p.condition)}, ${q(p.grade)}, ${p.battery === null ? "NULL" : p.battery}, 'draft', '', 1, 1, 0, ${q(p.summary)}, ${q(`${p.summary} Demo product for local testing.`)}, ${p.months}, NULL, ${now}, ${now})`);
  sql.push(`INSERT OR IGNORE INTO product_variants (id, product_id, sku, label, price_minor, compare_at_minor, sale_price_minor, stock_qty, low_stock_threshold, is_active, position, created_at, updated_at) VALUES (${q(`var_${p.id}`)}, ${q(p.id)}, ${q(p.sku)}, 'Standard', ${p.price}, NULL, NULL, ${p.stock}, 2, 1, 0, ${now}, ${now})`);
}

const dir = mkdtempSync(join(tmpdir(), "zudio-seed-"));
const file = join(dir, "demo.sql");
writeFileSync(file, sql.join(";\n") + ";\n");
try {
  const result = spawnSync("npx", ["wrangler", "d1", "execute", "DB", "--local", `--file=${file}`], { stdio: "inherit", shell: process.platform === "win32" });
  if (result.status !== 0) {
    console.error("\nThe demo seed did not run. Check that migrations are applied with: npm run db:migrate:local");
    process.exit(result.status ?? 1);
  }
  console.log(`\nSeeded ${brands.length} brands and ${products.length} draft products into the local database.`);
  console.log("Open the console, add a photo to each product, then publish it to show it in the store.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
