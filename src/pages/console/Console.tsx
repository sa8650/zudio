import { ClipboardList, CreditCard, Cog, Gauge, LifeBuoy, Megaphone, Package, ShieldCheck, Store, Undo2, Users, Warehouse, Activity } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, Navigate, NavLink, Route, Routes, useLocation } from "react-router";
import { Button, Empty, ErrorBox, Loading, LinkButton, Notice } from "../../components/ui";
import { SHOP_GROUPS, SITE_GROUPS } from "../../../shared/settings";
import { can, useSession } from "../../lib/session";
import { post } from "../../lib/api";
import { OverviewPage } from "./Overview";
import { InventoryPage, ProductEditor, ProductsPage } from "./Catalog";
import { OrderDetailPage, OrdersPage, PaymentsPage, ReturnsPage } from "./Orders";
import { CustomersPage, CustomerDetailPage, TeamPage } from "./People";
import { MarketingPage, ServicePage } from "./Marketing";
import { SettingsGroupPage } from "./Settings";
import { SystemPage } from "./System";

interface NavItem { to: string; label: string; icon: typeof Gauge; permission: string; end?: boolean }

const NAV: NavItem[] = [
  { to: "/console", label: "Overview", icon: Gauge, permission: "reports.view", end: true },
  { to: "/console/products", label: "Products", icon: Package, permission: "catalog.manage" },
  { to: "/console/inventory", label: "Inventory", icon: Warehouse, permission: "catalog.manage" },
  { to: "/console/orders", label: "Orders", icon: ClipboardList, permission: "orders.view" },
  { to: "/console/payments", label: "Payments", icon: CreditCard, permission: "payments.verify" },
  { to: "/console/returns", label: "Returns", icon: Undo2, permission: "refunds.manage" },
  { to: "/console/customers", label: "Customers", icon: Users, permission: "customers.view" },
  { to: "/console/marketing", label: "Marketing & content", icon: Megaphone, permission: "marketing.manage" },
  { to: "/console/service", label: "Reviews & support", icon: LifeBuoy, permission: "support.manage" },
  { to: "/console/team", label: "Team & audit", icon: ShieldCheck, permission: "staff.manage" },
  { to: "/console/settings/site", label: "Site Settings", icon: Store, permission: "settings.site" },
  { to: "/console/settings/shop", label: "Shop Settings", icon: Cog, permission: "settings.shop" },
  { to: "/console/system", label: "System health", icon: Activity, permission: "system.view" },
];

/** Navigation entries the signed-in person may open. The server still checks every request. */
export function navFor(permissions: string[]): NavItem[] {
  return NAV.filter((n) => permissions.includes("*") || permissions.includes(n.permission));
}

export function ConsoleRoutes() {
  const { user, ready, refresh } = useSession();
  if (!ready) return <div className="p-8"><Loading rows={3} /></div>;
  if (!user) {
    return (
      <div className="mx-auto grid max-w-md gap-4 p-8">
        <Empty title="Sign in to open the console"><Link to="/login?next=/console" className="font-semibold text-brand-600">Sign in</Link></Empty>
      </div>
    );
  }
  if (!user.permissions.length) {
    return (
      <div className="mx-auto grid max-w-md gap-4 p-8">
        <Notice tone="amber">Your account does not have access to the management console. Ask the owner to give you a role.</Notice>
        <div className="flex gap-2"><LinkButton to="/" variant="outline">Back to the store</LinkButton><Button variant="outline" onClick={async () => { await post("/auth/logout"); await refresh(); }}>Sign out</Button></div>
      </div>
    );
  }
  return <ConsoleLayout />;
}

function ConsoleLayout() {
  const { user, config } = useSession();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const items = NAV.filter((n) => can(user, n.permission));
  const name = config?.site.identity.siteName || "Store";
  return (
    <div className="min-h-dvh bg-slate-100 dark:bg-slate-950 lg:grid lg:grid-cols-[240px_1fr]">
      <aside className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:sticky lg:top-0 lg:h-dvh lg:border-b-0 lg:border-r">
        <div className="flex items-center justify-between gap-3 p-4">
          <Link to="/console" className="font-bold">{name} · Console</Link>
          <div className="flex items-center gap-2">
            <button className="min-h-10 rounded-lg px-3 text-sm lg:hidden" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Close" : "Menu"}</button>
            <Link to="/" className="text-sm text-brand-600">Store</Link>
          </div>
        </div>
        <nav aria-label="Console" className={`${open ? "grid" : "hidden"} gap-1 px-2 pb-3 lg:grid`}>
          {items.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-medium ${isActive ? "bg-brand-600 text-white" : "hover:bg-slate-100 dark:hover:bg-slate-800"}`}>
              <n.icon className="size-4" aria-hidden /> {n.label}
            </NavLink>
          ))}
        </nav>
        <p className="hidden px-4 pb-4 text-xs text-slate-500 lg:block">{user?.fullName} · {user?.roleName ?? "Staff"}</p>
      </aside>
      <main className="min-w-0 p-4 sm:p-6" key={location.pathname.split("/").slice(0, 3).join("/")}>
        <Routes>
          <Route index element={<Guard p="reports.view"><OverviewPage /></Guard>} />
          <Route path="products" element={<Guard p="catalog.manage"><ProductsPage /></Guard>} />
          <Route path="products/new" element={<Guard p="catalog.manage"><ProductEditor /></Guard>} />
          <Route path="products/:id" element={<Guard p="catalog.manage"><ProductEditor /></Guard>} />
          <Route path="inventory" element={<Guard p="catalog.manage"><InventoryPage /></Guard>} />
          <Route path="orders" element={<Guard p="orders.view"><OrdersPage /></Guard>} />
          <Route path="orders/:ref" element={<Guard p="orders.view"><OrderDetailPage /></Guard>} />
          <Route path="payments" element={<Guard p="payments.verify"><PaymentsPage /></Guard>} />
          <Route path="returns" element={<Guard p="refunds.manage"><ReturnsPage /></Guard>} />
          <Route path="customers" element={<Guard p="customers.view"><CustomersPage /></Guard>} />
          <Route path="customers/:id" element={<Guard p="customers.view"><CustomerDetailPage /></Guard>} />
          <Route path="marketing/*" element={<Guard p="marketing.manage"><MarketingPage /></Guard>} />
          <Route path="service" element={<Guard p="support.manage"><ServicePage /></Guard>} />
          <Route path="team" element={<Guard p="staff.manage"><TeamPage /></Guard>} />
          <Route path="settings/site" element={<Navigate to="/console/settings/site/identity" replace />} />
          <Route path="settings/site/:group" element={<Guard p="settings.site"><SettingsGroupPage scope="site" groups={SITE_GROUPS} /></Guard>} />
          <Route path="settings/shop" element={<Navigate to="/console/settings/shop/business" replace />} />
          <Route path="settings/shop/:group" element={<Guard p="settings.shop"><SettingsGroupPage scope="shop" groups={SHOP_GROUPS} /></Guard>} />
          <Route path="system" element={<Guard p="system.view"><SystemPage /></Guard>} />
          <Route path="*" element={<Empty title="This console page does not exist" />} />
        </Routes>
      </main>
    </div>
  );
}

/** Route-level check. The server enforces the same permission on every call; this only avoids a confusing empty screen. */
function Guard({ p, children }: { p: string; children: ReactNode }) {
  const { user } = useSession();
  if (!can(user, p)) return <ErrorBox error={new Error("Your role does not include this page. Ask the owner for access.")} />;
  return <>{children}</>;
}
