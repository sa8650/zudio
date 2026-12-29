import { Plus, Trash2, Upload } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Loading, Notice, PageTitle, Select, Textarea, LinkButton, Pager } from "../../components/ui";
import { ApiError, fieldErrors, get, post, put, upload } from "../../lib/api";
import { money } from "../../lib/format";
import { TableWrap, td, th, useListQuery } from "./shared";

interface ProductRow { id: string; name: string; slug: string; condition: string; used_grade: string; status: string; imageUrl: string | null; category_name: string; brand_name: string | null; min_price: number | null; stock: number; variant_count: number; updated_at: number }

export function ProductsPage() {
  const list = useListQuery("/console/products", { q: "", status: "" });
  const data = list.data as { items: ProductRow[]; total: number; page: number; pages: number } | null;
  const [q, setQ] = useState("");
  return (
    <div className="grid gap-4">
      <PageTitle title="Products"><LinkButton to="/console/products/new"><Plus className="size-4" /> New product</LinkButton></PageTitle>
      <div className="flex flex-wrap gap-2">
        <Input aria-label="Search products" placeholder="Search name, model or SKU" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-sm" />
        <Button variant="outline" onClick={() => list.setQ({ ...list.q, q })}>Search</Button>
        <Select aria-label="Status filter" className="!w-auto" value={list.q.status} onChange={(e) => list.setQ({ ...list.q, status: e.target.value })}>
          <option value="">All statuses</option><option value="draft">Draft</option><option value="published">Published</option><option value="hidden">Hidden</option>
        </Select>
      </div>
      {list.error ? <ErrorBox error={list.error} retry={list.reload} /> : list.loading || !data ? <Loading /> : data.items.length === 0 ? <Empty title="No products yet" action={<LinkButton to="/console/products/new">Add the first product</LinkButton>} /> : (
        <>
          <TableWrap>
            <thead><tr><th className={th}>Product</th><th className={th}>Condition</th><th className={th}>Status</th><th className={th}>From</th><th className={th}>Stock</th></tr></thead>
            <tbody>
              {data.items.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className={td}><Link className="font-medium text-brand-600" to={`/console/products/${p.id}`}>{p.name}</Link><div className="text-xs text-slate-500">{p.category_name}{p.brand_name ? ` · ${p.brand_name}` : ""}</div></td>
                  <td className={td}>{p.condition === "used" ? `Used${p.used_grade ? ` · ${p.used_grade.replace("_", " ")}` : ""}` : "New"}</td>
                  <td className={td}><Badge tone={p.status === "published" ? "green" : p.status === "draft" ? "amber" : "slate"}>{p.status}</Badge></td>
                  <td className={td}>{p.min_price === null ? "—" : money(p.min_price)}</td>
                  <td className={td}>{p.stock}</td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
          <Pager page={data.page} pages={data.pages} onChange={list.setPage} />
        </>
      )}
    </div>
  );
}

interface Variant { id: string | null; sku: string; label: string; color: string; storage: string; ram: string; priceBdt: string; compareBdt: string; saleBdt: string; stockQty: string; lowStockThreshold: string; isActive: boolean; stockNow?: number }
interface Img { assetId: string; url: string; alt: string }
const blankVariant = (): Variant => ({ id: null, sku: "", label: "", color: "", storage: "", ram: "", priceBdt: "", compareBdt: "", saleBdt: "", stockQty: "0", lowStockThreshold: "2", isActive: true });
export const toMinor = (v: string) => (v.trim() === "" ? null : Math.round(Number(v) * 100));
export const toBdt = (m: number | null | undefined) => (m === null || m === undefined ? "" : String(m / 100));

export function ProductEditor() {
  const { id = "new" } = useParams();
  const isNew = id === "new";
  const nav = useNavigate();
  const [detail, setDetail] = useState<any>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [form, setForm] = useState({ name: "", model: "", categoryId: "", brandId: "", condition: "new", usedGrade: "", batteryHealth: "", conditionNotes: "", physicalCondition: "", defects: "", repairHistory: "", hasOriginalBox: false, includedAccessories: "", compatibility: "", summary: "", description: "", warrantyMonths: "12", status: "draft", badge: "", isFeatured: false, isNewArrival: false, isBestSeller: false, seoTitle: "", seoDescription: "" });
  const [images, setImages] = useState<Img[]>([]);
  const [variants, setVariants] = useState<Variant[]>([blankVariant()]);
  const [specs, setSpecs] = useState<Record<string, string>>({});
  const [categories, setCategories] = useState<any[]>([]);
  const [brands, setBrands] = useState<any[]>([]);
  const [defs, setDefs] = useState<any[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState<unknown>(null);
  const [ok, setOk] = useState("");
  const [busy, setBusy] = useState(false);
  const [params] = useSearchParams();
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const [cats, brs] = await Promise.all([get<any>("/console/categories"), get<any>("/console/brands")]);
        setCategories(cats.categories);
        setDefs(cats.specDefinitions);
        setBrands(brs.items);
        if (!isNew) {
          const d = await get<any>(`/console/products/${id}`);
          setDetail(d);
          const p = d.product;
          setForm({
            name: p.name, model: p.model ?? "", categoryId: p.category_id, brandId: p.brand_id ?? "", condition: p.condition, usedGrade: p.used_grade ?? "",
            batteryHealth: p.battery_health?.toString() ?? "", conditionNotes: p.condition_notes ?? "", physicalCondition: p.physical_condition ?? "", defects: p.defects ?? "", repairHistory: p.repair_history ?? "",
            hasOriginalBox: Boolean(p.has_original_box), includedAccessories: p.included_accessories ?? "", compatibility: p.compatibility ?? "", summary: p.summary ?? "", description: p.description ?? "",
            warrantyMonths: String(p.warranty_months ?? 0), status: p.status, badge: p.badge ?? "", isFeatured: Boolean(p.is_featured), isNewArrival: Boolean(p.is_new_arrival), isBestSeller: Boolean(p.is_best_seller),
            seoTitle: p.seo_title ?? "", seoDescription: p.seo_description ?? "",
          });
          setImages(d.images.map((i: any) => ({ assetId: i.assetId, url: i.url, alt: i.alt ?? "" })));
          setVariants(d.variants.map((v: any) => ({ id: v.id, sku: v.sku, label: v.label ?? "", color: v.color ?? "", storage: v.storage ?? "", ram: v.ram ?? "", priceBdt: toBdt(v.price_minor), compareBdt: toBdt(v.compare_at_minor), saleBdt: toBdt(v.sale_price_minor), stockQty: String(v.stock_qty), lowStockThreshold: String(v.low_stock_threshold), isActive: Boolean(v.is_active), stockNow: v.stock_qty })));
          setSpecs(d.specs);
        } else {
          const c = params.get("category");
          if (c) setForm((f) => ({ ...f, categoryId: c }));
        }
      } catch (e) {
        setLoadError(e);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const category = categories.find((c) => c.id === form.categoryId);
  const categorySpecs: { key: string; label: string; unit: string; is_required: number; value_type: string; choices: string }[] = (category?.specs ?? []).map((s: any) => {
    const d = defs.find((x: any) => x.key === s.spec_key);
    return { key: s.spec_key, label: d?.label ?? s.spec_key, unit: d?.unit ?? "", is_required: s.is_required, value_type: d?.value_type ?? "text", choices: d?.choices ?? "" };
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string; checked?: boolean; type?: string } }) => setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? Boolean(e.target.checked) : e.target.value }));

  const payload = () => ({
    ...form,
    brandId: form.brandId || null,
    batteryHealth: form.batteryHealth === "" ? null : Number(form.batteryHealth),
    warrantyMonths: Number(form.warrantyMonths) || 0,
    images: images.map((i) => ({ id: i.assetId, alt: i.alt })),
    specs: Object.fromEntries(Object.entries(specs).filter(([, v]) => v.trim() !== "")),
    variants: variants.map((v) => ({
      id: v.id, sku: v.sku, label: v.label, color: v.color, storage: v.storage, ram: v.ram,
      priceMinor: toMinor(v.priceBdt) ?? 0, compareAtMinor: toMinor(v.compareBdt), salePriceMinor: toMinor(v.saleBdt),
      stockQty: v.id ? undefined : Number(v.stockQty) || 0, lowStockThreshold: Number(v.lowStockThreshold) || 0, isActive: v.isActive,
    })),
  });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErrors({}); setErr(null); setOk("");
    try {
      const body = payload();
      if (isNew) {
        const r = await post<{ id: string }>("/console/products", body);
        nav(`/console/products/${r.id}?saved=1`, { replace: true });
      } else {
        await put(`/console/products/${id}`, body);
        setOk("Saved. Published products appear on the storefront straight away.");
        const d = await get<any>(`/console/products/${id}`);
        setDetail(d);
        setVariants(d.variants.map((v: any) => ({ id: v.id, sku: v.sku, label: v.label ?? "", color: v.color ?? "", storage: v.storage ?? "", ram: v.ram ?? "", priceBdt: toBdt(v.price_minor), compareBdt: toBdt(v.compare_at_minor), saleBdt: toBdt(v.sale_price_minor), stockQty: String(v.stock_qty), lowStockThreshold: String(v.low_stock_threshold), isActive: Boolean(v.is_active), stockNow: v.stock_qty })));
      }
    } catch (x) {
      if (x instanceof ApiError) setErrors(fieldErrors(x));
      setErr(x);
    } finally { setBusy(false); }
  };

  const addImage = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const a = await upload("product", file);
      setImages((list) => [...list, { assetId: a.id, url: a.url, alt: form.name }]);
    } catch (x) { setErr(x); } finally { setUploading(false); }
  };
  const removeVariant = async (i: number) => {
    const v = variants[i];
    if (v?.id && detail?.variants?.length > 1) {
      // Existing variants are deactivated, not deleted, so order history stays intact.
      setVariants((list) => list.map((x, k) => (k === i ? { ...x, isActive: false } : x)));
      return;
    }
    setVariants((list) => list.filter((_, k) => k !== i));
  };

  if (loadError) return <ErrorBox error={loadError} />;
  if (!isNew && !detail) return <Loading rows={5} />;
  const pub = detail?.product?.status === "published";
  return (
    <form onSubmit={save} className="grid gap-5" noValidate>
      <PageTitle title={isNew ? "New product" : form.name || "Product"}>
        <div className="flex gap-2"><Link to="/console/products" className="self-center text-sm text-brand-600">All products</Link><Button type="submit" busy={busy}>{isNew ? "Create product" : "Save product"}</Button></div>
      </PageTitle>
      {params.get("saved") && <Notice>Product created.</Notice>}
      {ok && <Notice>{ok}</Notice>}
      {err ? <ErrorBox error={err} /> : null}
      {!isNew && pub && <Notice tone="amber">This product is live. Changes show on the storefront after you save.</Notice>}

      <Card className="grid gap-4 sm:grid-cols-2">
        <h2 className="font-bold sm:col-span-2">Product</h2>
        <Field label="Name" error={errors.name}><Input value={form.name} onChange={set("name")} required minLength={3} /></Field>
        <Field label="Model" error={errors.model}><Input value={form.model} onChange={set("model")} /></Field>
        <Field label="Category" error={errors.categoryId}>
          <Select value={form.categoryId} onChange={set("categoryId")} required>
            <option value="">Choose a category</option>
            {categories.filter((c) => !c.parent_id).map((c) => <optgroup key={c.id} label={c.name}><option value={c.id}>{c.name}</option>{categories.filter((s) => s.parent_id === c.id).map((s) => <option key={s.id} value={s.id}>— {s.name}</option>)}</optgroup>)}
          </Select>
        </Field>
        <Field label="Brand" error={errors.brandId}><Select value={form.brandId} onChange={set("brandId")}><option value="">No brand</option>{brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Field>
        <Field label="Condition" error={errors.condition}><Select value={form.condition} onChange={set("condition")}><option value="new">New</option><option value="used">Used</option></Select></Field>
        <Field label="Used grade" error={errors.usedGrade} hint="Required for used items, and must be empty for new ones"><Select value={form.usedGrade} onChange={set("usedGrade")}><option value="">—</option><option value="like_new">Like new</option><option value="good">Good</option><option value="fair">Fair</option></Select></Field>
        {form.condition === "used" && <>
          <Field label="Battery health (%)" error={errors.batteryHealth}><Input type="number" min={0} max={100} value={form.batteryHealth} onChange={set("batteryHealth")} /></Field>
          <Field label="Condition notes" error={errors.conditionNotes}><Textarea value={form.conditionNotes} onChange={set("conditionNotes")} maxLength={1000} /></Field>
          <Field label="Physical condition" error={errors.physicalCondition}><Input value={form.physicalCondition} onChange={set("physicalCondition")} maxLength={300} /></Field>
          <Field label="Defects" error={errors.defects}><Input value={form.defects} onChange={set("defects")} maxLength={500} /></Field>
          <Field label="Repair history" error={errors.repairHistory}><Input value={form.repairHistory} onChange={set("repairHistory")} maxLength={500} /></Field>
        </>}
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={form.hasOriginalBox} onChange={set("hasOriginalBox")} /> Original box included</label>
        <Field label="Included accessories" error={errors.includedAccessories}><Input value={form.includedAccessories} onChange={set("includedAccessories")} maxLength={500} /></Field>
        <Field label="Compatibility" error={errors.compatibility}><Input value={form.compatibility} onChange={set("compatibility")} maxLength={500} /></Field>
        <Field label="Warranty (months)" error={errors.warrantyMonths}><Input type="number" min={0} max={120} value={form.warrantyMonths} onChange={set("warrantyMonths")} /></Field>
        <Field label="Short summary" error={errors.summary} hint="Shown on cards and in search results"><Input value={form.summary} onChange={set("summary")} maxLength={300} /></Field>
        <div className="sm:col-span-2"><Field label="Description" error={errors.description}><Textarea value={form.description} onChange={set("description")} maxLength={8000} className="min-h-40" /></Field></div>
      </Card>

      <Card className="grid gap-4 sm:grid-cols-2">
        <h2 className="font-bold sm:col-span-2">Publishing and merchandising</h2>
        <Field label="Status" error={errors.status} hint="Only published products reach the storefront. Publishing needs a photo, an active variant and an active category.">
          <Select value={form.status} onChange={set("status")}><option value="draft">Draft</option><option value="published">Published</option><option value="hidden">Hidden</option></Select>
        </Field>
        <Field label="Badge" error={errors.badge}><Select value={form.badge} onChange={set("badge")}><option value="">None</option><option value="new">New</option><option value="sale">Sale</option><option value="hot">Hot</option><option value="limited">Limited</option></Select></Field>
        <div className="flex flex-wrap gap-4 sm:col-span-2">
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={form.isFeatured} onChange={set("isFeatured")} /> Featured</label>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={form.isNewArrival} onChange={set("isNewArrival")} /> New arrival</label>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={form.isBestSeller} onChange={set("isBestSeller")} /> Best seller</label>
        </div>
        <Field label="SEO title" hint="Up to 70 characters" error={errors.seoTitle}><Input value={form.seoTitle} onChange={set("seoTitle")} maxLength={70} /></Field>
        <Field label="SEO description" hint="Up to 160 characters" error={errors.seoDescription}><Input value={form.seoDescription} onChange={set("seoDescription")} maxLength={160} /></Field>
      </Card>

      <Card className="grid gap-4">
        <h2 className="font-bold">Photos</h2>
        <p className="text-sm text-slate-500">The first photo is the main image. JPG, PNG or WebP, at least 16 px, up to 5 MB.</p>
        <ul className="flex flex-wrap gap-3">
          {images.map((img, i) => (
            <li key={img.assetId} className="grid w-32 gap-1 rounded-lg border border-slate-200 p-2 dark:border-slate-700">
              <img src={img.url} alt={img.alt || "Product photo"} className="aspect-square w-full rounded object-contain bg-slate-100 dark:bg-slate-800" />
              <Input aria-label={`Alt text for photo ${i + 1}`} value={img.alt} onChange={(e) => setImages((l) => l.map((x, k) => (k === i ? { ...x, alt: e.target.value } : x)))} maxLength={160} />
              <div className="flex justify-between text-xs"><button type="button" className="text-brand-600" disabled={i === 0} onClick={() => setImages((l) => [l[i]!, ...l.filter((_, k) => k !== i)])}>Make main</button><button type="button" className="text-red-700" onClick={() => setImages((l) => l.filter((_, k) => k !== i))}>Remove</button></div>
            </li>
          ))}
        </ul>
        <label className="inline-flex min-h-11 w-fit cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-400 px-4 text-sm font-medium">
          <Upload className="size-4" /> {uploading ? "Uploading…" : "Add photo"}
          <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={uploading} onChange={(e) => void addImage(e.target.files?.[0])} />
        </label>
      </Card>

      {categorySpecs.length > 0 && (
        <Card className="grid gap-4 sm:grid-cols-2">
          <h2 className="font-bold sm:col-span-2">Specifications</h2>
          {categorySpecs.map((s) => (
            <Field key={s.key} label={`${s.label}${s.unit ? ` (${s.unit})` : ""}`} error={errors[`specs.${s.key}`]}>
              {s.choices ? <Select value={specs[s.key] ?? ""} onChange={(e) => setSpecs({ ...specs, [s.key]: e.target.value })}><option value="">—</option>{s.choices.split(",").map((c) => c.trim()).filter(Boolean).map((c) => <option key={c}>{c}</option>)}</Select>
                : <Input value={specs[s.key] ?? ""} onChange={(e) => setSpecs({ ...specs, [s.key]: e.target.value })} maxLength={200} inputMode={s.value_type === "number" ? "decimal" : undefined} />}
            </Field>
          ))}
        </Card>
      )}

      <Card className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold">Variants and prices</h2>
          <Button type="button" variant="outline" onClick={() => setVariants((l) => [...l, blankVariant()])}><Plus className="size-4" /> Add variant</Button>
        </div>
        <p className="text-sm text-slate-500">Prices are in BDT. Stock for an existing variant changes only from Inventory, so every change is logged.</p>
        {errors.variants && <p role="alert" className="text-sm text-red-600">{errors.variants}</p>}
        <div className="grid gap-4">
          {variants.map((v, i) => (
            <div key={i} className={`grid gap-3 rounded-lg border p-3 sm:grid-cols-3 lg:grid-cols-4 ${v.isActive ? "border-slate-200 dark:border-slate-700" : "border-dashed border-slate-300 opacity-70"}`}>
              <Field label="SKU" error={errors[`variants.${i}.sku`]}><Input value={v.sku} onChange={(e) => setVariants((l) => l.map((x, k) => (k === i ? { ...x, sku: e.target.value } : x)))} required /></Field>
              <Field label="Label" hint="e.g. Black 256GB"><Input value={v.label} onChange={(e) => setVariants((l) => l.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)))} maxLength={80} /></Field>
              <Field label="Price (৳)" error={errors[`variants.${i}.priceMinor`]}><Input type="number" min={1} inputMode="numeric" value={v.priceBdt} onChange={(e) => setVariants((l) => l.map((x, k) => (k === i ? { ...x, priceBdt: e.target.value } : x)))} required /></Field>
              <Field label="Compare-at (৳)"><Input type="number" min={0} value={v.compareBdt} onChange={(e) => setVariants((l) => l.map((x, k) => (k === i ? { ...x, compareBdt: e.target.value } : x)))} /></Field>
              <Field label="Sale price (৳)" error={errors[`variants.${i}.salePriceMinor`]}><Input type="number" min={0} value={v.saleBdt} onChange={(e) => setVariants((l) => l.map((x, k) => (k === i ? { ...x, saleBdt: e.target.value } : x)))} /></Field>
              {v.id ? <Field label="Stock now" hint="Change from Inventory"><Input value={String(v.stockNow ?? 0)} disabled readOnly /></Field>
                : <Field label="Opening stock" error={errors[`variants.${i}.stockQty`]}><Input type="number" min={0} value={v.stockQty} onChange={(e) => setVariants((l) => l.map((x, k) => (k === i ? { ...x, stockQty: e.target.value } : x)))} /></Field>}
              <Field label="Low stock at"><Input type="number" min={0} value={v.lowStockThreshold} onChange={(e) => setVariants((l) => l.map((x, k) => (k === i ? { ...x, lowStockThreshold: e.target.value } : x)))} /></Field>
              <Field label="Color"><Input value={v.color} onChange={(e) => setVariants((l) => l.map((x, k) => (k === i ? { ...x, color: e.target.value } : x)))} maxLength={40} /></Field>
              <Field label="Storage"><Input value={v.storage} onChange={(e) => setVariants((l) => l.map((x, k) => (k === i ? { ...x, storage: e.target.value } : x)))} maxLength={20} /></Field>
              <Field label="RAM"><Input value={v.ram} onChange={(e) => setVariants((l) => l.map((x, k) => (k === i ? { ...x, ram: e.target.value } : x)))} maxLength={20} /></Field>
              <div className="flex items-end justify-between gap-2 sm:col-span-3 lg:col-span-1">
                <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={v.isActive} onChange={(e) => setVariants((l) => l.map((x, k) => (k === i ? { ...x, isActive: e.target.checked } : x)))} /> Active</label>
                <button type="button" className="flex min-h-11 items-center gap-1 text-sm text-red-700" onClick={() => removeVariant(i)}><Trash2 className="size-4" /> {v.id ? "Deactivate" : "Remove"}</button>
              </div>
            </div>
          ))}
        </div>
      </Card>
      <div className="flex justify-end"><Button type="submit" busy={busy}>{isNew ? "Create product" : "Save product"}</Button></div>
    </form>
  );
}

interface InvRow { variant_id: string; sku: string; label: string; product_name: string; stock_qty: number; low_stock_threshold: number; is_active: number; price_minor: number }

export function InventoryPage() {
  const [sp, setSp] = useSearchParams();
  const filter = sp.get("filter") ?? "";
  const list = useListQuery("/console/inventory", { filter, q: "" });
  const data = list.data as { items: InvRow[]; total: number; page: number; pages: number } | null;
  const [adjusting, setAdjusting] = useState<InvRow | null>(null);
  const [msg, setMsg] = useState("");
  const [search, setSearch] = useState("");
  const low = data?.items.filter((r) => r.stock_qty <= r.low_stock_threshold).length ?? 0;
  return (
    <div className="grid gap-4">
      <PageTitle title="Inventory" />
      {msg && <Notice>{msg}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Input aria-label="Search stock" placeholder="Product, SKU or label" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-sm" />
        <Button variant="outline" onClick={() => list.setQ({ ...list.q, q: search })}>Search</Button>
        <Select aria-label="Stock filter" className="!w-auto" value={filter} onChange={(e) => { setSp(e.target.value ? { filter: e.target.value } : {}); list.setQ({ ...list.q, filter: e.target.value }); }}>
          <option value="">All variants</option><option value="low">Low or out of stock</option><option value="out">Out of stock</option>
        </Select>
        {data && <span className="self-center text-sm text-slate-500">{low} at or below their threshold on this page</span>}
      </div>
      {list.error ? <ErrorBox error={list.error} retry={list.reload} /> : list.loading || !data ? <Loading /> : data.items.length === 0 ? <Empty title="No stock to show" /> : (
        <>
          <TableWrap>
            <thead><tr><th className={th}>Variant</th><th className={th}>SKU</th><th className={th}>Price</th><th className={th}>Stock</th><th className={th}>Low at</th><th className={th} /></tr></thead>
            <tbody>{data.items.map((r) => (
              <tr key={r.variant_id}>
                <td className={td}>{r.product_name}<div className="text-xs text-slate-500">{r.label}</div></td>
                <td className={td}><code className="text-xs">{r.sku}</code></td>
                <td className={td}>{money(r.price_minor)}</td>
                <td className={`${td} font-semibold ${r.stock_qty === 0 ? "text-red-700" : r.stock_qty <= r.low_stock_threshold ? "text-amber-700" : ""}`}>{r.stock_qty}</td>
                <td className={td}>{r.low_stock_threshold}</td>
                <td className={td}><Button variant="outline" className="min-h-9 px-3" onClick={() => setAdjusting(r)}>Adjust</Button></td>
              </tr>
            ))}</tbody>
          </TableWrap>
          <Pager page={data.page} pages={data.pages} onChange={list.setPage} />
        </>
      )}
      {adjusting && <AdjustStock row={adjusting} onClose={() => setAdjusting(null)} onDone={(text) => { setAdjusting(null); setMsg(text); list.reload(); }} />}
    </div>
  );
}

function AdjustStock({ row, onClose, onDone }: { row: InvRow; onClose: () => void; onDone: (text: string) => void }) {
  const [delta, setDelta] = useState("1");
  const [reason, setReason] = useState<"manual" | "stocktake">("manual");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const r = await post<{ stock: number }>(`/console/inventory/${row.variant_id}/adjust`, { delta: Number(delta), reason, note });
      onDone(`Stock for ${row.sku} is now ${r.stock}.`);
    } catch (x) { setErr(x); } finally { setBusy(false); }
  };
  return (
    <Card className="grid gap-3 border-brand-600">
      <h2 className="font-bold">Adjust {row.product_name} · {row.sku}</h2>
      <p className="text-sm text-slate-500">Current stock: {row.stock_qty}. Use a negative number to remove stock.</p>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-3" noValidate>
        {err ? <div className="sm:col-span-3"><ErrorBox error={err} /></div> : null}
        <Field label="Change by"><Input type="number" value={delta} onChange={(e) => setDelta(e.target.value)} required /></Field>
        <Field label="Reason"><Select value={reason} onChange={(e) => setReason(e.target.value as "manual" | "stocktake")}><option value="manual">Manual correction</option><option value="stocktake">Stock count</option></Select></Field>
        <Field label="Note" hint="Say why, for example damaged in store"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} /></Field>
        <div className="flex gap-2 sm:col-span-3"><Button type="submit" busy={busy}>Save adjustment</Button><Button variant="outline" onClick={onClose}>Cancel</Button></div>
      </form>
    </Card>
  );
}

