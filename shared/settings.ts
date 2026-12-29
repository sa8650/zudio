/**
 * Two separate settings groups. Site settings describe the website (identity, look, navigation,
 * search engines, email sender, general switches). Shop settings describe the business (legal
 * details, money, payments, delivery, stock, orders, warranty, policies). No field is in both.
 */

export const SITE_GROUPS = ["identity", "appearance", "navigation", "seo", "email", "general", "integrations"] as const;
export type SiteGroup = (typeof SITE_GROUPS)[number];

export const SHOP_GROUPS = ["business", "currency", "payments", "delivery", "inventory", "orders", "warranty", "policies"] as const;
export type ShopGroup = (typeof SHOP_GROUPS)[number];

export interface DeliveryZone {
  id: string;
  name: string;
  /** Districts in this zone. "*" marks the default zone that catches everything else. */
  districts: string[];
  standardFee: number;
  expressFee: number;
  freeAbove: number;
  standardEta: string;
  expressEta: string;
}
export interface Courier { id: string; name: string; trackingUrl: string }

export interface SiteSettings {
  identity: { siteName: string; tagline: string; logoUrl: string; faviconUrl: string; appIconUrl: string };
  appearance: { primaryColor: string; accentColor: string; headerStyle: "light" | "dark"; footerStyle: "light" | "dark"; cornerStyle: "soft" | "sharp"; fontStyle: "modern" | "classic" };
  navigation: { announcementEnabled: boolean; announcementText: string; announcementLink: string; headerLinks: { label: string; href: string }[]; footerLinks: { label: string; href: string }[] };
  seo: { titleTemplate: string; homeTitle: string; homeDescription: string; socialImageUrl: string; twitterHandle: string; allowIndexing: boolean; sitemapIncludesProducts: boolean; extraRobotsRules: string };
  email: { senderName: string; senderEmail: string; footerNote: string; enabledTemplates: Record<string, boolean> };
  general: { maintenanceMode: boolean; maintenanceMessage: string; customDomain: string; notifyNewOrders: boolean; notifyPaymentSubmitted: boolean; notifyLowStock: boolean; notifySupport: boolean };
  integrations: { analyticsId: string };
}

export interface ShopSettings {
  business: { legalName: string; address: string; phone: string; contactEmail: string; openingHours: string; serviceHours: string; tradeLicense: string; tin: string; bin: string };
  currency: { code: string; symbol: string; decimals: 0 | 2; vatPercent: number; vatIncluded: boolean; displayStyle: "symbol" | "code" };
  payments: {
    cod: { enabled: boolean; instructions: string };
    bkash: { enabled: boolean; number: string; accountType: "personal" | "merchant"; instructions: string };
    nagad: { enabled: boolean; number: string; accountType: "personal" | "merchant"; instructions: string };
    rocket: { enabled: boolean; number: string; accountType: "personal" | "merchant"; instructions: string };
    bank: { enabled: boolean; bankName: string; accountName: string; accountNumber: string; branch: string; instructions: string };
    advanceMode: "full" | "partial" | "custom";
    partialPercent: number;
    customMinimum: number;
    codAdvanceMode: "none" | "delivery_fee" | "custom";
    codAdvanceCustom: number;
    requireSenderNumber: boolean;
  };
  delivery: { pickupEnabled: boolean; pickupAddress: string; pickupHours: string; zones: DeliveryZone[]; couriers: Courier[] };
  inventory: { lowStockDefault: number; outOfStockBehavior: "show_sold_out" | "hide"; restockOnCancel: boolean; restockOnReturn: boolean };
  orders: { orderPrefix: string; invoicePrefix: string; invoiceFooter: string; packingSlipNote: string; customerCanCancel: boolean; confirmationMessage: string };
  warranty: { newMonths: number; usedMonths: number; accessoryMonths: number; returnDays: number; returnConditions: string; refundTimeline: string; replacementRules: string; claimInstructions: string };
  policies: { delivery: string; payment: string; warranty: string; returnRefund: string; customerService: string };
}

export const DEFAULT_SITE: SiteSettings = {
  identity: { siteName: "Zudio", tagline: "Certified new and used phones, laptops and gadgets", logoUrl: "", faviconUrl: "", appIconUrl: "" },
  appearance: { primaryColor: "#0f5bd8", accentColor: "#f2b233", headerStyle: "light", footerStyle: "dark", cornerStyle: "soft", fontStyle: "modern" },
  navigation: {
    announcementEnabled: false, announcementText: "", announcementLink: "",
    headerLinks: [{ label: "Smartphones", href: "/smartphones" }, { label: "Laptops", href: "/laptops" }, { label: "Gadgets", href: "/gadgets" }, { label: "Accessories", href: "/accessories" }, { label: "Used & certified", href: "/shop?condition=used" }],
    footerLinks: [{ label: "About us", href: "/about" }, { label: "Contact", href: "/contact" }, { label: "FAQs", href: "/faqs" }, { label: "Warranty", href: "/warranty" }, { label: "Returns", href: "/return-policy" }, { label: "Privacy", href: "/privacy" }, { label: "Terms", href: "/terms" }],
  },
  seo: { titleTemplate: "%s | Zudio", homeTitle: "Zudio | New and used phones, laptops and gadgets in Bangladesh", homeDescription: "Shop tested new and graded used smartphones, laptops, gadgets and accessories with warranty and cash on delivery.", socialImageUrl: "", twitterHandle: "", allowIndexing: true, sitemapIncludesProducts: true, extraRobotsRules: "" },
  email: { senderName: "", senderEmail: "", footerNote: "", enabledTemplates: { orderPlaced: true, paymentSubmitted: true, paymentVerified: true, orderStatus: true, shipment: true, returnUpdate: true, supportReply: true } },
  general: { maintenanceMode: false, maintenanceMessage: "We are updating the store. Please check back shortly.", customDomain: "", notifyNewOrders: true, notifyPaymentSubmitted: true, notifyLowStock: true, notifySupport: true },
  integrations: { analyticsId: "" },
};

export const DEFAULT_SHOP: ShopSettings = {
  business: { legalName: "", address: "", phone: "", contactEmail: "", openingHours: "Saturday to Thursday, 10:00 to 20:00", serviceHours: "Support replies within one working day", tradeLicense: "", tin: "", bin: "" },
  currency: { code: "BDT", symbol: "৳", decimals: 0, vatPercent: 0, vatIncluded: true, displayStyle: "symbol" },
  payments: {
    cod: { enabled: true, instructions: "Pay the delivery person in cash after you check the item." },
    bkash: { enabled: false, number: "", accountType: "personal", instructions: "Send money, then enter the transaction ID at checkout." },
    nagad: { enabled: false, number: "", accountType: "personal", instructions: "Send money, then enter the transaction ID at checkout." },
    rocket: { enabled: false, number: "", accountType: "personal", instructions: "Send money, then enter the transaction ID at checkout." },
    bank: { enabled: false, bankName: "", accountName: "", accountNumber: "", branch: "", instructions: "Use your order number as the payment reference." },
    advanceMode: "full", partialPercent: 50, customMinimum: 500, codAdvanceMode: "none", codAdvanceCustom: 200, requireSenderNumber: true,
  },
  delivery: {
    pickupEnabled: false, pickupAddress: "", pickupHours: "",
    zones: [
      { id: "dhaka_city", name: "Inside Dhaka city", districts: ["Dhaka"], standardFee: 60, expressFee: 120, freeAbove: 2000, standardEta: "1 to 2 days", expressEta: "Same day within Dhaka" },
      { id: "outside_dhaka", name: "Outside Dhaka", districts: ["*"], standardFee: 120, expressFee: 220, freeAbove: 5000, standardEta: "2 to 4 days", expressEta: "Next working day" },
    ],
    couriers: [],
  },
  inventory: { lowStockDefault: 2, outOfStockBehavior: "show_sold_out", restockOnCancel: true, restockOnReturn: true },
  orders: { orderPrefix: "ZD", invoicePrefix: "INV", invoiceFooter: "Thank you for shopping with us.", packingSlipNote: "Check the item and accessories before you sign.", customerCanCancel: true, confirmationMessage: "We will call you to confirm the order." },
  warranty: { newMonths: 12, usedMonths: 3, accessoryMonths: 6, returnDays: 7, returnConditions: "Item must be unused, with all accessories and the original packaging where included.", refundTimeline: "Refunds are sent within 7 working days after the item is received.", replacementRules: "A defective item is replaced with the same model when one is in stock.", claimInstructions: "Send your order number and a short video of the fault through Contact us." },
  policies: { delivery: "", payment: "", warranty: "", returnRefund: "", customerService: "" },
};

export const EMAIL_TEMPLATE_KEYS = ["orderPlaced", "paymentSubmitted", "paymentVerified", "orderStatus", "shipment", "returnUpdate", "supportReply"] as const;
/** Account and security emails cannot be switched off. */
export const LOCKED_EMAIL_TEMPLATES = ["verifyEmail", "resetPassword", "passwordChanged"] as const;

export function mergeDeep<T>(base: T, override: unknown): T {
  if (!override || typeof override !== "object" || Array.isArray(override)) return base;
  if (Array.isArray(base)) return (Array.isArray(override) ? override : base) as T;
  if (!base || typeof base !== "object") return (typeof override === typeof base ? override : base) as T;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(override as Record<string, unknown>)) {
    if (!(key in out)) continue;
    const current = out[key];
    if (Array.isArray(current)) out[key] = Array.isArray(value) ? value : current;
    else if (current && typeof current === "object") out[key] = mergeDeep(current, value);
    else out[key] = typeof value === typeof current ? value : current;
  }
  return out as T;
}
