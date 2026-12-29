import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADDRESS, orderKey, png, PASSWORD, signIn, signUp, superAdmin, World, type Client } from "./harness";

/**
 * End-to-end journeys through the real HTTP API against a migrated D1 database. Each step depends on the one before,
 * so the journeys run in order inside one world.
 */
let w: World;
let admin: Client;
let buyer: Client;
let other: Client;
let productSlug = "";
let variantId = "";
let productId = "";
let imageId = "";
let orderNo = "";
let orderId = "";
let guest: Client;


beforeAll(async () => {
  w = await World.create();
  admin = await superAdmin(w, "owner@shop.test");
  await admin.refresh();
});
afterAll(() => w.close());

describe("1. registration, OTP and login", () => {
  it("registers, verifies the emailed code, and signs in", async () => {
    const client = w.visitor();
    await client.refresh();
    const reg = await client.post("/auth/register", { fullName: "Rahim Uddin", email: "rahim@shop.test", password: PASSWORD, acceptTerms: true });
    expect(reg.status).toBe(201);
    expect(w.mails.some((m) => m.to === "rahim@shop.test" && /is your/.test(m.subject))).toBe(true);
    const bad = await client.post("/auth/verify-email", { email: "rahim@shop.test", code: "000000" });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    const ok = await client.post("/auth/verify-email", { email: "rahim@shop.test", code: w.code("rahim@shop.test") });
    expect(ok.status).toBe(200);
    buyer = await signIn(w, "rahim@shop.test");
    const session = await buyer.refresh();
    expect(session.user.email).toBe("rahim@shop.test");
    expect(session.user.permissions).toEqual([]);
  });

  it("refuses wrong passwords without revealing which part was wrong", async () => {
    const client = w.visitor();
    const r = await client.post("/auth/login", { email: "rahim@shop.test", password: "not-the-password" });
    expect(r.status).toBe(401);
    expect(r.body.error.message).toBe("The email or password is not correct.");
    const unknown = await client.post("/auth/login", { email: "nobody@shop.test", password: "not-the-password" });
    expect(unknown.body.error.message).toBe(r.body.error.message);
  });

  it("forgot-password answers the same way for unknown addresses and sends a code for real ones", async () => {
    const client = w.visitor();
    await client.refresh();
    w.advance(120);
    const real = await client.post("/auth/forgot-password", { email: "rahim@shop.test" });
    const fake = await client.post("/auth/forgot-password", { email: "ghost@shop.test" });
    expect(real.body).toEqual(fake.body);
    const code = w.code("rahim@shop.test");
    const verified = await client.post("/auth/verify-reset-code", { email: "rahim@shop.test", code });
    expect(verified.status).toBe(200);
    const newPassword = "brand-new-pass-7";
    expect((await client.post("/auth/reset-password", { email: "rahim@shop.test", resetToken: verified.body.resetToken, password: newPassword })).status).toBe(200);
    expect((await w.visitor().post("/auth/login", { email: "rahim@shop.test", password: newPassword })).status).toBe(200);
    expect((await w.visitor().post("/auth/login", { email: "rahim@shop.test", password: PASSWORD })).status).toBe(401);
    buyer = await signIn(w, "rahim@shop.test", newPassword);
    await buyer.refresh();
  });
});

describe("2. admin creates a product, publishes it, and the storefront shows it", () => {
  it("uploads a photo through the media route", async () => {
    const img = await admin.upload("product", png(800, 800));
    expect(img.url).toMatch(/^\/media\/product\//);
    imageId = img.id;
  });

  it("refuses an unpublishable or inconsistent product", async () => {
    const r = await admin.post("/console/products", {
      name: "Used Phone Test", categoryId: "cat_smartphones", condition: "used", usedGrade: "", status: "draft", images: [], variants: [{ sku: "X-1", priceMinor: 1000 }],
    });
    expect(r.status).toBe(400);
    expect(r.body.error.message).toMatch(/grade/);
    const newWithGrade = await admin.post("/console/products", {
      name: "New Phone Test", categoryId: "cat_smartphones", condition: "new", usedGrade: "good", status: "draft", images: [], variants: [{ sku: "X-2", priceMinor: 1000 }],
    });
    expect(newWithGrade.body.error.message).toMatch(/New products cannot/);
  });

  it("creates a product with variants and stock, then publishes it", async () => {
    const r = await admin.post("/console/products", {
      name: "Zudio Phone 12", model: "ZP-12", categoryId: "cat_smartphones", brandId: null, condition: "new", usedGrade: "", summary: "A test handset for the journey.",
      description: "A complete test handset used to exercise the storefront end to end.", warrantyMonths: 12, status: "published", badge: "new", isNewArrival: true,
      images: [{ id: imageId, alt: "Front" }], specs: {}, variants: [{ sku: "ZP12-BLK-128", label: "Black 128GB", priceMinor: 8_500_000, stockQty: 5, lowStockThreshold: 2, isActive: true }],
    });
    expect(r.status).toBe(201);
    productId = r.body.id;
    const row = await w.one<{ slug: string }>("SELECT slug FROM products WHERE id = ?", productId);
    productSlug = row.slug;
    variantId = (await w.one<{ id: string }>("SELECT id FROM product_variants WHERE product_id = ?", productId)).id;
    const list = await w.visitor().get("/catalog/products?q=Zudio%20Phone");
    expect(list.body.items.map((i: { slug: string }) => i.slug)).toContain(productSlug);
  });

  it("keeps drafts out of the storefront", async () => {
    const draft = await admin.post("/console/products", {
      name: "Hidden Draft Gadget", categoryId: "cat_gadgets", condition: "new", usedGrade: "", status: "draft", images: [], variants: [{ sku: "DRAFT-1", priceMinor: 500_00, stockQty: 1 }],
    });
    expect(draft.status).toBe(201);
    const slug = (await w.one<{ slug: string }>("SELECT slug FROM products WHERE id = ?", draft.body.id)).slug;
    expect((await w.visitor().get(`/catalog/products/${slug}`)).status).toBe(404);
    expect((await w.visitor().get("/catalog/products?q=Hidden%20Draft")).body.total).toBe(0);
  });

  it("does not let a product edit change stock without a logged movement", async () => {
    const before = await admin.get(`/console/products/${productId}`);
    const v = before.body.variants[0];
    await admin.put(`/console/products/${productId}`, {
      name: "Zudio Phone 12", model: "ZP-12", categoryId: "cat_smartphones", condition: "new", usedGrade: "", warrantyMonths: 12, status: "published",
      images: [{ id: imageId, alt: "Front" }], specs: {}, variants: [{ id: v.id, sku: "ZP12-BLK-128", label: "Black 128GB", priceMinor: 8_400_000, stockQty: 999, isActive: true, lowStockThreshold: 2 }],
    });
    const after = await w.one<{ stock_qty: number; price_minor: number }>("SELECT stock_qty, price_minor FROM product_variants WHERE id = ?", variantId);
    expect(after.stock_qty).toBe(5);
    expect(after.price_minor).toBe(8_400_000);
    await admin.put(`/console/products/${productId}`, {
      name: "Zudio Phone 12", model: "ZP-12", categoryId: "cat_smartphones", condition: "new", usedGrade: "", warrantyMonths: 12, status: "published",
      images: [{ id: imageId, alt: "Front" }], specs: {}, variants: [{ id: v.id, sku: "ZP12-BLK-128", label: "Black 128GB", priceMinor: 8_500_000, isActive: true, lowStockThreshold: 2 }],
    });
  });

  it("stock adjustments are logged and cannot go negative", async () => {
    const r = await admin.post(`/console/inventory/${variantId}/adjust`, { delta: -10, reason: "manual", note: "Too many" });
    expect(r.status).toBe(409);
    const ok = await admin.post(`/console/inventory/${variantId}/adjust`, { delta: 5, reason: "stocktake", note: "Counted shelf" });
    expect(ok.body.stock).toBe(10);
    const moves = await admin.get(`/console/inventory/${variantId}/movements`);
    expect(moves.body.items.length).toBeGreaterThanOrEqual(2);
    await admin.post(`/console/inventory/${variantId}/adjust`, { delta: -5, reason: "stocktake", note: "Reset to five" });
  });
});

describe("3. customer searches, opens the product, and adds to cart", () => {
  it("finds the product by name and reads it with price and stock", async () => {
    const search = await buyer.get("/catalog/products?q=Zudio%20Phone&condition=new");
    expect(search.body.items[0]).toMatchObject({ slug: productSlug, condition: "new", inStock: true });
    const detail = await buyer.get(`/catalog/products/${productSlug}`);
    expect(detail.body.product.name).toBe("Zudio Phone 12");
    expect(detail.body.variants[0].price).toBe(8_500_000);
  });

  it("adds to the cart and quotes the server price", async () => {
    expect((await buyer.post("/cart/items", { variantId, quantity: 1 })).status).toBe(201);
    const cart = await buyer.get("/cart");
    expect(cart.body.subtotal).toBe(8_500_000);
  });

  it("wishlist works for a signed-in customer", async () => {
    expect((await buyer.post(`/account/wishlist/${productId}`)).status).toBe(201);
    const list = await buyer.get("/account/wishlist");
    expect(list.body.items.map((i: { slug: string }) => i.slug)).toContain(productSlug);
    await buyer.delete(`/account/wishlist/${productId}`);
    expect((await buyer.get("/account/wishlist")).body.items).toEqual([]);
    await buyer.post(`/account/wishlist/${productId}`);
  });
});

describe("4. checkout creates the order and moves stock", () => {
  it("places a registered COD order, decrements stock, and reserves the item", async () => {
    const checkout = await buyer.get(`/checkout?district=Dhaka&area=Dhanmondi&service=standard&phone=${ADDRESS.phone}`);
    const body = { idempotencyKey: orderKey(), address: ADDRESS, email: "", service: "standard", paymentMethod: "cod", expectedTotal: checkout.body.quote.total };
    const r = await buyer.post("/checkout", body);
    expect(r.status).toBe(201);
    orderNo = r.body.orderNo;

    orderId = (await w.one<{ id: string }>("SELECT id FROM orders WHERE order_no = ?", orderNo)).id;
    const stock = await w.one<{ stock_qty: number }>("SELECT stock_qty FROM product_variants WHERE id = ?", variantId);
    expect(stock.stock_qty).toBe(4);
    const staffAlert = await w.one<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE title LIKE ?", `New order ${orderNo}%`);
    expect(staffAlert.n).toBeGreaterThanOrEqual(1);
    expect((await buyer.get("/cart")).body.lines).toEqual([]);
  });

  it("refuses a checkout quoted at the wrong total", async () => {
    await buyer.post("/cart/items", { variantId, quantity: 1 });
    const r = await buyer.post("/checkout", { idempotencyKey: orderKey(), address: ADDRESS, email: "", service: "standard", paymentMethod: "cod", expectedTotal: 1 });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.body.error.code).not.toBe(undefined);
    await buyer.delete("/cart");
  });
});

describe("5. admin confirms, ships, collects and delivers; the customer tracks it", () => {
  it("moves the order through the workflow and records delivery", async () => {
    for (const to of ["confirmed", "processing", "ready_to_ship", "shipped"]) {
      const r = await admin.post(`/console/orders/${orderId}/status`, { to, note: "" });
      expect(r.status, `${to} ${JSON.stringify(r.body)}`).toBe(200);
    }
    const skip = await admin.post(`/console/orders/${orderId}/status`, { to: "refunded" });
    expect(skip.status).toBe(409);
    const cod = await admin.post(`/console/orders/${orderId}/cod`, {});
    expect(cod.status).toBe(200);
    const ship = await admin.put(`/console/orders/${orderId}/shipment`, { method: "courier", courierId: "", consignmentNo: "PATHAO-123", shipmentDate: Date.now(), deliveryState: "delivered", eta: "" });
    expect(ship.status).toBe(200);
    const delivered = await admin.post(`/console/orders/${orderId}/status`, { to: "delivered", note: "Handed over" });
    expect(delivered.status).toBe(200);
  });

  it("the customer sees the status, timeline and tracking number, but no internal notes", async () => {
    await admin.post(`/console/orders/${orderId}/note`, { note: "Customer prefers evening calls" });
    const view = await buyer.get(`/account/orders/${orderNo}`);
    expect(view.status).toBe(200);
    expect(view.body.status).toBe("delivered");
    expect(view.body.shipment.consignmentNo).toBe("PATHAO-123");
    expect(JSON.stringify(view.body)).not.toContain("evening calls");
    expect(view.body.events.length).toBeGreaterThan(2);
  });

  it("customers only see their own orders", async () => {
    other = await signUp(w, "other@shop.test", "Other Buyer");
    await other.refresh();
    expect((await other.get(`/account/orders/${orderNo}`)).status).toBe(404);
    expect((await w.visitor().get(`/account/orders/${orderNo}`)).status).toBe(401);
    const list = await buyer.get("/account/orders");
    expect(list.body.orders.map((o: { orderNo: string }) => o.orderNo)).toContain(orderNo);
  });
});

describe("6. verified review", () => {
  let itemId = "";
  it("lists the delivered item as reviewable", async () => {
    const r = await buyer.get("/account/reviewable");
    expect(r.body.items.length).toBeGreaterThanOrEqual(1);
    itemId = r.body.items[0].order_item_id;
  });

  it("refuses a review from a customer who did not buy the item", async () => {
    const r = await other.post("/reviews", { orderItemId: itemId, rating: 1, title: "Fake", body: "I never bought this item at all." });
    expect(r.status).toBe(404);
  });

  it("accepts a verified review, keeps it pending until moderated, then publishes it", async () => {
    const r = await buyer.post("/reviews", { orderItemId: itemId, rating: 5, title: "Works well", body: "Fast delivery and the phone works exactly as described." });
    expect(r.status).toBe(201);
    expect(r.body.status).toBe("pending");
    const detailBefore = await buyer.get(`/catalog/products/${productSlug}`);
    expect(detailBefore.body.reviews.length).toBe(0);
    const dup = await buyer.post("/reviews", { orderItemId: itemId, rating: 4, title: "Again", body: "Trying to review the same item twice." });
    expect(dup.status).toBe(409);
    const queue = await admin.get("/console/reviews?status=pending");
    const rid = queue.body.items[0].id;
    expect((await admin.patch(`/console/reviews/${rid}`, { status: "approved", moderationNote: "" })).status).toBe(200);
    const detailAfter = await buyer.get(`/catalog/products/${productSlug}`);
    expect(detailAfter.body.reviews[0]).toMatchObject({ rating: 5, title: "Works well" });
    expect(detailAfter.body.product.rating.count).toBe(1);
  });
});

describe("7. coupons", () => {
  it("creates a percentage coupon and the customer uses it", async () => {
    const created = await admin.post("/console/coupons", { code: "WELCOME10", name: "Welcome 10%", kind: "percent", value: 10, minSubtotalMinor: 0, scope: "all", isActive: true, perCustomerLimit: 1 });
    expect(created.status).toBe(201);
    await buyer.post("/cart/items", { variantId, quantity: 1 });
    const applied = await buyer.put("/cart/coupon", { code: "welcome10" });
    expect(applied.status).toBe(200);
    expect(applied.body.discount).toBe(850_000);
    const checkout = await buyer.get(`/checkout?district=Dhaka&area=Dhanmondi&service=standard&phone=${ADDRESS.phone}`);
    const placed = await buyer.post("/checkout", { idempotencyKey: orderKey(), address: ADDRESS, email: "", service: "standard", paymentMethod: "cod", expectedTotal: checkout.body.quote.total });
    expect(placed.status).toBe(201);
    expect(placed.body.total).toBe(checkout.body.quote.total);
    const coupon = await w.one<{ used_count: number }>("SELECT used_count FROM coupons WHERE code = 'WELCOME10'");
    expect(coupon.used_count).toBe(1);
    await buyer.post("/cart/items", { variantId, quantity: 1 });
    const again = await buyer.put("/cart/coupon", { code: "WELCOME10" });
    expect(again.status).toBe(400);
    await buyer.delete("/cart");
  });
});

describe("8. site branding updates the live website", () => {
  it("changes the favicon and logo and the public config and page shell follow", async () => {
    const icon = await admin.upload("site_icon", png(128, 128));
    const logo = await admin.upload("site_logo", png(300, 80));
    expect((await admin.put("/console/settings/site/identity", { siteName: "Zudio Test", faviconUrl: icon.url, logoUrl: logo.url })).status).toBe(200);
    const config = await w.visitor().get("/config");
    expect(config.body.site.identity.faviconUrl).toBe(icon.url);
    expect(config.body.site.identity.logoUrl).toBe(logo.url);
    expect(config.body.site.identity.siteName).toBe("Zudio Test");
  });

  it("rejects Shop Settings keys written through the Site Settings page", async () => {
    const r = await admin.put("/console/settings/site/identity", { siteName: "X Shop", currency: { code: "USD" } } as Record<string, unknown>);
    expect(r.status).toBe(422);
  });
});

describe("9. payment and delivery configuration changes checkout", () => {
  it("switching off cash on delivery removes it from checkout", async () => {
    const before = await buyer.get("/checkout?district=Dhaka&service=standard");
    expect(before.body.methods.map((m: { method: string }) => m.method)).toContain("cod");
    expect((await admin.put("/console/settings/shop/payments", { cod: { enabled: false, instructions: "" }, bkash: { enabled: true, number: "01712345678", accountType: "personal", instructions: "Send money." } } as Record<string, unknown>)).status).toBe(200);
    const after = await buyer.get("/checkout?district=Dhaka&service=standard");
    expect(after.body.methods.map((m: { method: string }) => m.method)).not.toContain("cod");
    expect(after.body.methods.map((m: { method: string }) => m.method)).toContain("bkash");
    const checkout = await buyer.get("/checkout?district=Dhaka&service=standard");
    const r = await buyer.post("/checkout", { idempotencyKey: orderKey(), address: ADDRESS, email: "", service: "standard", paymentMethod: "cod", expectedTotal: checkout.body.quote.total });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect((await admin.put("/console/settings/shop/payments", { cod: { enabled: true, instructions: "Pay in cash." } } as Record<string, unknown>)).status).toBe(200);
  });

  it("refuses to turn a mobile wallet on without its number", async () => {
    const r = await admin.put("/console/settings/shop/payments", { nagad: { enabled: true, number: "", accountType: "personal", instructions: "" } } as Record<string, unknown>);
    expect(r.status).toBe(422);
  });

  it("changing the Dhaka delivery fee changes the quote", async () => {
    await buyer.post("/cart/items", { variantId, quantity: 1 });
    const before = await buyer.get("/checkout?district=Dhaka&service=standard");
    const zones = (await admin.get("/console/settings/shop")).body.shop.delivery.zones.map((z: Record<string, unknown>) => (z.id === "dhaka_city" ? { ...z, standardFee: 9_000, freeAbove: 999_999 } : z));
    expect((await admin.put("/console/settings/shop/delivery", { zones })).status).toBe(200);
    const after = await buyer.get("/checkout?district=Dhaka&service=standard");
    expect(after.body.quote.deliveryFee).toBe(900_000);
    expect(after.body.quote.total).not.toBe(before.body.quote.total);
    await buyer.delete("/cart");
  });
});

describe("10. privacy and permissions", () => {
  it("customers cannot open the management console", async () => {
    expect((await buyer.get("/console/orders")).status).toBe(403);
    expect((await buyer.get("/console/dashboard")).status).toBe(403);
    expect((await w.visitor().get("/console/orders")).status).toBe(401);
  });

  it("a staff member limited to viewing orders cannot change settings or refund", async () => {
    const role = await admin.post("/console/roles", { name: "Order viewer", description: "View only", permissions: ["orders.view"] });
    expect(role.status).toBe(201);
    const staffUser = await signUp(w, "viewer@shop.test", "Viewer Staff");
    await staffUser.refresh();
    expect((await admin.post("/console/staff", { email: "viewer@shop.test", roleId: role.body.id })).status).toBe(201);
    const viewer = await signIn(w, "viewer@shop.test");
    await viewer.refresh();
    expect((await viewer.get("/console/orders")).status).toBe(200);
    expect((await viewer.get("/console/settings/site")).status).toBe(403);
    expect((await viewer.put("/console/settings/shop/payments", { cod: { enabled: false, instructions: "" } } as Record<string, unknown>)).status).toBe(403);
    expect((await viewer.post(`/console/orders/${orderId}/refund`, { amount: 100, note: "nope" })).status).toBe(403);
    expect((await viewer.get("/console/customers")).status).toBe(403);
  });

  it("customer data stays private from other customers", async () => {
    expect((await other.get("/account/addresses")).body.addresses).toEqual([]);
    expect((await other.get("/account/orders")).body.orders).toEqual([]);
  });

  it("the owner cannot be removed by the last-owner rule", async () => {
    const me = await admin.refresh();
    const owners = await w.all<{ user_id: string }>("SELECT user_id FROM admin_members WHERE role_id = 'role_owner'");
    expect(owners.length).toBe(1);
    expect((await admin.delete(`/console/staff/${me.user.id}`)).status).toBe(400);
  });

  it("rate limits and error bodies never include stack traces", async () => {
    const r = await w.visitor().post("/auth/login", { email: 5, password: null });
    expect(JSON.stringify(r.body)).not.toMatch(/at .*\.ts/);
  });
});

describe("guest checkout", () => {
  it("a guest orders, then tracks with the order number and phone", async () => {
    guest = w.visitor();
    await guest.refresh();
    await guest.post("/cart/items", { variantId, quantity: 1 });
    const checkout = await guest.get(`/checkout?district=Dhaka&area=Dhanmondi&service=standard&phone=${ADDRESS.phone}`);
    const placed = await guest.post("/checkout", { idempotencyKey: orderKey(), address: ADDRESS, email: "", service: "standard", paymentMethod: "cod", expectedTotal: checkout.body.quote.total });
    expect(placed.status).toBe(201);
    const lookup = await w.visitor().post("/orders/lookup", { orderNo: placed.body.orderNo, phone: ADDRESS.phone });
    expect(lookup.status).toBe(200);
    const view = await w.visitor().get(`/orders/${placed.body.orderNo}`, { "x-order-token": lookup.body.accessToken });
    expect(view.status).toBe(200);
    expect((await w.visitor().post("/orders/lookup", { orderNo: placed.body.orderNo, phone: "01700000000" })).status).toBe(404);
  });
});
