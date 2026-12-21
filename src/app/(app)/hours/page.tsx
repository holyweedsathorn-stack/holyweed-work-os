import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/fetch-all";
import { Topbar } from "@/components/Topbar";
import {
  entryDurationMs,
  fmtDuration,
  toDecimalHours,
  fmtTimeBKK,
  fmtDateBKK,
  initials,
  type Branch,
  type Employee,
  type Shift,
  bangkokDaysAgo,
  bangkokToday,
  addDays,
  type TimeEntry,
} from "@/lib/types";
import { closestRosteredShift, hhmm, type ShiftType } from "@/lib/shifts";
import { EntryFixForm } from "@/components/EntryFixForm";

/** An ISO time as a Bangkok "YYYY-MM-DDTHH:MM", for datetime-local inputs. */
function bkkInput(iso: string | Date) {
  const d = new Date(new Date(iso).getTime() + 7 * 3600000);
  return d.toISOString().slice(0, 16);
}



/** Minutes after the rostered start before a clock-in counts as late. */
const LATE_GRACE_MINUTES = 10;

/** A clock-in only matches a rostered shift starting within this many hours of it. */
const MATCH_WINDOW_HOURS = 4;

/** Suggested clock-out for a forgotten unrostered shift: this long after clock-in. */
const UNROSTERED_GUESS_HOURS = 9;

export const dynamic = "force-dynamic";

const RANGES = [
  { id: "week", label: "This week", days: 7 },
  { id: "month", label: "This month", days: 30 },
  { id: "90", label: "Last 90 days", days: 90 },
];

/** Start of the range, as a Bangkok date string. */
function rangeStart(days: number) {
  return bangkokDaysAgo(days);
}

type Punctuality = {
  /** The rostered shift this entry was matched to, or null if none was close enough. */
  shift: { code: Shift["shift_type"]; label: string; startTime: string; startsAt: Date } | null;
  /** Minutes after the rostered start (negative = early). Null when no shift matched. */
  minutesLate: number | null;
  late: boolean;
};

/**
 * Match a clock-in to the rostered shift (same employee) whose start is
 * closest to it, within MATCH_WINDOW_HOURS either side.
 */
function punctualityFor(entry: TimeEntry, shifts: Shift[], types: ShiftType[]): Punctuality {
  const clockIn = new Date(entry.clock_in).getTime();
  const best = closestRosteredShift(new Date(clockIn), entry.employee_id, shifts, types, MATCH_WINDOW_HOURS);

  if (!best) return { shift: null, minutesLate: null, late: false };

  // Whole minutes, the way clock-in times are shown (HH:MM, seconds dropped),
  // so "Late N min" always equals the shown clock-in minus the rostered start.
  const minutesLate = Math.floor(clockIn / 60000) - Math.floor(best.startsAt.getTime() / 60000);
  return {
    shift: {
      code: best.shift.shift_type,
      label: best.type.label,
      startTime: hhmm(best.type.start_time),
      startsAt: best.startsAt,
    },
    minutesLate,
    late: minutesLate > LATE_GRACE_MINUTES,
  };
}

function PunctualityChip({ p }: { p: Punctuality }) {
  if (!p.shift) {
    return (
      <span className="chip" style={{ background: "var(--surface-2)", color: "var(--ink-muted)" }}>
        no shift rostered
      </span>
    );
  }
  return p.late ? (
    <span className="chip" style={{ background: "var(--critical-soft)", color: "var(--critical)" }}>
      Late {p.minutesLate} min
    </span>
  ) : (
    <span className="chip" style={{ background: "var(--good-soft)", color: "var(--good)" }}>
      On time
    </span>
  );
}

export default async function HoursPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; range?: string }>;
}) {
  const sp = await searchParams;
  const branch = sp.branch || "all";
  const rangeId = sp.range || "week";
  const range = RANGES.find((r) => r.id === rangeId) ?? RANGES[0];
  const from = rangeStart(range.days);

  const supabase = await createClient();
  const [
    { data: branches },
    { data: employees },
    { data: entries },
    { data: rostered },
    { data: shiftTypes },
  ] = await Promise.all([
    supabase.from("branches").select("*").returns<Branch[]>(),
    supabase.from("employees").select("*").order("full_name").returns<Employee[]>(),
    // Paged: a few months of clock-ins is more than Supabase's 1,000 rows per
    // request, and the hours (and pay) would silently come up short.
    fetchAll<TimeEntry>((a, b) =>
      supabase
        .from("time_entries")
        .select("*")
        .gte("clock_in", from + "T00:00:00+07:00")
        .order("clock_in", { ascending: false })
        .order("id")
        .range(a, b)
    ),
    // One day either side of the range: a clock-in near midnight can match a
    // shift dated the day before or after it.
    fetchAll<Shift>((a, b) =>
      supabase
        .from("shifts")
        .select("id, employee_id, branch_id, shift_date, shift_type")
        .gte("shift_date", addDays(from, -1))
        .lte("shift_date", addDays(bangkokToday(), 1))
        .order("id")
        .range(a, b)
    ),
    supabase
      .from("shift_types")
      .select("id, branch_id, code, label, start_time, duration_minutes, sort_order, active")
      .returns<ShiftType[]>(),
  ]);

  const branchById = Object.fromEntries((branches ?? []).map((b) => [b.id, b]));
  const empById = Object.fromEntries((employees ?? []).map((e) => [e.id, e]));

  const scoped = (entries ?? []).filter(
    (e) => branch === "all" || branchById[e.branch_id]?.slug === branch
  );

  const punctuality = new Map<string, Punctuality>(
    scoped.map((e) => [e.id, punctualityFor(e, rostered ?? [], shiftTypes ?? [])])
  );
  const lateEntries = scoped.filter((e) => punctuality.get(e.id)?.late);

  // For the clock-out form: the rostered end of the shift a clock-in belongs
  // to (if it's already past), otherwise now.
  const nowMs = Date.now();
  const suggestion = (e: TimeEntry) => {
    const m = closestRosteredShift(new Date(e.clock_in), e.employee_id, rostered ?? [], shiftTypes ?? [], MATCH_WINDOW_HOURS);
    if (m && m.endsAt.getTime() <= nowMs) {
      return { value: bkkInput(m.endsAt), label: `end of ${m.type.label} shift ${fmtTimeBKK(m.endsAt.toISOString())}` };
    }
    if (m) return { value: bkkInput(new Date(nowMs)), label: "now" };
    // No rostered shift: a usual shift's length after clock-in, if that's past.
    const guess = new Date(e.clock_in).getTime() + UNROSTERED_GUESS_HOURS * 3600000;
    return guess < nowMs
      ? { value: bkkInput(new Date(guess)), label: `${UNROSTERED_GUESS_HOURS}h after clock-in, no shift rostered: check` }
      : { value: bkkInput(new Date(nowMs)), label: "now" };
  };
  const stillIn = scoped
    .filter((e) => !e.clock_out)
    .sort((a, b) => a.clock_in.localeCompare(b.clock_in));
  const fixOf = (e: TimeEntry) => e as TimeEntry & {
    edited_by_name?: string | null;
    edit_note?: string | null;
    original_clock_in?: string | null;
    original_clock_out?: string | null;
  };

  // Totals per employee
  const totals = new Map<
    string,
    { ms: number; shifts: number; open: boolean; late: number; lateMinutes: number }
  >();
  for (const e of scoped) {
    const cur = totals.get(e.employee_id) ?? { ms: 0, shifts: 0, open: false, late: 0, lateMinutes: 0 };
    cur.ms += entryDurationMs(e);
    cur.shifts += 1;
    if (!e.clock_out) cur.open = true;
    const p = punctuality.get(e.id);
    if (p?.late) {
      cur.late += 1;
      cur.lateMinutes += p.minutesLate ?? 0;
    }
    totals.set(e.employee_id, cur);
  }

  const rows = [...totals.entries()]
    .map(([employeeId, t]) => ({ employee: empById[employeeId], ...t }))
    .filter((r) => r.employee)
    .sort((a, b) => b.ms - a.ms);

  const grandMs = rows.reduce((s, r) => s + r.ms, 0);

  function rangeHref(id: string) {
    const p = new URLSearchParams();
    if (branch !== "all") p.set("branch", branch);
    if (id !== "week") p.set("range", id);
    return `/hours${p.toString() ? "?" + p.toString() : ""}`;
  }

  return (
    <>
      <Topbar title="Hours" sub={`${range.label} · for payroll`} branch={branch} />
      <div className="flex-1 overflow-y-auto px-4 md:px-7 py-6 pb-16">
        <div className="flex gap-2 mb-4 flex-wrap">
          {RANGES.map((r) => (
            <Link
              key={r.id}
              href={rangeHref(r.id)}
              className="rounded-full px-3 py-1.5 text-[12.5px] font-semibold"
              style={{
                border: `1px solid ${rangeId === r.id ? "var(--ink)" : "var(--line-strong)"}`,
                background: rangeId === r.id ? "var(--ink)" : "var(--surface)",
                color: rangeId === r.id ? "var(--bg)" : "var(--ink-secondary)",
              }}
            >
              {r.label}
            </Link>
          ))}
        </div>

        <div className="grid gap-3.5 mb-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          <div className="card">
            <div className="text-[12px] font-semibold uppercase tracking-wide text-inkMuted">Total hours</div>
            <div className="num text-[27px] font-semibold mt-2">{fmtDuration(grandMs)}</div>
          </div>
          <div className="card">
            <div className="text-[12px] font-semibold uppercase tracking-wide text-inkMuted">People worked</div>
            <div className="num text-[27px] font-semibold mt-2">{rows.length}</div>
          </div>
          <div className="card">
            <div className="text-[12px] font-semibold uppercase tracking-wide text-inkMuted">Shifts logged</div>
            <div className="num text-[27px] font-semibold mt-2">{scoped.length}</div>
          </div>
          <div className="card">
            <div className="text-[12px] font-semibold uppercase tracking-wide text-inkMuted">Late clock-ins</div>
            <div
              className="num text-[27px] font-semibold mt-2"
              style={{ color: lateEntries.length > 0 ? "var(--critical)" : undefined }}
            >
              {lateEntries.length}
            </div>
          </div>
        </div>

        {stillIn.length > 0 && (
          <div className="card mb-3.5">
            <h3 className="font-display text-[15px] font-semibold mb-1">Still clocked in</h3>
            <p className="text-[12px] text-inkMuted mt-0 mb-2.5">
              Anyone who forgot to clock out: clock them out at the time they actually left.
            </p>
            <div className="flex flex-col">
              {stillIn.map((e) => {
                const hours = (nowMs - new Date(e.clock_in).getTime()) / 3600000;
                const long = hours > 12;
                const sug = suggestion(e);
                return (
                  <div key={e.id} className="py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1" style={{ borderTop: "1px solid var(--line)" }}>
                    <b className="text-[13px] font-semibold flex-1 min-w-[120px]">{empById[e.employee_id]?.full_name}</b>
                    <span className="text-[12px] text-inkMuted">
                      in since {fmtDateBKK(e.clock_in)} {fmtTimeBKK(e.clock_in)} · {branchById[e.branch_id]?.name}
                    </span>
                    <span
                      className="chip"
                      style={long ? { background: "var(--critical-soft)", color: "var(--critical)" } : { background: "var(--good-soft)", color: "var(--good)" }}
                    >
                      {Math.floor(hours)}h {Math.floor((hours % 1) * 60)}m{long ? " — forgot?" : ""}
                    </span>
                    <EntryFixForm
                      entryId={e.id}
                      name={empById[e.employee_id]?.full_name ?? "them"}
                      clockIn={bkkInput(e.clock_in)}
                      clockOut={null}
                      suggestedOut={sug.value}
                      suggestedLabel={sug.label}
                      mode="clock-out"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="card">
          <h3 className="font-display text-[15px] font-semibold mb-3.5">Hours per person</h3>
          {rows.length === 0 ? (
            <p className="text-[13px] text-inkMuted">
              No shifts recorded in this period yet. Hours appear here once staff start clocking in.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    {["Team member", "Branch", "Shifts", "Hours", "Decimal", "Late", "Avg late (min)"].map((h, i) => (
                      <th
                        key={h}
                        className="text-[11px] uppercase tracking-wide text-inkMuted font-semibold pb-2.5"
                        style={{ textAlign: i >= 2 ? "right" : "left" }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const b = branchById[r.employee.branch_id];
                    return (
                      <tr key={r.employee.id}>
                        <td className="py-2.5" style={{ borderTop: "1px solid var(--line)" }}>
                          <div className="flex items-center gap-2.5">
                            <div
                              className="w-7 h-7 rounded-full flex items-center justify-center text-white text-[11px] font-semibold flex-none"
                              style={{ background: `linear-gradient(155deg, var(--${b?.slug}), #1a3d2b)` }}
                            >
                              {initials(r.employee.full_name)}
                            </div>
                            <div>
                              <b className="block text-[12.5px] font-semibold">{r.employee.full_name}</b>
                              <span className="text-[11px] text-inkMuted">{r.employee.role_title}</span>
                            </div>
                            {r.open && (
                              <span
                                className="chip"
                                style={{ background: "var(--good-soft)", color: "var(--good)" }}
                              >
                                on shift
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 text-[12.5px]" style={{ borderTop: "1px solid var(--line)" }}>
                          <span className="chip" style={{ background: `var(--${b?.slug}-soft)`, color: `var(--${b?.slug})` }}>
                            {b?.name}
                          </span>
                        </td>
                        <td
                          className="py-2.5 num text-[13px] text-right"
                          style={{ borderTop: "1px solid var(--line)" }}
                        >
                          {r.shifts}
                        </td>
                        <td
                          className="py-2.5 num text-[13px] text-right font-semibold"
                          style={{ borderTop: "1px solid var(--line)" }}
                        >
                          {fmtDuration(r.ms)}
                        </td>
                        <td
                          className="py-2.5 num text-[13px] text-right text-inkMuted"
                          style={{ borderTop: "1px solid var(--line)" }}
                        >
                          {toDecimalHours(r.ms).toFixed(2)}
                        </td>
                        <td
                          className="py-2.5 num text-[13px] text-right"
                          style={{
                            borderTop: "1px solid var(--line)",
                            color: r.late > 0 ? "var(--critical)" : undefined,
                            fontWeight: r.late > 0 ? 600 : undefined,
                          }}
                        >
                          {r.late}
                        </td>
                        <td
                          className="py-2.5 num text-[13px] text-right text-inkMuted"
                          style={{ borderTop: "1px solid var(--line)" }}
                        >
                          {r.late > 0 ? Math.round(r.lateMinutes / r.late) : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {rows.some((r) => r.open) && (
            <p className="text-[11.5px] text-inkMuted mt-3">
              Anyone still on shift is counted up to right now, so their total keeps rising until they clock out.
            </p>
          )}
        </div>

        <div className="card mt-3.5">
          <h3 className="font-display text-[15px] font-semibold mb-3.5">Late clock-ins</h3>
          {lateEntries.length === 0 ? (
            <p className="text-[13px] text-inkMuted">
              Nobody clocked in more than {LATE_GRACE_MINUTES} minutes after their rostered start in this period.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    {["Team member", "Date", "Shift", "Rostered start", "Clocked in", "Minutes late"].map((h, i) => (
                      <th
                        key={h}
                        className="text-[11px] uppercase tracking-wide text-inkMuted font-semibold pb-2.5"
                        style={{ textAlign: i >= 3 ? "right" : "left" }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {lateEntries.map((e) => {
                    const p = punctuality.get(e.id)!;
                    return (
                      <tr key={e.id}>
                        <td className="py-2.5 text-[13px] font-medium" style={{ borderTop: "1px solid var(--line)" }}>
                          {empById[e.employee_id]?.full_name}
                        </td>
                        <td className="py-2.5 text-[12.5px] text-inkMuted" style={{ borderTop: "1px solid var(--line)" }}>
                          {fmtDateBKK(e.clock_in)}
                        </td>
                        <td className="py-2.5 text-[12.5px]" style={{ borderTop: "1px solid var(--line)" }}>
                          {p.shift?.label}
                        </td>
                        <td
                          className="py-2.5 num text-[13px] text-right text-inkMuted"
                          style={{ borderTop: "1px solid var(--line)" }}
                        >
                          {p.shift?.startTime}
                        </td>
                        <td
                          className="py-2.5 num text-[13px] text-right"
                          style={{ borderTop: "1px solid var(--line)" }}
                        >
                          {fmtTimeBKK(e.clock_in)}
                        </td>
                        <td
                          className="py-2.5 num text-[13px] text-right font-semibold"
                          style={{ borderTop: "1px solid var(--line)", color: "var(--critical)" }}
                        >
                          {p.minutesLate}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card mt-3.5">
          <h3 className="font-display text-[15px] font-semibold mb-3.5">Recent shifts</h3>
          {scoped.length === 0 ? (
            <p className="text-[13px] text-inkMuted">Nothing logged yet.</p>
          ) : (
            <div className="flex flex-col">
              {scoped.slice(0, 60).map((e) => {
                const emp = empById[e.employee_id];
                const p = punctuality.get(e.id)!;
                const f = fixOf(e);
                const sug = suggestion(e);
                return (
                  <div
                    key={e.id}
                    className="flex items-center justify-between py-2.5 text-[13px] gap-3 flex-wrap"
                    style={{ borderTop: "1px solid var(--line)" }}
                  >
                    <span className="font-medium flex-1 min-w-0 truncate">{emp?.full_name}</span>
                    <span className="text-inkMuted text-[12px]">{fmtDateBKK(e.clock_in)}</span>
                    <span className="text-inkMuted text-[12px] w-[90px]">
                      {p.shift ? `${p.shift.label} ${p.shift.startTime}` : "—"}
                    </span>
                    <span className="text-inkMuted text-[12px] w-[110px] text-right">
                      {fmtTimeBKK(e.clock_in)} – {e.clock_out ? fmtTimeBKK(e.clock_out) : "on shift"}
                    </span>
                    <span className="w-[120px] text-right">
                      <PunctualityChip p={p} />
                    </span>
                    <span className="num font-semibold w-[70px] text-right">{fmtDuration(entryDurationMs(e))}</span>
                    <EntryFixForm
                      entryId={e.id}
                      name={emp?.full_name ?? "them"}
                      clockIn={bkkInput(e.clock_in)}
                      clockOut={e.clock_out ? bkkInput(e.clock_out) : null}
                      suggestedOut={sug.value}
                      suggestedLabel={sug.label}
                      mode={e.clock_out ? "fix" : "clock-out"}
                    />
                    {f.edited_by_name && (
                      <div className="w-full text-[11.5px] text-inkMuted">
                        Changed by {f.edited_by_name}
                        {f.original_clock_in &&
                          ` · first recorded ${fmtTimeBKK(f.original_clock_in)} – ${f.original_clock_out ? fmtTimeBKK(f.original_clock_out) : "not clocked out"}`}
                        {f.edit_note && ` · "${f.edit_note}"`}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
