import { useEffect, useState, type FormEvent } from "react";
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { Crumbs } from "../components/Shell";
import { Badge, Button, Card, CardItem, Empty, ErrorBox, Field, Grid, Input, LinkButton, Loading, Notice, PageTitle, ProductCard, Select, Textarea } from "../components/ui";
import { ApiError, del, fieldErrors, get, patch, post, put, upload } from "../lib/api";
import { CONDITION_LABEL, dateOnly, dateTime, money } from "../lib/format";
import { useSession } from "../lib/session";
import { CUSTOMER_CANCEL_REASONS, RETURN_REASONS } from "../../shared/domain";
import { DISTRICTS, LOCATIONS } from "../../shared/locations";
import { useDocumentTitle, useLoad, errText } from "./Storefront";

/* ------------------------------------------------------------------ order view (shared by account and guest tracking) */

export interface OrderData {
  orderNo: string; invoiceNo: string; status: string; statusLabel: string; placedAt: number; cancelReason: string | null;
  totals: { subtotal: number; discount: number; deliveryFee: number; vat: number; total: number; verifiedPaid: number; refunded: number; due: number; advanceRequired: number; advanceDue: number };
  payment: { method: string; methodLabel: string; status: string; statusLabel: string; advanceMethod: string; instructions: null | { method: string; label: string; instructions: string; number: string; accountType: string; bankName?: string; accountName?: string; branch?: string } };
  customer: { name: string; phone: string; email: string };
  delivery: { method: string; zone: string; service: string; address: string; district: string; area: string; postalCode: string; instructions: string; notes: string };
  shipment: null | { method: string; courierName: string; consignmentNo: string; trackingUrl: string; state: string; stateLabel: string; shipmentDate: number | null; deliveredAt: number | null };
  items: { id: string; productName: string; productSlug: string; variantLabel: string; condition: string; usedGradeLabel: string | null; quantity: number; returnedQuantity: number; unitPrice: number; lineTotal: number; warrantyMonths: number; imageUrl: string | null }[];
  events: { id: string; title: string; note: string; toStatus: string; createdAt: number }[];
  returns: { id: string; reason: string; details: string; status: string; refund: number; createdAt: number }[];
  actions: { nextStatuses: string[] };
}

const CANCELLABLE = ["placed", "awaiting_payment", "payment_submitted", "partially_paid", "paid", "confirmed"];

export function OrderDetail({ order, token, onChanged, staff = false }: { order: OrderData; token?: string; onChanged: () => void; staff?: boolean }) {
  const [msg, setMsg] = useState<{ tone: "green" | "red" | "amber"; text: string } | null>(null);
  const suffix = token ? `?token=${encodeURIComponent(token)}` : "";
  const cancellable = CANCELLABLE.includes(order.status);
  const deliveredAt = order.shipment?.deliveredAt ?? null;
  const returnWindowOpen = deliveredAt !== null && Date.now() - deliveredAt < 7 * 86_400_000 && !order.returns.some((r) => ["requested", "approved", "received"].includes(r.status));

  return (
    <div className="grid gap-5">
      {msg && <Notice tone={msg.tone === "red" ? "red" : msg.tone === "amber" ? "amber" : "green"}>{msg.text}</Notice>}
      <Card className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-slate-500">Order {order.orderNo} · placed {dateTime(order.placedAt)}</p>
            <h2 className="text-xl font-bold">{order.statusLabel}</h2>
          </div>
          <div className="flex flex-wrap gap-2"><Badge tone={order.payment.status === "verified" || order.payment.status === "paid" ? "green" : "amber"}>{order.payment.statusLabel}</Badge><Badge>{order.payment.methodLabel}</Badge></div>
        </div>
        {order.cancelReason && <p className="text-sm text-red-700">Cancelled: {order.cancelReason}</p>}
        <Timeline events={order.events} />
      </Card>

      {!staff && order.totals.due > 0 && order.payment.instructions && !["cancelled", "refunded"].includes(order.status) && (
        <PaymentPanel order={order} suffix={suffix} onDone={(m) => { setMsg(m); onChanged(); }} />
      )}

      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <Card className="grid gap-4">
          <h3 className="font-bold">Items</h3>
          <ul className="grid gap-3">
            {order.items.map((i) => (
              <li key={i.id} className="grid grid-cols-[64px_1fr_auto] items-center gap-3">
                <div className="grid size-16 place-items-center rounded-lg bg-slate-100 dark:bg-slate-800">{i.imageUrl && <img src={i.imageUrl} alt="" className="size-full object-contain p-1" />}</div>
                <div className="min-w-0">
                  <Link to={`/products/${i.productSlug}`} className="font-medium hover:text-brand-600">{i.productName}</Link>
                  <p className="text-xs text-slate-500">{i.variantLabel} · {i.usedGradeLabel ?? CONDITION_LABEL[i.condition] ?? i.condition} · Qty {i.quantity}{i.warrantyMonths ? ` · ${i.warrantyMonths} months warranty` : ""}</p>
                  {i.returnedQuantity > 0 && <p className="text-xs text-amber-700">{i.returnedQuantity} returned</p>}
                </div>
                <span className="font-semibold">{money(i.lineTotal)}</span>
              </li>
            ))}
          </ul>
          <div className="grid gap-1.5 border-t border-slate-200 pt-3 text-sm dark:border-slate-800">
            <Row label="Subtotal" value={money(order.totals.subtotal)} />
            {order.totals.discount > 0 && <Row label="Discount" value={`−${money(order.totals.discount)}`} />}
            <Row label="Delivery" value={money(order.totals.deliveryFee)} />
            {order.totals.vat > 0 && <Row label="VAT" value={money(order.totals.vat)} />}
            <Row label="Total" value={money(order.totals.total)} strong />
            <Row label="Paid and verified" value={money(order.totals.verifiedPaid)} />
            {order.totals.due > 0 && <Row label="Still to pay" value={money(order.totals.due)} strong />}
            {order.totals.refunded > 0 && <Row label="Refunded" value={money(order.totals.refunded)} />}
          </div>
        </Card>
        <div className="grid content-start gap-5">
          <Card className="grid gap-2 text-sm">
            <h3 className="font-bold">Delivery</h3>
            <p>{order.customer.name} · {order.customer.phone}</p>
            <p className="text-slate-600 dark:text-slate-300">{order.delivery.method === "pickup" ? order.delivery.address : `${order.delivery.address}, ${order.delivery.area}, ${order.delivery.district}`}</p>
            {order.delivery.instructions && <p className="text-slate-500">Note: {order.delivery.instructions}</p>}
            {order.shipment ? (
              <div className="mt-2 grid gap-1 rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                <p className="font-semibold">{order.shipment.stateLabel}</p>
                {order.shipment.courierName && <p>{order.shipment.courierName}{order.shipment.consignmentNo ? ` · ${order.shipment.consignmentNo}` : ""}</p>}
                {order.shipment.trackingUrl && <a className="text-brand-600 underline" href={order.shipment.trackingUrl} target="_blank" rel="noreferrer">Track with the courier</a>}
                {order.shipment.deliveredAt && <p className="text-xs text-slate-500">Delivered {dateTime(order.shipment.deliveredAt)}</p>}
              </div>
            ) : <p className="text-slate-500">Shipping details appear once the order is on its way.</p>}
          </Card>
          {!staff && cancellable && <CancelPanel orderNo={order.orderNo} suffix={suffix} onDone={(m) => { setMsg(m); onChanged(); }} />}
          {!staff && returnWindowOpen && <ReturnPanel orderNo={order.orderNo} suffix={suffix} onDone={(m) => { setMsg(m); onChanged(); }} />}
          {order.returns.length > 0 && (
            <Card className="grid gap-2 text-sm"><h3 className="font-bold">Returns</h3>{order.returns.map((r) => <p key={r.id}><b>{r.reason}</b> · {r.status.replace(/_/g, " ")} · {dateOnly(r.createdAt)}</p>)}</Card>
          )}
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return <div className={`flex justify-between gap-3 ${strong ? "font-bold" : ""}`}><span className={strong ? "" : "text-slate-500"}>{label}</span><span>{value}</span></div>;
}

function Timeline({ events }: { events: OrderData["events"] }) {
  if (!events.length) return null;
  return (
    <ol className="grid gap-3 border-l-2 border-slate-200 pl-4 dark:border-slate-700" aria-label="Order progress">
      {events.map((e) => (
        <li key={e.id} className="relative">
          <span className="absolute -left-[22px] top-1.5 size-2.5 rounded-full bg-brand-600" aria-hidden />
          <p className="font-medium">{e.title}</p>
          {e.note && <p className="text-sm text-slate-600 dark:text-slate-300">{e.note}</p>}
          <p className="text-xs text-slate-500">{dateTime(e.createdAt)}</p>
        </li>
      ))}
    </ol>
  );
}

function PaymentPanel({ order, suffix, onDone }: { order: OrderData; suffix: string; onDone: (m: { tone: "green" | "red"; text: string }) => void }) {
  const instr = order.payment.instructions!;
  const method = instr.method;
  const [reference, setReference] = useState("");
  const [sender, setSender] = useState("");
  const [proof, setProof] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const kind = order.totals.advanceDue > 0 ? "advance" : "balance";
  const amount = kind === "advance" ? order.totals.advanceDue : order.totals.due;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      await post(`/orders/${order.orderNo}/payments${suffix}`, { kind, method, amount, reference, senderNumber: sender.replace(/\D/g, ""), proofId: proof?.id ?? null });
      onDone({ tone: "green", text: "Thanks. We received your payment details and will verify them shortly." });
      setReference("");
      setProof(null);
    } catch (err) {
      setErrors(fieldErrors(err));
      onDone({ tone: "red", text: errText(err) });
    } finally {
      setBusy(false);
    }
  };
  const attach = async (file: File | undefined) => {
    if (!file) return;
    try {
      const asset = await upload("payment_proof", file);
      setProof({ id: asset.id, name: file.name });
    } catch (err) {
      onDone({ tone: "red", text: errText(err) });
    }
  };
  return (
    <Card className="grid gap-4">
      <h3 className="font-bold">Pay {kind === "advance" ? "the advance" : "the balance"}: {money(amount)}</h3>
      <div className="grid gap-1 text-sm">
        <p>{instr.label}{instr.number ? <> · send to <b className="font-mono">{instr.number}</b>{instr.accountType ? ` (${instr.accountType})` : ""}</> : null}</p>
        {instr.bankName && <p>{instr.bankName} · {instr.accountName} · {instr.number}{instr.branch ? ` · ${instr.branch}` : ""}</p>}
        {instr.instructions && <p className="text-slate-600 dark:text-slate-300">{instr.instructions}</p>}
        <p className="text-slate-500">Use order {order.orderNo} as the reference if your app asks for one.</p>
      </div>
      {instr.method !== "cod" && (
        <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
          <Field label="Paid with"><Input value={instr.label} disabled readOnly /></Field>
          <Field label="Transaction ID" error={errors.reference} hint="From your payment confirmation SMS or app">
            <Input value={reference} onChange={(e) => setReference(e.target.value)} required minLength={4} maxLength={40} />
          </Field>
          <Field label="Sent from this number" error={errors.senderNumber}><Input inputMode="tel" value={sender} onChange={(e) => setSender(e.target.value)} /></Field>
          <Field label="Screenshot (optional)" hint="JPG, PNG or WebP up to 4 MB">
            <Input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => void attach(e.target.files?.[0])} />
          </Field>
          {proof && <p className="text-sm text-slate-600 sm:col-span-2">Attached: {proof.name}</p>}
          <div className="sm:col-span-2"><Button type="submit" busy={busy} disabled={reference.trim().length < 4}>Submit payment details</Button></div>
        </form>
      )}
    </Card>
  );
}

function CancelPanel({ orderNo, suffix, onDone }: { orderNo: string; suffix: string; onDone: (m: { tone: "green" | "red"; text: string }) => void }) {
  const [reason, setReason] = useState<string>(CUSTOMER_CANCEL_REASONS[0]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const cancel = async () => {
    setBusy(true);
    try {
      await post(`/orders/${orderNo}/cancel${suffix}`, { reason, note });
      onDone({ tone: "green", text: "Your order was cancelled. Any stock was returned to the shelf." });
      setOpen(false);
    } catch (err) {
      onDone({ tone: "red", text: errText(err) });
    } finally {
      setBusy(false);
    }
  };
  if (!open) return <Card className="grid gap-2"><p className="text-sm text-slate-600 dark:text-slate-300">You can cancel while the order has not been dispatched.</p><Button variant="outline" onClick={() => setOpen(true)}>Cancel order</Button></Card>;
  return (
    <Card className="grid gap-3">
      <Field label="Reason"><Select value={reason} onChange={(e) => setReason(e.target.value)}>{CUSTOMER_CANCEL_REASONS.map((r) => <option key={r}>{r}</option>)}</Select></Field>
      <Field label="Note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></Field>
      <div className="flex gap-2"><Button variant="danger" busy={busy} onClick={cancel}>Confirm cancel</Button><Button variant="outline" onClick={() => setOpen(false)}>Keep order</Button></div>
    </Card>
  );
}

function ReturnPanel({ orderNo, suffix, onDone }: { orderNo: string; suffix: string; onDone: (m: { tone: "green" | "red"; text: string }) => void }) {
  const [reason, setReason] = useState<string>(RETURN_REASONS[0]);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      await post(`/orders/${orderNo}/return${suffix}`, { reason, details });
      onDone({ tone: "green", text: "Return request received. We will review it and reply in your order." });
      setOpen(false);
      setDetails("");
    } catch (err) {
      setErrors(fieldErrors(err));
      onDone({ tone: "red", text: errText(err) });
    } finally {
      setBusy(false);
    }
  };
  if (!open) return <Card className="grid gap-2"><p className="text-sm text-slate-600 dark:text-slate-300">Delivered recently? You can request a return within the return window.</p><Button variant="outline" onClick={() => setOpen(true)}>Request a return</Button></Card>;
  return (
    <Card>
      <form onSubmit={submit} className="grid gap-3" noValidate>
        <Field label="Reason"><Select value={reason} onChange={(e) => setReason(e.target.value)}>{RETURN_REASONS.map((r) => <option key={r}>{r}</option>)}</Select></Field>
        <Field label="What happened?" error={errors.details} hint="At least 10 characters"><Textarea value={details} onChange={(e) => setDetails(e.target.value)} required minLength={10} maxLength={1000} /></Field>
        <div className="flex gap-2"><Button type="submit" busy={busy} disabled={details.trim().length < 10}>Send request</Button><Button variant="outline" onClick={() => setOpen(false)}>Close</Button></div>
      </form>
    </Card>
  );
}

/* ------------------------------------------------------------------ account area */

export function AccountPage() {
  const { user } = useSession();
  const location = useLocation();
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  useDocumentTitle("My account");
  const tabs = [["", "Overview"], ["orders", "Orders"], ["addresses", "Addresses"], ["wishlist", "Wishlist"], ["reviews", "Reviews"], ["profile", "Profile"]] as const;
  return (
    <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
      <nav aria-label="Account" className="flex gap-1 overflow-x-auto lg:grid lg:content-start">
        {tabs.map(([to, label]) => (
          <NavLink key={to} end={to === ""} to={`/account${to ? `/${to}` : ""}`} className={({ isActive }) => `min-h-11 shrink-0 rounded-lg px-3 py-2 text-sm font-medium ${isActive ? "bg-brand-600 text-white" : "hover:bg-slate-100 dark:hover:bg-slate-800"}`}>{label}</NavLink>
        ))}
      </nav>
      <div className="min-w-0">
        <Routes>
          <Route index element={<AccountOverview />} />
          <Route path="orders" element={<OrderList />} />
          <Route path="orders/:orderNo" element={<MyOrder />} />
          <Route path="addresses" element={<Addresses />} />
          <Route path="wishlist" element={<Wishlist />} />
          <Route path="reviews" element={<Reviews />} />
          <Route path="profile" element={<Profile />} />
          <Route path="*" element={<Empty title="Page not found" />} />
        </Routes>
      </div>
    </div>
  );
}

function AccountOverview() {
  const { user } = useSession();
  const { data, error, loading, reload } = useLoad<{ counts: Record<string, number>; recentOrders: { order_no: string; statusLabel: string; total: number; placedAt: number }[] }>("/account/overview");
  useDocumentTitle("My account");
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading || !data) return <Loading />;
  return (
    <div className="grid gap-5">
      <PageTitle title={`Hello, ${user?.fullName.split(" ")[0] ?? ""}`} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Object.entries(data.counts).map(([k, v]) => <Card key={k}><p className="text-2xl font-bold">{v}</p><p className="text-sm capitalize text-slate-500">{k.replace(/([A-Z])/g, " $1").toLowerCase()}</p></Card>)}
      </div>
      <Card className="grid gap-3">
        <div className="flex items-center justify-between"><h2 className="font-bold">Recent orders</h2><Link className="text-sm text-brand-600" to="/account/orders">All orders</Link></div>
        {data.recentOrders.length === 0 ? <p className="text-sm text-slate-500">You have not placed an order yet.</p> : data.recentOrders.map((o) => (
          <Link key={o.order_no} to={`/account/orders/${o.order_no}`} className="flex flex-wrap justify-between gap-2 rounded-lg p-2 hover:bg-slate-50 dark:hover:bg-slate-800"><span>{o.order_no} · {o.statusLabel}</span><span>{money(o.total)}</span></Link>
        ))}
      </Card>
    </div>
  );
}

function OrderList() {
  const { data, error, loading, reload } = useLoad<{ orders: { orderNo: string; statusLabel: string; paymentStatus: string; total: number; placedAt: number; items: number; firstName: string | null }[] }>("/account/orders");
  useDocumentTitle("My orders");
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading || !data) return <Loading />;
  return (
    <>
      <PageTitle title="My orders" />
      {data.orders.length === 0 ? <Empty title="No orders yet" action={<LinkButton to="/products">Start shopping</LinkButton>} /> : (
        <ul className="grid gap-3">
          {data.orders.map((o) => (
            <li key={o.orderNo}>
              <Link to={`/account/orders/${o.orderNo}`} className="grid gap-1 rounded-xl border border-slate-200 bg-white p-4 hover:border-brand-600 sm:grid-cols-[1fr_auto] dark:border-slate-800 dark:bg-slate-900">
                <span className="font-semibold">{o.orderNo} · {o.firstName ?? "Order"}{o.items > 1 ? ` +${o.items - 1}` : ""}</span>
                <span className="text-sm font-semibold sm:text-right">{money(o.total)}</span>
                <span className="text-sm text-slate-500">{dateOnly(o.placedAt)} · {o.statusLabel}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function MyOrder() {
  const { orderNo = "" } = useParams();
  const { data, error, loading, reload } = useLoad<OrderData>(`/account/orders/${orderNo}`, [orderNo]);
  useDocumentTitle(`Order ${orderNo}`);
  if (error instanceof ApiError && error.status === 404) return <Empty title="We could not find this order" action={<LinkButton to="/account/orders" variant="outline">Back to orders</LinkButton>} />;
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading || !data) return <Loading rows={4} />;
  return (
    <div className="grid gap-4">
      <Crumbs items={[{ label: "Account", to: "/account" }, { label: "Orders", to: "/account/orders" }, { label: orderNo }]} />
      <OrderDetail order={data} onChanged={reload} />
    </div>
  );
}

function Addresses() {
  const { data, error, loading, reload } = useLoad<{ addresses: { id: string; label: string; full_name: string; phone: string; address_line: string; district: string; area: string; postal_code: string; instructions: string; is_default: number }[] }>("/account/addresses");
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [msg, setMsg] = useState("");
  const remove = async (id: string) => {
    if (!confirm("Remove this address?")) return;
    try { await del(`/account/addresses/${id}`); setMsg("Address removed."); reload(); } catch (err) { setMsg(errText(err)); }
  };
  useDocumentTitle("Addresses");
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading || !data) return <Loading />;
  return (
    <div className="grid gap-4">
      <PageTitle title="Addresses"><Button onClick={() => setEditing("new")}>Add address</Button></PageTitle>
      {msg && <Notice>{msg}</Notice>}
      {editing && <AddressForm address={editing === "new" ? null : data.addresses.find((a) => a.id === editing) ?? null} onDone={() => { setEditing(null); reload(); }} onCancel={() => setEditing(null)} />}
      {data.addresses.length === 0 && !editing && <Empty title="No saved addresses">Save an address to check out faster.</Empty>}
      <ul className="grid gap-3 sm:grid-cols-2">
        {data.addresses.map((a) => (
          <li key={a.id}><Card className="grid gap-1 text-sm">
            <p className="font-semibold">{a.label}{a.is_default ? <Badge tone="green">Default</Badge> : null}</p>
            <p>{a.full_name} · {a.phone}</p><p>{a.address_line}, {a.area}, {a.district}{a.postal_code ? ` ${a.postal_code}` : ""}</p>
            <div className="mt-2 flex gap-3"><button className="text-brand-600 underline" onClick={() => setEditing(a.id)}>Edit</button><button className="text-red-700 underline" onClick={() => remove(a.id)}>Remove</button></div>
          </Card></li>
        ))}
      </ul>
    </div>
  );
}

function AddressForm({ address, onDone, onCancel }: { address: { id: string; label: string; full_name: string; phone: string; address_line: string; district: string; area: string; postal_code: string; instructions: string; is_default: number } | null; onDone: () => void; onCancel: () => void }) {
  const [v, setV] = useState({ label: address?.label ?? "Home", fullName: address?.full_name ?? "", phone: address?.phone ?? "", addressLine: address?.address_line ?? "", district: address?.district ?? "", area: address?.area ?? "", postalCode: address?.postal_code ?? "", instructions: address?.instructions ?? "", isDefault: Boolean(address?.is_default) });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const areas = LOCATIONS[v.district] ?? [];
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErrors({}); setErr(null);
    try {
      if (address) await put(`/account/addresses/${address.id}`, v);
      else await post("/account/addresses", v);
      onDone();
    } catch (x) { setErrors(fieldErrors(x)); setErr(x); } finally { setBusy(false); }
  };
  return (
    <Card>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        {err ? <div className="sm:col-span-2"><ErrorBox error={err} /></div> : null}
        <Field label="Label" error={errors.label}><Input value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} required /></Field>
        <Field label="Full name" error={errors.fullName}><Input value={v.fullName} onChange={(e) => setV({ ...v, fullName: e.target.value })} required /></Field>
        <Field label="Mobile" error={errors.phone}><Input inputMode="tel" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} required /></Field>
        <Field label="District" error={errors.district}><Select value={v.district} onChange={(e) => setV({ ...v, district: e.target.value, area: "" })} required><option value="">Choose</option>{DISTRICTS.map((d) => <option key={d}>{d}</option>)}</Select></Field>
        <Field label="City or upazila" error={errors.area}><Select value={v.area} onChange={(e) => setV({ ...v, area: e.target.value })} required disabled={!areas.length}><option value="">Choose</option>{areas.map((a) => <option key={a}>{a}</option>)}</Select></Field>
        <Field label="Postal code" error={errors.postalCode}><Input inputMode="numeric" maxLength={4} value={v.postalCode} onChange={(e) => setV({ ...v, postalCode: e.target.value })} /></Field>
        <div className="sm:col-span-2"><Field label="Address" error={errors.addressLine}><Input value={v.addressLine} onChange={(e) => setV({ ...v, addressLine: e.target.value })} required minLength={5} /></Field></div>
        <label className="flex min-h-11 items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="size-5" checked={v.isDefault} onChange={(e) => setV({ ...v, isDefault: e.target.checked })} /> Use as my default address</label>
        <div className="flex gap-2 sm:col-span-2"><Button type="submit" busy={busy}>Save address</Button><Button variant="outline" onClick={onCancel}>Cancel</Button></div>
      </form>
    </Card>
  );
}

function Wishlist() {
  const { data, error, loading, reload } = useLoad<{ items: CardItem[] }>("/account/wishlist");
  useDocumentTitle("Wishlist");
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading || !data) return <Loading />;
  return (
    <>
      <PageTitle title="Wishlist" />
      {data.items.length === 0 ? <Empty title="Your wishlist is empty" action={<LinkButton to="/products" variant="outline">Browse products</LinkButton>}>Tap the heart on a product to save it here.</Empty> : <Grid>{data.items.map((p) => <ProductCard key={p.id} p={p} />)}</Grid>}
    </>
  );
}

function Reviews() {
  const mine = useLoad<{ reviews: { id: string; product_name: string; product_slug: string; rating: number; title: string; status: string; moderation_note: string }[] }>("/account/reviews");
  const todo = useLoad<{ items: { order_item_id: string; order_no: string; product_name: string; product_slug: string; imageUrl: string | null }[] }>("/account/reviewable");
  const [active, setActive] = useState<string | null>(null);
  const [done, setDone] = useState("");
  useDocumentTitle("Reviews");
  const error = mine.error ?? todo.error;
  if (error) return <ErrorBox error={error} retry={() => { mine.reload(); todo.reload(); }} />;
  if (!mine.data || !todo.data) return <Loading />;
  return (
    <div className="grid gap-5">
      <PageTitle title="Reviews" />
      {done && <Notice>{done}</Notice>}
      <Card className="grid gap-3">
        <h2 className="font-bold">Write a review</h2>
        <p className="text-sm text-slate-500">Only items from a delivered order can be reviewed. Each purchase can be reviewed once.</p>
        {todo.data.items.length === 0 ? <p className="text-sm">Nothing to review right now.</p> : (
          <ul className="grid gap-3">
            {todo.data.items.map((i) => (
              <li key={i.order_item_id} className="grid gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2"><span>{i.product_name} <span className="text-xs text-slate-500">· {i.order_no}</span></span><Button variant="outline" className="min-h-9" onClick={() => setActive(active === i.order_item_id ? null : i.order_item_id)}>{active === i.order_item_id ? "Close" : "Review"}</Button></div>
                {active === i.order_item_id && <ReviewForm orderItemId={i.order_item_id} onDone={() => { setActive(null); setDone("Thanks. Your review is waiting for approval."); todo.reload(); mine.reload(); }} />}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card className="grid gap-3">
        <h2 className="font-bold">Your reviews</h2>
        {mine.data.reviews.length === 0 ? <p className="text-sm text-slate-500">You have not written any reviews.</p> : mine.data.reviews.map((r) => (
          <div key={r.id} className="grid gap-1 border-b border-slate-100 pb-3 last:border-0 dark:border-slate-800">
            <p className="font-medium">{r.product_name} · {"★".repeat(r.rating)}</p>
            <p className="text-sm">{r.title}</p>
            <p className="text-xs text-slate-500">{r.status === "pending" ? "Waiting for approval" : r.status === "approved" ? "Published" : `Not published${r.moderation_note ? `: ${r.moderation_note}` : ""}`}</p>
          </div>
        ))}
      </Card>
    </div>
  );
}

function ReviewForm({ orderItemId, onDone }: { orderItemId: string; onDone: () => void }) {
  const [rating, setRating] = useState(5);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErrors({}); setErr(null);
    try { await post("/reviews", { orderItemId, rating, title, body }); onDone(); } catch (x) { setErrors(fieldErrors(x)); setErr(x); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="grid gap-3 rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60" noValidate>
      {err ? <ErrorBox error={err} /> : null}
      <Field label="Rating"><Select value={rating} onChange={(e) => setRating(Number(e.target.value))}>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} star{n > 1 ? "s" : ""}</option>)}</Select></Field>
      <Field label="Title" error={errors.title}><Input value={title} onChange={(e) => setTitle(e.target.value)} required minLength={2} maxLength={120} /></Field>
      <Field label="Review" error={errors.body} hint="At least 10 characters"><Textarea value={body} onChange={(e) => setBody(e.target.value)} required minLength={10} maxLength={2000} /></Field>
      <Button type="submit" busy={busy} disabled={body.trim().length < 10 || !title.trim()}>Submit review</Button>
    </form>
  );
}

function Profile() {
  const { user, refresh } = useSession();
  const [name, setName] = useState(user?.fullName ?? "");
  const [phone, setPhone] = useState(user?.phone ?? "");
  const [msg, setMsg] = useState<{ tone: "green" | "red"; text: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pw, setPw] = useState({ currentPassword: "", newPassword: "" });
  useDocumentTitle("Profile");
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setErrors({});
    try { await patch("/account/profile", { fullName: name, phone }); await refresh(); setMsg({ tone: "green", text: "Profile saved." }); } catch (err) { setErrors(fieldErrors(err)); setMsg({ tone: "red", text: errText(err) }); }
  };
  const changePw = async (e: FormEvent) => {
    e.preventDefault();
    setErrors({});
    try { await post("/account/password", pw); setPw({ currentPassword: "", newPassword: "" }); setMsg({ tone: "green", text: "Password changed. Other devices were signed out." }); } catch (err) { setErrors(fieldErrors(err)); setMsg({ tone: "red", text: errText(err) }); }
  };
  return (
    <div className="grid gap-5">
      <PageTitle title="Profile" />
      {msg && <Notice tone={msg.tone === "red" ? "red" : "green"}>{msg.text}</Notice>}
      <Card>
        <form onSubmit={save} className="grid gap-4 sm:max-w-lg" noValidate>
          <Field label="Full name" error={errors.fullName}><Input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} /></Field>
          <Field label="Email"><Input value={user?.email ?? ""} disabled readOnly /></Field>
          <Field label="Mobile" error={errors.phone}><Input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
          <Button type="submit" className="justify-self-start">Save profile</Button>
        </form>
      </Card>
      <Card>
        <form onSubmit={changePw} className="grid gap-4 sm:max-w-lg" noValidate>
          <h2 className="font-bold">Change password</h2>
          <Field label="Current password" error={errors.currentPassword}><Input type="password" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} required /></Field>
          <Field label="New password" hint="At least 10 characters" error={errors.newPassword}><Input type="password" autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} required minLength={10} /></Field>
          <Button type="submit" className="justify-self-start" disabled={pw.newPassword.length < 10}>Change password</Button>
        </form>
      </Card>
      <SignOut />
    </div>
  );
}

function SignOut() {
  const { refresh } = useSession();
  const nav = useNavigate();
  return <Button variant="outline" className="justify-self-start" onClick={async () => { await post("/auth/logout"); await refresh(); nav("/"); }}>Sign out</Button>;
}

/* ------------------------------------------------------------------ guest tracking */

export function TrackPage() {
  useDocumentTitle("Track your order");
  const [sp] = useSearchParams();
  const location = useLocation() as { state?: { orderNo?: string; token?: string | null } };
  const [orderNo, setOrderNo] = useState(sp.get("order") ?? location.state?.orderNo ?? "");
  const [phone, setPhone] = useState("");
  const [token, setToken] = useState<string | null>(location.state?.token ?? null);
  const [order, setOrder] = useState<OrderData | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const placed = sp.get("placed") === "1";

  const load = async (t: string) => {
    setBusy(true);
    setError(null);
    try { setOrder(await get<OrderData>(`/orders/${encodeURIComponent(orderNo.trim())}?token=${encodeURIComponent(t)}`)); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  useEffect(() => { if (token && orderNo) void load(token); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const lookup = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErrors({}); setError(null);
    try {
      const r = await post<{ accessToken: string; orderNo: string }>("/orders/lookup", { orderNo: orderNo.trim(), phone: phone.replace(/\s/g, "") });
      setToken(r.accessToken);
      setOrder(await get<OrderData>(`/orders/${encodeURIComponent(r.orderNo)}?token=${encodeURIComponent(r.accessToken)}`));
    } catch (err) {
      setErrors(fieldErrors(err));
      setError(err instanceof ApiError && err.status === 404 ? new Error("We could not find an order with that number and mobile.") : err);
    } finally { setBusy(false); }
  };

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-5">
      <PageTitle title="Track your order" />
      {placed && <Notice>Thank you. Your order is placed. Keep this page or note your order number.</Notice>}
      {!order && (
        <Card>
          <form onSubmit={lookup} className="grid gap-4 sm:grid-cols-2" noValidate>
            <Field label="Order number" error={errors.orderNo} hint="For example ZD-XXXXXX"><Input value={orderNo} onChange={(e) => setOrderNo(e.target.value)} required /></Field>
            <Field label="Mobile used for the order" error={errors.phone}><Input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} required /></Field>
            <div className="sm:col-span-2"><Button type="submit" busy={busy}>Find my order</Button></div>
          </form>
          <p className="mt-3 text-sm text-slate-500">Signed in? Your orders are on <Link to="/account/orders" className="text-brand-600 underline">My orders</Link>.</p>
        </Card>
      )}
      {error ? <ErrorBox error={error} retry={token ? () => load(token) : undefined} /> : null}
      {busy && !order && <Loading rows={2} />}
      {order && <OrderDetail order={order} token={token ?? undefined} onChanged={() => token && load(token)} />}
    </div>
  );
}

