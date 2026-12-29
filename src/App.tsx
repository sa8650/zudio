import { BrowserRouter, Route, Routes, useLocation } from "react-router";
import { Shell } from "./components/Shell";
import { ErrorBox, Loading } from "./components/ui";
import { SessionProvider, useSession } from "./lib/session";
import { BrandsPage, CartPage, CategoriesPage, HomePage, ProductPage, ProductsPage } from "./pages/Storefront";
import { CheckoutPage } from "./pages/Checkout";
import { ForgotPasswordPage, LoginPage, RegisterPage, SetupPage, VerifyEmailPage } from "./pages/Auth";
import { AccountPage, TrackPage } from "./pages/Account";
import { ContactPage, ContentPage, FaqPage, NotFoundPage } from "./pages/Content";
import { ConsoleRoutes } from "./pages/console/Console";
import { MAIN_CATEGORY_SLUGS } from "../shared/domain";

export function App() {
  return (
    <BrowserRouter>
      <SessionProvider>
        <Gate />
      </SessionProvider>
    </BrowserRouter>
  );
}

/** Keeps the storefront usable while config loads, and shows a clear message when the server cannot be reached. */
function Gate() {
  const { ready, config, configError, refresh } = useSession();
  const location = useLocation();
  if (location.pathname.startsWith("/console") || location.pathname === "/setup") {
    return <Routes>
      <Route path="/console/*" element={<ConsoleRoutes />} />
      <Route path="/setup" element={<SetupPage />} />
    </Routes>;
  }
  if (!ready) return <div className="p-8"><Loading rows={3} /></div>;
  if (configError && !config) return <div className="mx-auto max-w-lg p-8"><ErrorBox error={new Error("The store is not reachable right now.")} retry={() => void refresh()} /></div>;
  return (
    <Shell>
      <Routes>
        <Route index element={<HomePage />} />
        <Route path="products" element={<ProductsPage />} />
        <Route path="products/:slug" element={<ProductPage />} />
        <Route path="categories" element={<CategoriesPage />} />
        <Route path="brands" element={<BrandsPage />} />
        <Route path="cart" element={<CartPage />} />
        <Route path="checkout" element={<CheckoutPage />} />
        <Route path="track-order" element={<TrackPage />} />
        <Route path="login" element={<LoginPage />} />
        <Route path="register" element={<RegisterPage />} />
        <Route path="verify-email" element={<VerifyEmailPage />} />
        <Route path="forgot-password" element={<ForgotPasswordPage />} />
        <Route path="account/*" element={<AccountPage />} />
        <Route path="contact" element={<ContactPage />} />
        <Route path="faqs" element={<FaqPage />} />
        <Route path="pages/:slug" element={<ContentPage />} />
        {MAIN_CATEGORY_SLUGS.map((slug) => <Route key={slug} path={slug} element={<ProductsPage fixedCategory={slug} />} />)}
        <Route path="*" element={<Routed />} />
      </Routes>
    </Shell>
  );
}

/** Content pages that the header and footer link to (about, warranty, policies) use the same route as CMS pages. */
function Routed() {
  const { pathname } = useLocation();
  const slug = pathname.slice(1);
  if (/^(about|warranty|privacy|terms|shipping-policy|return-policy|help)$/.test(slug)) return <ContentPage slug={slug} />;
  return <NotFoundPage />;
}
