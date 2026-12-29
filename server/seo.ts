import { siteOrigin, type Ctx } from "./env";
import type { Db } from "./lib/db";
import { getSettings } from "./lib/settings";
import { mediaUrl } from "./lib/media";
import { priceSql } from "./services/pricing";

const esc = (v: string): string => v.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const jsonLd = (v: unknown): string => `<script type="application/ld+json">${JSON.stringify(v).replace(/</g, "\\u003c")}</script>`;

/** Paths that are never indexed: accounts, checkout, staff area, and anything with personal data. */
export const PRIVATE_PATH = /^\/(account|cart|checkout|orders|track-order|login|register|verify-email|forgot-password|reset-password|console|setup|search)(\/|$)/;

const PRODUCT_PATH = /^\/products\/([^/]+)\/?$/;

interface ProductSeo {
  slug: string;
  name: string;
  summary: string;
  description: string;
  seo_title: string;
  seo_description: string;
  condition: "new" | "used";
  used_grade: string;
  status: string;
  brand_name: string | null;
  image_key: string | null;
  price_minor: number | null;
  stock: number;
  warranty_months: number;
  updated_at: number;
}

/** Published products only. Price uses the same SQL as the catalog, so structured data matches what the shopper sees. */
async function productSeo(db: Db, slug: string, now: number): Promise<ProductSeo | null> {
  return db.one<ProductSeo>(
    `SELECT p.slug, p.name, p.summary, p.description, p.seo_title, p.seo_description, p.condition, p.used_grade, p.status, p.warranty_months, p.updated_at,
            b.name AS brand_name,
            (SELECT m.object_key FROM product_images pi JOIN media_assets m ON m.id = pi.asset_id WHERE pi.product_id = p.id ORDER BY pi.position LIMIT 1) AS image_key,
            (SELECT MIN(${priceSql("v", "p", now)}) FROM product_variants v WHERE v.product_id = p.id AND v.is_active = 1) AS price_minor,
            (SELECT COALESCE(SUM(v.stock_qty), 0) FROM product_variants v WHERE v.product_id = p.id AND v.is_active = 1) AS stock
     FROM products p LEFT JOIN brands b ON b.id = p.brand_id
     WHERE p.slug = ? AND p.status = 'published'`,
    slug,
  );
}

/** Turns a stored path such as /media/... into an absolute URL for social previews and structured data. */
const absolute = (origin: string, url: string | null | undefined): string | undefined => {
  if (!url) return undefined;
  if (url.startsWith("/")) return `${origin}${url}`;
  return /^https:\/\//.test(url) ? url : undefined;
};

/** Serves the built app shell with SEO metadata injected into <head>. Unknown or unpublished product slugs get a 404 with noindex. */
export async function renderPage(c: Ctx): Promise<Response> {
  const url = new URL(c.req.url);
  if (/\.[a-z0-9]{2,5}$/i.test(url.pathname)) return c.env.ASSETS.fetch(c.req.raw);
  const shell = await c.env.ASSETS.fetch(new Request(new URL("/", url), { headers: { accept: "text/html" } }));
  if (!shell.ok) return new Response("Not found", { status: 404 });

  const db = c.var.db as Db | undefined;
  const settings = db ? await getSettings(db).catch(() => null) : null;
  const site = settings?.site ?? null;
  const shop = settings?.shop ?? null;
  const origin = siteOrigin(c);
  const canonical = `${origin}${url.pathname}`;
  const live = site ? site.seo.allowIndexing && !site.general.maintenanceMode : false;
  const handle = site?.seo.twitterHandle ? site.seo.twitterHandle.replace(/^@?/, "@") : "";
  const defaultImage = absolute(origin, site?.seo.socialImageUrl || site?.identity.logoUrl || "");

  const productMatch = PRODUCT_PATH.exec(url.pathname);
  const slug = productMatch ? decodeURIComponent(productMatch[1]!) : null;
  const product = slug && db ? await productSeo(db, slug, Date.now()).catch(() => null) : null;
  const notFound = Boolean(slug) && !product;
  const template = (t: string) => (site ? site.seo.titleTemplate.replace("%s", t) : t);

  let title = site ? site.seo.homeTitle : "Electronics store";
  let description = site ? site.seo.homeDescription : "";
  let ogType = "website";
  let image = defaultImage;
  const head: string[] = [];
  const body: string[] = [];
  const schema: unknown[] = [];

  if (notFound) {
    title = template("Product not found");
    description = "This product is not available.";
  } else if (product) {
    const name = product.seo_title || product.name;
    title = template(name);
    const fallback = product.summary || product.description.replace(/\s+/g, " ").slice(0, 155);
    description = product.seo_description || fallback;
    ogType = "product";
    image = absolute(origin, mediaUrl(product.image_key)) ?? defaultImage;
    const usedNote = product.condition === "used" ? `Used, ${product.used_grade.replace("_", " ")}. ` : "New. ";
    const available = product.stock > 0 ? "https://schema.org/InStock" : "https://schema.org/OutOfStock";
    const price = product.price_minor === null ? undefined : product.price_minor / 100;
    schema.push({
      "@context": "https://schema.org",
      "@type": "Product",
      name,
      description: `${usedNote}${description}`,
      url: canonical,
      image: image ? [image] : undefined,
      brand: product.brand_name ? { "@type": "Brand", name: product.brand_name } : undefined,
      itemCondition: product.condition === "used" ? "https://schema.org/UsedCondition" : "https://schema.org/NewCondition",
      offers: price === undefined ? undefined : { "@type": "Offer", url: canonical, price, priceCurrency: "BDT", availability: available, itemCondition: product.condition === "used" ? "https://schema.org/UsedCondition" : "https://schema.org/NewCondition", seller: { "@type": "Organization", name: site?.identity.siteName ?? "Store" } },
    });
    schema.push({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${origin}/` },
        { "@type": "ListItem", position: 2, name: product.name, item: canonical },
      ],
    });
    // Crawlable summary: the React app replaces this when it loads.
    body.push(`<main><article><h1>${esc(product.name)}</h1><p>${esc(usedNote + description)}</p>${price === undefined ? "" : `<p>Price: BDT ${price.toLocaleString("en-US")}</p>`}<p>Warranty: ${product.warranty_months} months</p></article></main>`);
  } else if (url.pathname === "/" && site) {
    schema.push({ "@context": "https://schema.org", "@type": "Store", name: site.identity.siteName, url: origin, email: shop?.business.contactEmail || undefined, description });
  }

  const indexable = live && !notFound && !PRIVATE_PATH.test(url.pathname);
  head.push(`<title>${esc(title)}</title>`);
  head.push(`<meta name="description" content="${esc(description)}">`);
  head.push(`<link rel="canonical" href="${esc(canonical)}">`);
  head.push(`<meta name="robots" content="${indexable ? "index,follow" : "noindex,nofollow"}">`);
  head.push(`<meta property="og:type" content="${ogType}">`);
  head.push(`<meta property="og:title" content="${esc(title)}">`);
  head.push(`<meta property="og:description" content="${esc(description)}">`);
  head.push(`<meta property="og:url" content="${esc(canonical)}">`);
  head.push(`<meta property="og:site_name" content="${esc(site?.identity.siteName ?? "Store")}">`);
  if (image) head.push(`<meta property="og:image" content="${esc(image)}">`);
  head.push(`<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}">`);
  if (handle) head.push(`<meta name="twitter:site" content="${esc(handle)}">`);
  // Browser tab and home-screen icons come from Site Settings, so a change there needs no deploy.
  const favicon = absolute(origin, site?.identity.faviconUrl);
  const appIcon = absolute(origin, site?.identity.appIconUrl);
  if (favicon) head.push(`<link rel="icon" href="${esc(favicon)}">`);
  if (appIcon) head.push(`<link rel="apple-touch-icon" href="${esc(appIcon)}">`);
  for (const item of schema) head.push(jsonLd(item));

  const html = (await shell.text())
    .replace(/<title>[\s\S]*?<\/title>/, "")
    .replace("</head>", `${head.join("")}</head>`)
    .replace('<div id="root"></div>', `<div id="root">${body.join("")}</div>`);
  return new Response(html, { status: notFound ? 404 : 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
}

export async function robots(c: Ctx): Promise<Response> {
  const { site } = await getSettings(c.var.db);
  const origin = siteOrigin(c);
  const lines = site.seo.allowIndexing && !site.general.maintenanceMode
    ? ["User-agent: *", "Disallow: /account", "Disallow: /cart", "Disallow: /checkout", "Disallow: /orders", "Disallow: /console", "Disallow: /setup", "Disallow: /api/", ...site.seo.extraRobotsRules.split(/\r?\n/).filter(Boolean), "", `Sitemap: ${origin}/sitemap.xml`]
    : ["User-agent: *", "Disallow: /"];
  return new Response(lines.join("\n") + "\n", { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300" } });
}

export async function sitemap(c: Ctx): Promise<Response> {
  const { site } = await getSettings(c.var.db);
  const origin = siteOrigin(c);
  const statics = ["/", "/products", "/categories", "/brands", "/about", "/contact", "/help", "/faq", "/warranty", "/privacy", "/terms", "/shipping-policy", "/return-policy"];
  const products = site.seo.sitemapIncludesProducts
    ? await c.var.db.all<{ slug: string; updated_at: number }>("SELECT slug, updated_at FROM products WHERE status = 'published' ORDER BY updated_at DESC LIMIT 5000")
    : [];
  const urls = [...statics.map((p) => `${origin}${p}`), ...products.map((p) => `${origin}/products/${p.slug}`)];
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${esc(u)}</loc></url>`).join("\n")}\n</urlset>\n`;
  return new Response(site.seo.allowIndexing ? body : `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>\n`, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
