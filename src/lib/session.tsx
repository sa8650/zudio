import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { get, setCsrf } from "./api";

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  staff: boolean;
  roleName: string | null;
  permissions: string[];
}

export interface Brand { siteName: string; tagline: string; currency: { code: string; symbol: string; decimals: number } }

export interface SiteConfig {
  site: {
    identity: { siteName: string; tagline: string; logoUrl: string; faviconUrl: string; appIconUrl: string };
    appearance: Record<string, string>;
    navigation: { announcementEnabled: boolean; announcementText: string; announcementLink: string; headerLinks: { label: string; href: string }[]; footerLinks: { label: string; href: string }[] };
    seo: { titleTemplate: string; homeTitle: string; homeDescription: string; socialImageUrl: string; twitterHandle: string };
    general: { maintenanceMode: boolean; maintenanceMessage: string };
    integrations: { analyticsId: string };
  };
  shop: {
    business: { legalName: string; address: string; phone: string; contactEmail: string; openingHours: string; serviceHours: string };
    currency: { code: string; symbol: string; decimals: number; vatPercent: number };
    payments: {
      cod: { enabled: boolean; instructions: string };
      mobile: { method: string; label: string; number: string; accountType: string; instructions: string }[];
      bank: { bankName: string; accountName: string; accountNumber: string; branch: string; instructions: string } | null;
      requireSenderNumber: boolean;
    };
    delivery: { pickupEnabled: boolean; pickupAddress: string; pickupHours: string; zones: { id: string; name: string; districts: string[]; standardFee: number; expressFee: number; freeAbove: number; standardEta: string; expressEta: string }[] };
    warranty: { newMonths: number; usedMonths: number; returnDays: number; returnConditions: string };
    policies: Record<string, string>;
  };
}

interface Session {
  user: SessionUser | null;
  brand: Brand | null;
  cartCount: number;
  ready: boolean;
  config: SiteConfig | null;
  configError: boolean;
  refresh: () => Promise<void>;
  setCartCount: (n: number) => void;
}

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [brand, setBrand] = useState<Brand | null>(null);
  const [cartCount, setCartCount] = useState(0);
  const [ready, setReady] = useState(false);
  const [config, setConfig] = useState<SiteConfig | null>(null);
  const [configError, setConfigError] = useState(false);

  const loadConfig = useCallback(async () => {
    try {
      setConfig(await get<SiteConfig>("/config"));
      setConfigError(false);
    } catch {
      setConfigError(true);
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const s = await get<{ user: SessionUser | null; csrfToken: string; brand: Brand; cartCount: number }>("/auth/session");
      setCsrf(s.csrfToken);
      setUser(s.user);
      setBrand(s.brand);
      setCartCount(s.cartCount);
    } catch {
      setUser(null);
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
    void loadConfig();
  }, [refresh, loadConfig]);

  const value = useMemo<Session>(
    () => ({ user, brand, cartCount, ready, config, configError, refresh, setCartCount }),
    [user, brand, cartCount, ready, config, configError, refresh],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession must be used inside SessionProvider");
  return v;
}

export const can = (user: SessionUser | null, permission: string): boolean =>
  Boolean(user && (user.permissions.includes("*") || user.permissions.includes(permission)));
