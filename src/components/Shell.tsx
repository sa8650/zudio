import { Menu, Moon, Search, ShoppingBag, Sun, User, X } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import { useSession } from "../lib/session";
import { Button } from "./ui";

function useTheme() {
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === "dark");
  const toggle = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.dataset.theme = next ? "dark" : "light";
    try { localStorage.setItem("zudio:theme", next ? "dark" : "light"); } catch { /* private mode */ }
  };
  return { dark, toggle };
}

export function Shell({ children }: { children: ReactNode }) {
  const { config, user, cartCount, brand } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const theme = useTheme();
  const site = config?.site;
  const name = site?.identity.siteName || brand?.siteName || "Store";
  useEffect(() => setOpen(false), [location.pathname]);

  const search = (e: FormEvent) => {
    e.preventDefault();
    navigate(`/products?q=${encodeURIComponent(q.trim())}`);
  };

  const headerLinks = site?.navigation.headerLinks ?? [];
  const logo = site?.identity.logoUrl;
  return (
    <div className="flex min-h-dvh flex-col">
      {site?.navigation.announcementEnabled && site.navigation.announcementText && (
        <div className="bg-brand-700 px-4 py-2 text-center text-sm text-white">
          {site.navigation.announcementLink ? <Link to={site.navigation.announcementLink} className="underline">{site.navigation.announcementText}</Link> : site.navigation.announcementText}
        </div>
      )}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3">
          <button className="rounded-lg p-2 lg:hidden" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <X className="size-6" /> : <Menu className="size-6" />}
          </button>
          <Link to="/" className="flex min-w-0 items-center gap-2 font-bold">
            {logo ? <img src={logo} alt={name} className="h-9 max-w-40 object-contain" /> : <span className="grid size-9 place-items-center rounded-lg bg-brand-600 text-white">{name.slice(0, 1)}</span>}
            {!logo && <span className="truncate text-lg">{name}</span>}
          </Link>
          <nav aria-label="Main" className="ml-4 hidden gap-1 lg:flex">
            {headerLinks.map((l) => (
              <NavLink key={l.href + l.label} to={l.href} className={({ isActive }) => `rounded-lg px-3 py-2 text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-800 ${isActive ? "text-brand-600" : ""}`}>{l.label}</NavLink>
            ))}
          </nav>
          <form onSubmit={search} role="search" className="ml-auto hidden flex-1 max-w-md md:flex">
            <label className="sr-only" htmlFor="site-search">Search products</label>
            <input id="site-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search phones, laptops, gadgets" className="min-h-10 w-full rounded-l-lg border border-r-0 border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900" />
            <button className="min-h-10 rounded-r-lg bg-brand-600 px-4 text-white" aria-label="Search"><Search className="size-4" /></button>
          </form>
          <div className="ml-auto flex items-center gap-1 md:ml-0">
            <button onClick={() => navigate("/products")} className="rounded-lg p-2 md:hidden" aria-label="Search products"><Search className="size-5" /></button>
            <button onClick={theme.toggle} className="rounded-lg p-2" aria-label={theme.dark ? "Switch to light mode" : "Switch to dark mode"}>{theme.dark ? <Sun className="size-5" /> : <Moon className="size-5" />}</button>
            <Link to={user ? "/account" : "/login"} className="rounded-lg p-2" aria-label={user ? "My account" : "Sign in"}><User className="size-5" /></Link>
            <Link to="/cart" className="relative rounded-lg p-2" aria-label={`Cart, ${cartCount} items`}>
              <ShoppingBag className="size-5" />
              {cartCount > 0 && <span className="absolute -right-0.5 -top-0.5 grid min-w-5 place-items-center rounded-full bg-accent px-1 text-xs font-bold text-slate-900">{cartCount}</span>}
            </Link>
          </div>
        </div>
        {open && (
          <nav aria-label="Mobile" className="border-t border-slate-200 bg-white px-4 py-3 lg:hidden dark:border-slate-800 dark:bg-slate-950">
            <form onSubmit={search} role="search" className="mb-3 flex">
              <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search products" placeholder="Search" className="min-h-11 w-full rounded-l-lg border border-r-0 border-slate-300 px-3 dark:border-slate-700 dark:bg-slate-900" />
              <button className="min-h-11 rounded-r-lg bg-brand-600 px-4 text-white" aria-label="Search"><Search className="size-4" /></button>
            </form>
            <ul className="grid gap-1">
              {headerLinks.map((l) => (
                <li key={l.href + l.label}><Link to={l.href} className="block rounded-lg px-3 py-3 font-medium hover:bg-slate-100 dark:hover:bg-slate-800">{l.label}</Link></li>
              ))}
              <li><Link to={user ? "/account" : "/login"} className="block rounded-lg px-3 py-3 font-medium">{user ? "My account" : "Sign in"}</Link></li>
              {user?.permissions.length ? <li><Link to="/console" className="block rounded-lg px-3 py-3 font-medium">Management console</Link></li> : null}
            </ul>
          </nav>
        )}
      </header>
      {site?.general.maintenanceMode && !user?.permissions.length && (
        <div className="bg-amber-100 px-4 py-2 text-center text-sm text-amber-900">{site.general.maintenanceMessage}</div>
      )}
      <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:py-8">{children}</main>
      <Footer />
    </div>
  );
}

function Footer() {
  const { config, brand } = useSession();
  const site = config?.site;
  const shop = config?.shop;
  const name = site?.identity.siteName || brand?.siteName || "Store";
  return (
    <footer className="border-t border-slate-200 bg-slate-900 text-slate-200 dark:border-slate-800">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <p className="text-lg font-bold text-white">{name}</p>
          <p className="mt-2 text-sm text-slate-400">{site?.identity.tagline}</p>
          {shop?.business.address && <p className="mt-3 text-sm text-slate-400">{shop.business.address}</p>}
          {shop?.business.phone && <p className="mt-1 text-sm"><a href={`tel:${shop.business.phone}`}>{shop.business.phone}</a></p>}
          {shop?.business.contactEmail && <p className="mt-1 text-sm"><a href={`mailto:${shop.business.contactEmail}`}>{shop.business.contactEmail}</a></p>}
        </div>
        <nav aria-label="Footer" className="grid content-start gap-2 text-sm">
          {(site?.navigation.footerLinks ?? []).map((l) => <Link key={l.href + l.label} to={l.href} className="hover:text-white">{l.label}</Link>)}
        </nav>
        <div className="text-sm text-slate-400">
          <p className="font-semibold text-slate-200">Opening hours</p>
          <p className="mt-1">{shop?.business.openingHours}</p>
          <p className="mt-3">{shop?.business.serviceHours}</p>
        </div>
        <div className="text-sm text-slate-400">
          <p className="font-semibold text-slate-200">Shopping</p>
          <p className="mt-1">Cash on delivery and bKash, Nagad, Rocket or bank transfer where enabled.</p>
          {shop?.delivery.pickupEnabled && <p className="mt-2">Store pickup available.</p>}
        </div>
      </div>
      <div className="border-t border-slate-800 px-4 py-4 text-center text-xs text-slate-500">
        © {new Date().getFullYear()} {shop?.business.legalName || name}. Prices in BDT.
      </div>
    </footer>
  );
}

export function Crumbs({ items }: { items: { label: string; to?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-4 flex flex-wrap gap-1 text-sm text-slate-500">
      {items.map((i, n) => (
        <span key={i.label + n} className="flex items-center gap-1">
          {n > 0 && <span aria-hidden>/</span>}
          {i.to ? <Link to={i.to} className="hover:text-slate-900 dark:hover:text-white">{i.label}</Link> : <span aria-current="page">{i.label}</span>}
        </span>
      ))}
    </nav>
  );
}

export { Button };
