import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Loading, Notice, PageTitle, Select, Pager } from "../../components/ui";
import { ApiError, fieldErrors, get, post, put } from "../../lib/api";
import { dateTime, money } from "../../lib/format";
import { OrderDetail, type OrderData } from "../Account";
import { STATUS_TONE, TableWrap, td, th, useListQuery } from "./shared";
import { errText } from "../Storefront";
import { DELIVERY_STATES, ORDER_STATUSES, PAYMENT_STATUSES, STAFF_CANCEL_REASONS } from "../../../shared/domain";


export function OrdersPage() {
  const list = useListQuery("/console/orders", { q: "", status: "", payment: "" });
  const data = list.data as { items: any[]; total: number; page: number; pages: number } | null;
  const [q, setQ] = useState("");
  return (
    <div className="grid gap-4">
      <PageTitle title="Orders" />
      <div className="flex flex-wrap gap-2">
        <Input aria-label="Search orders" placeholder="Order number, name or phone" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-sm" />
        <Button variant="outline" onClick={() => list.setQ({ ...list.q, q })}>Search</Button>
        <Select aria-label="Status" className="!w-auto" value={list.q.status} onChange={(e) => list.setQ({ ...list.q, status: e.target.value })}>
          <option value="">Any status</option>{ORDER_STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
        </Select>
        <Select aria-label="Payment" className="!w-auto" value={list.q.payment} onChange={(e) => list.setQ({ ...list.q, payment: e.target.value })}>
          <option value="">Any payment</option>{PAYMENT_STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
        </Select>
      </div>
      {list.error ? <ErrorBox error={list.error} retry={list.reload} /> : list.loading || !data ? <Loading /> : data.items.length === 0 ? <Empty title="No orders match" /> : (
        <>
          <TableWrap>
            <thead><tr><th className={th}>Order</th><th className={th}>Placed</th><th className={th}>Customer</th><th className={th}>Status</th><th className={th}>Payment</th><th className={th}>Total</th></tr></thead>
            <tbody>{data.items.map((o) => (
              <tr key={o.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                <td className={td}><Link className="font-semibold text-brand-600" to={`/console/orders/${o.order_no}`}>{o.order_no}</Link>{o.pending_payments > 0 && <Badge tone="amber">{o.pending_payments} to verify</Badge>}</td>
                <td className={td}>{dateTime(o.placed_at)}</td>
                <td className={td}>{o.customer_name}<div className="text-xs text-slate-500">{o.customer_phone} · {o.district}</div></td>
                <td className={td}><Badge tone={STATUS_TONE[o.status] ?? "slate"}>{o.status.replace(/_/g, " ")}</Badge></td>
                <td className={td}>{o.payment_status.replace(/_/g, " ")}<div className="text-xs text-slate-500">{money(o.verified_paid_minor)} verified</div></td>
                <td className={td}>{money(o.total_minor)}</td>
              </tr>
            ))}</tbody>
          </TableWrap>
          <Pager page={data.page} pages={data.pages} onChange={list.setPage} />
        </>
      )}
    </div>
  );
}

export function OrderDetailPage() {
  const { ref = "" } = useParams();
  const { data, error, loading, reload } = useLoadOrder(ref);
  if (error instanceof ApiError && error.status === 404) return <Empty title="Order not found" action={<Link to="/console/orders" className="text-brand-600">All orders</Link>} />;
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading || !data) return <Loading rows={5} />;
  return (
    <div className="grid gap-5">
      <PageTitle title={`Order ${data.orderNo}`}><Link to="/console/orders" className="text-sm text-brand-600">All orders</Link></PageTitle>
      <StaffPanel data={data} onChanged={reload} />
      <OrderDetail order={data as unknown as OrderData} onChanged={reload} staff />
    </div>
  );
}

function useLoadOrder(ref: string) {
  const [state, setState] = useState<{ data: any; error: unknown; loading: boolean }>({ data: null, error: null, loading: true });
  const run = () => {
    setState((s) => ({ ...s, loading: true }));
    get(`/console/orders/${encodeURIComponent(ref)}`)
      .then((d) => setState({ data: d, error: null, loading: false }))
      .catch((e) => setState({ data: null, error: e, loading: false }));
  };
  useEffect(() => { run(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [ref]);
  return { ...state, reload: run };
}

/** Everything that changes an order: status, payments, COD, shipment, returns, refunds and notes. Staff only. */
function StaffPanel({ data, onChanged }: { data: any; onChanged: () => void }) {
  const [msg, setMsg] = useState<{ tone: "green" | "red"; text: string } | null>(null);
    const id = data.orderId as string;
  const pending = (data.payment?.payments ?? []).filter((p: any) => p.status === "pending");
  return (
    <div className="grid gap-5">
      {msg && <Notice tone={msg.tone === "red" ? "red" : "green"}>{msg.text}</Notice>}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="grid gap-3">
          <h2 className="font-bold">Move order forward</h2>
          <StatusForm id={id} next={data.actions?.nextStatuses ?? []} onDone={(t) => { setMsg({ tone: "green", text: t }); onChanged(); }} onErr={(e) => setMsg({ tone: "red", text: errText(e) })} />
          <NoteForm id={id} onDone={() => { setMsg({ tone: "green", text: "Note saved." }); onChanged(); }} onErr={(e) => setMsg({ tone: "red", text: errText(e) })} />
          {!["cancelled", "refunded", "completed"].includes(data.status) && <CancelForm id={id} onDone={() => { setMsg({ tone: "green", text: "Order cancelled and stock restored." }); onChanged(); }} onErr={(e) => setMsg({ tone: "red", text: errText(e) })} />}
        </Card>
        <Card className="grid gap-3">
          <h2 className="font-bold">Payments</h2>
          <p className="text-sm">Total {money(data.totals.total)} · verified {money(data.totals.verifiedPaid)} · due {money(data.totals.due)}</p>
          {(data.payment?.payments ?? []).length === 0 && <p className="text-sm text-slate-500">No payment records yet.</p>}
          <ul className="grid gap-3">
            {(data.payment?.payments ?? []).map((p: any) => (
              <li key={p.id} className="grid gap-2 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
                <div className="flex flex-wrap justify-between gap-2"><span>{p.kind} · {p.methodLabel ?? p.method} · {money(p.amount)}</span><Badge tone={p.status === "verified" ? "green" : p.status === "pending" ? "amber" : "red"}>{p.status}</Badge></div>
                <p className="text-slate-600 dark:text-slate-300">Ref {p.reference || "—"}{p.senderNumber ? ` · from ${p.senderNumber}` : ""}{p.note ? ` · ${p.note}` : ""}</p>
                {p.hasProof && <a className="text-brand-600 underline" href={`/api/console/payments/${p.id}/proof`} target="_blank" rel="noreferrer">View proof</a>}
                {p.status === "pending" && <PaymentDecision id={id} paymentId={p.id} amount={p.amount} onDone={() => { setMsg({ tone: "green", text: "Payment decision saved." }); onChanged(); }} onErr={(e) => setMsg({ tone: "red", text: errText(e) })} />}
              </li>
            ))}
          </ul>
          {pending.length > 0 && <p className="text-xs text-slate-500">Verify a payment only after you see the money in your wallet or bank.</p>}
          {data.payment?.method === "cod" && !["cancelled", "refunded"].includes(data.status) && (
            <CodForm id={id} due={data.totals.due} onDone={() => { setMsg({ tone: "green", text: "Cash collection recorded." }); onChanged(); }} onErr={(e) => setMsg({ tone: "red", text: errText(e) })} />
          )}
        </Card>
        <Card className="grid gap-3">
          <h2 className="font-bold">Shipment</h2>
          <ShipmentForm id={id} current={data.shipment} onDone={() => { setMsg({ tone: "green", text: "Shipment saved." }); onChanged(); }} onErr={(e) => setMsg({ tone: "red", text: errText(e) })} />
        </Card>
        <Card className="grid gap-3">
          <h2 className="font-bold">Refund</h2>
          <RefundForm id={id} max={data.totals.verifiedPaid - data.totals.refunded} onDone={() => { setMsg({ tone: "green", text: "Refund recorded." }); onChanged(); }} onErr={(e) => setMsg({ tone: "red", text: errText(e) })} />
        </Card>
        <Card className="grid gap-3 lg:col-span-2">
          <h2 className="font-bold">Returns</h2>
          {(data.returns ?? []).length === 0 ? <p className="text-sm text-slate-500">No return requests.</p> : (data.returns ?? []).map((r: any) => (
            <ReturnRow key={r.id} id={id} r={r} onDone={() => { setMsg({ tone: "green", text: "Return updated." }); onChanged(); }} onErr={(e) => setMsg({ tone: "red", text: errText(e) })} />
          ))}
        </Card>
        <Card className="grid gap-2 lg:col-span-2">
          <h2 className="font-bold">Internal notes</h2>
          <p className="text-xs text-slate-500">Visible to staff only. Customers never see these.</p>
          {(data.internalNotes ?? []).length === 0 ? <p className="text-sm text-slate-500">No notes yet.</p> : (data.internalNotes ?? []).map((n: any, i: number) => <p key={i} className="text-sm">{n.note} <span className="text-xs text-slate-500">· {dateTime(n.createdAt)}</span></p>)}
        </Card>
      </div>
    </div>
  );
}

function StatusForm({ id, next, onDone, onErr }: { id: string; next: string[]; onDone: (t: string) => void; onErr: (e: unknown) => void }) {
  const [to, setTo] = useState(next[0] ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  if (next.length === 0) return <p className="text-sm text-slate-500">No further status changes are allowed from here.</p>;
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await post(`/console/orders/${id}/status`, { to, note }); onDone(`Status changed to ${to.replace(/_/g, " ")}.`); setNote(""); } catch (x) { onErr(x); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
      <Field label="Next status"><Select value={to} onChange={(e) => setTo(e.target.value)}>{next.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}</Select></Field>
      <Field label="Note for the customer (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></Field>
      <div className="self-end"><Button type="submit" busy={busy}>Update status</Button></div>
    </form>
  );
}

function NoteForm({ id, onDone, onErr }: { id: string; onDone: () => void; onErr: (e: unknown) => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => { e.preventDefault(); setBusy(true); try { await post(`/console/orders/${id}/note`, { note }); setNote(""); onDone(); } catch (x) { onErr(x); } finally { setBusy(false); } };
  return (
    <form onSubmit={submit} className="grid gap-2 sm:grid-cols-[1fr_auto]">
      <Field label="Add an internal note"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
      <div className="self-end"><Button type="submit" variant="outline" busy={busy} disabled={!note.trim()}>Add note</Button></div>
    </form>
  );
}

function CancelForm({ id, onDone, onErr }: { id: string; onDone: () => void; onErr: (e: unknown) => void }) {
  const [reason, setReason] = useState<string>(STAFF_CANCEL_REASONS[0]);
  const [busy, setBusy] = useState(false);
  const submit = async () => { setBusy(true); try { await post(`/console/orders/${id}/cancel`, { reason }); onDone(); } catch (x) { onErr(x); } finally { setBusy(false); } };
  return (
    <div className="grid gap-2 border-t border-slate-200 pt-3 dark:border-slate-800 sm:grid-cols-[1fr_auto]">
      <Field label="Cancel reason"><Select value={reason} onChange={(e) => setReason(e.target.value)}>{STAFF_CANCEL_REASONS.map((r) => <option key={r}>{r}</option>)}</Select></Field>
      <div className="self-end"><Button variant="danger" busy={busy} onClick={submit}>Cancel order</Button></div>
    </div>
  );
}

function PaymentDecision({ id, paymentId, amount, onDone, onErr }: { id: string; paymentId: string; amount: number; onDone: () => void; onErr: (e: unknown) => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const decide = async (decision: "verify" | "reject") => {
    setBusy(true);
    try { await post(`/console/orders/${id}/payments/${paymentId}`, { decision, amount, note }); onDone(); } catch (x) { onErr(x); } finally { setBusy(false); }
  };
  return (
    <div className="grid gap-2">
      <Input aria-label="Decision note" placeholder="Note (required when rejecting)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
      <div className="flex gap-2">
        <Button busy={busy} onClick={() => decide("verify")}>Verify payment</Button>
        <Button variant="danger" busy={busy} disabled={!note.trim()} onClick={() => decide("reject")}>Reject</Button>
      </div>
    </div>
  );
}

function CodForm({ id, due, onDone, onErr }: { id: string; due: number; onDone: () => void; onErr: (e: unknown) => void }) {
  const [amount, setAmount] = useState(String(due / 100));
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => { e.preventDefault(); setBusy(true); try { await post(`/console/orders/${id}/cod`, { amount: Math.round(Number(amount) * 100) }); onDone(); } catch (x) { onErr(x); } finally { setBusy(false); } };
  return (
    <form onSubmit={submit} className="grid gap-2 border-t border-slate-200 pt-3 dark:border-slate-800 sm:grid-cols-[1fr_auto]">
      <Field label="Cash collected on delivery (৳)"><Input type="number" min={1} value={amount} onChange={(e) => setAmount(e.target.value)} required /></Field>
      <div className="self-end"><Button type="submit" busy={busy}>Record cash</Button></div>
    </form>
  );
}

function ShipmentForm({ id, current, onDone, onErr }: { id: string; current: any; onDone: () => void; onErr: (e: unknown) => void }) {
  const [v, setV] = useState({ method: current?.method ?? "courier", courierId: current?.courierId ?? "", consignmentNo: current?.consignmentNo ?? "", shipmentDate: current?.shipmentDate ? new Date(current.shipmentDate).toISOString().slice(0, 10) : "", deliveryState: current?.state ?? "pending" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    try {
      await put(`/console/orders/${id}/shipment`, { ...v, shipmentDate: v.shipmentDate ? new Date(v.shipmentDate).getTime() : null, eta: "" });
      onDone();
    } catch (x) { if (x instanceof ApiError) setErrors(fieldErrors(x)); onErr(x); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2" noValidate>
      <Field label="Method"><Select value={v.method} onChange={(e) => setV({ ...v, method: e.target.value })}><option value="courier">Courier</option><option value="pickup">Store pickup</option></Select></Field>
      <Field label="Courier ID"><Input value={v.courierId} onChange={(e) => setV({ ...v, courierId: e.target.value })} maxLength={40} /></Field>
      <Field label="Consignment or tracking number" error={errors.consignmentNo}><Input value={v.consignmentNo} onChange={(e) => setV({ ...v, consignmentNo: e.target.value })} maxLength={60} /></Field>
      <Field label="Dispatch date"><Input type="date" value={v.shipmentDate} onChange={(e) => setV({ ...v, shipmentDate: e.target.value })} /></Field>
      <Field label="Delivery state"><Select value={v.deliveryState} onChange={(e) => setV({ ...v, deliveryState: e.target.value })}>{DELIVERY_STATES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}</Select></Field>
      <div className="self-end"><Button type="submit" busy={busy}>Save shipment</Button></div>
    </form>
  );
}

function RefundForm({ id, max, onDone, onErr }: { id: string; max: number; onDone: () => void; onErr: (e: unknown) => void }) {
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await post(`/console/orders/${id}/refund`, { amount: Math.round(Number(amount) * 100), note }); setAmount(""); setNote(""); onDone(); } catch (x) { onErr(x); } finally { setBusy(false); }
  };
  if (max <= 0) return <p className="text-sm text-slate-500">Nothing verified to refund.</p>;
  return (
    <form onSubmit={submit} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
      <Field label={`Amount (up to ${money(max)})`}><Input type="number" min={1} value={amount} onChange={(e) => setAmount(e.target.value)} required /></Field>
      <Field label="Reason"><Input value={note} onChange={(e) => setNote(e.target.value)} minLength={3} maxLength={300} required /></Field>
      <div className="self-end"><Button type="submit" variant="danger" busy={busy}>Record refund</Button></div>
    </form>
  );
}

function ReturnRow({ id, r, onDone, onErr }: { id: string; r: any; onDone: () => void; onErr: (e: unknown) => void }) {
  const [busy, setBusy] = useState(false);
  const act = async (action: "approve" | "reject" | "receive") => {
    setBusy(true);
    try { await post(`/console/orders/${id}/returns/${action}`, { restock: action === "receive" ? true : undefined }); onDone(); } catch (x) { onErr(x); } finally { setBusy(false); }
  };
  return (
    <div className="grid gap-2 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
      <p><b>{r.reason}</b> · {String(r.status).replace(/_/g, " ")} · {dateTime(r.createdAt)}</p>
      <p className="text-slate-600 dark:text-slate-300">{r.details}</p>
      <div className="flex flex-wrap gap-2">
        {r.status === "requested" && <><Button busy={busy} className="min-h-9" onClick={() => act("approve")}>Approve</Button><Button variant="outline" busy={busy} className="min-h-9" onClick={() => act("reject")}>Reject</Button></>}
        {r.status === "approved" && <Button busy={busy} className="min-h-9" onClick={() => act("receive")}>Item received, restock</Button>}
      </div>
    </div>
  );
}

export function PaymentsPage() {
  const list = useListQuery("/console/payments", { status: "pending" });
  const data = list.data as { items: any[] } | null;
  return (
    <div className="grid gap-4">
      <PageTitle title="Payments to verify"><Select aria-label="Show" className="!w-auto" value={list.q.status} onChange={(e) => list.setQ({ status: e.target.value })}><option value="pending">Waiting for review</option><option value="all">All payments</option></Select></PageTitle>
      {list.error ? <ErrorBox error={list.error} retry={list.reload} /> : list.loading || !data ? <Loading /> : data.items.length === 0 ? <Empty title="Nothing waiting for review">New payment details appear here as customers submit them.</Empty> : (
        <TableWrap>
          <thead><tr><th className={th}>Order</th><th className={th}>Method</th><th className={th}>Amount</th><th className={th}>Reference</th><th className={th}>Status</th><th className={th}>Submitted</th></tr></thead>
          <tbody>{data.items.map((p) => (
            <tr key={p.id}>
              <td className={td}><Link className="text-brand-600" to={`/console/orders/${p.order_no}`}>{p.order_no}</Link><div className="text-xs text-slate-500">{p.customer_name}</div></td>
              <td className={td}>{p.method} · {p.kind}{p.hasProof ? " · proof attached" : ""}</td>
              <td className={td}>{money(p.amount_minor)}</td>
              <td className={td}><code className="text-xs">{p.reference || "—"}</code>{p.sender_number && <div className="text-xs text-slate-500">from {p.sender_number}</div>}</td>
              <td className={td}><Badge tone={p.status === "pending" ? "amber" : p.status === "verified" ? "green" : "red"}>{p.status}</Badge></td>
              <td className={td}>{dateTime(p.submitted_at)}</td>
            </tr>
          ))}</tbody>
        </TableWrap>
      )}
    </div>
  );
}

export function ReturnsPage() {
  const list = useListQuery("/console/returns", { status: "" });
  const data = list.data as { items: any[] } | null;
  return (
    <div className="grid gap-4">
      <PageTitle title="Returns">
        <Select aria-label="Status" className="!w-auto" value={list.q.status} onChange={(e) => list.setQ({ status: e.target.value })}><option value="">Open and closed</option><option value="requested">Requested</option><option value="approved">Approved</option><option value="received">Received</option><option value="refunded">Refunded</option><option value="rejected">Rejected</option></Select>
      </PageTitle>
      {list.error ? <ErrorBox error={list.error} retry={list.reload} /> : list.loading || !data ? <Loading /> : data.items.length === 0 ? <Empty title="No return requests" /> : (
        <TableWrap>
          <thead><tr><th className={th}>Order</th><th className={th}>Reason</th><th className={th}>Status</th><th className={th}>Requested</th><th className={th}>Evidence</th></tr></thead>
          <tbody>{data.items.map((r) => (
            <tr key={r.id}>
              <td className={td}><Link className="text-brand-600" to={`/console/orders/${r.order_no}`}>{r.order_no}</Link><div className="text-xs text-slate-500">{r.customer_name}</div></td>
              <td className={td}>{r.reason}<div className="text-xs text-slate-500">{r.details}</div></td>
              <td className={td}><Badge>{r.status}</Badge></td>
              <td className={td}>{dateTime(r.created_at)}</td>
              <td className={td}>{r.hasEvidence ? <a className="text-brand-600 underline" href={`/api/console/returns/${r.id}/evidence`} target="_blank" rel="noreferrer">View</a> : "—"}</td>
            </tr>
          ))}</tbody>
        </TableWrap>
      )}
    </div>
  );
}

