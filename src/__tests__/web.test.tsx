import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { ErrorBox, Empty, Notice, Badge, PageTitle } from "../components/ui";
import { ApiError, fieldErrors } from "../lib/api";
import { conditionText, dateOnly, money, taka } from "../lib/format";
import { can, type SessionUser } from "../lib/session";
import { navFor } from "../pages/console/Console";
import { hydrateGroup, prepareGroup } from "../pages/console/Settings";
import { toBdt, toMinor } from "../pages/console/Catalog";
import { DEFAULT_SHOP, DEFAULT_SITE, SHOP_GROUPS, SITE_GROUPS } from "../../shared/settings";

const user = (permissions: string[]): SessionUser => ({ id: "u1", email: "a@b.test", fullName: "Test", phone: null, staff: true, roleName: "Test", permissions });

describe("money and dates", () => {
  it("shows paisa as whole taka with a BDT symbol", () => {
    expect(money(6_500_000)).toBe("৳65,000");
    expect(money(6_550_050, 2)).toBe("৳65,500.50");
    expect(money(null)).toBe("");
  });

  it("delivery fees are whole taka, not paisa", () => {
    expect(taka(120)).toBe("৳120");
  });

  it("dates follow Bangladesh time, so 20:00 UTC is already the next day in Dhaka", () => {
    const utc = Date.UTC(2026, 11, 29, 20, 0);
    expect(dateOnly(utc)).toMatch(/30/);
  });

  it("a used item always states its grade and is never called new", () => {
    expect(conditionText("used", "good")).toBe("Used · Good");
    expect(conditionText("used", null)).toBe("Used");
    expect(conditionText("new", null)).toBe("New");
  });
});

describe("API errors", () => {
  it("maps server field errors to the form field they belong to", () => {
    const err = new ApiError(422, "VALIDATION", "Check the form.", { fields: { name: "Enter a name." } });
    expect(fieldErrors(err)).toEqual({ name: "Enter a name." });
    expect(fieldErrors(new Error("network"))).toEqual({});
  });

  it("shows the server's message, and offers a retry only when one is given", () => {
    const err = new ApiError(409, "CONFLICT", "That SKU already exists.");
    const withRetry = renderToString(<ErrorBox error={err} retry={() => undefined} />);
    expect(withRetry).toContain("That SKU already exists.");
    expect(withRetry).toContain("Try again");
    expect(withRetry).toContain('role="alert"');
    expect(renderToString(<ErrorBox error={err} />)).not.toContain("Try again");
  });

  it("falls back to a plain message for unknown errors", () => {
    expect(renderToString(<ErrorBox error={"boom"} />)).toContain("Something went wrong. Try again.");
  });
});

describe("states shown to people", () => {
  it("an empty list says what is missing and offers the next step", () => {
    const html = renderToString(<MemoryRouter><Empty title="No products yet" action={<a href="/console/products/new">Add the first product</a>} /></MemoryRouter>);
    expect(html).toContain("No products yet");
    expect(html).toContain("Add the first product");
  });

  it("a success or warning notice carries its text", () => {
    expect(renderToString(<Notice>Saved.</Notice>)).toContain("Saved.");
    expect(renderToString(<Notice tone="amber">Check the sender.</Notice>)).toContain("Check the sender.");
  });

  it("status badges and page titles render their content", () => {
    expect(renderToString(<Badge tone="green">published</Badge>)).toContain("published");
    expect(renderToString(<PageTitle title="Orders" />)).toContain("Orders");
  });
});

describe("permissions", () => {
  it("the owner sees every console section", () => {
    expect(navFor(["*"]).map((n) => n.to)).toContain("/console/settings/shop");
    expect(can(user(["*"]), "staff.manage")).toBe(true);
  });

  it("a staff member limited to orders sees only what they may open", () => {
    const items = navFor(["orders.view"]).map((n) => n.to);
    expect(items).toEqual(["/console/orders"]);
    expect(can(user(["orders.view"]), "settings.shop")).toBe(false);
    expect(can(null, "orders.view")).toBe(false);
  });
});

describe("settings editors", () => {
  it("delivery zones round-trip: districts become a list, fees become whole numbers", () => {
    const shown = hydrateGroup("delivery", { ...DEFAULT_SHOP.delivery, zones: [{ ...DEFAULT_SHOP.delivery.zones[0]!, districts: ["Dhaka", "Gazipur"], standardFee: 60 }] });
    expect(shown.zones[0]!.districts).toBe("Dhaka, Gazipur");
    shown.zones[0]!.districts = " Dhaka , Chattogram ,, ";
    shown.zones[0]!.standardFee = "75";
    shown.zones[0]!.expressFee = "";
    const saved = prepareGroup("delivery", shown);
    expect(saved.zones[0]!.districts).toEqual(["Dhaka", "Chattogram"]);
    expect(saved.zones[0]!.standardFee).toBe(75);
    expect(saved.zones[0]!.expressFee).toBe(0);
  });

  it("courier and link rows are trimmed on save", () => {
    const saved = prepareGroup("navigation", { ...DEFAULT_SITE.navigation, headerLinks: [{ label: "  Laptops ", href: " /laptops " }] });
    expect(saved.headerLinks).toEqual([{ label: "Laptops", href: "/laptops" }]);
  });

  it("product prices are typed in taka and stored in paisa", () => {
    expect(toMinor("65000")).toBe(6_500_000);
    expect(toMinor("12.5")).toBe(1250);
    expect(toMinor("")).toBeNull();
    expect(toBdt(6_500_000)).toBe("65000");
    expect(toBdt(null)).toBe("");
  });
});

describe("Site Settings and Shop Settings own different things", () => {
  it("every settings group belongs to exactly one of the two pages", () => {
    const site = new Set<string>(SITE_GROUPS);
    for (const g of SHOP_GROUPS) expect(site.has(g)).toBe(false);
    expect(Object.keys(DEFAULT_SITE).sort()).toEqual([...SITE_GROUPS].sort());
    expect(Object.keys(DEFAULT_SHOP).sort()).toEqual([...SHOP_GROUPS].sort());
  });

  it("no field name is stored on both pages", () => {
    const fieldsOf = (value: object) => {
      const names: string[] = [];
      for (const group of Object.values(value)) for (const key of Object.keys(group)) names.push(key);
      return names;
    };
    const siteFields = new Set(fieldsOf(DEFAULT_SITE));
    const shared = fieldsOf(DEFAULT_SHOP).filter((k) => siteFields.has(k));
    expect(shared).toEqual([]);
  });
});
