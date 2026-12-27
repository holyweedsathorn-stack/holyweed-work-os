import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireManager } from "@/lib/guard";
import { Topbar } from "@/components/Topbar";
import { DateRangePicker } from "@/components/DateRangePicker";
import { LineChart } from "@/components/LineChart";
import { BarList } from "@/components/BarList";
import { resolveRange } from "@/lib/range";
import { fmtTHB } from "@/lib/types";
import { fmtDate } from "@/lib/dates";
import { loadFinance, type FinanceData, type DetailLine } from "@/lib/finance";
import { businessLabel } from "@/lib/expense-categories";

export const dynamic = "force-dynamic";

type Tab = "overview" | "profit" | "expenses" | "cash" | "pending";
const TABS: { id: Tab; label: string; color: string }[] = [
  { id: "overview", label: "Overview", color: "var(--ink)" },
  { id: "profit", label: "Profit", color: "var(--good)" },
  { id: "expenses", label: "Expenses", color: "var(--warning)" },
  { id: "cash", label: "Cash & bank", color: "var(--accent2)" },
  { id: "pending", label: "Pending money", color: "var(--accent)" },
];

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const money = (n: number) => (n < 0 ? `−${fmtTHB(Math.abs(n))}` : fmtTHB(n));

/**
 * Finance: one place for the money. Profit (after salaries, rent and
 * utilities), expenses, cash and bank, and money still to come in, for the
 * chosen dates and shop. The detailed tools (Expenses, Bank reconciliation,
 * Cash short/over, Currency Log, Import sales, Reports) sit under it in the
 * Finance menu and are linked from each panel.
 */
export default async function FinancePage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; period?: string; from?: string; to?: string; tab?: string }>;
}) {
  const sp = await searchParams;
  const branch = sp.branch || "all";
  const tab: Tab = (TABS.find((t) => t.id === sp.tab)?.id ?? "overview") as Tab;
  const range = resolveRange(sp.period, sp.from, sp.to);
  const guard = await requireManager("finance.view");
  if (!guard.ok) {
    return (
      <>
        <Topbar title="Finance" sub="" branch={branch} />
        <p className="p-7 text-[13px] text-inkMuted">{guard.error}</p>
      </>
    );
  }

  const supabase = await createClient();
  const f = await loadFinance(supabase, createAdminClient(), guard.orgId, branch, range);
  const shopNames = f.branches.map((b) => b.name).join(" & ") || "All shops";

  const keep = new URLSearchParams();
  for (const k of ["branch", "period", "from", "to"] as const) if (sp[k]) keep.set(k, sp[k]!);
  const hrefFor = (t: Tab) => {
    const p = new URLSearchParams(keep);
    if (t !== "overview") p.set("tab", t);
    const q = p.toString();
    return `/finance${q ? `?${q}` : ""}`;
  };

  return (
    <>
      <Topbar title="Finance" sub={`${shopNames} · ${fmtDate(range.from)} → ${fmtDate(range.to)}`} branch={branch} />
      <div className="flex-1 overflow-y-auto px-4 md:px-7 py-6 pb-16">
        {/* Tabs and dates stay pinned at the top while the page scrolls. */}
        <div
          className="sticky -top-6 z-20 -mx-4 md:-mx-7 px-4 md:px-7 pt-3 -mt-6 pb-0.5 mb-3 no-print max-sm:[&_.flex-wrap]:flex-nowrap max-sm:[&_.flex-wrap]:overflow-x-auto max-sm:[&_.flex-wrap>*]:shrink-0 max-sm:[&_.flex-wrap>*]:whitespace-nowrap"
          style={{ background: "var(--bg)", borderBottom: "1px solid var(--line)" }}
        >
        <nav className="flex gap-1.5 mb-3 overflow-x-auto" aria-label="Finance sections">
          {TABS.map((t) => {
            const active = t.id === tab;
            return (
              <Link
                key={t.id}
                href={hrefFor(t.id)}
                className="rounded-[9px] px-3.5 py-2 text-[13px] font-semibold whitespace-nowrap"
                style={{
                  background: active ? "var(--surface)" : "transparent",
                  border: `1px solid ${active ? "var(--line-strong)" : "transparent"}`,
                  color: active ? t.color : "var(--ink-secondary)",
                }}
              >
                {t.label}
              </Link>
            );
          })}
        </nav>

        <DateRangePicker preset={range.preset} from={range.from} to={range.to} />
        </div>

        {tab === "overview" && <Overview f={f} hrefFor={hrefFor} />}
        {tab === "profit" && <ProfitTab f={f} />}
        {tab === "expenses" && <ExpensesTab f={f} />}
        {tab === "cash" && <CashTab f={f} />}
        {tab === "pending" && <PendingTab f={f} />}
      </div>
    </>
  );
}

/* ------------------------------------------------------------- overview */

function Overview({ f, hrefFor }: { f: FinanceData; hrefFor: (t: Tab) => string }) {
  const p = f.profit;
  const bankTotal = f.cash.bank.reduce((s, b) => s + (b.balance ?? 0), 0);
  const oldestBank = f.cash.bank.map((b) => b.asOf).filter(Boolean).sort()[0] as string | undefined;
  const cashTaken = f.cash.payments.find((x) => x.label === "Cash")?.value ?? 0;
  const electronic = f.cash.payments.filter((x) => x.label !== "Cash").reduce((s, x) => s + x.value, 0);
  return (
    <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
      <SalesMixCard f={f} />
      <div className="sm:col-span-2 xl:col-span-4">
        <ByBusinessCard f={f} />
      </div>
      <BigCard
        color="var(--good)"
        title="Profit"
        value={money(p.net)}
        valueLabel={`Net, ${pct(p.netMargin)} of sales, after all costs`}
        lines={[
          ["Silom sales", fmtTHB(p.revenue)],
          ["Gross profit", `${fmtTHB(p.gross)} (${pct(p.grossMargin)})`],
          ...(p.hostel && p.hostel.comm > 0 ? ([["OTA commission", fmtTHB(p.hostel.comm)]] as [string, string][]) : []),
        ]}
        href={hrefFor("profit")}
        cta="Full profit & loss"
      />
      <BigCard
        color="var(--warning)"
        title="Expenses"
        value={fmtTHB(f.expenses.total)}
        valueLabel={`All costs (${p.revenue ? pct(f.expenses.total / p.revenue) : "—"} of sales)`}
        lines={[
          ["Day-to-day", fmtTHB(f.expenses.dayToDay)],
          ["Salaries, rent & utilities", fmtTHB(f.expenses.overheads)],
          ...(f.expenses.cardFees > 0 ? ([["Card machine fees", fmtTHB(f.expenses.cardFees)]] as [string, string][]) : []),
        ]}
        warn={
          f.expenses.missing.length
            ? `Not entered yet: ${f.expenses.missing.join(", ")}`
            : f.expenses.estimated.length
              ? `${f.expenses.estimated.join(", ")} salaries / rent copied from last month.`
              : null
        }
        href={hrefFor("expenses")}
        cta="See every expense"
      />
      <BigCard
        color="var(--accent2)"
        title="Cash & bank"
        value={f.cash.bank.length ? fmtTHB(bankTotal) : "—"}
        valueLabel={
          f.cash.bank.length
            ? `In the bank${f.cash.bank.length > 1 ? `, all ${f.cash.bank.length} accounts` : ""}${oldestBank ? ` (statement of ${fmtDate(oldestBank)})` : ""}`
            : "No bank statement uploaded yet"
        }
        lines={[
          // Each bank account's balance, so the total above is easy to check.
          ...(f.cash.bank.length > 1
            ? f.cash.bank.map(
                (b) =>
                  [
                    `${b.role === "incoming" ? "Money in" : b.role === "operations" ? "Business payments" : b.role === "card" ? "Card machine (EDC)" : "Account"} ••••${b.label.match(/(\d{4})\)?\s*$/)?.[1] ?? ""}`,
                    b.balance != null ? fmtTHB(b.balance) : "—",
                  ] as [string, string]
              )
            : []),
          ["Cash at the tills", fmtTHB(cashTaken)],
          ["Card, transfer & delivery", fmtTHB(electronic)],
          ...(f.cash.moneyBag.days ? ([["Money bags", fmtTHB(f.cash.moneyBag.inBag)]] as [string, string][]) : []),
        ]}
        warn={oldestBank && oldestBank < addDaysIso(f.today, -10) ? "Out of date: upload the latest statement." : null}
        href={hrefFor("cash")}
        cta="Cash & bank details"
      />
      <BigCard
        color="var(--accent)"
        title="Pending money"
        value={fmtTHB(f.pending.otaPending + f.pending.deskPending)}
        valueLabel="Hostel money not received yet (PMS)"
        lines={[
          ["OTA payouts", fmtTHB(f.pending.otaPending)],
          ["Owed at the desk", fmtTHB(f.pending.deskPending)],
        ]}
        warn={
          f.pending.otaOld > 0
            ? `${fmtTHB(f.pending.otaOld)} waiting over 30 days: check the payout imports.`
            : f.pending.hostels.some((h) => !h.ok)
              ? "Couldn't read the PMS for every hostel."
              : null
        }
        href={hrefFor("pending")}
        cta="See who owes what"
      />
      <div className="card sm:col-span-2 xl:col-span-4">
        <h3 className="font-display text-[15px] font-semibold mb-2">Finance tools</h3>
        <div className="flex flex-wrap gap-2">
          {[
            ["/expenses", "Expenses"],
            ["/reconciliation", "Bank reconciliation"],
            ["/cash-check", "Cash short/over"],
            ["/currency-log", "Currency Log"],
            ["/import", "Import sales"],
            ["/report", "Monthly report (salaries, rent, utilities)"],
            ["/reports", "Daily & weekly reports"],
          ].map(([href, label]) => (
            <Link
              key={href}
              href={href}
              className="rounded-full px-3 py-1.5 text-[12.5px] font-semibold"
              style={{ border: "1px solid var(--line-strong)", color: "var(--accent)" }}
            >
              {label} →
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}

function BigCard({
  color,
  title,
  value,
  valueLabel,
  lines,
  warn,
  href,
  cta,
}: {
  color: string;
  title: string;
  value: string;
  valueLabel: string;
  lines: [string, string][];
  warn?: string | null;
  href: string;
  cta: string;
}) {
  return (
    <Link href={href} className="card block !p-3.5 flex flex-col" style={{ borderLeft: `3px solid ${color}` }}>
      <div className="text-[11px] font-semibold uppercase tracking-wide" style={{ color }}>
        {title}
      </div>
      <div className="num text-[22px] font-semibold leading-tight mt-0.5" style={{ color }}>
        {value}
      </div>
      <div className="text-[11.5px] text-inkMuted leading-snug">{valueLabel}</div>
      <div className="mt-2 pt-2 flex flex-col gap-1" style={{ borderTop: "1px solid var(--line)" }}>
        {lines.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-2 text-[12px]">
            <span className="text-inkSecondary">{k}</span>
            <span className="num font-semibold">{v}</span>
          </div>
        ))}
      </div>
      {warn && (
        <div className="text-[11.5px] leading-snug mt-2" style={{ color: "var(--warning)" }}>
          ⚠ {warn}
        </div>
      )}
      <div className="text-[12px] font-semibold mt-auto pt-2" style={{ color: "var(--accent)" }}>
        → {cta}
      </div>
    </Link>
  );
}

function SalesMixCard({ f }: { f: FinanceData }) {
  const m = f.salesMix;
  const COLOR = { shop: "var(--good)", hostel: "var(--accent2)", bistro: "var(--warning)" } as const;
  const max = Math.max(...m.rows.map((r) => r.amount), 1);
  return (
    <div className="card sm:col-span-2 xl:col-span-4" style={{ borderLeft: "3px solid var(--ink)" }}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <div>
          <div className="text-[12px] font-semibold uppercase tracking-wide text-inkSecondary">Total sales</div>
          <div className="num text-[22px] font-semibold leading-tight mt-0.5">{fmtTHB(m.total)}</div>
        </div>
        <div className="text-[12px] text-inkMuted max-w-[460px]">
          Shops and hostels from Silom; each hostel's rooms (from the PMS, by night stayed) are taken out of its shop.
          Holy Bistro from the staff's daily log.
        </div>
      </div>
      <div className="text-[11.5px] text-inkMuted mt-2">Tap a line to see its details.</div>
      <div className="mt-1">
        {m.rows.map((r) => (
          <details key={r.key} className="group" style={{ borderTop: "1px solid var(--line)" }}>
            <summary className="list-none cursor-pointer [&::-webkit-details-marker]:hidden grid items-center gap-x-3 py-1.5 grid-cols-[1fr_auto_52px] sm:grid-cols-[230px_1fr_auto_52px]">
              <div className="min-w-0">
                <div className="text-[13px] font-medium flex items-center gap-1.5">
                  <span className="text-inkMuted text-[9px] transition-transform group-open:rotate-90">▶</span>
                  <span className="w-[8px] h-[8px] rounded-full shrink-0" style={{ background: COLOR[r.kind] }} />
                  <span className="truncate">{r.label}</span>
                </div>
                {r.note && <div className="text-[11.5px] text-inkMuted ml-[27px]">{r.note}</div>}
              </div>
              <div className="hidden sm:block h-[8px] rounded-[4px] overflow-hidden" style={{ background: "var(--surface-2)" }}>
                <div className="h-full rounded-[4px]" style={{ width: `${(r.amount / max) * 100}%`, background: COLOR[r.kind] }} />
              </div>
              <div className="num text-[13px] font-semibold text-right">{fmtTHB(r.amount)}</div>
              <div className="num text-[12px] text-inkMuted text-right">{m.total ? pct(r.amount / m.total) : "—"}</div>
            </summary>
            <div className="mb-2.5 ml-[18px] rounded-[10px] px-3 py-2" style={{ background: "var(--surface-2)" }}>
              <div className="grid gap-x-6 grid-cols-1 md:grid-cols-2">
                {r.facts.map((x) => (
                  <div key={x.label} className="flex justify-between gap-3 py-1.5" style={{ borderBottom: "1px solid var(--line)" }}>
                    <div className="min-w-0">
                      <div className="text-[12.5px]">{x.label}</div>
                      {x.sub && <div className="text-[11.5px] text-inkMuted">{x.sub}</div>}
                    </div>
                    <div className="num text-[12.5px] font-semibold whitespace-nowrap">{x.value}</div>
                  </div>
                ))}
              </div>
              <Link href={r.href} className="inline-block text-[12px] font-semibold mt-2" style={{ color: "var(--accent)" }}>
                → {r.hrefLabel}
              </Link>
            </div>
          </details>
        ))}
      </div>
      {m.hostelError && (
        <div className="text-[12px] mt-2" style={{ color: "var(--warning)" }}>
          ⚠ Couldn't read the PMS ({m.hostelError}), so hostel money is still inside its shop.
        </div>
      )}
    </div>
  );
}

function ByBusinessCard({ f }: { f: FinanceData }) {
  const bb = f.byBusiness;
  const COLOR = { shop: "var(--good)", hostel: "var(--accent2)", bistro: "var(--warning)", shared: "var(--ink-muted)" } as const;
  const cols = "grid items-center gap-x-3 grid-cols-[1fr_86px_60px] sm:grid-cols-[1fr_100px_100px_100px_100px_64px]";
  const netColor = (v: number) => (v >= 0 ? "var(--good)" : "var(--critical)");
  // A margin beyond ±100% (tiny sales against a month of costs) says nothing useful.
  const margin = (net: number, sales: number) => (sales > 0 && Math.abs(net / sales) <= 1 ? pct(net / sales) : "—");
  return (
    <div className="card">
      <h3 className="font-display text-[15px] font-semibold">Profit by business</h3>
      <p className="text-[11.5px] text-inkMuted mb-2">
        Each shop pays its branch's salaries, rent and utilities; a hostel carries its OTA commission and the expenses logged for it.
        Tap a line to see how.
      </p>
      <div className={`${cols} text-[11px] font-semibold uppercase tracking-wide text-inkMuted py-1`}>
        <span>Business</span>
        <span className="hidden sm:block text-right">Sales</span>
        <span className="hidden sm:block text-right">Gross</span>
        <span className="hidden sm:block text-right">Costs</span>
        <span className="text-right">Net</span>
        <span className="text-right">Margin</span>
      </div>
      {bb.units.map((u) => (
        <details key={u.key} className="group" style={{ borderTop: "1px solid var(--line)" }}>
          <summary className={`${cols} list-none cursor-pointer [&::-webkit-details-marker]:hidden py-2`}>
            <span className="text-[13px] font-medium flex items-center gap-1.5 min-w-0">
              <span className="text-inkMuted text-[9px] transition-transform group-open:rotate-90">▶</span>
              <span className="w-[8px] h-[8px] rounded-full shrink-0" style={{ background: COLOR[u.kind] }} />
              <span className="truncate">{u.label}</span>
            </span>
            <span className="hidden sm:block num text-[12.5px] text-right">{u.sales ? fmtTHB(u.sales) : "—"}</span>
            <span className="hidden sm:block num text-[12.5px] text-right">{u.gross ? fmtTHB(u.gross) : "—"}</span>
            <span className="hidden sm:block num text-[12.5px] text-right">{money(-u.costs)}</span>
            <span className="num text-[13px] font-semibold text-right" style={{ color: netColor(u.net) }}>
              {money(u.net)}
            </span>
            <span className="num text-[12px] text-inkMuted text-right">{margin(u.net, u.sales)}</span>
          </summary>
          <div className="mb-2.5 ml-[18px] rounded-[10px] px-3 py-1.5 grid gap-x-6 grid-cols-1 md:grid-cols-2" style={{ background: "var(--surface-2)" }}>
            {u.facts.map((x) => (
              <div key={x.label} className="flex justify-between gap-3 py-1.5" style={{ borderBottom: "1px solid var(--line)" }}>
                <div className="min-w-0">
                  <div className="text-[12.5px]">{x.label}</div>
                  {x.sub && <div className="text-[11.5px] text-inkMuted">{x.sub}</div>}
                </div>
                <div className="num text-[12.5px] font-semibold whitespace-nowrap">{x.value}</div>
              </div>
            ))}
          </div>
        </details>
      ))}
      <div className={`${cols} py-2 font-semibold`} style={{ borderTop: "1px solid var(--line-strong)" }}>
        <span className="text-[13px] pl-[18px]">All businesses</span>
        <span className="hidden sm:block num text-[12.5px] text-right">{fmtTHB(bb.total.sales)}</span>
        <span className="hidden sm:block num text-[12.5px] text-right">{fmtTHB(bb.total.gross)}</span>
        <span className="hidden sm:block num text-[12.5px] text-right">{money(-bb.total.costs)}</span>
        <span className="num text-[13px] text-right" style={{ color: netColor(bb.total.net) }}>
          {money(bb.total.net)}
        </span>
        <span className="num text-[12px] text-inkMuted text-right">{margin(bb.total.net, bb.total.sales)}</span>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- profit */

function ProfitTab({ f }: { f: FinanceData }) {
  const p = f.profit;
  const tick = Math.max(1, Math.ceil(f.days.length / 10));
  const rows: [string, number, string?][] = [
    ["Sales", p.revenue],
    ["Cost of goods", -p.cogs],
    ...(p.hostel && p.hostel.comm > 0 ? ([["OTA commission (hostel)", -p.hostel.comm, "included in cost of goods"]] as [string, number, string][]) : []),
    ["Gross profit", p.gross],
    ["Day-to-day expenses", -f.expenses.dayToDay],
    ["Salaries, rent & utilities", -f.expenses.overheads, "full month, as on the Monthly report"],
    ...(f.expenses.cardFees > 0 ? ([["Card machine fees", -f.expenses.cardFees, "kept by the bank"]] as [string, number, string][]) : []),
    ["Net profit", p.net],
  ];
  return (
    <>
      <div className="grid gap-3.5 grid-cols-2 lg:grid-cols-4 mb-3.5">
        <Kpi label="Sales" value={fmtTHB(p.revenue)} />
        <Kpi label="Gross profit" value={fmtTHB(p.gross)} sub={`${pct(p.grossMargin)} margin`} color="var(--good)" />
        <Kpi label="All costs" value={fmtTHB(f.expenses.total)} sub="expenses, salaries, rent, utilities, card fees" color="var(--warning)" />
        <Kpi label="Net profit" value={money(p.net)} sub={`${pct(p.netMargin)} of sales`} color={p.net >= 0 ? "var(--good)" : "var(--critical)"} />
      </div>
      <div className="grid gap-3.5 grid-cols-1 lg:grid-cols-[3fr_2fr] items-start">
        <div className="card">
          <h3 className="font-display text-[15px] font-semibold">Profit per day</h3>
          <p className="text-[12px] text-inkMuted mb-2">Net spreads the month's salaries, rent, utilities and card fees evenly over the days shown.</p>
          <Legend items={[["Gross profit", "var(--good)"], ["Net profit", "var(--accent2)"]]} />
          <LineChart
            area
            yFormat="thbk"
            xTickEvery={tick}
            series={[
              { key: "gross", label: "Gross profit", color: "var(--good)", data: f.days.map((d) => ({ x: d.date.slice(5), y: d.gross })) },
              { key: "net", label: "Net profit", color: "var(--accent2)", data: f.days.map((d) => ({ x: d.date.slice(5), y: d.net })) },
            ]}
          />
        </div>
        <div className="card">
          <h3 className="font-display text-[15px] font-semibold mb-2">Profit & loss</h3>
          <Table
            rows={rows.map(([k, v, note]) => ({
              cells: [k, money(v)],
              strong: k === "Gross profit" || k === "Net profit",
              note,
            }))}
          />
        </div>
        <div className="lg:col-span-2">
          <ByBusinessCard f={f} />
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------- expenses */

function ExpensesTab({ f }: { f: FinanceData }) {
  const e = f.expenses;
  const tick = Math.max(1, Math.ceil(f.days.length / 10));
  const days = Math.max(1, f.days.length);
  // Salary advances are inside the salaries, so they aren't a category of their own here.
  const cats: CatRow[] = [
    ...e.categories
      .filter((c) => c.label !== "Salary advances")
      .map((c) => ({
        label: c.label,
        value: c.value,
        details: e.items
          .filter((x) => x.category === c.label)
          .sort((a, b) => b.amount - a.amount)
          .map((x) => ({
            label: x.description || "—",
            sub: `${x.date ? fmtDate(x.date) : "—"} · ${businessLabel(x.business, x.shop) ?? x.shop}${x.by ? ` · ${x.by}` : ""}`,
            amount: x.amount,
          })),
      })),
    ...e.overheadLines.map((l) => ({ label: l.label, value: l.amount, details: l.details })),
  ].sort((a, b) => b.value - a.value);
  const items = [...e.items].sort((a, b) => b.amount - a.amount).slice(0, 15);
  return (
    <>
      <div className="grid gap-3.5 grid-cols-2 lg:grid-cols-4 mb-3.5">
        <Kpi label="All costs" value={fmtTHB(e.total)} color="var(--warning)" />
        <Kpi label="Day-to-day" value={fmtTHB(e.dayToDay)} sub="logged by staff & management" />
        <Kpi label="Salaries, rent & utilities" value={fmtTHB(e.overheads)} sub="full month, as on the Monthly report" />
        <Kpi label="Average per day" value={fmtTHB(e.total / days)} />
      </div>
      {e.estimated.length > 0 && e.missing.length === 0 && (
        <div className="card mb-3.5 text-[13px] text-inkMuted">
          {e.estimated.join(", ")}: salaries and rent are copied from the month before until they're entered on the{" "}
          <Link href="/report" style={{ color: "var(--accent)" }}>
            Monthly report
          </Link>
          .
        </div>
      )}
      {e.missing.length > 0 && (
        <div className="card mb-3.5 text-[13px]" style={{ color: "var(--warning)" }}>
          ⚠ Not entered yet: {e.missing.join(", ")}. Add them on the{" "}
          <Link href="/report" style={{ color: "var(--accent)" }}>
            Monthly report
          </Link>{" "}
          so net profit is right.
        </div>
      )}
      <div className="grid gap-3.5 grid-cols-1 lg:grid-cols-[3fr_2fr] items-start">
        <div className="card">
          <h3 className="font-display text-[15px] font-semibold mb-2">Costs per day</h3>
          <LineChart
            area
            yFormat="thbk"
            xTickEvery={tick}
            series={[{ key: "exp", label: "Costs", color: "var(--warning)", data: f.days.map((d) => ({ x: d.date.slice(5), y: d.expenses })) }]}
          />
        </div>
        <div className="card">
          <h3 className="font-display text-[15px] font-semibold mb-2">By category</h3>
          <p className="text-[12px] text-inkMuted mb-1.5">Share of all costs. Tap a category to see what's in it.</p>
          {cats.length ? <CategoryList rows={cats} total={e.total} /> : <p className="text-[13px] text-inkMuted">No costs in this period.</p>}
          {e.advances > 0 && (
            <p className="text-[12px] text-inkMuted mt-2">
              {fmtTHB(e.advances)} of salary advances are left out: they're part of the salaries.
            </p>
          )}
        </div>
        <div className="card lg:col-span-2">
          <div className="flex justify-between items-baseline mb-2">
            <h3 className="font-display text-[15px] font-semibold">Biggest expenses</h3>
            <Link href="/expenses" className="text-[12.5px] font-semibold" style={{ color: "var(--accent)" }}>
              All expenses →
            </Link>
          </div>
          <Table
            head={["Date", "Business", "Category", "What", "Amount"]}
            rows={items.map((x) => ({ cells: [x.date ? fmtDate(x.date) : "—", businessLabel(x.business, x.shop) ?? x.shop, x.category, x.description || "—", fmtTHB(x.amount)] }))}
          />
        </div>
      </div>
    </>
  );
}

/* ----------------------------------------------------------------- cash */

function CashTab({ f }: { f: FinanceData }) {
  const c = f.cash;
  const takings = c.payments.map((x, i) => ({ ...x, color: i === 0 ? "var(--accent2)" : "var(--ink-muted)" }));
  return (
    <div className="grid gap-3.5 grid-cols-1 lg:grid-cols-2 items-start">
      <div className="card lg:col-span-2">
        <div className="flex justify-between items-baseline mb-2">
          <h3 className="font-display text-[15px] font-semibold">Bank</h3>
          <Link href="/reconciliation" className="text-[12.5px] font-semibold" style={{ color: "var(--accent)" }}>
            Upload a statement →
          </Link>
        </div>
        {c.bank.length ? (
          <Table
            head={["Account", "Balance", "As of", "In (this period)", "Out (this period)", "OTA payouts in"]}
            rows={c.bank.map((b) => ({
              cells: [
                `${b.bank} · ${b.label}${b.role === "incoming" ? " · money in" : b.role === "operations" ? " · business payments" : ""}`,
                b.balance != null ? fmtTHB(b.balance) : "—",
                b.asOf ? fmtDate(b.asOf) : "—",
                fmtTHB(b.moneyIn),
                fmtTHB(b.moneyOut),
                fmtTHB(b.otaIn),
              ],
            }))}
          />
        ) : (
          <p className="text-[13px] text-inkMuted">No bank account yet. Upload a statement on Bank reconciliation.</p>
        )}
        <p className="text-[12px] text-inkMuted mt-2">
          Balances come from the last statement uploaded, so they're only as new as that statement. In and out only
          count days the statements cover.
        </p>
      </div>
      <div className="card">
        <h3 className="font-display text-[15px] font-semibold mb-2">Takings by payment type</h3>
        {takings.length ? <BarList rows={takings} fmt={fmtTHB} /> : <p className="text-[13px] text-inkMuted">No payment split for these days yet.</p>}
        <p className="text-[12px] text-inkMuted mt-2">Card, transfer and delivery go straight to the bank; cash stays in the shop until it's banked.</p>
      </div>
      <div className="card">
        <div className="flex justify-between items-baseline mb-2">
          <h3 className="font-display text-[15px] font-semibold">Cash at the shops</h3>
          <Link href="/cash-check" className="text-[12.5px] font-semibold" style={{ color: "var(--accent)" }}>
            Cash short/over →
          </Link>
        </div>
        <Mini label="Put in money bags" value={fmtTHB(c.moneyBag.inBag)} />
        <div className="grid grid-cols-2 gap-2 mt-2">
          <Mini label="Coins kept in the drawer" value={fmtTHB(c.moneyBag.coinsKept)} />
          <Mini label="Days logged" value={`${c.moneyBag.days} of ${c.moneyBag.logs}`} />
        </div>
        <p className="text-[12px] text-inkMuted mt-2">From the staff's end-of-day logs that have the money bag filled in.</p>
      </div>
      <div className="card lg:col-span-2">
        <div className="flex justify-between items-baseline mb-2">
          <h3 className="font-display text-[15px] font-semibold">Currency exchange desk</h3>
          <Link href="/currency-log" className="text-[12.5px] font-semibold" style={{ color: "var(--accent)" }}>
            Currency Log →
          </Link>
        </div>
        {c.fx.length ? (
          <Table
            head={["Currency", "Exchanges", "Foreign cash taken in", "Baht paid out", "Fees earned"]}
            rows={c.fx.map((x) => ({
              cells: [x.code, String(x.count), x.foreign.toLocaleString("en-US", { maximumFractionDigits: 2 }), fmtTHB(x.thb), fmtTHB(x.fees)],
            }))}
          />
        ) : (
          <p className="text-[13px] text-inkMuted">No exchanges in this period.</p>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------- pending */

function PendingTab({ f }: { f: FinanceData }) {
  const pd = f.pending;
  return (
    <>
      <div className="grid gap-3.5 grid-cols-2 lg:grid-cols-4 mb-3.5">
        <Kpi label="All pending" value={fmtTHB(pd.otaPending + pd.deskPending)} color="var(--accent)" />
        <Kpi label="Waiting for OTA payouts" value={fmtTHB(pd.otaPending)} sub="booking sites hold it" />
        <Kpi label="Waited over 30 days" value={fmtTHB(pd.otaOld)} sub="check the payout imports" color={pd.otaOld > 0 ? "var(--warning)" : undefined} />
        <Kpi label="Guests owe at the desk" value={fmtTHB(pd.deskPending)} sub="cash / PromptPay to collect" />
      </div>
      <div className="grid gap-3.5 grid-cols-1 lg:grid-cols-2 items-start">
        {pd.hostels.map((h) => (
          <div key={h.name} className="card">
            <h3 className="font-display text-[15px] font-semibold mb-2">{h.name}</h3>
            {!h.ok ? (
              <p className="text-[13px]" style={{ color: "var(--warning)" }}>
                Couldn't read the PMS: {h.error}
              </p>
            ) : (
              <>
                <Table
                  head={["Booking site", "Stays", "Waiting", "Over 30 days", "Since"]}
                  rows={[
                    ...h.ota.map((o) => ({
                      cells: [o.label, String(o.stays), fmtTHB(o.total), o.old > 0 ? fmtTHB(o.old) : "—", o.oldest ? fmtDate(o.oldest) : "—"],
                    })),
                    { cells: ["Owed at the desk", String(h.desk.stays), fmtTHB(h.desk.total), "", ""], strong: true },
                  ]}
                />
                {h.ota.length === 0 && <p className="text-[12px] text-inkMuted mt-2">No OTA payouts waiting.</p>}
              </>
            )}
          </div>
        ))}
      </div>
      <p className="text-[12px] text-inkMuted mt-3">
        From the PMS: payments shown there as "awaiting collection" on stays that have started. An OTA payout counts as
        received once it's collected or the payout file is imported in the PMS. Guest deposits aren't recorded anywhere
        yet, so they aren't here.
      </p>
    </>
  );
}

/* -------------------------------------------------------------- helpers */

type CatRow = { label: string; value: number; details: DetailLine[] };

/** Cost categories with their share of all costs; each opens to show the people, bills or expenses behind it. */
function CategoryList({ rows, total }: { rows: CatRow[]; total: number }) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <div>
      {rows.map((r, i) => {
        const share = total > 0 ? r.value / total : 0;
        const color = i === 0 ? "var(--warning)" : i === 1 ? "var(--accent2)" : "var(--ink-muted)";
        return (
          <details key={r.label} className="group" style={{ borderTop: i ? "1px solid var(--line)" : undefined }}>
            <summary className="list-none cursor-pointer py-2 [&::-webkit-details-marker]:hidden">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[13px] font-medium flex items-center gap-1.5 min-w-0">
                  <span className="text-inkMuted text-[10px] transition-transform group-open:rotate-90">▶</span>
                  <span className="truncate">{r.label}</span>
                </span>
                <span className="whitespace-nowrap">
                  <span className="num text-[13px] font-semibold">{fmtTHB(r.value)}</span>
                  <span className="num text-[12px] text-inkMuted ml-2 inline-block w-[44px] text-right">{pct(share)}</span>
                </span>
              </div>
              <div className="h-[7px] rounded-[4px] overflow-hidden mt-1.5 ml-[18px]" style={{ background: "var(--surface-2)" }}>
                <div className="h-full rounded-[4px]" style={{ width: `${(r.value / max) * 100}%`, background: color }} />
              </div>
            </summary>
            <div className="ml-[18px] mb-2.5 rounded-[10px] px-3 py-1" style={{ background: "var(--surface-2)" }}>
              {r.details.length === 0 ? (
                <p className="text-[12px] text-inkMuted py-1.5">No breakdown saved for this one.</p>
              ) : (
                r.details.map((d, j) => (
                  <div key={j} className="flex justify-between gap-3 py-1.5" style={{ borderTop: j ? "1px solid var(--line)" : undefined }}>
                    <div className="min-w-0">
                      <div className="text-[12.5px]">{d.label}</div>
                      {d.sub && <div className="text-[11.5px] text-inkMuted">{d.sub}</div>}
                    </div>
                    <div className="text-right whitespace-nowrap">
                      <div className="num text-[12.5px] font-semibold">{fmtTHB(d.amount)}</div>
                      {r.value > 0 && <div className="num text-[11px] text-inkMuted">{pct(d.amount / r.value)}</div>}
                    </div>
                  </div>
                ))
              )}
            </div>
          </details>
        );
      })}
    </div>
  );
}

function Legend({ items }: { items: [string, string][] }) {
  return (
    <div className="flex gap-4 mb-1">
      {items.map(([label, color]) => (
        <span key={label} className="flex items-center gap-1.5 text-[12px] text-inkSecondary">
          <span className="w-[10px] h-[3px] rounded-full" style={{ background: color }} />
          {label}
        </span>
      ))}
    </div>
  );
}

function addDaysIso(iso: string, n: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function Kpi({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <div className="card">
      <div className="text-[12px] text-inkMuted">{label}</div>
      <div className="num text-[20px] md:text-[22px] font-semibold mt-1" style={{ color: color ?? "var(--ink)" }}>
        {value}
      </div>
      {sub && <div className="text-[12px] text-inkMuted">{sub}</div>}
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[10px] p-2.5" style={{ background: "var(--surface-2)" }}>
      <div className="text-[11.5px] text-inkMuted">{label}</div>
      <div className="num text-[15px] font-semibold mt-0.5">{value}</div>
    </div>
  );
}

function Table({ head, rows }: { head?: string[]; rows: { cells: string[]; strong?: boolean; note?: string }[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        {head && (
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={h} className={`text-[11.5px] font-semibold text-inkMuted uppercase tracking-wide py-1.5 ${i ? "text-right" : "text-left"}`}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {rows.map((r, ri) => (
            <tr key={ri} style={{ borderTop: "1px solid var(--line)" }}>
              {r.cells.map((c, i) => (
                <td key={i} className={`py-2 ${i ? "text-right num" : "text-left"} ${r.strong ? "font-semibold" : ""}`}>
                  {c}
                  {i === 0 && r.note && <div className="text-[11.5px] text-inkMuted font-normal">{r.note}</div>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
