import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Button, Card, ErrorBox, Field, Input, Notice, PageTitle } from "../components/ui";
import { ApiError, fieldErrors, post } from "../lib/api";
import { useSession } from "../lib/session";
import { useDocumentTitle } from "./Storefront";

function AuthCard({ title, children, footer }: { title: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="mx-auto grid w-full max-w-md gap-5">
      <PageTitle title={title} />
      <Card className="grid gap-4">{children}</Card>
      {footer && <div className="text-center text-sm text-slate-600 dark:text-slate-300">{footer}</div>}
    </div>
  );
}

function useFormState<T extends Record<string, string>>(initial: T) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof T) => (e: { target: { value: string } }) => setValues((v) => ({ ...v, [k]: e.target.value }));
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErrors({});
    setFormError(null);
    try {
      await fn();
    } catch (err) {
      setErrors(fieldErrors(err));
      setFormError(err instanceof ApiError ? err : err);
    } finally {
      setBusy(false);
    }
  };
  return { values, set, errors, formError, busy, run, setFormError };
}

export function LoginPage() {
  useDocumentTitle("Sign in");
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const { refresh } = useSession();
  const f = useFormState({ email: sp.get("email") ?? "", password: "" });
  const next = sp.get("next") && sp.get("next")!.startsWith("/") ? sp.get("next")! : "/account";
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void f.run(async () => {
      try {
        await post("/auth/login", { email: f.values.email.trim(), password: f.values.password });
      } catch (err) {
        if (err instanceof ApiError && err.code === "EMAIL_NOT_VERIFIED") {
          nav(`/verify-email?email=${encodeURIComponent(f.values.email.trim())}`);
          return;
        }
        throw err;
      }
      await refresh();
      nav(next, { replace: true });
    });
  };
  return (
    <AuthCard title="Sign in" footer={<>New here? <Link className="font-semibold text-brand-600" to="/register">Create an account</Link></>}>
      <form onSubmit={submit} className="grid gap-4" noValidate>
        {f.formError ? <ErrorBox error={f.formError} /> : null}
        <Field label="Email" error={f.errors.email}><Input type="email" autoComplete="email" value={f.values.email} onChange={f.set("email")} required /></Field>
        <Field label="Password" error={f.errors.password}><Input type="password" autoComplete="current-password" value={f.values.password} onChange={f.set("password")} required /></Field>
        <Button type="submit" busy={f.busy}>Sign in</Button>
        <Link to="/forgot-password" className="text-center text-sm text-brand-600">Forgot your password?</Link>
      </form>
    </AuthCard>
  );
}

export function RegisterPage() {
  useDocumentTitle("Create account");
  const nav = useNavigate();
  const f = useFormState({ fullName: "", email: "", phone: "", password: "" });
  const [terms, setTerms] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void f.run(async () => {
      await post("/auth/register", { ...f.values, email: f.values.email.trim(), acceptTerms: true });
      nav(`/verify-email?email=${encodeURIComponent(f.values.email.trim())}`);
    });
  };
  return (
    <AuthCard title="Create your account" footer={<>Already registered? <Link className="font-semibold text-brand-600" to="/login">Sign in</Link></>}>
      <form onSubmit={submit} className="grid gap-4" noValidate>
        {f.formError ? <ErrorBox error={f.formError} /> : null}
        <Field label="Full name" error={f.errors.fullName}><Input autoComplete="name" value={f.values.fullName} onChange={f.set("fullName")} required minLength={2} /></Field>
        <Field label="Email" error={f.errors.email}><Input type="email" autoComplete="email" value={f.values.email} onChange={f.set("email")} required /></Field>
        <Field label="Mobile (optional)" error={f.errors.phone}><Input inputMode="tel" autoComplete="tel" value={f.values.phone} onChange={f.set("phone")} /></Field>
        <Field label="Password" hint="At least 10 characters" error={f.errors.password}><Input type="password" autoComplete="new-password" value={f.values.password} onChange={f.set("password")} required minLength={10} /></Field>
        <label className="flex min-h-11 items-start gap-3 text-sm">
          <input type="checkbox" className="mt-1 size-5" checked={terms} onChange={(e) => setTerms(e.target.checked)} required />
          <span>I agree to the <Link to="/terms" className="underline">terms</Link> and <Link to="/privacy" className="underline">privacy policy</Link>.</span>
        </label>
        <Button type="submit" busy={f.busy} disabled={!terms}>Create account</Button>
      </form>
    </AuthCard>
  );
}

function useCooldown(seconds = 60) {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);
  return { left, start: () => setLeft(seconds) };
}

export function VerifyEmailPage() {
  useDocumentTitle("Verify your email");
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const email = sp.get("email") ?? "";
  const f = useFormState({ code: "" });
  const cool = useCooldown();
  const [sent, setSent] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void f.run(async () => {
      await post("/auth/verify-email", { email, code: f.values.code.trim() });
      nav("/login?verified=1", { replace: true });
    });
  };
  const resend = () => {
    void f.run(async () => {
      await post("/auth/resend-code", { email, purpose: "verify_email" });
      setSent("We sent a new code if the address is waiting for verification.");
      cool.start();
    });
  };
  if (!email) return <AuthCard title="Verify your email"><Notice tone="amber">Start from the sign-up page so we know which address to verify.</Notice></AuthCard>;
  return (
    <AuthCard title="Enter your code" footer={<Link to="/login" className="font-semibold text-brand-600">Back to sign in</Link>}>
      <p className="text-sm text-slate-600 dark:text-slate-300">We sent a six-digit code to <b>{email}</b>. It expires in 10 minutes and works once.</p>
      <form onSubmit={submit} className="grid gap-4" noValidate>
        {f.formError ? <ErrorBox error={f.formError} /> : null}
        <Field label="Six-digit code" error={f.errors.code}>
          <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="\d{6}" value={f.values.code} onChange={(e) => f.set("code")({ target: { value: e.target.value.replace(/\D/g, "") } })} required className="text-center text-2xl tracking-[0.4em]" />
        </Field>
        <Button type="submit" busy={f.busy} disabled={f.values.code.length !== 6}>Verify and continue</Button>
      </form>
      {sent && <Notice>{sent}</Notice>}
      <Button variant="outline" onClick={resend} disabled={cool.left > 0 || f.busy}>{cool.left > 0 ? `Resend code in ${cool.left}s` : "Resend code"}</Button>
    </AuthCard>
  );
}

export function ForgotPasswordPage() {
  useDocumentTitle("Reset password");
  const nav = useNavigate();
  const [step, setStep] = useState<"email" | "code" | "password">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [token, setToken] = useState("");
  const f = useFormState({ password: "" });
  const sendCode = (e: FormEvent) => {
    e.preventDefault();
    void f.run(async () => {
      await post("/auth/forgot-password", { email: email.trim() });
      setStep("code");
    });
  };
  const verify = (e: FormEvent) => {
    e.preventDefault();
    void f.run(async () => {
      const r = await post<{ resetToken: string }>("/auth/verify-reset-code", { email: email.trim(), code });
      setToken(r.resetToken);
      setStep("password");
    });
  };
  const reset = (e: FormEvent) => {
    e.preventDefault();
    void f.run(async () => {
      await post("/auth/reset-password", { email: email.trim(), resetToken: token, password: f.values.password });
      nav("/login?reset=1", { replace: true });
    });
  };
  return (
    <AuthCard title="Reset your password" footer={<Link to="/login" className="font-semibold text-brand-600">Back to sign in</Link>}>
      {f.formError ? <ErrorBox error={f.formError} /> : null}
      {step === "email" && (
        <form onSubmit={sendCode} className="grid gap-4">
          <Field label="Email" error={f.errors.email}><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
          <Button type="submit" busy={f.busy}>Send a code</Button>
        </form>
      )}
      {step === "code" && (
        <form onSubmit={verify} className="grid gap-4">
          <p className="text-sm">If an account uses <b>{email}</b>, a six-digit code is on its way.</p>
          <Field label="Code" error={f.errors.code}><Input inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} required className="text-center text-2xl tracking-[0.4em]" /></Field>
          <Button type="submit" busy={f.busy} disabled={code.length !== 6}>Check code</Button>
        </form>
      )}
      {step === "password" && (
        <form onSubmit={reset} className="grid gap-4">
          <Field label="New password" hint="At least 10 characters" error={f.errors.password}><Input type="password" autoComplete="new-password" minLength={10} value={f.values.password} onChange={f.set("password")} required /></Field>
          <Button type="submit" busy={f.busy}>Save new password</Button>
        </form>
      )}
    </AuthCard>
  );
}

export function SetupPage() {
  useDocumentTitle("Set up the store owner");
  const nav = useNavigate();
  const { user, refresh } = useSession();
  const f = useFormState({ token: "", fullName: "", email: "", password: "" });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void f.run(async () => {
      await post("/auth/admin-setup", user ? { token: f.values.token } : { ...f.values, email: f.values.email.trim() });
      await refresh();
      nav("/console", { replace: true });
    });
  };
  return (
    <AuthCard title="Create the owner account" footer={<>This works only once, before any owner exists.</>}>
      <form onSubmit={submit} className="grid gap-4" noValidate>
        {f.formError ? <ErrorBox error={f.formError} /> : null}
        <Field label="Setup token" hint="The ADMIN_SETUP_TOKEN secret set in Cloudflare" error={f.errors.token}><Input type="password" value={f.values.token} onChange={f.set("token")} required /></Field>
        {!user && (
          <>
            <Field label="Full name" error={f.errors.fullName}><Input value={f.values.fullName} onChange={f.set("fullName")} required /></Field>
            <Field label="Email" error={f.errors.email}><Input type="email" value={f.values.email} onChange={f.set("email")} required /></Field>
            <Field label="Password" error={f.errors.password}><Input type="password" autoComplete="new-password" value={f.values.password} onChange={f.set("password")} required minLength={10} /></Field>
          </>
        )}
        <Button type="submit" busy={f.busy}>Create owner</Button>
        {user && <p className="text-sm text-slate-500">You are signed in as {user.email}. That account becomes the owner.</p>}
      </form>
    </AuthCard>
  );
}

