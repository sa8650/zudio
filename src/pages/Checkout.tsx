import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { Crumbs } from "../components/Shell";
import { Button, Card, Empty, ErrorBox, Field, Input, Loading, Notice, PageTitle, Select, Textarea } from "../components/ui";
import { ApiError, fieldErrors, post } from "../lib/api";
import { money, taka } from "../lib/format";
import { useSession } from "../lib/session";
import { DISTRICTS, LOCATIONS } from "../../shared/locations";
import { useLoad, useDocumentTitle, errText } from "./Storefront";

interface Quote {
  lines: { productName: string; variantLabel: string; quantity: number; lineTotal: number; problem: string | null; available: number }[];
  subtotal: number; discount: number; deliveryFee: number | null; vat: number; total: number;
  coupon: { code: string; error: string | null } | null;
  shipping: { method: string; zoneName: string; fee: number | null; freeApplied: boolean; eta: string; message: string; standardFee: number | null } | null;
  itemCount: number; ready: boolean;
}
interface Checkout {
  quote: Quote;
  methods: { method: string; instructions: string; number: string; accountType: string; bankName: string; accountName: string; branch: string }[];
  savedAddresses: { id: string; label: string; full_name: string; phone: string; address_line: string; district: string; area: string; postal_code: string; instructions: string; is_default: number }[];
  advance: { mode: string; codMode: string; codAmount: number; manualAmount: number; customMinimum: number; partialPercent: number; requireSenderNumber: boolean };
  account: { fullName: string; email: string; phone: string } | null;
}

const METHOD_LABEL: Record<string, string> = { cod: "Cash on delivery", bkash: "bKash", nagad: "Nagad", rocket: "Rocket", bank: "Bank transfer" };
const MOBILE = ["bkash", "nagad", "rocket"];

export function CheckoutPage() {
  const { user, setCartCount, config } = useSession();
  const navigate = useNavigate();
  const [district, setDistrict] = useState("");
  const [service, setService] = useState<"standard" | "express" | "pickup">("standard");
  const [phone, setPhone] = useState("");
  const { data, error, loading, reload } = useLoad<Checkout>(
    `/checkout?${new URLSearchParams({ district, service, phone: phone.replace(/\D/g, "") }).toString()}`,
    [district, service, phone],
  );
  useDocumentTitle("Checkout");
  const [form, setForm] = useState({ fullName: "", phone: "", addressLine: "", district: "", area: "", postalCode: "", instructions: "", email: "", notes: "" });
  const [savedId, setSavedId] = useState("");
  const [payment, setPayment] = useState<string>("");
  const [advanceMethod, setAdvanceMethod] = useState("");
  const [reference, setReference] = useState("");
  const [sender, setSender] = useState("");
  const [advanceAmount, setAdvanceAmount] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [key] = useState(() => `ck-${crypto.randomUUID().replace(/-/g, "")}`);

  // Prefill from the account and the saved default address once.
  useEffect(() => {
    if (!data || savedId || form.fullName) return;
    const def = data.savedAddresses.find((a) => a.is_default) ?? data.savedAddresses[0];
    if (def) pickSaved(def);
    else if (data.account) setForm((f) => ({ ...f, fullName: data.account!.fullName, phone: data.account!.phone, email: data.account!.email }));
    if (!payment) setPayment(data.methods[0]?.method ?? "cod");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const pickSaved = (a: Checkout["savedAddresses"][number]) => {
    setSavedId(a.id);
    setForm((f) => ({ ...f, fullName: a.full_name, phone: a.phone, addressLine: a.address_line, district: a.district, area: a.area, postalCode: a.postal_code, instructions: a.instructions, email: f.email }));
    setDistrict(a.district);
    setPhone(a.phone);
  };
  const setField = (k: keyof typeof form, v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    if (k === "district") { setDistrict(v); setForm((f) => ({ ...f, area: "" })); }
    if (k === "phone") setPhone(v.replace(/\D/g, ""));
  };

  const quote = data?.quote;
  const methods = data?.methods ?? [];
  const isCod = payment === "cod";
  const needsReference = !isCod && (MOBILE.includes(payment) || payment === "bank");
  const codAdvance = isCod && data?.advance.codMode !== "none" && (data?.advance.codAmount ?? 0) > 0;
  const customAdvance = !isCod && data?.advance.mode === "custom";
  const expectedAdvance = useMemo(() => {
    if (!data || !quote) return 0;
    if (isCod) return codAdvance ? data.advance.codAmount : 0;
    return data.advance.mode === "custom" ? 0 : data.advance.manualAmount;
  }, [data, quote, isCod, codAdvance]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!quote || !data) return;
    setBusy(true);
    setErrors({});
    setFormError("");
    try {
      const chosenMethod = payment || "cod";
      const result = await post<{ orderNo: string; accessToken: string | null; total: number }>("/checkout", {
        idempotencyKey: key,
        address: { fullName: form.fullName, phone: form.phone, addressLine: form.addressLine, district: form.district, area: form.area, postalCode: form.postalCode, instructions: form.instructions },
        email: form.email,
        service,
        paymentMethod: chosenMethod,
        advanceMethod: codAdvance ? advanceMethod : "",
        advanceAmount: customAdvance && advanceAmount ? Math.round(Number(advanceAmount) * 100) : undefined,
        transactionReference: reference,
        senderNumber: sender.replace(/\D/g, ""),
        expectedTotal: quote.total,
        notes: form.notes,
      });
      setCartCount(0);
      navigate(`/track-order?order=${encodeURIComponent(result.orderNo)}&placed=1`, { state: { orderNo: result.orderNo, token: result.accessToken } });
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(fieldErrors(err));
        setFormError(err.message);
        if (err.code === "CART_CHANGED" || err.code === "PRICE_CHANGED") void reload();
      } else setFormError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading && !data) return <Loading rows={5} />;
  if (!data || !quote) return <Loading rows={3} />;
  if (quote.itemCount === 0) return <Empty title="Your cart is empty" action={<Link to="/products" className="font-semibold text-brand-600">Browse products</Link>} />;
  const blocked = quote.lines.some((l) => l.problem || l.available < l.quantity);
  const district_ = form.district || district;
  const areas = LOCATIONS[district_] ?? [];

  return (
    <form onSubmit={submit} aria-label="Checkout" className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <div className="grid content-start gap-5">
        <Crumbs items={[{ label: "Home", to: "/" }, { label: "Cart", to: "/cart" }, { label: "Checkout" }]} />
        <PageTitle title="Checkout" />
        {!user && (
          <Notice tone="amber">You are checking out as a guest. <Link className="font-semibold underline" to="/login">Sign in</Link> to keep your orders in one place.</Notice>
        )}
        {formError && <ErrorBox error={new Error(formError)} />}
        {blocked && <Notice tone="red">Some items changed. Go back to your cart to fix them.</Notice>}

        <Card className="grid gap-4">
          <h2 className="font-bold">Delivery</h2>
          {data.savedAddresses.length > 0 && (
            <Field label="Saved address">
              <Select value={savedId} onChange={(e) => { const a = data.savedAddresses.find((x) => x.id === e.target.value); if (a) pickSaved(a); else setSavedId(""); }}>
                <option value="">Enter a new address</option>
                {data.savedAddresses.map((a) => <option key={a.id} value={a.id}>{a.label} · {a.address_line}, {a.area}</option>)}
              </Select>
            </Field>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name" error={errors.fullName}><Input autoComplete="name" value={form.fullName} onChange={(e) => setField("fullName", e.target.value)} required minLength={2} /></Field>
            <Field label="Mobile number" hint="Bangladesh mobile, for example 017XXXXXXXX" error={errors.phone}><Input inputMode="tel" autoComplete="tel" value={form.phone} onChange={(e) => setField("phone", e.target.value)} required /></Field>
            <Field label="District" error={errors.district}>
              <Select value={form.district} onChange={(e) => setField("district", e.target.value)} required>
                <option value="">Choose a district</option>
                {DISTRICTS.map((d) => <option key={d} value={d}>{d}</option>)}
              </Select>
            </Field>
            <Field label="City or upazila" error={errors.area}>
              <Select value={form.area} onChange={(e) => setField("area", e.target.value)} required disabled={!areas.length}>
                <option value="">{areas.length ? "Choose" : "Choose a district first"}</option>
                {areas.map((a) => <option key={a} value={a}>{a}</option>)}
              </Select>
            </Field>
          </div>
          <Field label="Address" error={errors.addressLine}><Input autoComplete="street-address" value={form.addressLine} onChange={(e) => setField("addressLine", e.target.value)} required minLength={5} placeholder="House, road, area" /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Postal code (optional)" error={errors.postalCode}><Input inputMode="numeric" maxLength={4} value={form.postalCode} onChange={(e) => setField("postalCode", e.target.value)} /></Field>
            {!user && <Field label="Email (optional)" error={errors.email}><Input type="email" autoComplete="email" value={form.email} onChange={(e) => setField("email", e.target.value)} /></Field>}
          </div>
          <Field label="Delivery instructions (optional)"><Input value={form.instructions} onChange={(e) => setField("instructions", e.target.value)} maxLength={300} /></Field>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-semibold">Delivery speed</legend>
            {(["standard", "express"] as const).map((s) => {
              const zoneShip = quote.shipping;
              return (
                <label key={s} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-slate-300 p-3 dark:border-slate-700">
                  <input type="radio" name="service" className="size-5" checked={service === s} onChange={() => setService(s)} disabled={!district} />
                  <span className="flex-1">
                    <span className="font-medium">{s === "standard" ? "Standard" : "Express"}</span>
                    <span className="block text-xs text-slate-500">{zoneShip?.eta && service === s ? zoneShip.eta : ""}</span>
                  </span>
                </label>
              );
            })}
            {config?.shop.delivery.pickupEnabled && (
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-slate-300 p-3 dark:border-slate-700">
                <input type="radio" name="service" className="size-5" checked={service === "pickup"} onChange={() => setService("pickup")} />
                <span className="flex-1"><span className="font-medium">Store pickup</span><span className="block text-xs text-slate-500">{config.shop.delivery.pickupAddress}</span></span>
              </label>
            )}
            {!district && <p className="text-xs text-slate-500">Choose a district to see delivery charges.</p>}
            {quote.shipping?.message && district && <p className="text-xs text-slate-500">{quote.shipping.message}</p>}
          </fieldset>
        </Card>

        <Card className="grid gap-4">
          <h2 className="font-bold">Payment</h2>
          {methods.length === 0 && <Notice tone="red">No payment method is available right now. Please try again later.</Notice>}
          <fieldset className="grid gap-2">
            <legend className="sr-only">Payment method</legend>
            {methods.map((m) => (
              <label key={m.method} className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 ${payment === m.method ? "border-brand-600 ring-2 ring-brand-600/20" : "border-slate-300 dark:border-slate-700"}`}>
                <input type="radio" name="payment" className="mt-1 size-5" checked={payment === m.method} onChange={() => setPayment(m.method)} />
                <span className="grid gap-1">
                  <span className="font-medium">{METHOD_LABEL[m.method] ?? m.method}</span>
                  {payment === m.method && m.instructions && <span className="text-sm text-slate-600 dark:text-slate-300">{m.instructions}</span>}
                  {payment === m.method && m.number && <span className="text-sm">Send to <b className="font-mono">{m.number}</b>{m.accountType ? ` (${m.accountType})` : ""}</span>}
                  {payment === m.method && m.method === "bank" && <span className="text-sm">{m.bankName} · {m.accountName} · {m.number}{m.branch ? ` · ${m.branch}` : ""}</span>}
                </span>
              </label>
            ))}
          </fieldset>
          {codAdvance && (
            <div className="grid gap-3 rounded-lg bg-amber-50 p-3 dark:bg-amber-950/30">
              <p className="text-sm">Pay an advance of <b>{money(data.advance.codAmount)}</b> now with a mobile wallet, then the rest on delivery.</p>
              <Field label="Advance paid with" error={errors.advanceMethod}>
                <Select value={advanceMethod} onChange={(e) => setAdvanceMethod(e.target.value)} required>
                  <option value="">Choose</option>
                  {methods.filter((m) => MOBILE.includes(m.method)).map((m) => <option key={m.method} value={m.method}>{METHOD_LABEL[m.method]}</option>)}
                </Select>
              </Field>
            </div>
          )}
          {customAdvance && (
            <Field label={`Advance amount (BDT, at least ${taka(data.advance.customMinimum)})`} error={errors.advanceAmount}>
              <Input type="number" inputMode="numeric" min={data.advance.customMinimum} value={advanceAmount} onChange={(e) => setAdvanceAmount(e.target.value)} required />
            </Field>
          )}
          {(needsReference || codAdvance) && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Transaction ID" error={errors.transactionReference} hint="Shown in your mobile wallet or bank app">
                <Input value={reference} onChange={(e) => setReference(e.target.value.toUpperCase())} maxLength={40} required={needsReference} />
              </Field>
              {data.advance.requireSenderNumber && (
                <Field label="Number you sent from" error={errors.senderNumber}><Input inputMode="tel" value={sender} onChange={(e) => setSender(e.target.value)} required={needsReference} /></Field>
              )}
            </div>
          )}
          {expectedAdvance > 0 && <p className="text-sm">Pay now: <b>{money(expectedAdvance)}</b></p>}
        </Card>

        <Card className="grid gap-3">
          <Field label="Order notes (optional)" error={errors.notes}><Textarea value={form.notes} onChange={(e) => setField("notes", e.target.value)} maxLength={500} className="min-h-16" /></Field>
        </Card>
      </div>

      <aside className="grid content-start gap-4 lg:sticky lg:top-24">
        <Card className="grid gap-3">
          <p className="font-bold">Your order</p>
          <ul className="grid gap-2 text-sm">
            {quote.lines.map((l, i) => (
              <li key={i} className="flex justify-between gap-3">
                <span className="min-w-0"><span className="block truncate">{l.productName}</span><span className="text-xs text-slate-500">{l.variantLabel} × {l.quantity}</span>{l.problem && <span className="block text-xs text-red-600">{l.problem}</span>}</span>
                <span>{money(l.lineTotal)}</span>
              </li>
            ))}
          </ul>
          <div className="grid gap-2 border-t border-slate-200 pt-3 text-sm dark:border-slate-800">
            <div className="flex justify-between"><span className="text-slate-500">Subtotal</span><span>{money(quote.subtotal)}</span></div>
            {quote.discount > 0 && <div className="flex justify-between"><span className="text-slate-500">Discount{quote.coupon ? ` (${quote.coupon.code})` : ""}</span><span>−{money(quote.discount)}</span></div>}
            <div className="flex justify-between"><span className="text-slate-500">Delivery</span><span>{quote.deliveryFee === null ? "Choose district" : quote.shipping?.freeApplied ? "Free" : money(quote.deliveryFee)}</span></div>
            {quote.vat > 0 && <div className="flex justify-between"><span className="text-slate-500">VAT</span><span>{money(quote.vat)}</span></div>}
            <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-bold dark:border-slate-800"><span>Total</span><span>{money(quote.total)}</span></div>
          </div>
          <Button type="submit" busy={busy} disabled={blocked || !quote.ready || methods.length === 0} className="w-full">Place order · {money(quote.total)}</Button>
          <p className="text-xs text-slate-500">Your total is calculated by the shop. You will see the final amount before you confirm.</p>
        </Card>
      </aside>
    </form>
  );
}
