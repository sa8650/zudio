import { Hono } from "hono";
import { z } from "zod";
import { MAIN_CATEGORY_SLUGS, PAYMENT_LABEL } from "../../shared/domain";
import type { AppEnv } from "../env";
import { randomCode } from "../lib/crypto";
import { badRequest, notFound } from "../lib/errors";
import { mediaUrl } from "../lib/media";
import { limit } from "../lib/ratelimit";
import { getSettings } from "../lib/settings";
import { email, optionalPhone, readBody, text } from "../lib/validate";
import { productDetail } from "../services/catalog";

export const publicRoutes = new Hono<AppEnv>();

/**
 * Everything the storefront needs to brand itself and to price checkout. Site values come from
 * Site Settings, shop values from Shop Settings. Nothing here is a copy that can drift.
 */
publicRoutes.get("/config", async (c) => {
  const { site, shop } = await getSettings(c.var.db);
  const methods = (["bkash", "nagad", "rocket"] as const).filter((m) => shop.payments[m].enabled).map((m) => ({ method: m, label: PAYMENT_LABEL[m], number: shop.payments[m].number, accountType: shop.payments[m].accountType, instructions: shop.payments[m].instructions }));
  return c.json({
    site: {
      identity: { ...site.identity, logoUrl: site.identity.logoUrl, faviconUrl: site.identity.faviconUrl, appIconUrl: site.identity.appIconUrl },
      appearance: site.appearance,
      navigation: site.navigation,
      seo: { titleTemplate: site.seo.titleTemplate, homeTitle: site.seo.homeTitle, homeDescription: site.seo.homeDescription, socialImageUrl: site.seo.socialImageUrl, twitterHandle: site.seo.twitterHandle },
      general: { maintenanceMode: site.general.maintenanceMode, maintenanceMessage: site.general.maintenanceMessage },
      integrations: { analyticsId: site.integrations.analyticsId },
    },
    shop: {
      business: shop.business,
      currency: shop.currency,
      payments: { cod: shop.payments.cod.enabled ? { enabled: true, instructions: shop.payments.cod.instructions } : { enabled: false, instructions: "" }, mobile: methods, bank: shop.payments.bank.enabled ? { bankName: shop.payments.bank.bankName, accountName: shop.payments.bank.accountName, accountNumber: shop.payments.bank.accountNumber, branch: shop.payments.bank.branch, instructions: shop.payments.bank.instructions } : null, advanceMode: shop.payments.advanceMode },
      delivery: { pickupEnabled: shop.delivery.pickupEnabled, pickupAddress: shop.delivery.pickupAddress, pickupHours: shop.delivery.pickupHours, zones: shop.delivery.zones },
      warranty: shop.warranty,
      orders: { customerCanCancel: shop.orders.customerCanCancel },
      policies: shop.policies,
    },
    mainCategories: MAIN_CATEGORY_SLUGS,
  });
});

publicRoutes.get("/pages/:slug", async (c) => {
  const page = await c.var.db.one<{ slug: string; title: string; body: string; seo_description: string; updated_at: number }>(
    "SELECT slug, title, body, seo_description, updated_at FROM content_pages WHERE slug = ? AND is_published = 1", c.req.param("slug"));
  if (!page) throw notFound("Page");
  return c.json(page);
});

publicRoutes.get("/faqs", async (c) => {
  return c.json({ items: await c.var.db.all("SELECT id, question, answer FROM faqs WHERE is_published = 1 ORDER BY position, created_at") });
});

publicRoutes.get("/notices", async (c) => {
  const now = Date.now();
  const rows = await c.var.db.all<{ id: string; message: string; link_url: string; tone: string }>(
    "SELECT id, message, link_url, tone FROM notices WHERE is_active = 1 AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at > ?) ORDER BY created_at DESC LIMIT 3", now, now);
  return c.json({ items: rows });
});

/** Side-by-side comparison of 2 to 4 published products. Only specs marked comparable in the category are returned. */
publicRoutes.get("/compare", async (c) => {
  const slugs = (c.req.query("slugs") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (slugs.length < 2 || slugs.length > 4 || slugs.some((s) => !/^[a-z0-9-]{2,120}$/.test(s))) throw badRequest("Choose two to four products to compare.", "COMPARE_COUNT");
  const now = Date.now();
  const found = await Promise.all(slugs.map((s) => productDetail(c.var.db, s, now)));
  const items = found.flatMap((d) => (d ? [d] : []));
  if (items.length !== slugs.length) throw notFound("One of those products");
  return c.json({
    products: items.map((d) => ({
      slug: d.row.slug, name: d.row.name, condition: d.row.condition, usedGrade: d.row.used_grade || null, brand: d.row.brand_name,
      imageUrl: mediaUrl(d.images[0]?.object_key ?? null), price: d.variants[0]?.effective ?? null, warrantyMonths: d.row.warranty_months,
      specs: d.specs.filter((s) => s.is_comparable).map((s) => ({ key: s.key, label: s.label, value: s.value_text, unit: s.unit })),
    })),
  });
});

publicRoutes.post("/newsletter", async (c) => {
  await limit(c, "contact", c.req.header("cf-connecting-ip") ?? "anon");
  const body = await readBody(c, z.object({ email }));
  await c.var.db.run("INSERT INTO newsletter_subscribers (email, is_active, created_at) VALUES (?, 1, ?) ON CONFLICT (email) DO UPDATE SET is_active = 1", body.email, Date.now());
  return c.json({ ok: true });
});

/** Contact form. It opens a support ticket that staff answer in the console. */
publicRoutes.post("/contact", async (c) => {
  await limit(c, "contact", c.req.header("cf-connecting-ip") ?? "anon");
  const body = await readBody(c, z.object({
    name: text("Name", 2, 100), email, phone: optionalPhone,
    subject: z.enum(["Product question", "Order help", "Warranty claim", "Return or refund", "Delivery", "Other"]),
    message: text("Message", 10, 2000),
  }));
  const now = Date.now();
  const ticketId = `tkt_${randomCode(20).toLowerCase()}`;
  const number = `SUP-${randomCode(8)}`;
  await c.var.db.batch([
    c.var.db.stmt("INSERT INTO support_tickets (id, number, user_id, order_id, source, name, email, phone, subject, status, created_at, updated_at) VALUES (?,?,?,?,'contact',?,?,?,?,'open',?,?)",
      ticketId, number, c.var.user?.id ?? null, null, body.name, body.email, body.phone, body.subject, now, now),
    c.var.db.stmt("INSERT INTO support_messages (id, ticket_id, author, author_id, body, created_at) VALUES (?,?,'customer',?,?,?)", `msg_${randomCode(20).toLowerCase()}`, ticketId, c.var.user?.id ?? null, body.message, now),
  ]);
  return c.json({ ticketNumber: number }, 201);
});

