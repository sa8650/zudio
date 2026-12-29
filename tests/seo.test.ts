import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedPhone, superAdmin, World, type Client } from "./harness";

/** Search and social metadata are rendered on the server, so these tests read the HTML the way a crawler does. */
const ORIGIN = "https://shop.test";
let w: World;
let admin: Client;
let newPhone: { id: string; slug: string };
let usedPhone: { id: string; slug: string };
let saleNew: { id: string; slug: string };
let draft: { id: string; slug: string };

const page = async (path: string) => {
  const res = await w.fetch(new Request(ORIGIN + path));
  return { status: res.status, html: await res.text() };
};

beforeAll(async () => {
  w = await World.create();
  admin = await superAdmin(w, "seo-owner@shop.test");
  await admin.refresh();
  newPhone = await seedPhone(w, { price: 6_500_000 });
  usedPhone = await seedPhone(w, { condition: "used", price: 4_200_000 });
  saleNew = await seedPhone(w, { price: 6_500_000, sale: 5_900_000 });
  draft = await seedPhone(w, { price: 3_000_000 });
  await w.run("UPDATE products SET status = 'draft' WHERE id = ?", draft.id);
});
afterAll(() => w.close());

describe("product pages for search engines", () => {
  it("a published new product carries its own title, canonical URL, Open Graph and Product data", async () => {
    const { status, html } = await page(`/products/${newPhone.slug}`);
    expect(status).toBe(200);
    expect(html).toMatch(/<title>Acme Phone \d+ \| Zudio<\/title>/);
    expect(html).toContain(`<link rel="canonical" href="${ORIGIN}/products/${newPhone.slug}">`);
    expect(html).toContain('<meta name="robots" content="index,follow">');
    expect(html).toContain('<meta property="og:type" content="product">');
    expect(html).toMatch(/<meta property="og:title" content="Acme Phone \d+ \| Zudio">/);
    expect(html).toContain('"@type":"Product"');
    expect(html).toContain('"priceCurrency":"BDT"');
    expect(html).toContain('"price":65000');
    expect(html).toContain('"itemCondition":"https://schema.org/NewCondition"');
    expect(html).toContain('"availability":"https://schema.org/InStock"');
    expect(html).toContain('"@type":"BreadcrumbList"');
  });

  it("the crawlable summary sits inside the app root and says what the item is", async () => {
    const { html } = await page(`/products/${newPhone.slug}`);
    expect(html).toMatch(/<div id="root"><main><article><h1>Acme Phone \d+<\/h1>/);
    expect(html).toContain("Price: BDT 65,000");
  });

  it("a used product is marked as used and its grade is stated, never as new", async () => {
    const { html } = await page(`/products/${usedPhone.slug}`);
    expect(html).toContain('"itemCondition":"https://schema.org/UsedCondition"');
    expect(html).toContain("Used, good.");
    expect(html).not.toContain("NewCondition");
  });

  it("structured data uses the sale price, the same figure the storefront charges", async () => {
    const { html } = await page(`/products/${saleNew.slug}`);
    expect(html).toContain('"price":59000');
    expect(html).not.toContain('"price":65000');
  });

  it("an unknown product slug returns 404 and is never indexed", async () => {
    const { status, html } = await page("/products/does-not-exist-anywhere");
    expect(status).toBe(404);
    expect(html).toContain('<meta name="robots" content="noindex,nofollow">');
    expect(html).toContain("<title>Product not found | Zudio</title>");
    expect(html).not.toContain('"@type":"Product"');
  });

  it("an unpublished (draft) product is treated as not found", async () => {
    const { status, html } = await page(`/products/${draft.slug}`);
    expect(status).toBe(404);
    expect(html).toContain("noindex");
  });

  it("the sitemap lists published products and not drafts, and robots.txt points to it", async () => {
    const sitemap = await (await w.fetch(new Request(`${ORIGIN}/sitemap.xml`))).text();
    expect(sitemap).toContain(`${ORIGIN}/products/${newPhone.slug}`);
    expect(sitemap).not.toContain(`${ORIGIN}/products/${draft.slug}`);
    const robots = await (await w.fetch(new Request(`${ORIGIN}/robots.txt`))).text();
    expect(robots).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);
    expect(robots).toContain("Disallow: /checkout");
  });
});

describe("branding from Site Settings", () => {
  it("a new favicon and app icon reach every page without a deploy", async () => {
    await admin.ok("PUT", "/console/settings/site/identity", {
      siteName: "Zudio", tagline: "Certified new and used phones", logoUrl: "/media/site/logo.png",
      faviconUrl: "/media/site/favicon.png", appIconUrl: "/media/site/app-icon.png",
    });
    const { html } = await page(`/products/${newPhone.slug}`);
    expect(html).toContain(`<link rel="icon" href="${ORIGIN}/media/site/favicon.png">`);
    expect(html).toContain(`<link rel="apple-touch-icon" href="${ORIGIN}/media/site/app-icon.png">`);
    const home = await page("/");
    expect(home.html).toContain(`<link rel="icon" href="${ORIGIN}/media/site/favicon.png">`);
  });

  it("the site name becomes the social site name", async () => {
    await admin.ok("PUT", "/console/settings/site/identity", {
      siteName: "Gadget Hub", tagline: "Certified new and used phones", logoUrl: "", faviconUrl: "", appIconUrl: "",
    });
    const { html } = await page(`/products/${newPhone.slug}`);
    expect(html).toContain('<meta property="og:site_name" content="Gadget Hub">');
    expect(html).not.toContain('rel="icon"');
  });
});
