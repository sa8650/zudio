import { useEffect, useState, type FormEvent } from "react";
import { NavLink, useParams } from "react-router";
import { Button, Card, Empty, ErrorBox, Field, Input, Loading, Notice, PageTitle, Select, Textarea } from "../../components/ui";
import { EMAIL_TEMPLATE_KEYS, LOCKED_EMAIL_TEMPLATES } from "../../../shared/settings";
import { post, put, upload } from "../../lib/api";
import { useSession } from "../../lib/session";
import { errText } from "../Storefront";
import { useLoad } from "./shared";

/** Each group is one page. Forms are built from the group's stored values, so a new setting only needs a label here. */

const GROUP_TITLES: Record<string, { title: string; help: string }> = {
  identity: { title: "Name and logo", help: "Website name, tagline, logo, favicon and the app icon. Changes show on every page after you save." },
  appearance: { title: "Look and feel", help: "Brand colours, header and footer style and corner shape." },
  navigation: { title: "Header and footer", help: "Announcement bar and the links in the header and footer." },
  seo: { title: "Search and social", help: "Default titles, descriptions and social preview image. Product pages use their own SEO fields first." },
  email: { title: "Email sender and templates", help: "The sender that Brevo uses for store emails, and which store emails are sent. Account and security emails are always sent." },
  general: { title: "Maintenance and alerts", help: "Pause the storefront for visitors, and choose which staff alerts are sent." },
  integrations: { title: "Analytics", help: "Analytics tag ID for the website." },
  business: { title: "Business information", help: "Legal name, address, contact details and trading information shown on invoices and policies." },
  currency: { title: "Currency, VAT and pricing", help: "Currency in BDT and VAT. Prices are stored in paisa, and displayed in taka." },
  payments: { title: "Payment methods", help: "Which payment methods checkout offers, the numbers customers pay to, and advance rules." },
  delivery: { title: "Delivery zones and charges", help: "Fees by zone in whole taka, courier list and pickup. Checkout uses these values immediately." },
  inventory: { title: "Inventory rules", help: "What happens to stock on cancellation and return, and how out-of-stock items show." },
  orders: { title: "Orders and invoices", help: "Order and invoice numbering, invoice footer and the messages customers see." },
  warranty: { title: "Warranty, returns and refunds", help: "Warranty length and the return and refund rules customers see." },
  policies: { title: "Policy text", help: "Public policy text. Leave blank to use the default pages." },
};

const LABELS: Record<string, string> = { cod: "Cash on delivery", bkash: "bKash", nagad: "Nagad", rocket: "Rocket", bank: "Bank transfer", pickupEnabled: "Pickup available", headerLinks: "Header links", footerLinks: "Footer links", zones: "Delivery zones", couriers: "Couriers", seo: "Search", twitterHandle: "X / Twitter handle", allowIndexing: "Allow search engines to index the site", sitemapIncludesProducts: "Include products in the sitemap", extraRobotsRules: "Extra robots.txt rules", analyticsId: "Analytics ID", maintenanceMode: "Maintenance mode (closes the storefront to visitors)", maintenanceMessage: "Maintenance message", customDomain: "Custom domain", enabledTemplates: "Store emails sent" };

const TEMPLATE_LABELS: Record<string, string> = { orderPlaced: "Order placed", paymentSubmitted: "Payment submitted", paymentVerified: "Payment verified", orderStatus: "Order status changes", shipment: "Shipment and delivery", returnUpdate: "Return updates", supportReply: "Support replies" };

const OPTIONS: Record<string, { value: string | number; label: string }[]> = {
  "appearance.headerStyle": [{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }],
  "appearance.footerStyle": [{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }],
  "appearance.cornerStyle": [{ value: "soft", label: "Soft" }, { value: "sharp", label: "Sharp" }],
  "appearance.fontStyle": [{ value: "modern", label: "Modern" }, { value: "classic", label: "Classic" }],
  "currency.decimals": [{ value: 0, label: "No paisa (whole taka)" }, { value: 2, label: "Show paisa" }],
  "currency.displayStyle": [{ value: "symbol", label: "Symbol (৳)" }, { value: "code", label: "Code (BDT)" }],
  "payments.advanceMode": [{ value: "full", label: "Full amount in advance" }, { value: "partial", label: "Partial percentage" }, { value: "custom", label: "Fixed minimum" }],
  "payments.codAdvanceMode": [{ value: "none", label: "No advance on COD" }, { value: "delivery_fee", label: "Collect delivery fee in advance" }, { value: "custom", label: "Custom advance" }],
  "payments.bkash.accountType": [{ value: "personal", label: "Personal" }, { value: "merchant", label: "Merchant" }],
  "payments.nagad.accountType": [{ value: "personal", label: "Personal" }, { value: "merchant", label: "Merchant" }],
  "payments.rocket.accountType": [{ value: "personal", label: "Personal" }, { value: "merchant", label: "Merchant" }],
  "inventory.outOfStockBehavior": [{ value: "show_sold_out", label: "Show as sold out" }, { value: "hide", label: "Hide from the store" }],
};

const IMAGE_PURPOSE: Record<string, string> = { "identity.logoUrl": "site_logo", "identity.faviconUrl": "site_icon", "identity.appIconUrl": "site_icon", "seo.socialImageUrl": "site_social" };

/** Repeating rows (links, zones, couriers). Rows are edited as text and converted when saved. */
const LIST_DEFS: Record<string, { key: string; label: string; type: "text" | "number" | "list" }[]> = {
  "navigation.headerLinks": [{ key: "label", label: "Label", type: "text" }, { key: "href", label: "Link (/path or https://)", type: "text" }],
  "navigation.footerLinks": [{ key: "label", label: "Label", type: "text" }, { key: "href", label: "Link (/path or https://)", type: "text" }],
  "delivery.zones": [
    { key: "id", label: "ID (letters and _)", type: "text" }, { key: "name", label: "Name", type: "text" },
    { key: "districts", label: "Districts, comma separated (* = all others)", type: "list" },
    { key: "standardFee", label: "Standard fee ৳", type: "number" }, { key: "expressFee", label: "Express fee ৳", type: "number" }, { key: "freeAbove", label: "Free above ৳", type: "number" },
    { key: "standardEta", label: "Standard timing", type: "text" }, { key: "expressEta", label: "Express timing", type: "text" },
  ],
  "delivery.couriers": [{ key: "id", label: "ID", type: "text" }, { key: "name", label: "Name", type: "text" }, { key: "trackingUrl", label: "Tracking link (use {ref})", type: "text" }],
};

const LONG = /Text|instructions|Note|policy|Policy|conditions|rules|message|Message|description|address|Address|footer|timeline|claim|Hours|hours|Body|notes|Notes|Rules|extra|Template|Robots/;
const pretty = (k: string) => LABELS[k] ?? k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());

type Draft = Record<string, any>;
const setIn = (obj: any, path: string[], v: unknown): any => (path.length === 0 ? v : { ...obj, [path[0]!]: setIn(obj?.[path[0]!], path.slice(1), v) });

export function hydrateGroup(group: string, value: Draft): Draft {
  const out: Draft = { ...value };
  for (const [k, defs] of Object.entries(LIST_DEFS)) {
    const [g, field] = k.split(".") as [string, string];
    if (g !== group) continue;
    out[field] = ((value[field] ?? []) as Record<string, any>[]).map((row) => Object.fromEntries(defs.map((d) => [d.key, d.type === "list" ? (row[d.key] ?? []).join(", ") : String(row[d.key] ?? "")])));
  }
  return out;
}

export function prepareGroup(group: string, value: Draft): Draft {
  const out: Draft = { ...value };
  for (const [k, defs] of Object.entries(LIST_DEFS)) {
    const [g, field] = k.split(".") as [string, string];
    if (g !== group) continue;
    out[field] = ((value[field] ?? []) as Record<string, string>[]).map((row) => Object.fromEntries(defs.map((d) => {
      const raw = row[d.key] ?? "";
      if (d.type === "list") return [d.key, raw.split(",").map((s) => s.trim()).filter(Boolean)];
      if (d.type === "number") return [d.key, raw.trim() === "" ? 0 : Number(raw)];
      return [d.key, raw.trim()];
    })));
  }
  return out;
}

export function SettingsGroupPage({ scope, groups }: { scope: "site" | "shop"; groups: readonly string[] }) {
  const { group = "" } = useParams();
  const { refresh } = useSession();
  const { data, error, reload } = useLoad<any>(`/console/settings/${scope}`, [scope]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (data && groups.includes(group)) { setDraft(hydrateGroup(group, data[scope][group])); setDirty(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, group, scope]);

  if (!groups.includes(group)) return <Empty title="This settings page does not exist" />;
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data || !draft) return <Loading rows={4} />;

  const info = GROUP_TITLES[group] ?? { title: group, help: "" };
  const update = (path: string[], v: unknown) => { setDraft((d) => setIn(d, path, v)); setDirty(true); setSaved(false); };

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null); setSaved(false);
    try {
      await put(`/console/settings/${scope}/${group}`, prepareGroup(group, draft));
      setSaved(true); setDirty(false);
      if (scope === "site") await refresh(); // logo, favicon and name appear in the header and tabs right away
      reload();
    } catch (x) { setErr(x); } finally { setBusy(false); }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[220px_1fr]">
      <nav aria-label={scope === "site" ? "Site settings" : "Shop settings"} className="-mx-1 flex gap-1 overflow-x-auto lg:mx-0 lg:grid lg:overflow-visible">
        {groups.map((g) => (
          <NavLink key={g} to={`/console/settings/${scope}/${g}`} className={({ isActive }) => `min-h-10 shrink-0 rounded-lg px-3 py-2 text-sm font-medium ${isActive ? "bg-brand-600 text-white" : "bg-white hover:bg-slate-100 dark:bg-slate-900"}`}>{GROUP_TITLES[g]?.title ?? g}</NavLink>
        ))}
      </nav>
      <div className="grid min-w-0 gap-4">
        <PageTitle title={info.title} />
        <p className="text-sm text-slate-500">{info.help}</p>
        {scope === "site" && <p className="text-xs text-slate-500">Site Settings only hold what the website shows. Business, payment and delivery rules live in Shop Settings.</p>}
        {saved && <Notice>Saved. {scope === "site" ? "The website now shows this." : "Checkout uses this straight away."}</Notice>}
        {err ? <ErrorBox error={err} /> : null}
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <Card className="grid gap-4">
            <Fields group={group} value={draft} path={[]} onSet={update} />
            {group === "email" && <EmailTools />}
          </Card>
          <div className="sticky bottom-0 flex items-center justify-end gap-3 bg-slate-100/90 py-3 backdrop-blur dark:bg-slate-950/90">
            {dirty && <span className="text-sm text-amber-700">Unsaved changes</span>}
            <Button type="submit" busy={busy} disabled={!dirty}>Save {info.title.toLowerCase()}</Button>
          </div>
        </form>
      </div>
    </div>
  );
}

function Fields({ group, value, path, onSet }: { group: string; value: Draft; path: string[]; onSet: (p: string[], v: unknown) => void }) {
  return (
    <>
      {Object.entries(value).map(([key, v]) => {
        const p = [...path, key];
        const rel = p.join(".");
        if (LIST_DEFS[`${group}.${rel}`]) return <Rows key={rel} listKey={`${group}.${rel}`} rows={v} onChange={(rows) => onSet(p, rows)} label={pretty(key)} />;
        if (key === "enabledTemplates") return <Templates key={rel} value={v} onChange={(next) => onSet(p, next)} />;
        if (typeof v === "boolean") return <label key={rel} className="flex min-h-11 items-center gap-2 text-sm font-medium"><input type="checkbox" className="size-5" checked={v} onChange={(e) => onSet(p, e.target.checked)} /> {pretty(key)}</label>;
        if (typeof v === "number" && OPTIONS[`${group}.${rel}`]) return <Field key={rel} label={pretty(key)}><Select value={String(v)} onChange={(e) => onSet(p, Number(e.target.value))}>{OPTIONS[`${group}.${rel}`]!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select></Field>;
        if (typeof v === "number") return <Field key={rel} label={pretty(key)}><Input type="number" inputMode="decimal" value={v} onChange={(e) => onSet(p, e.target.value === "" ? 0 : Number(e.target.value))} /></Field>;
        if (typeof v === "string" && OPTIONS[`${group}.${rel}`]) return <Field key={rel} label={pretty(key)}><Select value={v} onChange={(e) => onSet(p, e.target.value)}>{OPTIONS[`${group}.${rel}`]!.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}</Select></Field>;
        if (typeof v === "string" && IMAGE_PURPOSE[`${group}.${rel}`]) return <ImageField key={rel} label={pretty(key)} purpose={IMAGE_PURPOSE[`${group}.${rel}`]!} value={v} onChange={(url) => onSet(p, url)} />;
        if (typeof v === "string") return LONG.test(key) || v.length > 90 ? <Field key={rel} label={pretty(key)}><Textarea value={v} onChange={(e) => onSet(p, e.target.value)} maxLength={4000} /></Field> : <Field key={rel} label={pretty(key)}><Input value={v} onChange={(e) => onSet(p, e.target.value)} maxLength={300} /></Field>;
        if (v && typeof v === "object" && !Array.isArray(v)) return <fieldset key={rel} className="grid gap-4 rounded-lg border border-slate-200 p-4 dark:border-slate-700"><legend className="px-1 text-sm font-semibold">{pretty(key)}</legend><Fields group={group} value={v} path={p} onSet={onSet} /></fieldset>;
        return null;
      })}
    </>
  );
}

function Rows({ listKey, rows, onChange, label }: { listKey: string; rows: Record<string, string>[]; onChange: (r: Record<string, string>[]) => void; label: string }) {
  const defs = LIST_DEFS[listKey]!;
  const blank = Object.fromEntries(defs.map((d) => [d.key, ""]));
  return (
    <fieldset className="grid gap-3">
      <legend className="text-sm font-semibold">{label}</legend>
      {rows.length === 0 && <p className="text-sm text-slate-500">None yet.</p>}
      {rows.map((row, i) => (
        <div key={i} className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-2 lg:grid-cols-4 dark:border-slate-700">
          {defs.map((d) => (
            <Field key={d.key} label={d.label}><Input inputMode={d.type === "number" ? "numeric" : undefined} aria-label={`${label} ${i + 1}: ${d.label}`} value={row[d.key] ?? ""} onChange={(e) => onChange(rows.map((r, k) => (k === i ? { ...r, [d.key]: e.target.value } : r)))} maxLength={300} /></Field>
          ))}
          <div className="sm:col-span-2 lg:col-span-4"><button type="button" className="min-h-10 text-sm text-red-700" onClick={() => onChange(rows.filter((_, k) => k !== i))}>Remove row</button></div>
        </div>
      ))}
      <div><Button type="button" variant="outline" onClick={() => onChange([...rows, { ...blank }])}>Add row</Button></div>
    </fieldset>
  );
}

function Templates({ value, onChange }: { value: Record<string, boolean>; onChange: (v: Record<string, boolean>) => void }) {
  return (
    <fieldset className="grid gap-2 sm:grid-cols-2">
      <legend className="text-sm font-semibold">Store emails sent</legend>
      {EMAIL_TEMPLATE_KEYS.map((k) => (
        <label key={k} className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={Boolean(value[k])} onChange={(e) => onChange({ ...value, [k]: e.target.checked })} /> {TEMPLATE_LABELS[k] ?? k}</label>
      ))}
      <p className="text-xs text-slate-500 sm:col-span-2">Always sent and cannot be switched off: {LOCKED_EMAIL_TEMPLATES.map((t) => t.replace(/([A-Z])/g, " $1").toLowerCase()).join(", ")}.</p>
    </fieldset>
  );
}

function ImageField({ label, purpose, value, onChange }: { label: string; purpose: string; value: string; onChange: (url: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const pick = async (file?: File) => {
    if (!file) return;
    setBusy(true); setErr(null);
    try { const a = await upload(purpose, file); onChange(a.url); } catch (x) { setErr(x); } finally { setBusy(false); }
  };
  return (
    <div className="grid gap-2">
      <span className="text-sm font-medium">{label}</span>
      <div className="flex flex-wrap items-center gap-4">
        <div className="grid size-20 place-items-center overflow-hidden rounded-lg border border-dashed border-slate-300 bg-white dark:bg-slate-800">
          {value ? <img src={value} alt={`${label} preview`} className="size-full object-contain" /> : <span className="text-xs text-slate-500">None</span>}
        </div>
        <div className="grid gap-2">
          <input type="file" accept={purpose === "site_icon" ? "image/png" : "image/png,image/jpeg,image/webp"} aria-label={`Upload ${label}`} disabled={busy} onChange={(e) => void pick(e.target.files?.[0])} className="max-w-full text-sm" />
          {value && <button type="button" className="min-h-10 w-fit text-sm text-red-700" onClick={() => onChange("")}>Remove</button>}
          {busy && <span className="text-xs text-slate-500">Uploading…</span>}
        </div>
      </div>
      {err ? <ErrorBox error={err} /> : null}
    </div>
  );
}

function EmailTools() {
  const [status, setStatus] = useState<{ message: string; provider: string; sender: string } | null>(null);
  const [to, setTo] = useState("");
  const [msg, setMsg] = useState<{ tone: "green" | "red"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const check = async () => { setBusy(true); setMsg(null); try { setStatus(await post("/console/email/check")); } catch (x) { setMsg({ tone: "red", text: errText(x) }); } finally { setBusy(false); } };
  const test = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try { await post("/console/email/test", { to }); setMsg({ tone: "green", text: `Test email sent to ${to}. Check the inbox and spam folder.` }); }
    catch (x) { setMsg({ tone: "red", text: errText(x) }); } finally { setBusy(false); }
  };
  return (
    <div className="grid gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
      <h3 className="font-semibold">Brevo setup</h3>
      <p className="text-sm text-slate-500">Save the sender first. Checking the setup uses the saved sender and Brevo key from Cloudflare.</p>
      {msg && <Notice tone={msg.tone === "red" ? "red" : "green"}>{msg.text}</Notice>}
      {status && <Notice tone={status.provider === "ready" ? "green" : "amber"}>{status.message}</Notice>}
      <div><Button type="button" variant="outline" busy={busy} onClick={check}>Check Brevo setup</Button></div>
      <form onSubmit={test} className="grid gap-2 sm:grid-cols-[1fr_auto]">
        <Field label="Send a test email to"><Input type="email" value={to} onChange={(e) => setTo(e.target.value)} required /></Field>
        <div className="self-end"><Button type="submit" variant="outline" busy={busy} disabled={!to}>Send test</Button></div>
      </form>
    </div>
  );
}

