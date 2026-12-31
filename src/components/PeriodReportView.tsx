import Link from "next/link";
import { expenseCategoryLabel } from "@/lib/expense-categories";
import { paidFromLabel } from "@/lib/management-expenses";
import { fmtBaht as baht, REPORT_KIND_LABEL, type PeriodReport } from "@/lib/period-report";

function Change({ now, prev, label }: { now: number; prev: number; label: string }) {
  if (prev <= 0) return <span className="text-inkMuted">no figure for {label}</span>;
  const pct = Math.round((now / prev - 1) * 100);
  const up = pct >= 0;
  return (
    <span style={{ color: up ? "var(--good)" : "var(--critical)" }}>
      {up ? "▲" : "▼"} {Math.abs(pct)}% vs {label}
    </span>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: React.ReactNode }) {
  return (
    <div className="rounded-[10px] px-3 py-2.5" style={{ background: "var(--surface-2)" }}>
      <div className="text-[11.5px] text-inkMuted">{label}</div>
      <div className="text-[18px] font-semibold mt-0.5">{value}</div>
      {sub && <div className="text-[11.5px] mt-0.5">{sub}</div>}
    </div>
  );
}

/** The body of a daily, weekly or monthly report. */
export function PeriodReportView({ report: r }: { report: PeriodReport }) {
  const p = r.period;
  return (
    <div className="flex flex-col gap-3.5">
      <div className="card">
        <div className="text-[12px] text-inkMuted">{REPORT_KIND_LABEL[p.kind]}</div>
        <h2 className="font-display text-[20px] font-semibold m-0">{p.label}</h2>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 mt-3">
          <Stat label="Shop sales" value={baht(r.total.revenue)} sub={<Change now={r.total.revenue} prev={r.total.prevRevenue} label={p.prev.label} />} />
          <Stat label="Holy Bistro" value={baht(r.bistro.revenue)} sub={<Change now={r.bistro.revenue} prev={r.bistro.prevRevenue} label={p.prev.label} />} />
          <Stat label="Expenses logged" value={baht(r.total.expenses)} />
          <Stat label="Hostel check-ins" value={String(r.hostel.checkIns)} sub={<span className="text-inkMuted">{r.hostel.inHouse} in house at end</span>} />
        </div>
      </div>

      <div className="card">
        <h3 className="font-display text-[15px] font-semibold mb-2">
          To check{" "}
          <span className="text-[12.5px] font-normal text-inkMuted">
            {r.flags.length === 0 ? "· nothing" : `· ${r.flags.length}`}
          </span>
        </h3>
        {r.flags.length === 0 ? (
          <p className="text-[13px] m-0" style={{ color: "var(--good)" }}>
            Everything logged and matching.
          </p>
        ) : (
          <ul className="m-0 pl-0 list-none flex flex-col gap-1.5">
            {r.flags.map((f, i) => (
              <li
                key={i}
                className="text-[13px] rounded-[8px] px-2.5 py-1.5"
                style={{
                  background: f.level === "bad" ? "var(--critical-soft)" : "var(--warning-soft)",
                  color: f.level === "bad" ? "var(--critical)" : "var(--warning)",
                }}
              >
                {f.text}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card">
        <h3 className="font-display text-[15px] font-semibold mb-2">Shops</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-[12.8px]">
            <thead>
              <tr className="text-[11.5px] text-inkMuted text-left">
                <th className="pb-1.5 pr-2 font-semibold">Shop</th>
                <th className="pb-1.5 pr-2 font-semibold text-right">Sales</th>
                <th className="pb-1.5 pr-2 font-semibold text-right">Cash</th>
                <th className="pb-1.5 pr-2 font-semibold text-right">Card</th>
                <th className="pb-1.5 pr-2 font-semibold text-right">PromptPay</th>
                <th className="pb-1.5 pr-2 font-semibold text-right">Delivery</th>
                <th className="pb-1.5 pr-2 font-semibold text-right">Gross profit</th>
                <th className="pb-1.5 pr-2 font-semibold text-right">Cash count</th>
                <th className="pb-1.5 pr-2 font-semibold text-right">Expenses</th>
                <th className="pb-1.5 font-semibold text-right">Hours</th>
              </tr>
            </thead>
            <tbody>
              {r.shops.map((s) => (
                <tr key={s.branchId} style={{ borderTop: "1px solid var(--line)" }}>
                  <td className="py-2 pr-2 align-top">
                    <b className="font-semibold">{s.name}</b>
                    <div className="text-[11px] text-inkMuted">
                      {s.daysFromSilom} Silom · {s.daysFromStaff} staff{s.daysMissing ? ` · ${s.daysMissing} missing` : ""}
                      {s.bills ? ` · ${s.bills} bills` : ""}
                    </div>
                  </td>
                  <td className="py-2 pr-2 text-right align-top whitespace-nowrap">
                    <b className="font-semibold">{baht(s.revenue)}</b>
                    <div className="text-[11px]">
                      <Change now={s.revenue} prev={s.prevRevenue} label={p.prev.label} />
                    </div>
                  </td>
                  <td className="py-2 pr-2 text-right align-top">{baht(s.cash)}</td>
                  <td className="py-2 pr-2 text-right align-top">{baht(s.card)}</td>
                  <td className="py-2 pr-2 text-right align-top">{baht(s.promptpay)}</td>
                  <td className="py-2 pr-2 text-right align-top">{baht(s.delivery)}</td>
                  <td className="py-2 pr-2 text-right align-top">{s.grossProfit == null ? "—" : baht(s.grossProfit)}</td>
                  <td className="py-2 pr-2 text-right align-top whitespace-nowrap">
                    {s.cashDaysCounted === 0 ? (
                      <span className="text-inkMuted">not counted</span>
                    ) : Math.abs(s.cashDiff) <= 20 ? (
                      <span style={{ color: "var(--good)" }}>OK</span>
                    ) : (
                      <span style={{ color: "var(--critical)" }}>
                        {s.cashDiff < 0 ? "short" : "over"} {baht(Math.abs(s.cashDiff))}
                      </span>
                    )}
                  </td>
                  <td className="py-2 pr-2 text-right align-top">{baht(s.expenses)}</td>
                  <td className="py-2 text-right align-top">{s.hours}h</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid gap-3.5 grid-cols-1 lg:grid-cols-2 items-start">
        <div className="card">
          <h3 className="font-display text-[15px] font-semibold mb-2">Expenses</h3>
          {r.total.expenses === 0 ? (
            <p className="text-[13px] text-inkMuted m-0">No expenses logged.</p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[12.8px]">
                {r.expenses.byPaidFrom.map((x) => (
                  <div key={x.paidFrom} className="flex justify-between">
                    <span className="text-inkSecondary">{x.paidFrom === "shop" ? "Shop (staff)" : paidFromLabel(x.paidFrom)}</span>
                    <b className="font-semibold">{baht(x.amount)}</b>
                  </div>
                ))}
                {r.expenses.byCategory.map((x) => (
                  <div key={x.category} className="flex justify-between">
                    <span className="text-inkSecondary">{expenseCategoryLabel(x.category)}</span>
                    <span>{baht(x.amount)}</span>
                  </div>
                ))}
                {r.expenses.shared > 0 && (
                  <div className="flex justify-between">
                    <span className="text-inkSecondary">Shared (both shops)</span>
                    <span>{baht(r.expenses.shared)}</span>
                  </div>
                )}
              </div>
              <div className="text-[11.5px] text-inkMuted mt-3 mb-1">Largest</div>
              {r.expenses.largest.map((e, i) => (
                <div key={i} className="flex justify-between gap-2 text-[12.5px] py-1" style={{ borderTop: "1px solid var(--line)" }}>
                  <span className="min-w-0">
                    {e.description}
                    <span className="text-inkMuted"> · {e.shop} · {e.by}</span>
                  </span>
                  <b className="font-semibold whitespace-nowrap">{baht(e.amount)}</b>
                </div>
              ))}
              <Link href={`/expenses?month=${p.from.slice(0, 7)}`} className="text-[12.5px] font-semibold mt-2 inline-block" style={{ color: "var(--accent)" }}>
                All expenses with receipts →
              </Link>
            </>
          )}
        </div>

        <div className="flex flex-col gap-3.5">
          <div className="card">
            <h3 className="font-display text-[15px] font-semibold mb-2">Holy Bistro</h3>
            <div className="grid grid-cols-2 gap-2 text-[12.8px]">
              <div><div className="text-inkMuted text-[11.5px]">Cash</div>{baht(r.bistro.cash)}</div>
              <div><div className="text-inkMuted text-[11.5px]">Card</div>{baht(r.bistro.card)}</div>
              <div><div className="text-inkMuted text-[11.5px]">PromptPay</div>{baht(r.bistro.promptpay)}</div>
              <div><div className="text-inkMuted text-[11.5px]">Grab + LINE MAN</div>{baht(r.bistro.delivery)}</div>
            </div>
            <p className="text-[11.5px] text-inkMuted mt-2 mb-0">{r.bistro.daysLogged} day{r.bistro.daysLogged === 1 ? "" : "s"} logged</p>
          </div>

          <div className="card">
            <h3 className="font-display text-[15px] font-semibold mb-2">Hostel</h3>
            <div className="grid grid-cols-3 gap-2 text-[12.8px]">
              <div><div className="text-inkMuted text-[11.5px]">Check-ins</div>{r.hostel.checkIns}</div>
              <div><div className="text-inkMuted text-[11.5px]">Check-outs</div>{r.hostel.checkOuts}</div>
              <div><div className="text-inkMuted text-[11.5px]">In house at end</div>{r.hostel.inHouse}</div>
            </div>
            {r.hostel.bySource.length > 0 && (
              <p className="text-[12.5px] text-inkSecondary mt-2 mb-0">
                {r.hostel.bySource.map((s) => `${s.source} ${s.count}`).join(" · ")}
              </p>
            )}
            <p className="text-[11.5px] text-inkMuted mt-2 mb-0">Room revenue comes from the PMS and isn&apos;t in this report yet.</p>
          </div>
        </div>
      </div>

      {p.kind === "monthly" && (
        <Link href={`/report?month=${p.key}`} className="text-[13px] font-semibold" style={{ color: "var(--accent)" }}>
          Full monthly P&amp;L with payroll and fixed costs →
        </Link>
      )}
    </div>
  );
}
