import { useEffect, useState, type ReactNode } from "react";
import { useLoad } from "../Storefront";
export { useLoad };

export const STATUS_TONE: Record<string, "slate" | "green" | "amber" | "red" | "blue" | "violet"> = {
  placed: "blue", awaiting_payment: "amber", payment_submitted: "amber", partially_paid: "amber", paid: "green", confirmed: "blue",
  processing: "blue", ready_to_ship: "violet", shipped: "violet", delivered: "green", completed: "green", cancelled: "red", refunded: "red", returned: "amber",
};

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-bold">{value}</p>
      {hint && <p className="text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

export function TableWrap({ children }: { children: ReactNode }) {
  return <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"><table className="w-full min-w-[640px] text-left text-sm">{children}</table></div>;
}

export const th = "px-3 py-2 font-semibold text-slate-500 border-b border-slate-200 dark:border-slate-800 whitespace-nowrap";
export const td = "px-3 py-2 border-b border-slate-100 dark:border-slate-800 align-top";

/** Keeps a list in step with a search box and page number without reloading the whole console. */
export function useListQuery(base: string, initial: Record<string, string> = {}) {
  const [q, setQ] = useState<Record<string, string>>(initial);
  const [page, setPage] = useState(1);
  const qs = new URLSearchParams({ ...q, page: String(page) }).toString();
  const load = useLoad<any>(`${base}?${qs}`, [qs]);
  useEffect(() => setPage(1), [JSON.stringify(q)]);
  return { q, setQ, page, setPage, ...load };
}
