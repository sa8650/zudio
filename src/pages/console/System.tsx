import { Badge, Button, Card, ErrorBox, Loading, PageTitle } from "../../components/ui";
import { dateTime } from "../../lib/format";
import { Stat, useLoad } from "./shared";

interface Health {
  database: { ok: boolean; pendingMigrations: string[] };
  storage: { ok: boolean };
  config: { key: string; kind: string; required: boolean; state: "ready" | "missing" | "invalid"; message: string }[];
  email: { failedLast24h: number };
  activity: { ordersLast24h: number };
  checkedAt: number;
}

export function SystemPage() {
  const { data, error, loading, reload } = useLoad<Health>("/console/health", []);
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading || !data) return <Loading rows={4} />;
  const problems = data.config.filter((c) => c.required && c.state !== "ready").length;
  return (
    <div className="grid gap-5">
      <PageTitle title="System health"><Button variant="outline" onClick={reload}>Check again</Button></PageTitle>
      <p className="text-xs text-slate-500">Checked {dateTime(data.checkedAt)}</p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Database" value={data.database.ok ? "Connected" : "Down"} hint={data.database.pendingMigrations.length ? `${data.database.pendingMigrations.length} migration(s) pending` : "No pending migrations"} />
        <Stat label="File storage" value={data.storage.ok ? "Connected" : "Unavailable"} />
        <Stat label="Failed emails (24h)" value={data.email.failedLast24h} />
        <Stat label="Orders (24h)" value={data.activity.ordersLast24h} />
      </div>
      {data.database.pendingMigrations.length > 0 && (
        <Card className="grid gap-2 border-amber-500"><h2 className="font-bold">Pending database migrations</h2><p className="text-sm">Run the migrations from the deployment guide before using the store. Do not run destructive steps on production without a backup.</p><ul className="text-sm">{data.database.pendingMigrations.map((m) => <li key={m}><code>{m}</code></li>)}</ul></Card>
      )}
      <Card className="grid gap-3">
        <h2 className="font-bold">Configuration {problems ? <Badge tone="red">{problems} need attention</Badge> : <Badge tone="green">Ready</Badge>}</h2>
        <p className="text-sm text-slate-500">Secrets and bindings are set in the Cloudflare Pages dashboard. Their values are never shown here.</p>
        <ul className="grid gap-2">
          {data.config.map((c) => (
            <li key={c.key} className="flex flex-col gap-1 rounded-lg border border-slate-200 p-3 sm:flex-row sm:items-start sm:justify-between dark:border-slate-700">
              <div><code className="text-sm font-semibold">{c.key}</code> <span className="text-xs text-slate-500">{c.kind}{c.required ? " · required" : " · optional"}</span><p className="text-sm text-slate-600 dark:text-slate-300">{c.message}</p></div>
              <Badge tone={c.state === "ready" ? "green" : c.required ? "red" : "amber"}>{c.state}</Badge>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
