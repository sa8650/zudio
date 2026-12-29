import { Link } from "react-router";
import { Card, ErrorBox, Loading, PageTitle } from "../../components/ui";
import { money } from "../../lib/format";
import { Stat, STATUS_TONE, useLoad } from "./shared";
import { Badge } from "../../components/ui";

interface Dash {
  today: { orders: number; revenue: number; verifiedPaid: number };
  series: { day: string; orders: number; revenue: number }[];
  statusCounts: { status: string; n: number }[];
  paymentMix: { method: string; n: number }[];
  topProducts: { product_name: string; units: number; revenue: number }[];
  queues: Record<string, number>;
  newCustomers30: number;
  generatedAt: number;
}

export function OverviewPage() {
  const { data, error, loading, reload } = useLoad<Dash>("/console/dashboard");
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading || !data) return <Loading rows={5} />;
  const max = Math.max(1, ...data.series.map((s) => s.revenue));
  return (
    <div className="grid gap-6">
      <PageTitle title="Overview"><span className="text-xs text-slate-500">Dhaka time · updated {new Date(data.generatedAt).toLocaleTimeString("en-BD", { timeZone: "Asia/Dhaka" })}</span></PageTitle>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Orders today" value={data.today.orders} />
        <Stat label="Revenue today" value={money(data.today.revenue)} hint="Excludes cancelled orders" />
        <Stat label="Verified payments today" value={money(data.today.verifiedPaid)} />
        <Stat label="New customers (30 days)" value={data.newCustomers30} />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Queue to="/console/payments" label="Payments to verify" n={data.queues.pendingPayments ?? 0} />
        <Queue to="/console/returns" label="Open returns" n={data.queues.openReturns ?? 0} />
        <Queue to="/console/inventory?filter=low" label="Low stock items" n={data.queues.lowStock ?? 0} />
        <Queue to="/console/service" label="Reviews to moderate" n={data.queues.pendingReviews ?? 0} />
        <Queue to="/console/service" label="Open support tickets" n={data.queues.openTickets ?? 0} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="grid gap-3">
          <h2 className="font-bold">Revenue, last 30 days</h2>
          {data.series.length === 0 ? <p className="text-sm text-slate-500">No orders yet.</p> : (
            <ul className="grid gap-1" aria-label="Daily revenue">
              {data.series.slice(-14).map((s) => (
                <li key={s.day} className="grid grid-cols-[88px_1fr_auto] items-center gap-2 text-xs">
                  <span className="text-slate-500">{s.day}</span>
                  <span className="h-3 rounded bg-brand-600/80" style={{ width: `${Math.max(2, (s.revenue / max) * 100)}%` }} />
                  <span>{money(s.revenue)} · {s.orders}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card className="grid gap-3">
          <h2 className="font-bold">Order status</h2>
          <div className="flex flex-wrap gap-2">{data.statusCounts.map((s) => <Badge key={s.status} tone={STATUS_TONE[s.status] ?? "slate"}>{s.status.replace(/_/g, " ")}: {s.n}</Badge>)}</div>
          <h2 className="pt-2 font-bold">Payment methods (30 days)</h2>
          <div className="flex flex-wrap gap-2">{data.paymentMix.map((m) => <Badge key={m.method}>{m.method}: {m.n}</Badge>)}</div>
        </Card>
        <Card className="grid gap-2 lg:col-span-2">
          <h2 className="font-bold">Top products (30 days)</h2>
          {data.topProducts.length === 0 ? <p className="text-sm text-slate-500">No sales in the last 30 days.</p> : (
            <ol className="grid gap-1 text-sm">
              {data.topProducts.map((p, i) => <li key={p.product_name + i} className="flex justify-between gap-3"><span>{i + 1}. {p.product_name}</span><span>{p.units} sold · {money(p.revenue)}</span></li>)}
            </ol>
          )}
        </Card>
      </div>
    </div>
  );
}

function Queue({ to, label, n }: { to: string; label: string; n: number }) {
  return (
    <Link to={to} className="rounded-xl border border-slate-200 bg-white p-4 hover:border-brand-600 dark:border-slate-800 dark:bg-slate-900">
      <p className="text-2xl font-bold">{n}</p><p className="text-xs text-slate-500">{label}</p>
    </Link>
  );
}
