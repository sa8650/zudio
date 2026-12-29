import { siteOrigin, type Ctx } from "./env";
import { getSettings } from "./lib/settings";

const esc = (v: string): string => v.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** Paths that are never indexed: accounts, checkout, staff area, and anything with personal data. */
export const PRIVATE_PATH = /^\/(account|cart|checkout|orders|track-order|login|register|verify-email|forgot-password|reset-password|console|setup|search)(\/|$)/;

/** Serves the built app shell with per-page title, description, canonical link and JSON-LD injected into <head>. */
export async function renderPage(c: Ctx): Promise<Response> {
  const url = new URL(c.req.url);
  if (/\.[a-z0-9]{2,5}$/i.test(url.pathname)) return c.env.ASSETS.fetch(c.req.raw);
  const shell = await c.env.ASSETS.fetch(new Request(new URL("/", url), { headers: { accept: "text/html" } }));
  if (!shell.ok) return new Response("Not found", { status: 404 });
  const { site, shop } = await getSettings(c.var.db).catch(() => null) ?? { site: null, shop: null };
  const origin = siteOrigin(c);
  const title = site ? site.seo.homeTitle : "Electronics store";
  const description = site ? site.seo.homeDescription : "";
  const indexable = site ? site.seo.allowIndexing && !site.general.maintenanceMode && !PRIVATE_PATH.test(url.pathname) : false;
  const jsonLd = site && url.pathname === "/" ? [{ "@context": "https://schema.org", "@type": "Store", name: site.identity.siteName, url: origin, email: shop?.business.contactEmail || undefined }] : [];
  const meta = [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}">`,
    `<link rel="canonical" href="${esc(origin + url.pathname)}">`,
    `<meta name="robots" content="${indexable ? "index,follow" : "noindex,nofollow"}">`,
    ...(jsonLd.length ? [`<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, "\\u003c")}</script>`] : []),
  ].join("");
  const html = (await shell.text()).replace(/<title>[\s\S]*?<\/title>/, "").replace("</head>", `${meta}</head>`);
  return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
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
