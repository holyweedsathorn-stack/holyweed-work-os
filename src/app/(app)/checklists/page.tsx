import Link from "next/link";
import { SHIFT_NAME } from "@/lib/shifts";
import { Topbar } from "@/components/Topbar";
import { initials } from "@/lib/types";
import { fmtDateTime } from "@/lib/dates";
import { CLOCK_IN_GRACE_MINUTES, INCENTIVE_TIERS, incentiveTier, KPI_WEIGHTS } from "@/lib/checklist-kpi";
import { loadChecklistBoard, loadChecklistSetup } from "./actions";
import { ChecklistShiftEditor } from "@/components/ChecklistShiftEditor";
import { ChecklistResetButton } from "@/components/ChecklistResetButton";

export const dynamic = "force-dynamic";

function currentBangkokMonth(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit" }).format(new Date());
}
function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}
const pct = (n: number) => `${Math.round(n * 100)}%`;

export default async function ChecklistsPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; month?: string }>;
}) {
  const sp = await searchParams;
  const branch = sp.branch || "all";
  const month = /^\d{4}-\d{2}$/.test(sp.month || "") ? (sp.month as string) : currentBangkokMonth();
  const [data, setup] = await Promise.all([loadChecklistBoard(month), loadChecklistSetup()]);
  const monthHref = (m: string) => `/checklists${m !== currentBangkokMonth() ? `?month=${m}` : ""}`;
  const w = (n: number) => `${Math.round(n * 100)}%`;

  return (
    <>
      <Topbar title="Shift Checklists" sub="Photo-proof checklists per shift, and each person's KPI" branch={branch} />
      <div className="flex-1 overflow-y-auto px-4 md:px-7 py-6 pb-16">
        <div className="flex items-center gap-2 mb-4">
          <Link href={monthHref(shiftMonth(month, -1))} className="rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold border" style={{ borderColor: "var(--line-strong)", color: "var(--ink-secondary)" }}>
            ← Prev
          </Link>
          <span className="text-[13.5px] font-semibold flex-1 text-center">{monthLabel(month)}</span>
          <Link href={monthHref(shiftMonth(month, 1))} className="rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold border" style={{ borderColor: "var(--line-strong)", color: "var(--ink-secondary)" }}>
            Next →
          </Link>
        </div>

        {"error" in data ? (
          <div className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium" style={{ background: "var(--critical-soft)", color: "var(--critical)" }}>
            {data.error}
          </div>
        ) : (
          <>
            <div className="card mb-4">
              <div className="flex items-baseline justify-between gap-3 mb-3">
                <h3 className="font-display text-[15px] font-semibold m-0">Today</h3>
                <ChecklistResetButton />
              </div>
              {data.today.every((b) => b.shifts.length === 0) ? (
                <p className="text-[13px] text-inkMuted m-0">No one is rostered today.</p>
              ) : (
                <div className="grid gap-3 grid-cols-1 md:grid-cols-2">
                  {data.today.filter((b) => b.shifts.length > 0).map((b) => (
                    <div key={b.branchName}>
                      <div className="text-[12px] font-bold text-inkMuted mb-1.5">{b.branchName.toUpperCase()}</div>
                      {b.shifts.map((s) => (
                        <div key={s.code} className="text-[13px] py-1.5" style={{ borderTop: "1px solid var(--line)" }}>
                          <span className="font-semibold">{SHIFT_NAME[s.code]}</span>
                          <span className="text-inkMuted"> — {s.done.length} of {s.done.length + s.missing.length} in</span>
                          {s.missing.length > 0 && (
                            <div className="text-[12px]" style={{ color: "var(--critical)" }}>
                              Missing: {s.missing.join(", ")}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {!("error" in setup) && (
              <div className="card mb-4">
                <h3 className="font-display text-[15px] font-semibold mb-1">Tasks per shift</h3>
                <p className="text-[12px] text-inkMuted mb-3 mt-0">
                  Choose which shifts each task is on. &quot;Only if guests&quot; tasks get a &quot;Not needed this shift&quot; button for staff, which counts as done in the KPI.
                </p>
                <ChecklistShiftEditor checklists={setup.checklists} shops={setup.shops} />
              </div>
            )}

            <div className="card mb-4">
              <h3 className="font-display text-[15px] font-semibold mb-1">KPI — {monthLabel(month)}</h3>
              <p className="text-[12px] text-inkMuted mb-3 mt-0">
                Score = {w(KPI_WEIGHTS.clockIn)} clocked in on time (no more than {CLOCK_IN_GRACE_MINUTES} min after the rostered start; no clock-in counts as missed) + {w(KPI_WEIGHTS.done)} checklists done with photo + {w(KPI_WEIGHTS.onTime)} checklists on time. Checklists belong to the shift, so everyone rostered on it shares that part; shifts with no checklist are scored on clocking in alone.
                Only finished shifts count. Suggested tiers ({INCENTIVE_TIERS.map((t) => `${t.minScore}%+ ${t.label.toLowerCase()}`).join(", ")}) are for reference — not linked to payroll.
              </p>
              {data.kpi.length === 0 ? (
                <p className="text-[13px] text-inkMuted m-0">No finished rostered shifts this month yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse">
                    <thead>
                      <tr>
                        {["Staff", "Branch", "Shifts", "Clocked in on time", "Checklists", "Done w/ photo", "Checklists on time", "KPI", "Suggested"].map((h, i) => (
                          <th key={h} className={`text-[11px] font-semibold uppercase tracking-wide text-inkMuted pb-2 ${i > 1 ? "text-right" : "text-left"}`}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.kpi.map((k) => (
                        <tr key={k.employeeId}>
                          <td className="py-2.5 pr-3" style={{ borderTop: "1px solid var(--line)" }}>
                            <div className="flex items-center gap-2">
                              <div className="w-6 h-6 rounded-full flex items-center justify-center text-white text-[10px] font-semibold flex-none" style={{ background: "linear-gradient(155deg, var(--accent), #1a3d2b)" }}>
                                {initials(k.name)}
                              </div>
                              <span className="text-[12.5px] font-semibold">{k.name}</span>
                            </div>
                          </td>
                          <td className="py-2.5 text-[12.5px] text-inkSecondary" style={{ borderTop: "1px solid var(--line)" }}>{k.branchName}</td>
                          <td className="py-2.5 text-[12.5px] text-right num" style={{ borderTop: "1px solid var(--line)" }}>{k.shifts}</td>
                          <td className="py-2.5 text-[12.5px] text-right num" style={{ borderTop: "1px solid var(--line)" }}>
                            {k.clockedInOnTime}/{k.shifts}
                            {k.noClockIn > 0 && <span className="block text-[11px]" style={{ color: "var(--critical)" }}>{k.noClockIn} no clock-in</span>}
                          </td>
                          <td className="py-2.5 text-[12.5px] text-right num" style={{ borderTop: "1px solid var(--line)" }}>{k.submitted}/{k.expected}</td>
                          <td className="py-2.5 text-[12.5px] text-right num" style={{ borderTop: "1px solid var(--line)" }}>{pct(k.doneRate)}</td>
                          <td className="py-2.5 text-[12.5px] text-right num" style={{ borderTop: "1px solid var(--line)" }}>{pct(k.onTimeRate)}</td>
                          <td className="py-2.5 text-[14px] text-right num font-bold" style={{ borderTop: "1px solid var(--line)" }}>{k.score.toFixed(1)}%</td>
                          <td className="py-2.5 text-[12px] text-right text-inkMuted" style={{ borderTop: "1px solid var(--line)" }}>{incentiveTier(k.score).label}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="card">
              <h3 className="font-display text-[15px] font-semibold mb-3">Latest submissions</h3>
              {data.recent.length === 0 ? (
                <p className="text-[13px] text-inkMuted m-0">Nothing submitted in {monthLabel(month)} yet.</p>
              ) : (
                <div className="flex flex-col">
                  {data.recent.map((r) => (
                    <div key={r.id} className="flex items-start gap-3 py-2.5" style={{ borderTop: "1px solid var(--line)" }}>
                      {r.photoUrls.length > 0 ? (
                        <a href={r.photoUrls[0]} target="_blank" rel="noreferrer" className="flex-none relative">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={r.photoUrls[0]} alt="" className="w-14 h-14 rounded-[9px] object-cover" />
                          {r.photoUrls.length > 1 && (
                            <span className="absolute bottom-0.5 right-0.5 rounded-[6px] px-1 text-[10px] font-bold text-white" style={{ background: "rgba(0,0,0,0.6)" }}>
                              {r.photoUrls.length}
                            </span>
                          )}
                        </a>
                      ) : (
                        <div className="w-14 h-14 rounded-[9px] flex-none flex items-center justify-center text-[10px] text-inkMuted text-center leading-tight" style={{ background: "var(--line)" }}>
                          {r.ticked === 0 ? "No photos" : "Photo in LINE"}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-semibold truncate">{r.checklistTitle}</div>
                        <div className="text-[12px] text-inkMuted">
                          {r.branchName} · {SHIFT_NAME[r.shiftCode]} {r.shiftDate} · {r.byName}
                        </div>
                        {r.note && <div className="text-[12px] text-inkSecondary whitespace-pre-line">{r.note}</div>}
                        {r.aiFlagged.length > 0 && (
                          <div className="mt-1.5 rounded-[8px] px-2.5 py-1.5 text-[12px]" style={{ background: "var(--critical-soft)", color: "var(--critical)" }}>
                            <b className="font-semibold">AI: {r.aiFlagged.length} photo{r.aiFlagged.length === 1 ? "" : "s"} may not match — check</b>
                            {r.aiFlagged.map((f, i) => (
                              <div key={i} className="mt-0.5">
                                {f.url ? (
                                  <a href={f.url} target="_blank" rel="noreferrer" className="underline" style={{ color: "inherit" }}>
                                    {f.task}
                                  </a>
                                ) : (
                                  f.task
                                )}
                                : {f.reason}
                              </div>
                            ))}
                          </div>
                        )}
                        {r.photoUrls.length > 1 && (
                          <div className="flex gap-1.5 mt-1.5 flex-wrap">
                            {r.photoUrls.slice(1).map((u) => (
                              <a key={u} href={u} target="_blank" rel="noreferrer">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={u} alt="" className="w-9 h-9 rounded-[6px] object-cover" />
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="text-right flex-none">
                        <div className="text-[12.5px] num font-semibold">{r.ticked}/{r.total}</div>
                        {r.notNeeded > 0 && <div className="text-[11px] text-inkMuted">{r.notNeeded} not needed</div>}
                        <div className="text-[11px]" style={{ color: r.onTime ? "var(--accent)" : "var(--critical)" }}>
                          {r.onTime ? "On time" : "Late"} · {fmtDateTime(r.submittedAt)}
                        </div>
                        <ChecklistResetButton submissionId={r.id} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}
