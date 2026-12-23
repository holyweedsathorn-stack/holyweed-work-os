"use client";

import { useState } from "react";
import { BarList } from "@/components/BarList";
import { fmtTHB } from "@/lib/types";
import { fmtDate } from "@/lib/dates";
import { shopInsights, type Insight } from "@/lib/shop-insights";

export type KpiBranch = {
  slug: string;
  name: string;
  revenue: number;
  prevRevenue: number;
  cost: number;
  profit: number | null;
  bills: number;
  expenses: number;
  /** How this shop's customers paid. */
  pay?: { cash: number; card: number; promptpay: number; delivery: number };
};

export type KpiDay = {
  date: string;
  byBranch: Record<string, number>;
  revenue: number;
  cost: number;
  profit: number | null;
  bills: number;
  expenses: number;
};

export type KpiExpenseItem = {
  date: string;
  shop: string;
  category: string;
  description: string;
  amount: number;
  by: string;
  /** Which of the branch's businesses it was for (shop, hostel, bistro), if logged. */
  business?: string | null;
};

export type KpiData = {
  span: number;
  from: string;
  to: string;
  today: string;
  prevExpenseTotal: number;
  prevGross: number;
  revenue: number;
  prevRevenue: number;
  revDelta: number | null;
  haveProfit: boolean;
  grossProfit: number;
  cost: number;
  expenseTotal: number;
  net: number;
  grossSales: number | null;
  discount: number | null;
  payments: { label: string; value: number }[];
  branches: KpiBranch[];
  days: KpiDay[];
  products: { name: string; revenue: number; profit: number | null; units: number }[];
  productNote: string | null;
  expenseCats: { label: string; value: number }[];
  expenseItems: KpiExpenseItem[];
  /** Hostel rooms from the PMS, included in the totals above (null when not in scope). */
  hostel?: {
    revenue: number;
    comm: number;
    net: number;
    nights: number;
    error: string | null;
    /** Each hostel's room revenue, with the shop its money is rung through. */
    byHostel?: { name: string; branchSlug: string; revenue: number; comm: number; net: number; nights: number }[];
  } | null;
};

type Key = "revenue" | "profit" | "expenses" | "net";

const pct = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : "—");
const signed = (n: number) => (n < 0 ? `−${fmtTHB(Math.abs(n))}` : fmtTHB(n));

type Mode = "day" | "week" | "month";
type Bucket = KpiDay & { label: string; salesDays: number };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function bucketKey(iso: string, mode: Mode) {
  if (mode === "day") return iso;
  if (mode === "month") return iso.slice(0, 7);
  const dt = new Date(`${iso}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7)); // back to Monday
  return dt.toISOString().slice(0, 10);
}

function bucketLabel(key: string, mode: Mode) {
  if (mode === "month") return `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
  if (mode === "week") return `Week of ${fmtDate(key)}`;
  return `${DOW[new Date(`${key}T00:00:00Z`).getUTCDay()]} ${fmtDate(key)}`;
}

/** Days rolled up into days, weeks (Mon–Sun) or months, oldest first. */
function group(days: KpiDay[], mode: Mode): Bucket[] {
  const m = new Map<string, Bucket>();
  for (const x of days) {
    const key = bucketKey(x.date, mode);
    let b = m.get(key);
    if (!b) {
      b = { date: key, label: bucketLabel(key, mode), byBranch: {}, revenue: 0, cost: 0, profit: null, bills: 0, expenses: 0, salesDays: 0 };
      m.set(key, b);
    }
    for (const [k, v] of Object.entries(x.byBranch)) b.byBranch[k] = (b.byBranch[k] ?? 0) + v;
    b.revenue += x.revenue;
    b.cost += x.cost;
    b.bills += x.bills;
    b.expenses += x.expenses;
    if (x.profit !== null) b.profit = (b.profit ?? 0) + x.profit;
    if (x.revenue > 0) b.salesDays += 1;
  }
  return [...m.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Newest first, each with its change on the period before it. */
function withChange(buckets: Bucket[], value: (b: Bucket) => number) {
  return buckets
    .map((b, i) => ({ b, prev: i > 0 ? value(buckets[i - 1]) : null, v: value(b) }))
    .reverse();
}

function Change({ now, before, invert }: { now: number; before: number | null; invert?: boolean }) {
  if (before === null || before === 0) return <span className="text-inkMuted">—</span>;
  const ch = ((now - before) / Math.abs(before)) * 100;
  const good = invert ? ch <= 0 : ch >= 0;
  return (
    <span style={{ color: good ? "var(--good)" : "var(--critical)" }}>
      {ch >= 0 ? "▲" : "▼"} {Math.abs(ch).toFixed(1)}%
    </span>
  );
}

/**
 * The four headline numbers on the shop dashboard. Tapping one opens the
 * full breakdown behind it underneath: by shop, by day, by payment type,
 * products, and every expense line.
 */
export function ShopKpiCards({ d }: { d: KpiData }) {
  const [open, setOpen] = useState<Key | null>(null);
  const [mode, setMode] = useState<Mode>(d.span > 62 ? "month" : d.span > 14 ? "week" : "day");
  const buckets = group(d.days, mode);
  const gp = d.haveProfit ? d.grossProfit : d.revenue - d.cost;
  const margin = d.revenue ? ((gp / d.revenue) * 100).toFixed(1) : "0.0";

  const cards: { key: Key; title: string; value: string; foot: React.ReactNode }[] = [
    {
      key: "revenue",
      title: "Revenue",
      value: fmtTHB(d.revenue),
      foot:
        d.revDelta !== null ? (
          <span style={{ color: d.revDelta >= 0 ? "var(--good)" : "var(--critical)" }} className="font-semibold">
            {d.revDelta >= 0 ? "▲" : "▼"} {Math.abs(d.revDelta).toFixed(1)}% vs previous {d.span} days
          </span>
        ) : null,
    },
    {
      key: "profit",
      title: d.haveProfit ? "Gross profit" : "Revenue less cost",
      value: fmtTHB(gp),
      foot: (
        <span className="font-semibold" style={{ color: "var(--good)" }}>
          {margin}% margin
        </span>
      ),
    },
    { key: "expenses", title: "Expenses", value: fmtTHB(d.expenseTotal), foot: <span className="text-inkMuted">from your expense sheets</span> },
    {
      key: "net",
      title: "After expenses",
      value: fmtTHB(d.net),
      foot: (
        <span className="font-semibold" style={{ color: d.net >= 0 ? "var(--good)" : "var(--critical)" }}>
          {d.net >= 0 ? "in profit" : "at a loss"}
        </span>
      ),
    },
  ];

  return (
    <>
      <div className="grid gap-3.5 grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => {
          const active = open === c.key;
          return (
            <button
              key={c.key}
              type="button"
              onClick={() => setOpen(active ? null : c.key)}
              aria-expanded={active}
              className="card text-left cursor-pointer transition-shadow"
              style={active ? { outline: "2px solid var(--accent)", outlineOffset: -2 } : undefined}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold uppercase tracking-wide text-inkMuted">{c.title}</span>
                <span className="text-[11.5px] font-semibold" style={{ color: "var(--accent)" }}>
                  {active ? "Close ▴" : "Details ▾"}
                </span>
              </div>
              <div className="num text-[27px] font-semibold mt-2">{c.value}</div>
              <div className="mt-2 text-[12.5px]">{c.foot}</div>
            </button>
          );
        })}
      </div>

      {d.hostel && (
        <p className="text-[12px] mt-2 mb-0" style={{ color: d.hostel.error ? "var(--warning)" : "var(--ink-muted)" }}>
          {`Hostel rooms are in the shops' Silom sales. ${fmtTHB(d.hostel.comm)} OTA commission (from the PMS, ${d.hostel.nights} bed-nights) is taken off gross profit.`}
          {d.hostel.error && ` Not taken off for ${d.hostel.error}`}
        </p>
      )}

      {open && (
        <div className="card mt-3.5">
          <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
            <span className="text-[12.5px] text-inkMuted">Compare by</span>
            <div className="inline-flex rounded-[9px] border overflow-hidden" style={{ borderColor: "var(--line-strong)" }}>
              {(["day", "week", "month"] as Mode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className="px-3.5 py-1.5 text-[12.5px] font-semibold"
                  style={mode === m ? { background: "var(--accent)", color: "white" } : { background: "var(--surface)" }}
                >
                  {m === "day" ? "Daily" : m === "week" ? "Weekly" : "Monthly"}
                </button>
              ))}
            </div>
          </div>
          {open === "revenue" && <RevenueDetail d={d} buckets={buckets} mode={mode} />}
          {open === "profit" && <ProfitDetail d={d} gp={gp} buckets={buckets} mode={mode} />}
          {open === "expenses" && <ExpenseDetail d={d} buckets={buckets} mode={mode} />}
          {open === "net" && <NetDetail d={d} gp={gp} buckets={buckets} mode={mode} />}
        </div>
      )}

      <Insights items={shopInsights(d)} />
    </>
  );
}

const periodName = (mode: Mode) => (mode === "day" ? "Day by day" : mode === "week" ? "Week by week" : "Month by month");
const periodHead = (mode: Mode) => (mode === "day" ? "Day" : mode === "week" ? "Week" : "Month");
const partialNote = (mode: Mode) =>
  mode === "day" ? null : (
    <p className="text-[11.5px] text-inkMuted mt-1.5">
      The first and last {mode} may be cut off by the dates.
      <br />
      Look at &quot;per day&quot; to compare fairly, or pick a longer range at the top.
    </p>
  );

function H({ children }: { children: React.ReactNode }) {
  return <h4 className="font-display text-[14px] font-semibold mt-5 mb-2 first:mt-0">{children}</h4>;
}

/** Classes for a cell: the first column and any `text` columns are left-aligned and wrap; numbers stay on one line. */
function cellClass(j: number, text: number[]) {
  if (j === 0) return "text-left";
  if (text.includes(j)) return "text-left min-w-[140px] max-w-[260px] whitespace-normal break-words";
  return "text-right num whitespace-nowrap";
}

function Table({
  head,
  rows,
  foot,
  text = [],
}: {
  head: string[];
  rows: React.ReactNode[][];
  foot?: React.ReactNode[];
  text?: number[];
}) {
  return (
    <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
      <table className="w-full text-[12.8px]">
        <thead className="sticky top-0" style={{ background: "var(--surface)" }}>
          <tr className="text-[11.5px] text-inkMuted">
            {head.map((h, i) => (
              <th key={i} className={`pb-1.5 pr-2 font-semibold align-bottom ${i === 0 || text.includes(i) ? "text-left" : "text-right"}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} style={{ borderTop: "1px solid var(--line)" }}>
              {r.map((c, j) => (
                <td key={j} className={`py-1.5 pr-2 align-top ${cellClass(j, text)}`}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {foot && (
          <tfoot>
            <tr className="font-semibold" style={{ borderTop: "2px solid var(--line-strong)" }}>
              {foot.map((c, j) => (
                <td key={j} className={`py-1.5 pr-2 ${cellClass(j, text)}`}>
                  {c}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

const muted = (s = "—") => <span className="text-inkMuted">{s}</span>;

type DetailProps = { d: KpiData; buckets: Bucket[]; mode: Mode };

function RevenueDetail({ d, buckets, mode }: DetailProps) {
  const multi = d.branches.length > 1;
  const bills = d.branches.reduce((s, b) => s + b.bills, 0);
  return (
    <>
      <H>Revenue by shop</H>
      <Table
        head={["Shop", "Revenue", "Share", "Previous", "Change", "Bills", "Avg bill"]}
        rows={d.branches.map((b) => [
          b.name,
          fmtTHB(b.revenue),
          pct(b.revenue, d.revenue),
          fmtTHB(b.prevRevenue),
          b.prevRevenue ? (
            <span style={{ color: b.revenue >= b.prevRevenue ? "var(--good)" : "var(--critical)" }}>
              {b.revenue >= b.prevRevenue ? "▲" : "▼"} {Math.abs(((b.revenue - b.prevRevenue) / b.prevRevenue) * 100).toFixed(1)}%
            </span>
          ) : (
            muted()
          ),
          b.bills || muted(),
          b.bills ? fmtTHB(b.revenue / b.bills) : muted(),
        ])}
        foot={multi ? ["Total", fmtTHB(d.revenue), "100%", fmtTHB(d.prevRevenue), "", bills || "", bills ? fmtTHB(d.revenue / bills) : ""] : undefined}
      />

      {(d.payments.length > 0 || d.grossSales !== null) && (
        <div className="grid gap-5 mt-5 grid-cols-1 md:grid-cols-2">
          {d.payments.length > 0 && (
            <div>
              <H>By payment type</H>
              <BarList rows={d.payments.map((p) => ({ ...p, label: `${p.label} · ${pct(p.value, d.revenue)}` }))} fmt={fmtTHB} />
              <p className="text-[11.5px] text-inkMuted mt-1">From the staff end-of-day sales log.
                <br />
                Days without a log aren&apos;t included.</p>
            </div>
          )}
          {d.grossSales !== null && (
            <div>
              <H>Before discounts</H>
              <Table
                head={["", "Amount"]}
                rows={[
                  ["Gross sales", fmtTHB(d.grossSales)],
                  ["Discounts", signed(-(d.discount ?? 0))],
                ]}
                foot={["Revenue", fmtTHB(d.revenue)]}
              />
            </div>
          )}
        </div>
      )}

      <H>{periodName(mode)}</H>
      <Table
        head={[periodHead(mode), ...(multi ? d.branches.map((b) => b.name) : []), "Revenue", "Change", ...(mode === "day" ? [] : ["Per day"]), "Bills", "Avg bill"]}
        rows={withChange(buckets, (b) => (mode === "day" ? b.revenue : b.revenue / Math.max(1, b.salesDays))).map(({ b: x, prev, v }) => [
          x.label,
          ...(multi ? d.branches.map((b) => (x.byBranch[b.slug] ? fmtTHB(x.byBranch[b.slug]) : muted())) : []),
          fmtTHB(x.revenue),
          <Change key="c" now={v} before={prev} />,
          ...(mode === "day" ? [] : [x.salesDays ? fmtTHB(x.revenue / x.salesDays) : muted()]),
          x.bills || muted(),
          x.bills ? fmtTHB(x.revenue / x.bills) : muted(),
        ])}
        foot={["Total", ...(multi ? d.branches.map((b) => fmtTHB(b.revenue)) : []), fmtTHB(d.revenue), "", ...(mode === "day" ? [] : [""]), bills || "", bills ? fmtTHB(d.revenue / bills) : ""]}
      />
      {mode !== "day" && <p className="text-[11.5px] text-inkMuted mt-1.5">Change compares the sales per day with the {mode} before.</p>}
      {partialNote(mode)}

      {d.products.length > 0 && (
        <>
          <H>Products by revenue</H>
          {d.productNote && <p className="text-[11.5px] text-inkMuted mb-2">{d.productNote}</p>}
          <Table
            head={["Product", "Units", "Revenue", "Share"]}
            rows={[...d.products]
              .sort((a, b) => b.revenue - a.revenue)
              .slice(0, 30)
              .map((p) => [p.name, p.units || muted(), fmtTHB(p.revenue), pct(p.revenue, d.products.reduce((s, x) => s + x.revenue, 0))])}
          />
        </>
      )}
    </>
  );
}

function ProfitDetail({ d, gp, buckets, mode }: DetailProps & { gp: number }) {
  const multi = d.branches.length > 1;
  const bp = (x: Bucket) => x.profit ?? (d.haveProfit ? 0 : x.revenue - x.cost);
  const withProfit = d.products.filter((p) => p.profit !== null);
  return (
    <>
      <H>How it&apos;s worked out</H>
      <Table
        head={["", "Amount", "% of revenue"]}
        rows={[
          ["Revenue", fmtTHB(d.revenue), "100%"],
          ["Cost of the goods sold (Silom)", signed(-d.cost), pct(d.cost, d.revenue)],
        ]}
        foot={[d.haveProfit ? "Gross profit" : "Revenue less cost", fmtTHB(gp), pct(gp, d.revenue)]}
      />

      {multi && (
        <>
          <H>By shop</H>
          <Table
            head={["Shop", "Revenue", "Cost", "Gross profit", "Margin"]}
            rows={d.branches.map((b) => {
              const p = b.profit ?? b.revenue - b.cost;
              return [b.name, fmtTHB(b.revenue), fmtTHB(b.cost), fmtTHB(p), pct(p, b.revenue)];
            })}
          />
        </>
      )}

      <H>{periodName(mode)}</H>
      <Table
        head={[periodHead(mode), "Revenue", "Cost", "Gross profit", "Margin", "Change"]}
        rows={withChange(buckets, (x) => (mode === "day" ? bp(x) : bp(x) / Math.max(1, x.salesDays))).map(({ b: x, prev, v }) => [
          x.label,
          fmtTHB(x.revenue),
          x.cost ? fmtTHB(x.cost) : muted(),
          x.profit !== null || !d.haveProfit ? fmtTHB(bp(x)) : muted(),
          x.profit !== null || !d.haveProfit ? pct(bp(x), x.revenue) : muted(),
          <Change key="c" now={v} before={prev} />,
        ])}
        foot={["Total", fmtTHB(d.revenue), fmtTHB(d.cost), fmtTHB(gp), pct(gp, d.revenue), ""]}
      />
      {partialNote(mode)}

      {withProfit.length > 0 && (
        <>
          <H>Products by profit</H>
          {d.productNote && <p className="text-[11.5px] text-inkMuted mb-2">{d.productNote}</p>}
          <Table
            head={["Product", "Units", "Revenue", "Profit", "Margin"]}
            rows={[...withProfit]
              .sort((a, b) => (b.profit ?? 0) - (a.profit ?? 0))
              .slice(0, 30)
              .map((p) => [p.name, p.units || muted(), fmtTHB(p.revenue), fmtTHB(p.profit ?? 0), pct(p.profit ?? 0, p.revenue)])}
          />
        </>
      )}
    </>
  );
}

function ExpenseDetail({ d, buckets, mode }: DetailProps) {
  const multi = d.branches.length > 1;
  const items = [...d.expenseItems].sort((a, b) => (a.date === b.date ? b.amount - a.amount : b.date.localeCompare(a.date)));
  const itemsTotal = items.reduce((s, x) => s + x.amount, 0);
  return (
    <>
      <div className="grid gap-5 grid-cols-1 md:grid-cols-2">
        <div>
          <H>By category</H>
          {d.expenseCats.length === 0 ? (
            <p className="text-[13px] text-inkMuted">No expenses recorded for these dates.</p>
          ) : (
            <Table
              head={["Category", "Amount", "Share"]}
              rows={d.expenseCats.map((c) => [c.label, fmtTHB(c.value), pct(c.value, d.expenseTotal)])}
              foot={["Total", fmtTHB(d.expenseTotal), "100%"]}
            />
          )}
        </div>
        {multi && (
          <div>
            <H>By shop</H>
            <Table
              head={["Shop", "Expenses", "% of its revenue"]}
              rows={d.branches.map((b) => [b.name, fmtTHB(b.expenses), pct(b.expenses, b.revenue)])}
            />
          </div>
        )}
      </div>

      <H>{periodName(mode)}</H>
      <Table
        head={[periodHead(mode), "Expenses", "Change", "% of revenue"]}
        rows={withChange(buckets, (x) => x.expenses).map(({ b: x, prev, v }) => [
          x.label,
          x.expenses ? fmtTHB(x.expenses) : muted(),
          <Change key="c" now={v} before={prev} invert />,
          pct(x.expenses, x.revenue),
        ])}
        foot={["Total", fmtTHB(d.expenseTotal), "", pct(d.expenseTotal, d.revenue)]}
      />
      {partialNote(mode)}

      <H>Every expense ({items.length})</H>
      {items.length === 0 ? (
        <p className="text-[13px] text-inkMuted">Nothing itemised for these dates.</p>
      ) : (
        <Table
          head={["Date", "Shop", "Category", "What", "By", "Amount"]}
          text={[1, 2, 3, 4]}
          rows={items.map((x) => [fmtDate(x.date), x.shop, x.category, x.description || muted(), x.by || muted(), fmtTHB(x.amount)])}
          foot={["Total", "", "", "", "", fmtTHB(itemsTotal)]}
        />
      )}
      <p className="text-[11.5px] text-inkMuted mt-2">
        Shared management expenses are split evenly between the shops.
        <br />
        With one shop selected, you see only its share.
      </p>
    </>
  );
}

function NetDetail({ d, gp, buckets, mode }: DetailProps & { gp: number }) {
  const multi = d.branches.length > 1;
  const netOf = (x: Bucket) => (x.profit ?? (d.haveProfit ? 0 : x.revenue - x.cost)) - x.expenses;
  return (
    <>
      <H>From revenue to what&apos;s left</H>
      <Table
        head={["", "Amount", "% of revenue"]}
        rows={[
          ["Revenue", fmtTHB(d.revenue), "100%"],
          ["− Cost of the goods sold (Silom)", signed(-d.cost), pct(d.cost, d.revenue)],
          [<b key="gp">= {d.haveProfit ? "Gross profit" : "Revenue less cost"}</b>, <b key="gpv">{fmtTHB(gp)}</b>, pct(gp, d.revenue)],
          ...d.expenseCats.map((c) => [`− ${c.label}`, signed(-c.value), pct(c.value, d.revenue)]),
        ]}
        foot={[
          "= After expenses",
          <span key="n" style={{ color: d.net >= 0 ? "var(--good)" : "var(--critical)" }}>
            {signed(d.net)}
          </span>,
          pct(d.net, d.revenue),
        ]}
      />

      {multi && (
        <>
          <H>By shop</H>
          <Table
            head={["Shop", "Gross profit", "Expenses", "After expenses", "% of revenue"]}
            rows={d.branches.map((b) => {
              const p = b.profit ?? b.revenue - b.cost;
              const n = p - b.expenses;
              return [
                b.name,
                fmtTHB(p),
                fmtTHB(b.expenses),
                <span key="n" style={{ color: n >= 0 ? "var(--good)" : "var(--critical)" }}>
                  {signed(n)}
                </span>,
                pct(n, b.revenue),
              ];
            })}
          />
        </>
      )}

      <H>{periodName(mode)}</H>
      <Table
        head={[periodHead(mode), "Revenue", "Gross profit", "Expenses", "After expenses", "Change"]}
        rows={withChange(buckets, netOf).map(({ b: x, prev }) => {
          const p = x.profit ?? (d.haveProfit ? 0 : x.revenue - x.cost);
          const n = p - x.expenses;
          return [
            x.label,
            fmtTHB(x.revenue),
            x.profit !== null || !d.haveProfit ? fmtTHB(p) : muted(),
            x.expenses ? fmtTHB(x.expenses) : muted(),
            <span key="n" style={{ color: n >= 0 ? "var(--good)" : "var(--critical)" }}>
              {signed(n)}
            </span>,
            <Change key="c" now={n} before={prev} />,
          ];
        })}
        foot={["Total", fmtTHB(d.revenue), fmtTHB(gp), fmtTHB(d.expenseTotal), signed(d.net), ""]}
      />
      {partialNote(mode)}
    </>
  );
}

const TONE: Record<Insight["tone"], { icon: string; color: string }> = {
  bad: { icon: "🔴", color: "var(--critical)" },
  warn: { icon: "🟠", color: "var(--warning)" },
  info: { icon: "🔵", color: "var(--accent)" },
  good: { icon: "🟢", color: "var(--good)" },
};

/** Findings and what to do, worst first. */
function Insights({ items }: { items: Insight[] }) {
  const [all, setAll] = useState(false);
  if (items.length === 0) return null;
  const shown = all ? items : items.slice(0, 5);
  return (
    <div className="card mt-3.5">
      <div className="flex items-baseline justify-between gap-2 flex-wrap mb-1">
        <h3 className="font-display text-[15px] font-semibold">Analysis &amp; recommendations</h3>
        <span className="text-[12px] text-inkMuted">for the dates and shop selected above</span>
      </div>
      <ul className="m-0 p-0 list-none">
        {shown.map((it, i) => (
          <li key={i} className="py-2.5" style={{ borderTop: i ? "1px solid var(--line)" : undefined }}>
            <div className="text-[13.5px] font-semibold">
              <span className="mr-1.5">{TONE[it.tone].icon}</span>
              {it.title}
            </div>
            {it.detail.map((line, j) => (
              <div key={j} className="text-[12.5px] text-inkSecondary mt-0.5">
                {line}
              </div>
            ))}
            {it.list && (
              <ul className="m-0 mt-0.5 pl-5 list-disc text-[12.5px] text-inkSecondary">
                {it.list.map((line, j) => (
                  <li key={j}>{line}</li>
                ))}
              </ul>
            )}
            {it.action && (
              <div className="text-[12.5px] mt-1.5" style={{ color: TONE[it.tone].color }}>
                <b>What to do:</b>
                <ul className="m-0 mt-0.5 pl-5 list-disc">
                  {it.action.map((line, j) => (
                    <li key={j}>{line}</li>
                  ))}
                </ul>
              </div>
            )}
          </li>
        ))}
      </ul>
      {items.length > 5 && (
        <button type="button" onClick={() => setAll(!all)} className="text-[12.5px] font-semibold mt-1" style={{ color: "var(--accent)" }}>
          {all ? "Show fewer" : `Show all ${items.length}`}
        </button>
      )}
    </div>
  );
}
