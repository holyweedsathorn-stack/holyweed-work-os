import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { Topbar } from "@/components/Topbar";
import { ManagementExpenseForm, DeleteExpenseButton } from "@/components/ManagementExpenseForm";
import { bangkokToday, type Branch } from "@/lib/types";
import { RECEIPT_BUCKET, expenseCategoryLabel, businessLabel } from "@/lib/expense-log";
import { PAID_FROM, paidFromLabel } from "@/lib/management-expenses";

export const dynamic = "force-dynamic";

type Row = {
  id: string;
  branch_id: string | null;
  business: string | null;
  expense_date: string;
  category: string;
  amount: number;
  description: string | null;
  receipt_path: string | null;
  logged_by_name: string;
  logged_by_user: string | null;
  paid_from: string | null;
};

const baht = (n: number) => `฿${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const fmtDay = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function shiftMonth(month: string, by: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}

const WHO = [
  { id: "all", label: "Everyone" },
  { id: "management", label: "Management" },
  { id: "staff", label: "Staff" },
] as const;

/**
 * Every expense in one place: management log theirs here (paid from the
 * expenses account, the company card or cash), staff ones come from the
 * clock screen. The "Expenses account" total for the month is the figure
 * to check against that account's bank statement.
 */
export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; month?: string; who?: string }>;
}) {
  const sp = await searchParams;
  const branch = sp.branch || "all";
  const today = bangkokToday();
  const month = /^\d{4}-\d{2}$/.test(sp.month ?? "") ? (sp.month as string) : today.slice(0, 7);
  const who = WHO.some((w) => w.id === sp.who) ? (sp.who as (typeof WHO)[number]["id"]) : "all";
  const supabase = await createClient();

  const { data: branchesRaw } = await supabase.from("branches").select("*").returns<Branch[]>();
  const branches = branchesRaw ?? [];
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const selected = branches.find((b) => b.slug === branch);

  let q = supabase
    .from("expense_entries")
    .select("id, branch_id, expense_date, category, amount, description, receipt_path, logged_by_name, logged_by_user, paid_from, business")
    .gte("expense_date", `${month}-01`)
    .lt("expense_date", `${shiftMonth(month, 1)}-01`)
    .order("expense_date", { ascending: false })
    .order("created_at", { ascending: false });
  // A shop's view includes the Shared costs it carries half of.
  if (selected) q = q.or(`branch_id.eq.${selected.id},branch_id.is.null`);
  if (who === "management") q = q.not("logged_by_user", "is", null);
  if (who === "staff") q = q.is("logged_by_user", null);
  const { data, error } = await q.returns<Row[]>();
  const rows = data ?? [];

  const paths = rows.map((r) => r.receipt_path).filter((p): p is string => !!p);
  const receiptUrl = new Map<string, string>();
  if (paths.length) {
    const { data: signed } = await createAdminClient().storage.from(RECEIPT_BUCKET).createSignedUrls(paths, 60 * 30);
    for (const s of signed ?? []) if (s.path && s.signedUrl) receiptUrl.set(s.path, s.signedUrl);
  }

  const totals = new Map<string, number>();
  for (const r of rows) totals.set(r.paid_from ?? "staff", (totals.get(r.paid_from ?? "staff") ?? 0) + Number(r.amount));
  const grand = rows.reduce((s, r) => s + Number(r.amount), 0);

  const monthLabel = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const link = (over: Record<string, string>) => {
    const p = new URLSearchParams({ branch, month, who, ...over });
    return `/expenses?${p.toString()}`;
  };

  return (
    <>
      <Topbar title="Expenses" sub="Management and staff expenses, with receipts" branch={branch} />
      <div className="flex-1 overflow-y-auto px-4 md:px-7 py-6 pb-16">
        <div className="grid gap-3.5 items-start grid-cols-1 lg:grid-cols-[1fr_2fr]">
          <ManagementExpenseForm branches={branches.map((b) => ({ id: b.id, name: b.name, slug: b.slug }))} today={today} />

          <div className="flex flex-col gap-3.5 min-w-0">
            <div className="card">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <Link href={link({ month: shiftMonth(month, -1) })} className="text-[13px] font-semibold px-2" style={{ color: "var(--accent)" }}>
                    ‹
                  </Link>
                  <h3 className="font-display text-[15px] font-semibold m-0">{monthLabel}</h3>
                  <Link href={link({ month: shiftMonth(month, 1) })} className="text-[13px] font-semibold px-2" style={{ color: "var(--accent)" }}>
                    ›
                  </Link>
                </div>
                <div className="flex gap-1.5">
                  {WHO.map((w) => (
                    <Link
                      key={w.id}
                      href={link({ who: w.id })}
                      className="rounded-full border px-3 py-1 text-[12px] font-semibold"
                      style={{
                        borderColor: who === w.id ? "var(--accent)" : "var(--line-strong)",
                        background: who === w.id ? "var(--accent-soft)" : "transparent",
                        color: who === w.id ? "var(--accent)" : "var(--ink-secondary)",
                      }}
                    >
                      {w.label}
                    </Link>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 mt-3">
                {[...PAID_FROM.map((p) => ({ id: p.id as string, label: p.label })), { id: "staff", label: "Shop (staff)" }].map((p) => (
                  <div key={p.id} className="rounded-[10px] px-3 py-2.5" style={{ background: "var(--surface-2)" }}>
                    <div className="text-[11.5px] text-inkMuted">{p.label}</div>
                    <div className="text-[17px] font-semibold mt-0.5">{baht(totals.get(p.id) ?? 0)}</div>
                  </div>
                ))}
              </div>
              <p className="text-[12px] text-inkMuted mt-2.5 mb-0">
                Total {baht(grand)}. The Expenses account figure is what should have left that bank account this month.
                {selected ? " Shared costs are listed in full here; the dashboard and report count half for each shop." : ""}
              </p>
            </div>

            <div className="card">
              {error ? (
                <p className="text-[13px] m-0" style={{ color: "var(--critical)" }}>
                  Couldn&apos;t load expenses: {error.message}. If this is new, run migration 0054_management_expenses.sql in
                  Supabase.
                </p>
              ) : rows.length === 0 ? (
                <p className="text-[13px] text-inkMuted m-0">No expenses for {monthLabel}.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.8px]">
                    <thead>
                      <tr className="text-[11.5px] text-inkMuted text-left">
                        <th className="pb-1.5 pr-2 font-semibold">Date</th>
                        <th className="pb-1.5 pr-2 font-semibold">What</th>
                        <th className="pb-1.5 pr-2 font-semibold">Shop</th>
                        <th className="pb-1.5 pr-2 font-semibold">Paid from</th>
                        <th className="pb-1.5 pr-2 font-semibold text-right">Amount</th>
                        <th className="pb-1.5 font-semibold text-right">Receipt</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => {
                        const url = r.receipt_path ? receiptUrl.get(r.receipt_path) : undefined;
                        return (
                          <tr key={r.id} style={{ borderTop: "1px solid var(--line)" }}>
                            <td className="py-2 pr-2 whitespace-nowrap align-top">{fmtDay(r.expense_date)}</td>
                            <td className="py-2 pr-2 align-top">
                              {r.description || "—"}
                              <div className="text-[11px] text-inkMuted">
                                {expenseCategoryLabel(r.category)} · {r.logged_by_name}
                              </div>
                            </td>
                            <td className="py-2 pr-2 align-top whitespace-nowrap">
                              {r.branch_id
                                ? businessLabel(r.business, branchName.get(r.branch_id) ?? "—") ?? branchName.get(r.branch_id) ?? "—"
                                : "Shared"}
                            </td>
                            <td className="py-2 pr-2 align-top whitespace-nowrap">{paidFromLabel(r.paid_from)}</td>
                            <td className="py-2 pr-2 align-top text-right whitespace-nowrap font-semibold">{baht(Number(r.amount))}</td>
                            <td className="py-2 align-top text-right whitespace-nowrap">
                              {url ? (
                                <a href={url} target="_blank" rel="noreferrer" className="font-semibold" style={{ color: "var(--accent)" }}>
                                  View
                                </a>
                              ) : (
                                <span className="text-inkMuted">—</span>
                              )}
                              {r.logged_by_user && (
                                <div className="mt-0.5">
                                  <DeleteExpenseButton id={r.id} />
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
