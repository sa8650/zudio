import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Loading, Notice, PageTitle, Select, Pager } from "../../components/ui";
import { post, put, patch, del } from "../../lib/api";
import { dateOnly, dateTime, money } from "../../lib/format";
import { can, useSession } from "../../lib/session";
import { errText } from "../Storefront";
import { TableWrap, td, th, useListQuery, useLoad } from "./shared";

export function CustomersPage() {
  const list = useListQuery("/console/customers", { q: "" });
  const data = list.data as { items: any[]; total: number; page: number; pages: number } | null;
  const [search, setSearch] = useState("");
  return (
    <div className="grid gap-4">
      <PageTitle title="Customers" />
      <p className="text-sm text-slate-500">Customer details are private. Only staff with customer access can see them, and every change to an account is logged.</p>
      <div className="flex flex-wrap gap-2">
        <Input aria-label="Search customers" placeholder="Email, name or phone" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-sm" />
        <Button variant="outline" onClick={() => list.setQ({ q: search })}>Search</Button>
      </div>
      {list.error ? <ErrorBox error={list.error} retry={list.reload} /> : list.loading || !data ? <Loading /> : data.items.length === 0 ? <Empty title="No customers match" /> : (
        <>
          <TableWrap>
            <thead><tr><th className={th}>Name</th><th className={th}>Contact</th><th className={th}>Orders</th><th className={th}>Spent</th><th className={th}>Status</th><th className={th}>Joined</th></tr></thead>
            <tbody>{data.items.map((c) => (
              <tr key={c.id}>
                <td className={td}><Link className="font-medium text-brand-600" to={`/console/customers/${c.id}`}>{c.full_name}</Link></td>
                <td className={td}>{c.email}<div className="text-xs text-slate-500">{c.phone || "No phone"}</div></td>
                <td className={td}>{c.orders}</td>
                <td className={td}>{money(c.spent)}</td>
                <td className={td}><Badge tone={c.status === "active" ? "green" : "red"}>{c.status}</Badge></td>
                <td className={td}>{dateOnly(c.created_at)}</td>
              </tr>
            ))}</tbody>
          </TableWrap>
          <Pager page={data.page} pages={data.pages} onChange={list.setPage} />
        </>
      )}
    </div>
  );
}

export function CustomerDetailPage() {
  const { id = "" } = useParams();
  const { user } = useSession();
  const { data, error, loading, reload } = useLoad<any>(`/console/customers/${id}`, [id]);
  const [msg, setMsg] = useState<{ tone: "green" | "red"; text: string } | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading || !data) return <Loading rows={4} />;
  const c = data.customer;
  const isSelf = user?.id === c.id;
  const toggle = async () => {
    setBusy(true); setMsg(null);
    try {
      await patch(`/console/customers/${c.id}/status`, { status: c.status === "active" ? "suspended" : "active", reason: reason || undefined });
      setMsg({ tone: "green", text: c.status === "active" ? "Account suspended and signed out everywhere." : "Account reinstated." });
      setReason(""); reload();
    } catch (e) { setMsg({ tone: "red", text: errText(e) }); } finally { setBusy(false); }
  };
  return (
    <div className="grid gap-5">
      <PageTitle title={c.full_name}><Link to="/console/customers" className="text-sm text-brand-600">All customers</Link></PageTitle>
      {msg && <Notice tone={msg.tone === "red" ? "red" : "green"}>{msg.text}</Notice>}
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="grid gap-2">
          <h2 className="font-bold">Profile</h2>
          <p className="text-sm">{c.email}</p>
          <p className="text-sm">{c.phone || "No phone"}</p>
          <p className="text-sm text-slate-500">Joined {dateTime(c.created_at)} · Last sign-in {c.last_login_at ? dateTime(c.last_login_at) : "never"}</p>
          <p className="text-sm">Wishlist items: {data.wishlistCount}</p>
          <Badge tone={c.status === "active" ? "green" : "red"}>{c.status}</Badge>
          {c.status === "suspended" && c.status_reason && <p className="text-sm text-slate-500">Reason: {c.status_reason}</p>}
          {can(user, "staff.manage") && !isSelf && (
            <div className="grid gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
              {c.status === "active" && <Field label="Reason for suspension" hint="Shown in the audit log"><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} /></Field>}
              <Button variant={c.status === "active" ? "danger" : "outline"} busy={busy} disabled={c.status === "active" && !reason.trim()} onClick={toggle}>{c.status === "active" ? "Suspend account" : "Reinstate account"}</Button>
            </div>
          )}
        </Card>
        <Card className="grid gap-2 lg:col-span-2">
          <h2 className="font-bold">Addresses</h2>
          {data.addresses.length === 0 ? <p className="text-sm text-slate-500">No saved addresses.</p> : data.addresses.map((a: any) => (
            <p key={a.id} className="text-sm">{a.label}{a.is_default ? " (default)" : ""}: {a.full_name}, {a.address_line}, {a.area}, {a.district} {a.postal_code} · {a.phone}</p>
          ))}
        </Card>
        <Card className="grid gap-2 lg:col-span-2">
          <h2 className="font-bold">Orders</h2>
          {data.orders.length === 0 ? <p className="text-sm text-slate-500">No orders yet.</p> : data.orders.map((o: any) => (
            <p key={o.order_no} className="flex flex-wrap justify-between gap-2 text-sm"><Link className="text-brand-600" to={`/console/orders/${o.order_no}`}>{o.order_no}</Link><span>{o.status.replace(/_/g, " ")} · {o.payment_status.replace(/_/g, " ")} · {money(o.total_minor)}</span></p>
          ))}
        </Card>
        <Card className="grid gap-2">
          <h2 className="font-bold">Reviews</h2>
          {data.reviews.length === 0 ? <p className="text-sm text-slate-500">No reviews.</p> : data.reviews.map((r: any) => (
            <p key={r.id} className="text-sm">{r.rating}★ {r.title} on {r.product_name} · <Badge>{r.status}</Badge></p>
          ))}
        </Card>
      </div>
    </div>
  );
}

interface Role { id: string; name: string; description: string; permissions: string[]; is_system: number; members: number }

export function TeamPage() {
  const { user } = useSession();
  const roles = useLoad<{ roles: Role[]; permissions: string[] }>("/console/roles", []);
  const staff = useLoad<{ items: any[] }>("/console/staff", []);
  const [email, setEmail] = useState("");
  const [roleId, setRoleId] = useState("");
  const [msg, setMsg] = useState<{ tone: "green" | "red"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [newRole, setNewRole] = useState({ name: "", description: "", permissions: [] as string[] });
  const reloadAll = () => { roles.reload(); staff.reload(); };
  const addStaff = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try { await post("/console/staff", { email, roleId }); setEmail(""); setMsg({ tone: "green", text: "Access granted." }); reloadAll(); }
    catch (x) { setMsg({ tone: "red", text: errText(x) }); } finally { setBusy(false); }
  };
  const setRole = async (uid: string, rid: string) => {
    try { await put(`/console/staff/${uid}`, { roleId: rid }); setMsg({ tone: "green", text: "Role updated." }); reloadAll(); }
    catch (x) { setMsg({ tone: "red", text: errText(x) }); }
  };
  const remove = async (uid: string) => {
    if (!window.confirm("Remove this person's staff access? Their customer account stays.")) return;
    try { await del(`/console/staff/${uid}`); setMsg({ tone: "green", text: "Staff access removed." }); reloadAll(); }
    catch (x) { setMsg({ tone: "red", text: errText(x) }); }
  };
  const createRole = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try { await post("/console/roles", newRole); setNewRole({ name: "", description: "", permissions: [] }); setMsg({ tone: "green", text: "Role created." }); reloadAll(); }
    catch (x) { setMsg({ tone: "red", text: errText(x) }); } finally { setBusy(false); }
  };
  if (roles.error || staff.error) return <ErrorBox error={roles.error ?? staff.error} retry={reloadAll} />;
  if (!roles.data || !staff.data) return <Loading rows={4} />;
  return (
    <div className="grid gap-5">
      <PageTitle title="Team & audit" />
      {msg && <Notice tone={msg.tone === "red" ? "red" : "green"}>{msg.text}</Notice>}
      <Card className="grid gap-3">
        <h2 className="font-bold">Staff</h2>
        <p className="text-sm text-slate-500">A person needs a verified customer account before you can give them staff access.</p>
        <ul className="grid gap-2">
          {staff.data.items.map((s) => (
            <li key={s.user_id} className="grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-[1fr_auto_auto] sm:items-center dark:border-slate-700">
              <div><p className="font-medium">{s.full_name}</p><p className="text-xs text-slate-500">{s.email}</p></div>
              <Select aria-label={`Role for ${s.email}`} className="!w-auto" value={s.role_id} disabled={s.user_id === user?.id && s.role_id === "role_owner"} onChange={(e) => setRole(s.user_id, e.target.value)}>
                {roles.data!.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </Select>
              <Button variant="danger" className="min-h-9" disabled={s.user_id === user?.id} onClick={() => remove(s.user_id)}>Remove access</Button>
            </li>
          ))}
        </ul>
        <form onSubmit={addStaff} className="grid gap-3 border-t border-slate-200 pt-4 sm:grid-cols-[1fr_1fr_auto] dark:border-slate-800">
          <Field label="Email of verified customer"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
          <Field label="Role"><Select value={roleId} onChange={(e) => setRoleId(e.target.value)} required><option value="">Choose a role</option>{roles.data.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
          <div className="self-end"><Button type="submit" busy={busy} disabled={!email || !roleId}>Give access</Button></div>
        </form>
      </Card>
      <Card className="grid gap-3">
        <h2 className="font-bold">Roles</h2>
        <ul className="grid gap-2 text-sm">
          {roles.data.roles.map((r) => (
            <li key={r.id}><b>{r.name}</b> · {r.members} member{r.members === 1 ? "" : "s"} · {r.permissions.includes("*") ? "All permissions" : r.permissions.join(", ") || "No permissions"}{r.is_system ? " · built in" : ""}</li>
          ))}
        </ul>
        <form onSubmit={createRole} className="grid gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="New role name"><Input value={newRole.name} onChange={(e) => setNewRole({ ...newRole, name: e.target.value })} minLength={2} maxLength={60} required /></Field>
            <Field label="Description"><Input value={newRole.description} onChange={(e) => setNewRole({ ...newRole, description: e.target.value })} maxLength={200} /></Field>
          </div>
          <fieldset className="grid gap-2 sm:grid-cols-3">
            <legend className="mb-1 text-sm font-medium">Permissions</legend>
            {roles.data.permissions.filter((p) => p !== "*").map((p) => (
              <label key={p} className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" className="size-5" checked={newRole.permissions.includes(p)} onChange={(e) => setNewRole({ ...newRole, permissions: e.target.checked ? [...newRole.permissions, p] : newRole.permissions.filter((x) => x !== p) })} /> {p}
              </label>
            ))}
          </fieldset>
          <div><Button type="submit" busy={busy}>Create role</Button></div>
        </form>
      </Card>
      {can(user, "audit.view") && <AuditLog />}
    </div>
  );
}

function AuditLog() {
  const list = useListQuery("/console/audit", {});
  const data = list.data as { items: any[]; page: number; pages: number } | null;
  if (list.error) return <ErrorBox error={list.error} retry={list.reload} />;
  if (list.loading || !data) return <Loading rows={3} />;
  return (
    <Card className="grid gap-3">
      <h2 className="font-bold">Audit log</h2>
      <TableWrap>
        <thead><tr><th className={th}>When</th><th className={th}>Who</th><th className={th}>Action</th><th className={th}>Detail</th></tr></thead>
        <tbody>{data.items.map((a) => (
          <tr key={a.id}><td className={td}>{dateTime(a.created_at)}</td><td className={td}>{a.actor_email ?? "System"}</td><td className={td}><code className="text-xs">{a.action}</code></td><td className={td}>{a.summary}</td></tr>
        ))}</tbody>
      </TableWrap>
      <Pager page={data.page} pages={data.pages} onChange={list.setPage} />
    </Card>
  );
}
