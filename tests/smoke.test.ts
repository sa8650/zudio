import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADDRESS, orderKey, seedPhone, World, type Client } from "./harness";

let w: World;
let owner: Client;

beforeAll(async () => {
  w = await World.create();
  owner = w.visitor();
});
afterAll(() => w.close());

describe("catalog, cart and checkout against the migrated schema", () => {
  it("creates the owner once with the setup token", async () => {
    await owner.refresh();
    const r = await owner.post("/auth/admin-setup", { token: "test-admin-setup-token", fullName: "Shop Owner", email: "owner@shop.test", password: "correct-horse-9" });
    expect(r.status).toBe(200);
    await owner.refresh();
    expect((await owner.post("/auth/admin-setup", { token: "test-admin-setup-token", fullName: "Second Owner", email: "two@shop.test", password: "correct-horse-9" })).status).toBe(409);
  });

  it("lists, filters and shows a published product with price from SQL", async () => {
    const phone = await seedPhone(w, { price: 6_500_000, sale: 5_900_000 });
    const list = await owner.get("/catalog/products?condition=new&sort=price_asc");
    if (list.status !== 200) console.log("LIST", JSON.stringify(list.body));
    expect(list.status).toBe(200);
    expect(list.body.total).toBeGreaterThanOrEqual(1);
    expect(list.body.items[0]).toMatchObject({ slug: phone.slug, condition: "new", inStock: true });
    const detail = await owner.get(`/catalog/products/${phone.slug}`);
    expect(detail.status).toBe(200);
    expect(detail.body.variants[0].price).toBe(5_900_000);
    const used = await owner.get("/catalog/products?condition=used");
    expect(used.body.items.every((i: { condition: string }) => i.condition === "used")).toBe(true);
    const home = await owner.get("/home");
    expect(home.status).toBe(200);
    expect(home.body.sections.featured.length).toBeGreaterThanOrEqual(1);
  });

  it("prices carts on the server and places a guest COD order exactly once", async () => {
    const phone = await seedPhone(w, { price: 6_500_000, stock: 3 });
    const guest = w.visitor();
    await guest.refresh();
    const added = await guest.post("/cart/items", { variantId: phone.variantId, quantity: 1 });
    expect(added.status).toBe(201);
    const cart = await guest.get("/cart");
    expect(cart.body.subtotal).toBe(6_500_000);
    const checkout = await guest.get(`/checkout?district=Dhaka&service=standard&phone=${ADDRESS.phone}`);
    expect(checkout.status).toBe(200);
    expect(checkout.body.methods.map((m: { method: string }) => m.method)).toContain("cod");
    const body = { idempotencyKey: orderKey(), address: ADDRESS, email: "", service: "standard", paymentMethod: "cod", expectedTotal: checkout.body.quote.total };
    const first = await guest.post("/checkout", body);
    expect(first.status).toBe(201);
    const replay = await guest.post("/checkout", body);
    expect(replay.body.orderNo).toBe(first.body.orderNo);
    const stock = await w.one<{ stock_qty: number }>("SELECT stock_qty FROM product_variants WHERE id = ?", phone.variantId);
    expect(stock.stock_qty).toBe(2);
    const view = await guest.get(`/orders/${first.body.orderNo}`, { "x-order-token": first.body.accessToken });
    expect(view.status).toBe(200);
    expect(view.body.totals.total).toBe(first.body.total);
    expect(view.body.payment.method).toBe("cod");
    expect((await guest.get(`/orders/${first.body.orderNo}`)).status).toBe(404);
  });
});
