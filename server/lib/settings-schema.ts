import { z } from "zod";
import { EMAIL_TEMPLATE_KEYS, type ShopGroup, type SiteGroup } from "../../shared/settings";
import { phone } from "./validate";

/**
 * Validation for every settings group. Each schema is strict, so a key that belongs to another
 * group, or does not exist, is rejected instead of being stored. This is the single gate.
 */
const text = (max: number) => z.string().trim().max(max, `Keep this under ${max} characters.`);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a six-digit colour such as #0f5bd8.");
const bool = z.boolean();
/** Whole taka as typed in Shop Settings. The engine converts these to paisa before pricing. */
const taka = z.number().int().min(0).max(1_000_000);
/** Empty, a site path, a /media/ asset, or an https link. */
const assetUrl = z.string().trim().max(500).regex(/^(|\/media\/[\w/.-]+|\/(?!\/)[^\s]*|https:\/\/[^\s]+)$/, "Use an uploaded image or a full https link.");
const linkTarget = assetUrl;
const navItem = z.object({ label: text(40).min(1, "Give the link a label."), href: linkTarget.refine((v) => v.length > 0, "Give the link a destination.") }).strict();
const emailOrEmpty = z.union([z.literal(""), z.email("Enter a valid email address.")]);
const phoneOrEmpty = z.union([z.literal(""), phone]);

export const SITE_SCHEMAS = {
  identity: z.object({ siteName: text(80).min(2, "Enter the website name."), tagline: text(140), logoUrl: assetUrl, faviconUrl: assetUrl, appIconUrl: assetUrl }).strict(),
  appearance: z.object({ primaryColor: color, accentColor: color, headerStyle: z.enum(["light", "dark"]), footerStyle: z.enum(["light", "dark"]), cornerStyle: z.enum(["soft", "sharp"]), fontStyle: z.enum(["modern", "classic"]) }).strict(),
  navigation: z.object({ announcementEnabled: bool, announcementText: text(200), announcementLink: linkTarget, headerLinks: z.array(navItem).max(8), footerLinks: z.array(navItem).max(12) }).strict(),
  seo: z.object({
    titleTemplate: text(120).refine((v) => v.includes("%s"), "The title template needs %s where the page name goes."),
    homeTitle: text(70), homeDescription: text(160), socialImageUrl: assetUrl, twitterHandle: z.string().trim().max(30).regex(/^(@?\w{0,30})$/, "Use a handle such as @zudio."),
    allowIndexing: bool, sitemapIncludesProducts: bool, extraRobotsRules: text(1000),
  }).strict(),
  email: z.object({ senderName: text(80), senderEmail: emailOrEmpty, footerNote: text(300), enabledTemplates: z.record(z.enum(EMAIL_TEMPLATE_KEYS), bool) }).strict(),
  general: z.object({ maintenanceMode: bool, maintenanceMessage: text(300), customDomain: text(200), notifyNewOrders: bool, notifyPaymentSubmitted: bool, notifyLowStock: bool, notifySupport: bool }).strict(),
  integrations: z.object({ analyticsId: z.string().trim().max(40).regex(/^(|G-[A-Z0-9]{4,20}|[A-Za-z0-9_-]{3,40})$/, "Enter the measurement ID exactly as your analytics provider shows it.") }).strict(),
} satisfies Record<SiteGroup, z.ZodType>;

const payment = () => z.object({ enabled: bool, number: phoneOrEmpty, accountType: z.enum(["personal", "merchant"]), instructions: text(400) }).strict();
const zone = z.object({
  id: z.string().trim().min(2).max(40).regex(/^[a-z0-9_-]+$/, "Use lowercase letters, digits and dashes."),
  name: text(80).min(1), districts: z.array(text(80).min(1)).max(80),
  standardFee: taka, expressFee: taka, freeAbove: taka, standardEta: text(60), expressEta: text(60),
}).strict();

export const SHOP_SCHEMAS = {
  business: z.object({ legalName: text(120), address: text(300), phone: phoneOrEmpty, contactEmail: emailOrEmpty, openingHours: text(160), serviceHours: text(160), tradeLicense: text(60), tin: text(20), bin: text(20) }).strict(),
  currency: z.object({ code: z.literal("BDT"), symbol: z.literal("৳"), decimals: z.union([z.literal(0), z.literal(2)]), vatPercent: z.number().min(0).max(30), vatIncluded: bool, displayStyle: z.enum(["symbol", "code"]) }).strict(),
  payments: z.object({
    cod: z.object({ enabled: bool, instructions: text(400) }).strict(),
    bkash: payment(), nagad: payment(), rocket: payment(),
    bank: z.object({ enabled: bool, bankName: text(120), accountName: text(120), accountNumber: z.string().trim().max(40).regex(/^[\w-]*$/, "Use letters, digits and dashes."), branch: text(120), instructions: text(400) }).strict(),
    advanceMode: z.enum(["full", "partial", "custom"]), partialPercent: z.number().int().min(1).max(100), customMinimum: taka,
    codAdvanceMode: z.enum(["none", "delivery_fee", "custom"]), codAdvanceCustom: taka, requireSenderNumber: bool,
  }).strict(),
  delivery: z.object({ pickupEnabled: bool, pickupAddress: text(300), pickupHours: text(120), zones: z.array(zone).min(1, "Add at least one delivery zone.").max(12), couriers: z.array(z.object({ id: z.string().trim().min(2).max(40), name: text(60).min(1), trackingUrl: assetUrl }).strict()).max(20) }).strict(),
  inventory: z.object({ lowStockDefault: z.number().int().min(0).max(1000), outOfStockBehavior: z.enum(["show_sold_out", "hide"]), restockOnCancel: bool, restockOnReturn: bool }).strict(),
  orders: z.object({ orderPrefix: z.string().trim().regex(/^[A-Z]{2,6}$/, "Use 2 to 6 capital letters."), invoicePrefix: z.string().trim().regex(/^[A-Z]{2,6}$/, "Use 2 to 6 capital letters."), invoiceFooter: text(300), packingSlipNote: text(300), customerCanCancel: bool, confirmationMessage: text(300) }).strict(),
  warranty: z.object({ newMonths: z.number().int().min(0).max(120), usedMonths: z.number().int().min(0).max(120), accessoryMonths: z.number().int().min(0).max(120), returnDays: z.number().int().min(0).max(60), returnConditions: text(1000), refundTimeline: text(300), replacementRules: text(1000), claimInstructions: text(1000) }).strict(),
  policies: z.object({ delivery: text(5000), payment: text(5000), warranty: text(5000), returnRefund: text(5000), customerService: text(5000) }).strict(),
} satisfies Record<ShopGroup, z.ZodType>;

