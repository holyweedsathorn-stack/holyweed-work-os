import { createClient } from "@/lib/supabase/server";
import { addDays, bangkokToday, fmtTimeBKK, type Branch, type Employee } from "@/lib/types";
import { shiftWindow, typeFor, type ShiftCode, type ShiftType } from "@/lib/shifts";
import { RemoveShiftButton } from "@/components/RemoveShiftButton";

const DAYS_BACK = 35;
const DAYS_AHEAD = 28;
/** A clock-in this long before a shift's start still belongs to it (as in the KPI). */
const EARLY_HOURS = 4;

type ShiftRow = { employee_id: string; branch_id: string; shift_date: string; shift_type: ShiftCode };

/**
 * People rostered on two shifts the same day, from five weeks back to four
 * ahead. Usually not a real double: "Copy to next week" used to add a shift
 * on top of one already there, and the grid only shows one per day. A
 * shift they didn't work counts as a missed clock-in in the KPI and can
 * trigger a wrong reminder, so each is listed with whether they clocked in
 * for it, and a Remove button.
 */
export async function DoubleShiftsCard({
  branches,
  employees,
  types,
}: {
  branches: Branch[];
  employees: Employee[];
  types: ShiftType[];
}) {
  const supabase = await createClient();
  const today = bangkokToday();
  const from = addDays(today, -DAYS_BACK);
  const to = addDays(today, DAYS_AHEAD);

  const [{ data: shifts }, { data: entries }] = await Promise.all([
    supabase
      .from("shifts")
      .select("employee_id, branch_id, shift_date, shift_type")
      .gte("shift_date", from)
      .lte("shift_date", to)
      .returns<ShiftRow[]>(),
    supabase
      .from("time_entries")
      .select("employee_id, clock_in")
      .gte("clock_in", `${addDays(from, -1)}T00:00:00+07:00`)
      .returns<{ employee_id: string; clock_in: string }[]>(),
  ]);

  const byDay = new Map<string, ShiftRow[]>();
  for (const s of shifts ?? []) {
    const k = `${s.employee_id}|${s.shift_date}`;
    byDay.set(k, [...(byDay.get(k) ?? []), s]);
  }
  const doubles = [...byDay.values()]
    .filter((list) => list.length > 1)
    .sort((a, b) => a[0].shift_date.localeCompare(b[0].shift_date));
  if (doubles.length === 0) return null;

  const empName = new Map(employees.map((e) => [e.id, e.full_name]));
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const now = Date.now();

  const startOf = (s: ShiftRow) => {
    const type = typeFor(types, s.shift_type, s.branch_id);
    return type ? shiftWindow(s.shift_date, type).startsAt.getTime() : null;
  };

  // A clock-in counts for one shift only: of the person's shifts that day
  // whose window it falls in, the one starting nearest to it.
  const clockInFor = (s: ShiftRow, sameDay: ShiftRow[]) => {
    const type = typeFor(types, s.shift_type, s.branch_id);
    if (!type) return { label: s.shift_type, status: "unknown" as const, at: null };
    const { startsAt, endsAt } = shiftWindow(s.shift_date, type);
    if (startsAt.getTime() > now) return { label: type.label, status: "future" as const, at: null };
    const hit = (entries ?? [])
      .filter((e) => e.employee_id === s.employee_id)
      .map((e) => e.clock_in)
      .filter((t) => {
        const ms = new Date(t).getTime();
        if (ms < startsAt.getTime() - EARLY_HOURS * 3600000 || ms >= endsAt.getTime()) return false;
        const mine = Math.abs(ms - startsAt.getTime());
        return sameDay.every((o) => {
          const os = startOf(o);
          return o === s || os == null || mine <= Math.abs(ms - os);
        });
      })
      .sort()[0];
    return { label: type.label, status: hit ? ("in" as const) : ("none" as const), at: hit ?? null };
  };

  return (
    <div className="card mb-3.5" style={{ borderColor: "var(--critical)", borderStyle: "dashed" }}>
      <h3 className="font-display text-[15px] font-semibold mb-1">
        Double shifts <span className="text-[12.5px] font-normal text-inkMuted">· {doubles.length}</span>
      </h3>
      <p className="text-[12px] text-inkMuted mt-0 mb-2.5">
        These people are rostered on two shifts the same day. Most came from &quot;Copy to next week&quot; adding a shift on top
        of one already there. Remove the one they don&apos;t work: it counts as a missed clock-in in the KPI and can send
        a wrong reminder. Keep both only for a real double shift.
      </p>
      <div className="flex flex-col">
        {doubles.map((list) => {
          const first = list[0];
          const name = empName.get(first.employee_id) ?? "Someone";
          return (
            <div key={`${first.employee_id}|${first.shift_date}`} className="py-2.5" style={{ borderTop: "1px solid var(--line)" }}>
              <div className="text-[13px]">
                <b className="font-semibold">{name}</b>
                <span className="text-inkMuted"> · {first.shift_date}</span>
              </div>
              <div className="flex flex-col gap-1.5 mt-1.5">
                {list.map((s) => {
                  const c = clockInFor(s, list);
                  return (
                    <div key={s.shift_type} className="flex flex-wrap items-center gap-2 text-[12.5px]">
                      <span className="w-[150px]">
                        {c.label} · {branchName.get(s.branch_id) ?? ""}
                      </span>
                      <span
                        className="chip"
                        style={
                          c.status === "in"
                            ? { background: "var(--good-soft)", color: "var(--good)" }
                            : c.status === "none"
                              ? { background: "var(--critical-soft)", color: "var(--critical)" }
                              : { background: "var(--surface-2)", color: "var(--ink-muted)" }
                        }
                      >
                        {c.status === "in" ? `clocked in ${fmtTimeBKK(c.at!)}` : c.status === "none" ? "no clock-in" : "upcoming"}
                      </span>
                      <RemoveShiftButton employeeId={s.employee_id} date={s.shift_date} code={s.shift_type} label={c.label} name={name} />
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
