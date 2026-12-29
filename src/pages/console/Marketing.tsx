import { useState, type FormEvent, type ReactNode } from "react";
import { Link, NavLink, useParams } from "react-router";
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Loading, Notice, PageTitle, Select, Textarea } from "../../components/ui";
import { ApiError, del, fieldErrors, patch, post, put, upload } from "../../lib/api";
import { dateOnly, dateTime, money } from "../../lib/format";
import { errText } from "../Storefront";
import { TableWrap, td, th, useLoad } from "./shared";

const TABS = [
  { to: "coupons", label: "Coupons" },
  { to: "promotions", label: "Promotions" },
  { to: "banners", label: "Banners" },
  { to: "homepage", label: "Homepage" },
  { to: "faqs", label: "FAQs" },
  { to: "notices", label: "Notices" },
  { to: "pages", label: "Pages" },
];

export function MarketingPage() {
  const { "*": tab = "coupons" } = useParams();
  const current = tab.split("/")[0] || "coupons";
  return (
    <div className="grid gap-5">
      <PageTitle title="Marketing & content" />
      <nav aria-label="Marketing sections" className="-mx-1 flex gap-1 overflow-x-auto pb-1">
        {TABS.map((t) => (
          <NavLink key={t.to} to={`/console/marketing/${t.to}`} className={`min-h-10 shrink-0 rounded-lg px-3 py-2 text-sm font-medium ${current === t.to ? "bg-brand-600 text-white" : "bg-white hover:bg-slate-100 dark:bg-slate-900"}`}>{t.label}</NavLink>
        ))}
      </nav>
      {current === "coupons" && <Coupons />}
      {current === "promotions" && <Promotions />}
      {current === "banners" && <Banners />}
      {current === "homepage" && <Homepage />}
      {current === "faqs" && <Faqs />}
      {current === "notices" && <Notices />}
      {current === "pages" && <Pages />}
      {!TABS.some((t) => t.to === current) && <Empty title="Choose a section" />}
    </div>
  );
}

/** Shared chrome for a list plus an inline form. Keeps each section small and the behaviour identical. */
function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <Card className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold">{title}</h2>{action}</div>
      {children}
    </Card>
  );
}

function useFlash() {
  const [msg, setMsg] = useState<{ tone: "green" | "red"; text: string } | null>(null);
  return { msg, ok: (text: string) => setMsg({ tone: "green", text }), fail: (e: unknown) => setMsg({ tone: "red", text: errText(e) }), Flash: () => (msg ? <Notice tone={msg.tone === "red" ? "red" : "green"}>{msg.text}</Notice> : null) };
}

function useErrs() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  return { errors, catchErr: (e: unknown) => { if (e instanceof ApiError) setErrors(fieldErrors(e)); }, clear: () => setErrors({}) };
}

const toInputDate = (ms: number | null) => (ms ? new Date(ms + 6 * 3_600_000).toISOString().slice(0, 16) : "");
/** A datetime-local value is Dhaka wall time; convert it to a UTC timestamp. */
const fromInputDate = (v: string) => (v ? new Date(`${v}:00+06:00`).getTime() : null);

// ----------------------------------------------------------------- coupons

interface Coupon { id: string; code: string; name: string; kind: "percent" | "fixed"; value: number; min_subtotal_minor: number; max_discount_minor: number | null; scope: string; scope_id: string; starts_at: number | null; ends_at: number | null; usage_limit: number | null; per_customer_limit: number | null; used_count: number; redemptions: number; is_active: number }
const blankCoupon = { id: "", code: "", name: "", kind: "percent" as "percent" | "fixed", value: "10", minBdt: "0", maxBdt: "", scope: "all", scopeId: "", startsAt: "", endsAt: "", usageLimit: "", perCustomerLimit: "1", isActive: true };

function Coupons() {
  const list = useLoad<{ items: Coupon[] }>("/console/coupons", []);
  const [form, setForm] = useState<typeof blankCoupon>(blankCoupon);
  const [busy, setBusy] = useState(false);
  const flash = useFlash(); const errs = useErrs();
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); errs.clear();
    const body = {
      code: form.code.toUpperCase(), name: form.name, kind: form.kind, value: Number(form.value),
      minSubtotalMinor: Math.round(Number(form.minBdt || 0) * 100), maxDiscountMinor: form.maxBdt ? Math.round(Number(form.maxBdt) * 100) : null,
      scope: form.scope, scopeId: form.scope === "all" ? null : form.scopeId || null,
      startsAt: fromInputDate(form.startsAt), endsAt: fromInputDate(form.endsAt),
      usageLimit: form.usageLimit ? Number(form.usageLimit) : null, perCustomerLimit: form.perCustomerLimit ? Number(form.perCustomerLimit) : null, isActive: form.isActive,
    };
    try {
      if (form.id) await put(`/console/coupons/${form.id}`, body); else await post("/console/coupons", body);
      flash.ok(form.id ? "Coupon updated." : "Coupon created. Customers can use it at checkout straight away."); setForm(blankCoupon); list.reload();
    } catch (x) { errs.catchErr(x); flash.fail(x); } finally { setBusy(false); }
  };
  const edit = (c: Coupon) => setForm({ id: c.id, code: c.code, name: c.name, kind: c.kind, value: String(c.value), minBdt: String(c.min_subtotal_minor / 100), maxBdt: c.max_discount_minor ? String(c.max_discount_minor / 100) : "", scope: c.scope, scopeId: c.scope_id ?? "", startsAt: toInputDate(c.starts_at), endsAt: toInputDate(c.ends_at), usageLimit: c.usage_limit ? String(c.usage_limit) : "", perCustomerLimit: c.per_customer_limit ? String(c.per_customer_limit) : "", isActive: Boolean(c.is_active) });
  const set = (k: keyof typeof blankCoupon) => (e: { target: { value: string; checked?: boolean; type?: string } }) => setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
      <Section title="Coupons">
        <flash.Flash />
        {list.error ? <ErrorBox error={list.error} retry={list.reload} /> : !list.data ? <Loading /> : list.data.items.length === 0 ? <Empty title="No coupons yet" /> : (
          <TableWrap>
            <thead><tr><th className={th}>Code</th><th className={th}>Offer</th><th className={th}>Ends</th><th className={th}>Used</th><th className={th}>Status</th><th className={th} /></tr></thead>
            <tbody>{list.data.items.map((c) => (
              <tr key={c.id}>
                <td className={td}><code className="font-semibold">{c.code}</code><div className="text-xs text-slate-500">{c.name}</div></td>
                <td className={td}>{c.kind === "percent" ? `${c.value}% off` : `${money(c.value * 100)} off`}{c.min_subtotal_minor ? <div className="text-xs text-slate-500">Min {money(c.min_subtotal_minor)}</div> : null}</td>
                <td className={td}>{c.ends_at ? dateOnly(c.ends_at) : "No end"}</td>
                <td className={td}>{c.redemptions}{c.usage_limit ? ` / ${c.usage_limit}` : ""}</td>
                <td className={td}><Badge tone={c.is_active ? "green" : "slate"}>{c.is_active ? "active" : "off"}</Badge></td>
                <td className={td}><button className="min-h-9 text-brand-600" onClick={() => edit(c)}>Edit</button></td>
              </tr>
            ))}</tbody>
          </TableWrap>
        )}
      </Section>
      <Card>
        <form onSubmit={submit} className="grid gap-3" noValidate>
          <h2 className="font-bold">{form.id ? "Edit coupon" : "New coupon"}</h2>
          <Field label="Code" error={errs.errors.code} hint="3 to 20 letters, digits or dashes"><Input value={form.code} onChange={set("code")} required maxLength={20} /></Field>
          <Field label="Name for staff" error={errs.errors.name}><Input value={form.name} onChange={set("name")} required minLength={2} maxLength={80} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Type"><Select value={form.kind} onChange={set("kind")}><option value="percent">Percent</option><option value="fixed">Fixed ৳</option></Select></Field>
            <Field label="Value" error={errs.errors.value}><Input type="number" min={1} value={form.value} onChange={set("value")} required /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Minimum order (৳)"><Input type="number" min={0} value={form.minBdt} onChange={set("minBdt")} /></Field>
            <Field label="Max discount (৳)"><Input type="number" min={0} value={form.maxBdt} onChange={set("maxBdt")} /></Field>
          </div>
          <Field label="Applies to"><Select value={form.scope} onChange={set("scope")}><option value="all">All products</option><option value="product">One product (ID)</option><option value="category">One category (ID)</option></Select></Field>
          {form.scope !== "all" && <Field label="Product or category ID" error={errs.errors.scopeId} hint="Copy the ID from the product or category screen"><Input value={form.scopeId} onChange={set("scopeId")} /></Field>}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Starts"><Input type="datetime-local" value={form.startsAt} onChange={set("startsAt")} /></Field>
            <Field label="Ends" error={errs.errors.endsAt}><Input type="datetime-local" value={form.endsAt} onChange={set("endsAt")} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Total uses"><Input type="number" min={1} value={form.usageLimit} onChange={set("usageLimit")} /></Field>
            <Field label="Uses per customer"><Input type="number" min={1} value={form.perCustomerLimit} onChange={set("perCustomerLimit")} /></Field>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={form.isActive} onChange={set("isActive")} /> Active</label>
          <div className="flex gap-2"><Button type="submit" busy={busy}>{form.id ? "Save coupon" : "Create coupon"}</Button>{form.id && <Button variant="outline" onClick={() => setForm(blankCoupon)}>New instead</Button>}</div>
        </form>
      </Card>
    </div>
  );
}

// ----------------------------------------------------------------- promotions

interface Promo { id: string; name: string; description: string; percent_off: number; starts_at: number; ends_at: number; is_active: number; productIds: string[] }

function Promotions() {
  const list = useLoad<{ items: Promo[] }>("/console/promotions", []);
  const [form, setForm] = useState({ id: "", name: "", description: "", percentOff: "10", startsAt: "", endsAt: "", isActive: true, productIds: "" });
  const flash = useFlash(); const errs = useErrs(); const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); errs.clear();
    const body = { name: form.name, description: form.description, percentOff: Number(form.percentOff), startsAt: fromInputDate(form.startsAt), endsAt: fromInputDate(form.endsAt), isActive: form.isActive, productIds: form.productIds.split(/[\s,]+/).filter(Boolean) };
    try {
      if (form.id) await put(`/console/promotions/${form.id}`, body); else await post("/console/promotions", body);
      flash.ok("Promotion saved. Prices update on the storefront for products in it."); setForm({ id: "", name: "", description: "", percentOff: "10", startsAt: "", endsAt: "", isActive: true, productIds: "" }); list.reload();
    } catch (x) { errs.catchErr(x); flash.fail(x); } finally { setBusy(false); }
  };
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
      <Section title="Promotions" action={<span className="text-xs text-slate-500">Lower of sale or promotion wins. Max 90% off.</span>}>
        <flash.Flash />
        {list.error ? <ErrorBox error={list.error} retry={list.reload} /> : !list.data ? <Loading /> : list.data.items.length === 0 ? <Empty title="No promotions yet" /> : (
          <ul className="grid gap-2">{list.data.items.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
              <div><p className="font-medium">{p.name} · {p.percent_off}% off</p><p className="text-xs text-slate-500">{dateOnly(p.starts_at)} to {dateOnly(p.ends_at)} · {p.productIds.length} products</p></div>
              <div className="flex items-center gap-3"><Badge tone={p.is_active ? "green" : "slate"}>{p.is_active ? "active" : "off"}</Badge><button className="min-h-9 text-brand-600" onClick={() => setForm({ id: p.id, name: p.name, description: p.description ?? "", percentOff: String(p.percent_off), startsAt: toInputDate(p.starts_at), endsAt: toInputDate(p.ends_at), isActive: Boolean(p.is_active), productIds: p.productIds.join(", ") })}>Edit</button></div>
            </li>
          ))}</ul>
        )}
      </Section>
      <Card>
        <form onSubmit={submit} className="grid gap-3" noValidate>
          <h2 className="font-bold">{form.id ? "Edit promotion" : "New promotion"}</h2>
          <Field label="Name" error={errs.errors.name}><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required minLength={2} /></Field>
          <Field label="Percent off" error={errs.errors.percentOff}><Input type="number" min={1} max={90} value={form.percentOff} onChange={(e) => setForm({ ...form, percentOff: e.target.value })} required /></Field>
          <Field label="Product IDs" hint="Separate with commas"><Textarea value={form.productIds} onChange={(e) => setForm({ ...form, productIds: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Starts"><Input type="datetime-local" value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} required /></Field>
            <Field label="Ends" error={errs.errors.endsAt}><Input type="datetime-local" value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} required /></Field>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> Active</label>
          <Button type="submit" busy={busy}>{form.id ? "Save promotion" : "Create promotion"}</Button>
        </form>
      </Card>
    </div>
  );
}

// ----------------------------------------------------------------- banners

interface Banner { id: string; title: string; subtitle: string; cta_label: string; link_url: string; placement: string; position: number; is_active: number; image_asset_id: string | null; object_key: string | null; starts_at: number | null; ends_at: number | null }

function Banners() {
  const list = useLoad<{ items: Banner[] }>("/console/banners", []);
  const blank = { id: "", title: "", subtitle: "", ctaLabel: "", linkUrl: "", placement: "hero", position: "0", isActive: true, imageAssetId: "" as string | null, imageUrl: "" };
  const [form, setForm] = useState(blank);
  const flash = useFlash(); const errs = useErrs(); const [busy, setBusy] = useState(false);
  const pick = async (file?: File) => {
    if (!file) return;
    try { const a = await upload("banner", file); setForm((f) => ({ ...f, imageAssetId: a.id, imageUrl: a.url })); } catch (x) { flash.fail(x); }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); errs.clear();
    const body = { title: form.title, subtitle: form.subtitle, ctaLabel: form.ctaLabel, linkUrl: form.linkUrl, imageAssetId: form.imageAssetId || null, placement: form.placement, position: Number(form.position), isActive: form.isActive, startsAt: null, endsAt: null };
    try {
      if (form.id) await put(`/console/banners/${form.id}`, body); else await post("/console/banners", body);
      flash.ok("Banner saved."); setForm(blank); list.reload();
    } catch (x) { errs.catchErr(x); flash.fail(x); } finally { setBusy(false); }
  };
  const remove = async (id: string) => { if (!window.confirm("Delete this banner?")) return; try { await del(`/console/banners/${id}`); list.reload(); } catch (x) { flash.fail(x); } };
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
      <Section title="Banners">
        <flash.Flash />
        {list.error ? <ErrorBox error={list.error} retry={list.reload} /> : !list.data ? <Loading /> : list.data.items.length === 0 ? <Empty title="No banners yet" /> : (
          <ul className="grid gap-2">{list.data.items.map((b) => (
            <li key={b.id} className="grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-[96px_1fr_auto] sm:items-center dark:border-slate-700">
              {b.object_key ? <img src={`/media/${b.object_key}`} alt="" className="h-16 w-24 rounded object-cover" /> : <div className="grid h-16 w-24 place-items-center rounded bg-slate-100 text-xs text-slate-500 dark:bg-slate-800">No image</div>}
              <div><p className="font-medium">{b.title}</p><p className="text-xs text-slate-500">{b.placement} · position {b.position} · {b.is_active ? "live" : "hidden"}</p></div>
              <div className="flex gap-3"><button className="min-h-9 text-brand-600" onClick={() => setForm({ id: b.id, title: b.title, subtitle: b.subtitle ?? "", ctaLabel: b.cta_label ?? "", linkUrl: b.link_url ?? "", placement: b.placement, position: String(b.position), isActive: Boolean(b.is_active), imageAssetId: b.image_asset_id, imageUrl: b.object_key ? `/media/${b.object_key}` : "" })}>Edit</button><button className="min-h-9 text-red-700" onClick={() => remove(b.id)}>Delete</button></div>
            </li>
          ))}</ul>
        )}
      </Section>
      <Card>
        <form onSubmit={submit} className="grid gap-3" noValidate>
          <h2 className="font-bold">{form.id ? "Edit banner" : "New banner"}</h2>
          <Field label="Title" error={errs.errors.title}><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required minLength={2} maxLength={120} /></Field>
          <Field label="Subtitle"><Input value={form.subtitle} onChange={(e) => setForm({ ...form, subtitle: e.target.value })} maxLength={200} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Button text"><Input value={form.ctaLabel} onChange={(e) => setForm({ ...form, ctaLabel: e.target.value })} maxLength={40} /></Field>
            <Field label="Link" error={errs.errors.linkUrl} hint="Starts with / or https://"><Input value={form.linkUrl} onChange={(e) => setForm({ ...form, linkUrl: e.target.value })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Placement"><Select value={form.placement} onChange={(e) => setForm({ ...form, placement: e.target.value })}><option value="hero">Hero</option><option value="promo">Promo</option><option value="category">Category</option></Select></Field>
            <Field label="Position"><Input type="number" min={0} max={99} value={form.position} onChange={(e) => setForm({ ...form, position: e.target.value })} /></Field>
          </div>
          <Field label="Image" hint="Up to 5 MB"><input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => void pick(e.target.files?.[0])} className="min-h-11 text-sm" /></Field>
          {form.imageUrl && <img src={form.imageUrl} alt="Banner preview" className="h-24 w-full rounded object-cover" />}
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> Show on the storefront</label>
          <div className="flex gap-2"><Button type="submit" busy={busy}>{form.id ? "Save banner" : "Create banner"}</Button>{form.id && <Button variant="outline" onClick={() => setForm(blank)}>Cancel</Button>}</div>
        </form>
      </Card>
    </div>
  );
}

// ----------------------------------------------------------------- homepage

function Homepage() {
  const list = useLoad<{ items: { key: string; label: string; is_enabled: number; position: number }[] }>("/console/homepage-sections", []);
  const flash = useFlash();
  const save = async (key: string, isEnabled: boolean, position: number) => {
    try { await put(`/console/homepage-sections/${key}`, { isEnabled, position }); flash.ok("Homepage updated."); list.reload(); } catch (x) { flash.fail(x); }
  };
  return (
    <Section title="Homepage sections">
      <flash.Flash />
      <p className="text-sm text-slate-500">Turn sections on or off and set their order. Products shown come from their own settings.</p>
      {list.error ? <ErrorBox error={list.error} retry={list.reload} /> : !list.data ? <Loading /> : (
        <ul className="grid gap-2">{list.data.items.map((s) => (
          <li key={s.key} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
            <label className="flex min-h-11 items-center gap-2 text-sm font-medium"><input type="checkbox" className="size-5" checked={Boolean(s.is_enabled)} onChange={(e) => save(s.key, e.target.checked, s.position)} /> {s.label}</label>
            <label className="flex items-center gap-2 text-sm">Position <Input type="number" min={0} max={99} className="!w-20" defaultValue={s.position} onBlur={(e) => { const v = Number(e.target.value); if (v !== s.position) void save(s.key, Boolean(s.is_enabled), v); }} /></label>
          </li>
        ))}</ul>
      )}
    </Section>
  );
}

// ----------------------------------------------------------------- FAQs & notices

interface Faq { id: string; question: string; answer: string; position: number; is_published: number }

function Faqs() {
  const list = useLoad<{ items: Faq[] }>("/console/faqs", []);
  const blank = { id: "", question: "", answer: "", position: "0", isPublished: true };
  const [form, setForm] = useState(blank);
  const flash = useFlash(); const errs = useErrs(); const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); errs.clear();
    const body = { question: form.question, answer: form.answer, position: Number(form.position), isPublished: form.isPublished };
    try { if (form.id) await put(`/console/faqs/${form.id}`, body); else await post("/console/faqs", body); flash.ok("FAQ saved."); setForm(blank); list.reload(); }
    catch (x) { errs.catchErr(x); flash.fail(x); } finally { setBusy(false); }
  };
  const remove = async (id: string) => { if (!window.confirm("Delete this FAQ?")) return; try { await del(`/console/faqs/${id}`); list.reload(); } catch (x) { flash.fail(x); } };
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
      <Section title="FAQs">
        <flash.Flash />
        {list.error ? <ErrorBox error={list.error} retry={list.reload} /> : !list.data ? <Loading /> : list.data.items.length === 0 ? <Empty title="No FAQs yet" /> : (
          <ul className="grid gap-2">{list.data.items.map((f) => (
            <li key={f.id} className="grid gap-1 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
              <p className="font-medium">{f.question} {!f.is_published && <Badge>hidden</Badge>}</p><p className="text-sm text-slate-600 dark:text-slate-300">{f.answer}</p>
              <div className="flex gap-3 text-sm"><button className="text-brand-600" onClick={() => setForm({ id: f.id, question: f.question, answer: f.answer, position: String(f.position), isPublished: Boolean(f.is_published) })}>Edit</button><button className="text-red-700" onClick={() => remove(f.id)}>Delete</button></div>
            </li>
          ))}</ul>
        )}
      </Section>
      <Card><form onSubmit={submit} className="grid gap-3" noValidate>
        <h2 className="font-bold">{form.id ? "Edit FAQ" : "New FAQ"}</h2>
        <Field label="Question" error={errs.errors.question}><Input value={form.question} onChange={(e) => setForm({ ...form, question: e.target.value })} required minLength={5} maxLength={200} /></Field>
        <Field label="Answer" error={errs.errors.answer}><Textarea value={form.answer} onChange={(e) => setForm({ ...form, answer: e.target.value })} required minLength={5} maxLength={2000} /></Field>
        <Field label="Position"><Input type="number" min={0} max={999} value={form.position} onChange={(e) => setForm({ ...form, position: e.target.value })} /></Field>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={form.isPublished} onChange={(e) => setForm({ ...form, isPublished: e.target.checked })} /> Published</label>
        <div className="flex gap-2"><Button type="submit" busy={busy}>{form.id ? "Save FAQ" : "Add FAQ"}</Button>{form.id && <Button variant="outline" onClick={() => setForm(blank)}>Cancel</Button>}</div>
      </form></Card>
    </div>
  );
}

interface NoticeRow { id: string; message: string; link_url: string; tone: string; starts_at: number | null; ends_at: number | null; is_active: number }

function Notices() {
  const list = useLoad<{ items: NoticeRow[] }>("/console/notices", []);
  const [form, setForm] = useState({ message: "", linkUrl: "", tone: "info", startsAt: "", endsAt: "", isActive: true });
  const flash = useFlash(); const errs = useErrs(); const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); errs.clear();
    try {
      await post("/console/notices", { message: form.message, linkUrl: form.linkUrl, tone: form.tone, startsAt: fromInputDate(form.startsAt), endsAt: fromInputDate(form.endsAt), isActive: form.isActive });
      flash.ok("Notice published to the storefront."); setForm({ message: "", linkUrl: "", tone: "info", startsAt: "", endsAt: "", isActive: true }); list.reload();
    } catch (x) { errs.catchErr(x); flash.fail(x); } finally { setBusy(false); }
  };
  const remove = async (id: string) => { try { await del(`/console/notices/${id}`); list.reload(); } catch (x) { flash.fail(x); } };
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
      <Section title="Site notices">
        <flash.Flash />
        {list.error ? <ErrorBox error={list.error} retry={list.reload} /> : !list.data ? <Loading /> : list.data.items.length === 0 ? <Empty title="No notices" /> : (
          <ul className="grid gap-2">{list.data.items.map((n) => (
            <li key={n.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3 dark:border-slate-700"><span className="text-sm">{n.message} <Badge tone={n.tone === "warning" ? "amber" : n.tone === "success" ? "green" : "blue"}>{n.tone}</Badge> {n.is_active ? null : <Badge>off</Badge>}</span><button className="min-h-9 text-red-700" onClick={() => remove(n.id)}>Delete</button></li>
          ))}</ul>
        )}
      </Section>
      <Card><form onSubmit={submit} className="grid gap-3" noValidate>
        <h2 className="font-bold">New notice</h2>
        <Field label="Message" error={errs.errors.message}><Input value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} required minLength={3} maxLength={200} /></Field>
        <Field label="Link (optional)" error={errs.errors.linkUrl}><Input value={form.linkUrl} onChange={(e) => setForm({ ...form, linkUrl: e.target.value })} placeholder="/shop or https://" /></Field>
        <Field label="Tone"><Select value={form.tone} onChange={(e) => setForm({ ...form, tone: e.target.value })}><option value="info">Info</option><option value="success">Success</option><option value="warning">Warning</option></Select></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="Shows from"><Input type="datetime-local" value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} /></Field><Field label="Until"><Input type="datetime-local" value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} /></Field></div>
        <Button type="submit" busy={busy}>Publish notice</Button>
      </form></Card>
    </div>
  );
}

// ----------------------------------------------------------------- pages

interface Page { slug: string; title: string; body: string; seo_description: string | null; is_published: number }

function Pages() {
  const list = useLoad<{ items: Page[] }>("/console/pages", []);
  const [editing, setEditing] = useState<Page | null>(null);
  const flash = useFlash(); const errs = useErrs(); const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault(); if (!editing) return; setBusy(true); errs.clear();
    try {
      await put(`/console/pages/${editing.slug}`, { title: editing.title, body: editing.body, seoDescription: editing.seo_description || null, isPublished: Boolean(editing.is_published) });
      flash.ok("Page saved."); setEditing(null); list.reload();
    } catch (x) { errs.catchErr(x); flash.fail(x); } finally { setBusy(false); }
  };
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_1.4fr]">
      <Section title="Pages">
        <flash.Flash />
        {list.error ? <ErrorBox error={list.error} retry={list.reload} /> : !list.data ? <Loading /> : (
          <ul className="grid gap-2">{list.data.items.map((p) => (
            <li key={p.slug}><button className="flex min-h-11 w-full items-center justify-between rounded-lg border border-slate-200 px-3 text-left text-sm hover:border-brand-600 dark:border-slate-700" onClick={() => setEditing(p)}><span><b>{p.title}</b><span className="block text-xs text-slate-500">/{p.slug}</span></span>{p.is_published ? <Badge tone="green">live</Badge> : <Badge>draft</Badge>}</button></li>
          ))}</ul>
        )}
      </Section>
      {editing ? (
        <Card><form onSubmit={save} className="grid gap-3" noValidate>
          <h2 className="font-bold">Edit /{editing.slug}</h2>
          <Field label="Title" error={errs.errors.title}><Input value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} required minLength={2} maxLength={120} /></Field>
          <Field label="Body" error={errs.errors.body}><Textarea className="min-h-64" value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} required maxLength={20000} /></Field>
          <Field label="Search description" hint="Up to 160 characters" error={errs.errors.seoDescription}><Input value={editing.seo_description ?? ""} onChange={(e) => setEditing({ ...editing, seo_description: e.target.value })} maxLength={160} /></Field>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={Boolean(editing.is_published)} onChange={(e) => setEditing({ ...editing, is_published: e.target.checked ? 1 : 0 })} /> Published</label>
          <div className="flex gap-2"><Button type="submit" busy={busy}>Save page</Button><Button variant="outline" onClick={() => setEditing(null)}>Close</Button><Link className="self-center text-sm text-brand-600" to={`/${editing.slug}`} target="_blank">View page</Link></div>
        </form></Card>
      ) : <Card><p className="text-sm text-slate-500">Choose a page to edit it. Unpublished pages are hidden from shoppers.</p></Card>}
    </div>
  );
}

// ----------------------------------------------------------------- reviews & support

export function ServicePage() {
  const { "*": tab = "reviews" } = useParams();
  const current = tab.split("/")[0] || "reviews";
  return (
    <div className="grid gap-5">
      <PageTitle title="Reviews & support" />
      <nav aria-label="Service sections" className="flex gap-1">
        {[{ to: "reviews", label: "Reviews" }, { to: "support", label: "Support tickets" }].map((t) => (
          <NavLink key={t.to} to={`/console/service/${t.to}`} className={`min-h-10 rounded-lg px-3 py-2 text-sm font-medium ${current === t.to ? "bg-brand-600 text-white" : "bg-white dark:bg-slate-900"}`}>{t.label}</NavLink>
        ))}
      </nav>
      {current === "support" ? <Support /> : <Reviews />}
    </div>
  );
}

interface ReviewRow { id: string; rating: number; title: string; body: string; status: string; customer: string; product_name: string; order_no: string; created_at: number; photos: string[] }

function Reviews() {
  const [status, setStatus] = useState("pending");
  const list = useLoad<{ items: ReviewRow[] }>(`/console/reviews?status=${status}`, [status]);
  const flash = useFlash();
  const moderate = async (id: string, next: "approved" | "rejected") => {
    const note = next === "rejected" ? window.prompt("Reason for rejecting (shown to staff only)") ?? "" : "";
    if (next === "rejected" && !note.trim()) return;
    try { await patch(`/console/reviews/${id}`, { status: next, moderationNote: note }); flash.ok(next === "approved" ? "Review approved and now public." : "Review rejected."); list.reload(); } catch (x) { flash.fail(x); }
  };
  return (
    <Section title="Review moderation" action={<Select aria-label="Review status" className="!w-auto" value={status} onChange={(e) => setStatus(e.target.value)}><option value="pending">Waiting</option><option value="approved">Approved</option><option value="rejected">Rejected</option></Select>}>
      <flash.Flash />
      {list.error ? <ErrorBox error={list.error} retry={list.reload} /> : !list.data ? <Loading /> : list.data.items.length === 0 ? <Empty title="No reviews here" /> : (
        <ul className="grid gap-3">{list.data.items.map((r) => (
          <li key={r.id} className="grid gap-2 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
            <p className="text-sm"><b>{r.rating}★ {r.title}</b> · {r.product_name} · {r.customer} · order {r.order_no} · {dateTime(r.created_at)}</p>
            <p className="text-sm text-slate-600 dark:text-slate-300">{r.body}</p>
            {r.photos.length > 0 && <div className="flex gap-2">{r.photos.map((u) => <img key={u} src={u} alt="Review photo" className="size-16 rounded object-cover" />)}</div>}
            {status === "pending" && <div className="flex gap-2"><Button onClick={() => moderate(r.id, "approved")}>Approve</Button><Button variant="danger" onClick={() => moderate(r.id, "rejected")}>Reject</Button></div>}
          </li>
        ))}</ul>
      )}
    </Section>
  );
}

interface Ticket { id: string; number: string; name: string; email: string; subject: string; status: string; created_at: number; updated_at: number }

function Support() {
  const [status, setStatus] = useState("");
  const list = useLoad<{ items: Ticket[] }>(`/console/support${status ? `?status=${status}` : ""}`, [status]);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_1.2fr]">
      <Section title="Tickets" action={<Select aria-label="Ticket status" className="!w-auto" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All open and closed</option><option value="open">Open</option><option value="awaiting_customer">Awaiting customer</option><option value="closed">Closed</option></Select>}>
        {list.error ? <ErrorBox error={list.error} retry={list.reload} /> : !list.data ? <Loading /> : list.data.items.length === 0 ? <Empty title="No tickets" /> : (
          <ul className="grid gap-2">{list.data.items.map((t) => (
            <li key={t.id}><button onClick={() => setOpen(t.id)} className={`flex min-h-11 w-full flex-col rounded-lg border p-3 text-left text-sm ${open === t.id ? "border-brand-600" : "border-slate-200 dark:border-slate-700"}`}><span className="font-medium">{t.number} · {t.subject}</span><span className="text-xs text-slate-500">{t.name} · {t.status.replace(/_/g, " ")} · {dateTime(t.updated_at)}</span></button></li>
          ))}</ul>
        )}
      </Section>
      {open ? <TicketThread id={open} /> : <Card><p className="text-sm text-slate-500">Choose a ticket to read and reply.</p></Card>}
    </div>
  );
}

function TicketThread({ id }: { id: string }) {
  const { data, error, loading, reload } = useLoad<{ ticket: any; messages: { author: string; body: string; created_at: number }[] }>(`/console/support/${id}`, [id]);
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState("open");
  const [busy, setBusy] = useState(false);
  const flash = useFlash();
  const send = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await post(`/console/support/${id}/reply`, { message, status }); setMessage(""); flash.ok("Reply sent. The customer is notified."); reload(); } catch (x) { flash.fail(x); } finally { setBusy(false); }
  };
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading || !data) return <Loading rows={3} />;
  return (
    <Card className="grid gap-3">
      <flash.Flash />
      <h2 className="font-bold">{data.ticket.number} · {data.ticket.subject}</h2>
      <p className="text-xs text-slate-500">{data.ticket.name} · {data.ticket.email}</p>
      <ul className="grid max-h-96 gap-2 overflow-y-auto">{data.messages.map((m, i) => (
        <li key={i} className={`rounded-lg p-3 text-sm ${m.author === "staff" ? "bg-brand-600/10" : "bg-slate-100 dark:bg-slate-800"}`}><p className="text-xs text-slate-500">{m.author === "staff" ? "Staff" : "Customer"} · {dateTime(m.created_at)}</p><p className="whitespace-pre-wrap">{m.body}</p></li>
      ))}</ul>
      <form onSubmit={send} className="grid gap-2">
        <Field label="Reply"><Textarea value={message} onChange={(e) => setMessage(e.target.value)} required minLength={2} maxLength={2000} /></Field>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Status after reply"><Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="open">Open</option><option value="awaiting_customer">Awaiting customer</option><option value="closed">Closed</option></Select></Field>
          <Button type="submit" busy={busy} disabled={message.trim().length < 2}>Send reply</Button>
        </div>
      </form>
    </Card>
  );
}

