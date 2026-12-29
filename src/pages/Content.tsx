import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { Button, Card, Empty, ErrorBox, Field, Input, Loading, Notice, PageTitle, Select, Textarea } from "../components/ui";
import { ApiError, fieldErrors, post } from "../lib/api";
import { dateOnly } from "../lib/format";
import { useLoad, useDocumentTitle } from "./Storefront";

export function ContentPage({ slug: fixed }: { slug?: string } = {}) {
  const params = useParams();
  const slug = fixed ?? params.slug ?? "";
  const { data, error, loading, reload } = useLoad<{ title: string; body: string; seo_description: string; updated_at: number }>(`/pages/${slug}`, [slug]);
  useDocumentTitle(data?.title ?? "");
  if (error instanceof ApiError && error.status === 404) return <Empty title="This page is not available"><Link to="/" className="text-brand-600">Back to the store</Link></Empty>;
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading || !data) return <Loading rows={3} />;
  return (
    <article className="mx-auto grid max-w-3xl gap-4">
      <PageTitle title={data.title} />
      {/* Content is plain text, so it cannot inject markup. */}
      <div className="whitespace-pre-line leading-relaxed text-slate-700 dark:text-slate-300">{data.body}</div>
      <p className="text-xs text-slate-500">Updated {dateOnly(data.updated_at)}</p>
    </article>
  );
}

export function FaqPage() {
  const { data, error, loading, reload } = useLoad<{ items: { id: string; question: string; answer: string }[] }>("/faqs");
  useDocumentTitle("FAQs");
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (loading || !data) return <Loading />;
  return (
    <div className="mx-auto grid max-w-3xl gap-4">
      <PageTitle title="Frequently asked questions" />
      {data.items.length === 0 && <Empty title="No questions published yet" />}
      {data.items.map((f) => (
        <details key={f.id} className="group rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <summary className="min-h-11 cursor-pointer font-semibold">{f.question}</summary>
          <p className="mt-2 whitespace-pre-line text-slate-600 dark:text-slate-300">{f.answer}</p>
        </details>
      ))}
    </div>
  );
}

export function ContactPage() {
  useDocumentTitle("Contact us");
  const [v, setV] = useState({ name: "", email: "", phone: "", subject: "Product question", message: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [done, setDone] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErrors({}); setErr(null);
    try {
      const r = await post<{ ticketNumber: string }>("/contact", v);
      setDone(r.ticketNumber);
    } catch (x) { setErrors(fieldErrors(x)); setErr(x); } finally { setBusy(false); }
  };
  if (done) return <Card className="mx-auto max-w-xl"><Notice>Thanks. We received your message. Your reference is <b>{done}</b>. We reply by email.</Notice></Card>;
  return (
    <div className="mx-auto grid max-w-xl gap-5">
      <PageTitle title="Contact us" />
      <Card>
        <form onSubmit={submit} className="grid gap-4" noValidate>
          {err ? <ErrorBox error={err} /> : null}
          <Field label="Name" error={errors.name}><Input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} required minLength={2} /></Field>
          <Field label="Email" error={errors.email}><Input type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} required /></Field>
          <Field label="Mobile (optional)" error={errors.phone}><Input inputMode="tel" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></Field>
          <Field label="Topic" error={errors.subject}>
            <Select value={v.subject} onChange={(e) => setV({ ...v, subject: e.target.value })}>
              {["Product question", "Order help", "Warranty claim", "Return or refund", "Delivery", "Other"].map((s) => <option key={s}>{s}</option>)}
            </Select>
          </Field>
          <Field label="Message" error={errors.message} hint="At least 10 characters"><Textarea value={v.message} onChange={(e) => setV({ ...v, message: e.target.value })} required minLength={10} maxLength={2000} /></Field>
          <Button type="submit" busy={busy}>Send message</Button>
        </form>
      </Card>
    </div>
  );
}

export function NotFoundPage() {
  useDocumentTitle("Page not found");
  return <Empty title="This page does not exist" action={<Link to="/" className="font-semibold text-brand-600">Go to the home page</Link>}>The address may be wrong, or the item was removed.</Empty>;
}

