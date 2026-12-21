"use client";

import { useState } from "react";
import { BarList } from "@/components/BarList";
import { fmtTHB } from "@/lib/types";
import { fmtDate } from "@/lib/dates";

export type KpiBranch = {
  slug: string;
  name: string;
  revenue: number;
  prevRevenue: number;
  cost: number;
  profit: number | null;
  bills: number;
  expenses: number;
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
};

export type KpiData = {
  span: number;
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
};

type Key = "revenue" | "profit" | "expenses" | "net";

const pct = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : "—");
const signed = (n: number) => (n < 0 ? `−${fmtTHB(Math.abs(n))}` : fmtTHB(n));

/**
 * The four headline numbers on the shop dashboard. Tapping one opens the
 * full breakdown behind it underneath: by shop, by day, by payment type,
 * products, and every expense line.
 */
export function ShopKpiCards({ d }: { d: KpiData }) {
  const [open, setOpen] = useState<Key | null>(null);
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

      {open && (
        <div className="card mt-3.5">
          {open === "revenue" && <RevenueDetail d={d} />}
          {open === "profit" && <ProfitDetail d={d} gp={gp} />}
          {open === "expenses" && <ExpenseDetail d={d} />}
          {open === "net" && <NetDetail d={d} gp={gp} />}
        </div>
      )}
    </>
  );
}

function H({ children }: { children: React.ReactNode }) {
  return <h4 className="font-display text-[14px] font-semibold mt-5 mb-2 first:mt-0">{children}</h4>;
}

function Table({ head, rows, foot }: { head: string[]; rows: React.ReactNode[][]; foot?: React.ReactNode[] }) {
  return (
    <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
      <table className="w-full text-[12.8px]">
        <thead className="sticky top-0" style={{ background: "var(--surface)" }}>
          <tr className="text-[11.5px] text-inkMuted">
            {head.map((h, i) => (
              <th key={i} className={`pb-1.5 pr-2 font-semibold ${i === 0 ? "text-left" : "text-right"}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} style={{ borderTop: "1px solid var(--line)" }}>
              {r.map((c, j) => (
                <td key={j} className={`py-1.5 pr-2 ${j === 0 ? "text-left" : "text-right num whitespace-nowrap"}`}>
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
                <td key={j} className={`py-1.5 pr-2 ${j === 0 ? "text-left" : "text-right num whitespace-nowrap"}`}>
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

function RevenueDetail({ d }: { d: KpiData }) {
  const multi = d.branches.length > 1;
  const bills = d.branches.reduce((s, b) => s + b.bills, 0);
  const days = [...d.days].reverse();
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
              <p className="text-[11.5px] text-inkMuted mt-1">From the end-of-day sales staff log. Days without a log aren&apos;t split.</p>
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

      <H>Day by day</H>
      <Table
        head={["Date", ...(multi ? d.branches.map((b) => b.name) : []), "Revenue", "Bills", "Avg bill"]}
        rows={days.map((x) => [
          fmtDate(x.date),
          ...(multi ? d.branches.map((b) => (x.byBranch[b.slug] ? fmtTHB(x.byBranch[b.slug]) : muted())) : []),
          fmtTHB(x.revenue),
          x.bills || muted(),
          x.bills ? fmtTHB(x.revenue / x.bills) : muted(),
        ])}
        foot={["Total", ...(multi ? d.branches.map((b) => fmtTHB(b.revenue)) : []), fmtTHB(d.revenue), bills || "", bills ? fmtTHB(d.revenue / bills) : ""]}
      />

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

function ProfitDetail({ d, gp }: { d: KpiData; gp: number }) {
  const multi = d.branches.length > 1;
  const days = [...d.days].reverse();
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

      <H>Day by day</H>
      <Table
        head={["Date", "Revenue", "Cost", "Gross profit", "Margin"]}
        rows={days.map((x) => [
          fmtDate(x.date),
          fmtTHB(x.revenue),
          x.cost ? fmtTHB(x.cost) : muted(),
          x.profit !== null ? fmtTHB(x.profit) : muted(),
          x.profit !== null ? pct(x.profit, x.revenue) : muted(),
        ])}
        foot={["Total", fmtTHB(d.revenue), fmtTHB(d.cost), fmtTHB(gp), pct(gp, d.revenue)]}
      />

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

function ExpenseDetail({ d }: { d: KpiData }) {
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

      <H>Every expense ({items.length})</H>
      {items.length === 0 ? (
        <p className="text-[13px] text-inkMuted">Nothing itemised for these dates.</p>
      ) : (
        <Table
          head={["Date", "Shop", "Category", "What", "By", "Amount"]}
          rows={items.map((x) => [fmtDate(x.date), x.shop, x.category, x.description || muted(), x.by || muted(), fmtTHB(x.amount)])}
          foot={["Total", "", "", "", "", fmtTHB(itemsTotal)]}
        />
      )}
      <p className="text-[11.5px] text-inkMuted mt-2">
        Shared management expenses are split evenly between the shops; with one shop selected you see its share.
      </p>
    </>
  );
}

function NetDetail({ d, gp }: { d: KpiData; gp: number }) {
  const multi = d.branches.length > 1;
  const days = [...d.days].reverse();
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

      <H>Day by day</H>
      <Table
        head={["Date", "Revenue", "Gross profit", "Expenses", "After expenses"]}
        rows={days.map((x) => {
          const p = x.profit ?? (d.haveProfit ? 0 : x.revenue - x.cost);
          const n = p - x.expenses;
          return [
            fmtDate(x.date),
            fmtTHB(x.revenue),
            x.profit !== null || !d.haveProfit ? fmtTHB(p) : muted(),
            x.expenses ? fmtTHB(x.expenses) : muted(),
            <span key="n" style={{ color: n >= 0 ? "var(--good)" : "var(--critical)" }}>
              {signed(n)}
            </span>,
          ];
        })}
        foot={["Total", fmtTHB(d.revenue), fmtTHB(gp), fmtTHB(d.expenseTotal), signed(d.net)]}
      />
    </>
  );
}
