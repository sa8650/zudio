import { Heart, Minus, Plus, ShieldCheck, Star, Trash2, Truck } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { Crumbs } from "../components/Shell";
import { Badge, Button, Card, CardItem, Empty, ErrorBox, Field, Grid, Input, LinkButton, Loading, Notice, PageTitle, Pager, ProductCard, Select } from "../components/ui";
import { ApiError, get, post, put, patch, del } from "../lib/api";
import { conditionText, dateOnly, money } from "../lib/format";
import { useSession } from "../lib/session";

/* ------------------------------------------------------------------ shared hook */

export function useLoad<T>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const run = useCallback(() => {
    if (!path) return;
    setLoading(true);
    setError(null);
    get<T>(path)
      .then(setData)
      .catch(setError)
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => { run(); }, [run]);
  return { data, error, loading, reload: run, setData };
}

/* ------------------------------------------------------------------ home */

interface Home {
  banners: { id: string; title: string; subtitle: string; ctaLabel: string; ctaLink: string; imageUrl: string | null }[];
  sections: { featured: CardItem[]; newArrivals: CardItem[]; bestSellers: CardItem[]; onSale: CardItem[] };
  categories: { slug: string; name: string; description: string; count: number; parentSlug?: string | null }[];
  brands: { slug: string; name: string; logoUrl: string | null }[];
  announcement: null;
}

const TRUST: { Icon: typeof ShieldCheck; title: string; text: string }[] = [
  { Icon: ShieldCheck, title: "Tested and graded", text: "Used items list their grade, battery health and defects." },
  { Icon: Truck, title: "Delivery across Bangladesh", text: "Charges are shown for your district before you pay." },
  { Icon: Star, title: "Verified reviews", text: "Only customers who received the item can review it." },
];

export function HomePage() {
  const { config } = useSession();
  const { data, error, loading, reload } = useLoad<Home>("/home");
  useDocumentTitle(config?.site.seo.homeTitle ?? "");
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading || !data) return <Loading rows={6} />;
  const sections: [string, string, CardItem[]][] = [
    ["Featured", "/products?badge=featured", data.sections.featured],
    ["New arrivals", "/products?sort=newest", data.sections.newArrivals],
    ["Best sellers", "/products?sort=best_sellers", data.sections.bestSellers],
    ["On sale", "/products?badge=sale", data.sections.onSale],
  ];
  return (
    <div className="grid gap-10">
      {data.banners.length > 0 && (
        <section className="grid gap-3">
          {data.banners.slice(0, 1).map((b) => (
            <div key={b.id} className="relative overflow-hidden rounded-2xl bg-brand-700 text-white">
              {b.imageUrl && <img src={b.imageUrl} alt="" className="absolute inset-0 size-full object-cover opacity-40" />}
              <div className="relative grid gap-3 p-6 sm:p-10">
                <h1 className="max-w-xl text-3xl font-bold sm:text-4xl">{b.title}</h1>
                {b.subtitle && <p className="max-w-xl text-white/90">{b.subtitle}</p>}
                <div><LinkButton to={b.ctaLink} variant="outline" className="!bg-white !text-brand-700">{b.ctaLabel || "Shop now"}</LinkButton></div>
              </div>
            </div>
          ))}
        </section>
      )}
      {data.banners.length === 0 && (
        <section className="rounded-2xl bg-gradient-to-br from-brand-700 to-brand-600 p-6 text-white sm:p-10">
          <h1 className="max-w-2xl text-3xl font-bold sm:text-4xl">{config?.site.identity.tagline || "Phones, laptops and gadgets"}</h1>
          <p className="mt-3 max-w-xl text-white/90">Every item shows whether it is new or used, with its grade, condition notes and warranty before you buy.</p>
          <div className="mt-5 flex flex-wrap gap-3"><LinkButton to="/products" variant="outline" className="!bg-white !text-brand-700">Browse all products</LinkButton></div>
        </section>
      )}
      <section aria-labelledby="cats" className="grid gap-3">
        <h2 id="cats" className="text-xl font-bold">Shop by category</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          {data.categories.filter((c) => !c.parentSlug).map((c) => (
            <Link key={c.slug} to={`/${c.slug}`} className="rounded-xl border border-slate-200 bg-white p-4 hover:border-brand-600 dark:border-slate-800 dark:bg-slate-900">
              <p className="font-semibold">{c.name}</p>
              <p className="text-xs text-slate-500">{c.count} items</p>
            </Link>
          ))}
        </div>
      </section>
      {sections.map(([title, more, items]) => items.length > 0 && (
        <section key={title} aria-labelledby={title} className="grid gap-3">
          <div className="flex items-end justify-between"><h2 id={title} className="text-xl font-bold">{title}</h2><Link to={more} className="text-sm font-semibold text-brand-600">See all</Link></div>
          <Grid>{items.slice(0, 8).map((p) => <ProductCard key={p.id} p={p} />)}</Grid>
        </section>
      ))}
      {data.brands.length > 0 && (
        <section aria-labelledby="brands" className="grid gap-3">
          <h2 id="brands" className="text-xl font-bold">Brands</h2>
          <div className="flex flex-wrap gap-2">{data.brands.map((b) => <Link key={b.slug} to={`/products?brand=${b.slug}`} className="rounded-full border border-slate-300 px-4 py-2 text-sm font-medium hover:border-brand-600 dark:border-slate-700">{b.name}</Link>)}</div>
        </section>
      )}
      <section className="grid gap-3 sm:grid-cols-3">
        {TRUST.map(({ Icon, title, text }) => (
          <Card key={title}><Icon className="mb-2 size-6 text-brand-600" aria-hidden /><p className="font-semibold">{title}</p><p className="text-sm text-slate-500">{text}</p></Card>
        ))}
      </section>
    </div>
  );
}

export function useDocumentTitle(title: string) {
  useEffect(() => {
    if (title) document.title = title;
  }, [title]);
}

/* ------------------------------------------------------------------ catalog */

const SORTS = [["newest", "Newest"], ["price_asc", "Price: low to high"], ["price_desc", "Price: high to low"], ["popular", "Most viewed"], ["best_sellers", "Best sellers"], ["rating", "Top rated"]] as const;

interface Listing { items: CardItem[]; total: number; page: number; pages: number }
interface Categories { categories: { slug: string; name: string; description: string; count: number; parentSlug?: string | null; children?: { slug: string; name: string; count: number }[] }[] }

export function ProductsPage({ fixedCategory }: { fixedCategory?: string } = {}) {
  const [sp, setSp] = useSearchParams();
  const navigate = useNavigate();
  const { data: cats } = useLoad<Categories>("/catalog/categories");
  const { data: brands } = useLoad<{ brands: { slug: string; name: string }[] }>("/catalog/brands");
  const category = fixedCategory ?? sp.get("category") ?? "";
  const q = new URLSearchParams(sp);
  if (category) q.set("category", category);
  const qs = q.toString();
  const { data, error, loading, reload } = useLoad<Listing>(`/catalog/products?${qs}`, [qs]);
  const [draft, setDraft] = useState(sp.get("q") ?? "");
  useEffect(() => setDraft(sp.get("q") ?? ""), [sp]);
  const current = cats?.categories.find((c) => c.slug === category);
  useDocumentTitle(current ? `${current.name}` : sp.get("q") ? `Results for ${sp.get("q")}` : "Products");

  const update = (patchKv: Record<string, string | null>) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patchKv)) if (v) next.set(k, v); else next.delete(k);
    if (!("page" in patchKv)) next.delete("page");
    setSp(next);
  };
  const submit = (e: FormEvent) => { e.preventDefault(); update({ q: draft.trim() || null }); };

  return (
    <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
      <aside className="grid content-start gap-5">
        <form onSubmit={submit} role="search" className="flex gap-2 lg:hidden">
          <Input aria-label="Search products" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Search" />
          <Button type="submit">Go</Button>
        </form>
        <Card className="grid gap-4">
          <p className="font-semibold">Filter</p>
          <Field label="Category">
            <Select value={category} onChange={(e) => navigate(e.target.value ? `/${e.target.value}` : "/products")}>
              <option value="">All categories</option>
              {cats?.categories.filter((c) => !c.parentSlug).map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label="Condition">
            <Select value={sp.get("condition") ?? ""} onChange={(e) => update({ condition: e.target.value || null })}>
              <option value="">New and used</option><option value="new">New only</option><option value="used">Used only</option>
            </Select>
          </Field>
          <Field label="Brand">
            <Select value={sp.get("brand") ?? ""} onChange={(e) => update({ brand: e.target.value || null })}>
              <option value="">All brands</option>
              {brands?.brands.map((b) => <option key={b.slug} value={b.slug}>{b.name}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Min ৳"><Input type="number" inputMode="numeric" defaultValue={sp.get("minPrice") ? Number(sp.get("minPrice")) / 100 : ""} onBlur={(e) => update({ minPrice: e.target.value ? String(Number(e.target.value) * 100) : null })} /></Field>
            <Field label="Max ৳"><Input type="number" inputMode="numeric" defaultValue={sp.get("maxPrice") ? Number(sp.get("maxPrice")) / 100 : ""} onBlur={(e) => update({ maxPrice: e.target.value ? String(Number(e.target.value) * 100) : null })} /></Field>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={sp.get("inStock") === "1"} onChange={(e) => update({ inStock: e.target.checked ? "1" : null })} /> In stock only</label>
        </Card>
      </aside>
      <section className="grid content-start gap-4" aria-live="polite">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">{current?.name ?? (sp.get("q") ? `Results for “${sp.get("q")}”` : "All products")}</h1>
            {data && <p className="text-sm text-slate-500">{data.total} {data.total === 1 ? "item" : "items"}</p>}
          </div>
          <form onSubmit={submit} role="search" className="hidden gap-2 lg:flex">
            <Input aria-label="Search products" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Search" className="w-64" />
            <Button type="submit">Search</Button>
          </form>
          <Select aria-label="Sort" className="!w-auto" value={sp.get("sort") ?? "newest"} onChange={(e) => update({ sort: e.target.value })}>
            {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Select>
        </div>
        {error ? <ErrorBox error={error} retry={reload} /> : loading || !data ? <Loading rows={6} /> : data.items.length === 0 ? (
          <Empty title="No products match these filters" action={<Button variant="outline" onClick={() => setSp(new URLSearchParams())}>Clear filters</Button>}>Try a different search, or remove a filter.</Empty>
        ) : (
          <>
            <Grid>{data.items.map((p) => <ProductCard key={p.id} p={p} />)}</Grid>
            <Pager page={data.page} pages={data.pages} onChange={(p) => update({ page: String(p) })} />
          </>
        )}
      </section>
    </div>
  );
}

export function CategoriesPage() {
  const { data, error, loading, reload } = useLoad<Categories>("/catalog/categories");
  useDocumentTitle("Categories");
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading || !data) return <Loading />;
  return (
    <>
      <PageTitle title="Categories" />
      <Grid>{data.categories.filter((c) => !c.parentSlug).map((c) => (
        <Link key={c.slug} to={`/${c.slug}`} className="rounded-xl border border-slate-200 bg-white p-5 hover:border-brand-600 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-lg font-semibold">{c.name}</p><p className="text-sm text-slate-500">{c.description}</p><p className="mt-2 text-xs text-slate-500">{c.count} items</p>
        </Link>
      ))}</Grid>
    </>
  );
}

export function BrandsPage() {
  const { data, error, loading, reload } = useLoad<{ brands: { slug: string; name: string; description: string; logoUrl: string | null }[] }>("/catalog/brands");
  useDocumentTitle("Brands");
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading || !data) return <Loading />;
  return (
    <>
      <PageTitle title="Brands" />
      {data.brands.length === 0 ? <Empty title="No brands yet" /> : <Grid>{data.brands.map((b) => (
        <Link key={b.slug} to={`/products?brand=${b.slug}`} className="rounded-xl border border-slate-200 bg-white p-5 hover:border-brand-600 dark:border-slate-800 dark:bg-slate-900">
          <p className="font-semibold">{b.name}</p><p className="text-sm text-slate-500">{b.description}</p>
        </Link>
      ))}</Grid>}
    </>
  );
}

/* ------------------------------------------------------------------ product */

interface ProductDetail {
  product: { id: string; slug: string; name: string; model: string; condition: string; usedGrade: string | null; summary: string; description: string; warrantyMonths: number; batteryHealth: number | null; rating: { average: number | null; count: number }; category: { name: string; slug: string; parentSlug: string | null; parentName?: string | null }; brand: { name: string; slug: string } | null; seoTitle: string; seoDescription: string; usedNotes: string };
  images: { id: string; alt: string; url: string }[];
  variants: { id: string; sku: string; label: string; color: string; storage: string; ram: string; price: number; compareAt: number | null; inStock: boolean; lowStock: boolean; imageUrl: string | null; onSale: boolean }[];
  specs: { key: string; label: string; unit: string; value: string }[];
  reviews: { id: string; rating: number; title: string; body: string; author: string; createdAt: number }[];
  related: CardItem[];
}

export function ProductPage() {
  const { slug = "" } = useParams();
  const { user, setCartCount } = useSession();
  const { data, error, loading, reload } = useLoad<ProductDetail>(`/catalog/products/${slug}`, [slug]);
  const [variantId, setVariantId] = useState<string>("");
  const [qty, setQty] = useState(1);
  const [msg, setMsg] = useState<{ tone: "green" | "red"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [image, setImage] = useState(0);
  useDocumentTitle(data?.product.seoTitle || data?.product.name || "Product");

  useEffect(() => {
    if (data && !variantId) setVariantId(data.variants.find((v) => v.inStock)?.id ?? data.variants[0]?.id ?? "");
  }, [data, variantId]);

  if (error instanceof ApiError && error.status === 404) return <Empty title="We could not find this product"><Link className="text-brand-600" to="/products">Browse all products</Link></Empty>;
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading || !data) return <Loading rows={5} />;

  const p = data.product;
  const variant = data.variants.find((v) => v.id === variantId) ?? data.variants[0];
  const add = async () => {
    if (!variant) return;
    setBusy(true);
    setMsg(null);
    try {
      await post("/cart/items", { variantId: variant.id, quantity: qty });
      const cart = await get<{ itemCount: number }>("/cart");
      setCartCount(cart.itemCount);
      setMsg({ tone: "green", text: `Added ${qty} to your cart.` });
    } catch (err) {
      setMsg({ tone: "red", text: err instanceof Error ? err.message : "Could not add to cart." });
    } finally {
      setBusy(false);
    }
  };
  const wish = async () => {
    try {
      await post(`/account/wishlist/${p.id}`);
      setMsg({ tone: "green", text: "Saved to your wishlist." });
    } catch (err) {
      setMsg({ tone: "red", text: err instanceof Error ? err.message : "Could not save." });
    }
  };
  const specsWithValue = data.specs.filter((s) => s.value);
  const condition = conditionText(p.condition, p.usedGrade);
  const images = data.images.length ? data.images : variant?.imageUrl ? [{ id: "v", alt: p.name, url: variant.imageUrl }] : [];
  const schema = {
    "@context": "https://schema.org", "@type": "Product", name: p.name, sku: variant?.sku, description: p.summary || p.seoDescription || p.name,
    brand: p.brand ? { "@type": "Brand", name: p.brand.name } : undefined,
    image: images.map((i) => i.url),
    offers: data.variants.map((v) => ({ "@type": "Offer", sku: v.sku, price: v.price / 100, priceCurrency: "BDT", availability: v.inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock", itemCondition: p.condition === "new" ? "https://schema.org/NewCondition" : "https://schema.org/UsedCondition" })),
    ...(p.rating.count > 0 ? { aggregateRating: { "@type": "AggregateRating", ratingValue: p.rating.average, reviewCount: p.rating.count } } : {}),
  };

  return (
    <div className="grid gap-8">
      <Crumbs items={[{ label: "Home", to: "/" }, { label: p.category.name, to: `/${p.category.parentSlug ?? p.category.slug}` }, { label: p.name }]} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema).replace(/</g, "\\u003c") }} />
      <div className="grid gap-8 lg:grid-cols-2">
        <div className="grid gap-3">
          <div className="grid aspect-square place-items-center overflow-hidden rounded-2xl bg-white dark:bg-slate-900">
            {images[image] ? <img src={images[image].url} alt={images[image].alt || p.name} className="size-full object-contain p-6" /> : <span className="text-slate-400">No photo yet</span>}
          </div>
          {images.length > 1 && (
            <div className="flex gap-2 overflow-x-auto">
              {images.map((img, i) => (
                <button key={img.id} onClick={() => setImage(i)} aria-label={`Show photo ${i + 1}`} className={`size-16 shrink-0 overflow-hidden rounded-lg border-2 bg-white ${i === image ? "border-brand-600" : "border-transparent"}`}>
                  <img src={img.url} alt="" className="size-full object-contain" />
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="grid content-start gap-5">
          <div className="grid gap-2">
            <div className="flex flex-wrap gap-2">
              <Badge tone={p.condition === "used" ? "amber" : "green"}>{condition}</Badge>
              {p.brand && <Badge>{p.brand.name}</Badge>}
              {p.warrantyMonths > 0 && <Badge tone="blue">{p.warrantyMonths} months warranty</Badge>}
            </div>
            <h1 className="text-2xl font-bold sm:text-3xl">{p.name}</h1>
            {p.summary && <p className="text-slate-600 dark:text-slate-300">{p.summary}</p>}
            {p.rating.count > 0 && <p className="text-sm text-slate-500">★ {p.rating.average} from {p.rating.count} verified {p.rating.count === 1 ? "review" : "reviews"}</p>}
          </div>
          {variant && (
            <div className="grid gap-1">
              <div className="flex flex-wrap items-baseline gap-3">
                <span className="text-3xl font-bold">{money(variant.price)}</span>
                {variant.compareAt && variant.compareAt > variant.price && <span className="text-slate-500 line-through">{money(variant.compareAt)}</span>}
              </div>
              <p className="text-xs text-slate-500">Includes VAT where shown in Shop Settings. Delivery is added at checkout.</p>
            </div>
          )}
          {data.variants.length > 0 && (
            <fieldset className="grid gap-2">
              <legend className="mb-1 text-sm font-semibold">Choose a version</legend>
              <div className="flex flex-wrap gap-2">
                {data.variants.map((v) => (
                  <label key={v.id} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${v.id === variantId ? "border-brand-600 ring-2 ring-brand-600/30" : "border-slate-300 dark:border-slate-700"} ${!v.inStock ? "opacity-60" : ""}`}>
                    <input type="radio" className="sr-only" name="variant" value={v.id} checked={v.id === variantId} onChange={() => setVariantId(v.id)} />
                    <span>{v.label || v.sku}</span>
                    <span className="text-slate-500">{money(v.price)}</span>
                    {!v.inStock && <span className="text-red-600">Sold out</span>}
                    {v.lowStock && v.inStock && <span className="text-amber-700">Only a few left</span>}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center rounded-lg border border-slate-300 dark:border-slate-700">
              <button className="min-h-11 px-3" aria-label="Fewer" onClick={() => setQty(Math.max(1, qty - 1))}><Minus className="size-4" /></button>
              <span className="w-10 text-center" aria-live="polite">{qty}</span>
              <button className="min-h-11 px-3" aria-label="More" onClick={() => setQty(Math.min(10, qty + 1))}><Plus className="size-4" /></button>
            </div>
            <Button busy={busy} disabled={!variant?.inStock} onClick={add} className="flex-1 sm:flex-none">{variant?.inStock === false ? "Sold out" : "Add to cart"}</Button>
            {user && <Button variant="outline" onClick={wish} aria-label="Save to wishlist"><Heart className="size-4" /></Button>}
          </div>
          {msg && <Notice tone={msg.tone === "red" ? "red" : "green"}>{msg.text} {msg.tone === "green" && <Link className="font-semibold underline" to="/cart">View cart</Link>}</Notice>}
          {p.condition === "used" && (
            <Card className="grid gap-2 text-sm">
              <p className="font-semibold">Used item condition</p>
              <p>Grade: {condition.replace("Used · ", "")}{p.batteryHealth !== null ? ` · Battery health ${p.batteryHealth}%` : ""}</p>
              {p.usedNotes && <p className="text-slate-600 dark:text-slate-300">{p.usedNotes}</p>}
            </Card>
          )}
        </div>
      </div>
      {p.description && <Card><h2 className="mb-2 font-bold">About this product</h2><p className="whitespace-pre-line text-slate-700 dark:text-slate-300">{p.description}</p></Card>}
      {specsWithValue.length > 0 && (
        <Card>
          <h2 className="mb-3 font-bold">Specifications</h2>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            {specsWithValue.map((s) => <div key={s.key} className="flex justify-between gap-4 border-b border-slate-100 py-2 dark:border-slate-800"><dt className="text-slate-500">{s.label}</dt><dd className="text-right font-medium">{s.value}{s.unit ? ` ${s.unit}` : ""}</dd></div>)}
          </dl>
        </Card>
      )}
      <Card>
        <h2 className="mb-3 font-bold">Reviews</h2>
        {data.reviews.length === 0 ? <p className="text-sm text-slate-500">No reviews yet. Reviews come from customers who received this item.</p> : (
          <ul className="grid gap-4">
            {data.reviews.map((r) => (
              <li key={r.id} className="grid gap-1 border-b border-slate-100 pb-4 last:border-0 dark:border-slate-800">
                <p className="text-amber-600" aria-label={`${r.rating} out of 5`}>{"★".repeat(r.rating)}<span className="text-slate-300">{"★".repeat(5 - r.rating)}</span></p>
                <p className="font-semibold">{r.title}</p>
                <p className="text-sm text-slate-600 dark:text-slate-300">{r.body}</p>
                <p className="text-xs text-slate-500">{r.author} · Verified purchase · {dateOnly(r.createdAt)}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {data.related.length > 0 && (
        <section className="grid gap-3"><h2 className="text-xl font-bold">You may also like</h2><Grid>{data.related.slice(0, 4).map((r) => <ProductCard key={r.id} p={r} />)}</Grid></section>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ cart */

interface CartLine { variantId: string; productSlug: string; productName: string; variantLabel: string; sku: string; condition: string; usedGrade: string; quantity: number; unit: number; lineTotal: number; available: number; problem: string | null; imageUrl: string | null }
interface Cart { lines: CartLine[]; subtotal: number; discount: number; deliveryFee: number | null; vat: number; total: number; coupon: { code: string; name: string; discount: number; error: string | null } | null; itemCount: number; ready: boolean; deliveryNote: string }

export function CartPage() {
  const { setCartCount } = useSession();
  const { data, error, loading, reload, setData } = useLoad<Cart>("/cart");
  const [coupon, setCoupon] = useState("");
  const [msg, setMsg] = useState<{ tone: "green" | "red"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  useDocumentTitle("Cart");

  const apply = (c: Cart) => { setData(c); setCartCount(c.itemCount); };
  const setQty = async (variantId: string, quantity: number) => {
    setBusy(true);
    try { apply(await patch<Cart>(`/cart/items/${variantId}`, { quantity })); } catch (err) { setMsg({ tone: "red", text: errText(err) }); } finally { setBusy(false); }
  };
  const applyCoupon = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try { apply(await put<Cart>("/cart/coupon", { code: coupon })); setCoupon(""); setMsg({ tone: "green", text: "Coupon applied." }); } catch (err) { setMsg({ tone: "red", text: errText(err) }); } finally { setBusy(false); }
  };
  const removeCoupon = async () => { setBusy(true); try { apply(await del<Cart>("/cart/coupon")); } catch (err) { setMsg({ tone: "red", text: errText(err) }); } finally { setBusy(false); } };
  const clear = async () => { setBusy(true); try { apply(await del<Cart>("/cart")); } catch (err) { setMsg({ tone: "red", text: errText(err) }); } finally { setBusy(false); } };

  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading || !data) return <Loading rows={3} />;
  if (data.lines.length === 0) return <Empty title="Your cart is empty" action={<LinkButton to="/products">Continue shopping</LinkButton>}>Items you add stay here, even after you sign out.</Empty>;
  const blocked = data.lines.some((l) => l.problem || l.available < l.quantity);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <div className="grid content-start gap-4">
        <PageTitle title="Your cart" />
        {msg && <Notice tone={msg.tone === "red" ? "red" : "green"}>{msg.text}</Notice>}
        <ul className="grid gap-3">
          {data.lines.map((l) => (
            <li key={l.variantId} className="grid grid-cols-[88px_1fr] gap-3 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-[110px_1fr_auto] dark:border-slate-800 dark:bg-slate-900">
              <div className="grid size-22 place-items-center overflow-hidden rounded-lg bg-slate-100 dark:bg-slate-800">{l.imageUrl ? <img src={l.imageUrl} alt="" className="size-full object-contain" /> : null}</div>
              <div className="grid content-start gap-1">
                <Link to={`/products/${l.productSlug}`} className="font-semibold hover:text-brand-600">{l.productName}</Link>
                <p className="text-sm text-slate-500">{l.variantLabel} · {conditionText(l.condition, l.usedGrade)}</p>
                {l.problem && <p className="text-sm text-red-600" role="alert">{l.problem}</p>}
                {!l.problem && l.available < l.quantity && <p className="text-sm text-red-600" role="alert">Only {l.available} left. Lower the quantity to continue.</p>}
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <div className="flex items-center rounded-lg border border-slate-300 dark:border-slate-700">
                    <button className="min-h-10 px-3 disabled:opacity-40" aria-label="Decrease quantity" disabled={busy} onClick={() => setQty(l.variantId, l.quantity - 1)}><Minus className="size-4" /></button>
                    <span className="w-8 text-center" aria-live="polite">{l.quantity}</span>
                    <button className="min-h-10 px-3 disabled:opacity-40" aria-label="Increase quantity" disabled={busy || l.quantity >= l.available} onClick={() => setQty(l.variantId, l.quantity + 1)}><Plus className="size-4" /></button>
                  </div>
                  <button className="flex min-h-10 items-center gap-1 px-2 text-sm text-red-700" onClick={() => setQty(l.variantId, 0)}><Trash2 className="size-4" /> Remove</button>
                </div>
              </div>
              <p className="col-span-2 font-bold sm:col-span-1 sm:text-right">{money(l.lineTotal)}</p>
            </li>
          ))}
        </ul>
        <button onClick={clear} className="justify-self-start text-sm text-slate-500 underline">Empty cart</button>
      </div>
      <aside className="grid content-start gap-4">
        <Card className="grid gap-3">
          <p className="font-bold">Order summary</p>
          <Row label={`Items (${data.itemCount})`} value={money(data.subtotal)} />
          {data.discount > 0 && <Row label="Discount" value={`−${money(data.discount)}`} />}
          <Row label="Delivery" value={data.deliveryFee === null ? "Added at checkout" : money(data.deliveryFee)} />
          {data.vat > 0 && <Row label="VAT" value={money(data.vat)} />}
          <div className="border-t border-slate-200 pt-3 dark:border-slate-800"><Row label="Estimated total" value={money(data.total)} strong /></div>
        </Card>
        <Card className="grid gap-3">
          {data.coupon && !data.coupon.error ? (
            <div className="flex items-center justify-between gap-2 text-sm"><span>Coupon <b>{data.coupon.code}</b> applied</span><button className="text-red-700 underline" onClick={removeCoupon}>Remove</button></div>
          ) : (
            <form onSubmit={applyCoupon} className="grid gap-2">
              <Field label="Coupon code" error={data.coupon?.error ?? undefined}>
                <div className="flex gap-2"><Input value={coupon} onChange={(e) => setCoupon(e.target.value.toUpperCase())} placeholder="e.g. WELCOME10" maxLength={40} /><Button variant="outline" type="submit" busy={busy} disabled={!coupon.trim()}>Apply</Button></div>
              </Field>
            </form>
          )}
        </Card>
        <Button disabled={blocked || busy} onClick={() => navigate("/checkout")} className="w-full">Checkout</Button>
        {blocked && <p className="text-sm text-red-700">Fix the items above before you check out.</p>}
        <p className="text-xs text-slate-500">Prices are set by the shop. Delivery is calculated for your district at checkout.</p>
      </aside>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return <div className={`flex justify-between gap-3 text-sm ${strong ? "text-base font-bold" : ""}`}><span className={strong ? "" : "text-slate-500"}>{label}</span><span>{value}</span></div>;
}

export function errText(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong. Try again.";
}

