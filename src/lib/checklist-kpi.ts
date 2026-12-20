/**
 * Shift KPI: how reliably each person turned up on time for their rostered
 * shifts, and how well those shifts were covered by finished, photographed,
 * on-time checklists.
 *
 * The rule, in plain words:
 *   - Every rostered shift (shifts table) expects each active checklist that
 *     has tasks on that shift (Midnight / Morning / Evening) to be submitted
 *     once. The checklists belong to the SHIFT,
 *     not one person, so everyone rostered on that shift shares the result —
 *     nobody is marked down because a colleague pressed Submit.
 *   - "Clocked in on time" (50%): for each rostered shift, the person's own
 *     clock-in no more than CLOCK_IN_GRACE_MINUTES after the rostered start
 *     (the same rule the Hours page uses for "late"). No clock-in for a
 *     rostered shift counts 0.
 *   - "Done with photo" (40%): a submission needs a photo to exist at all, so
 *     completion and photo are one thing. Within a submission, the share of
 *     tasks ticked is used (a list with 8 of 10 ticked counts 80%). Tasks
 *     marked "Not needed this shift" (no guests) count as done.
 *     A missing submission counts 0.
 *   - "Checklists on time" (10%): submitted before the shift ended (plus a short grace).
 *     A missing submission counts 0.
 *
 * Only shifts that have already ended are counted, so a shift in progress
 * never drags anyone's score down. A shift type with no checklists is
 * scored on clocking in alone.
 */

import { shiftWindow, typeFor, type ShiftCode, type ShiftType } from "@/lib/shifts";

export const KPI_WEIGHTS = { clockIn: 0.5, done: 0.4, onTime: 0.1 };

/** Minutes after the rostered start before a clock-in counts as late (as on the Hours page). */
export const CLOCK_IN_GRACE_MINUTES = 10;

/** A clock-in this long before the rostered start still belongs to that shift. */
const CLOCK_IN_EARLY_WINDOW_HOURS = 4;

/** Minutes after the shift ends during which a submission still counts as on time. */
export const ON_TIME_GRACE_MINUTES = 30;

/**
 * SUGGESTED incentive tiers. Shown next to each score so you can see what
 * the rule would pay; nothing is wired into payroll yet.
 */
export const INCENTIVE_TIERS: { minScore: number; label: string; share: number }[] = [
  { minScore: 90, label: "Full incentive", share: 1 },
  { minScore: 70, label: "Half incentive", share: 0.5 },
  { minScore: 0, label: "No incentive", share: 0 },
];

export function incentiveTier(score: number) {
  return INCENTIVE_TIERS.find((t) => score >= t.minScore) ?? INCENTIVE_TIERS[INCENTIVE_TIERS.length - 1];
}

export type RosteredShift = {
  employee_id: string;
  branch_id: string;
  shift_date: string;
  shift_type: ShiftCode;
};

export type SubmissionLite = {
  branch_id: string;
  checklist_id: string;
  shift_anchor_date: string;
  shift_code: ShiftCode;
  ticked: number;
  /** Tasks marked "Not needed this shift" — count as done. */
  notNeeded?: number;
  total: number;
  submitted_at: string;
};

export type ClockInLite = { employee_id: string; clock_in: string };

export type EmployeeKpi = {
  employeeId: string;
  shifts: number;
  /** Rostered shifts clocked in for no more than the grace after the start. */
  clockedInOnTime: number;
  /** Rostered shifts with no clock-in at all. */
  noClockIn: number;
  /** clockedInOnTime / shifts. 0–1. */
  clockInRate: number;
  expected: number;
  submitted: number;
  /** Average of (ticked / total) across expected checklists, missing = 0. 0–1. */
  doneRate: number;
  /** Share of expected checklists submitted on time. 0–1. */
  onTimeRate: number;
  /** 0–100, weighted. */
  score: number;
};

function dayDiff(a: string, b: string) {
  return (Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000;
}

export function computeChecklistKpi(input: {
  shifts: RosteredShift[];
  submissions: SubmissionLite[];
  /** The people's clock-ins over the same period (and a day either side). */
  clockIns?: ClockInLite[];
  shiftTypes: ShiftType[];
  /** Active checklists, each with the shifts it has tasks on. */
  checklists: { id: string; shifts: ReadonlySet<ShiftCode> }[];
  now?: Date;
}): Map<string, EmployeeKpi> {
  const now = (input.now ?? new Date()).getTime();
  const bySlot = new Map<string, SubmissionLite>();
  for (const s of input.submissions) {
    bySlot.set(`${s.branch_id}|${s.checklist_id}|${s.shift_anchor_date}|${s.shift_code}`, s);
  }

  const clockInsBy = new Map<string, number[]>();
  for (const c of input.clockIns ?? []) {
    const list = clockInsBy.get(c.employee_id) ?? [];
    list.push(new Date(c.clock_in).getTime());
    clockInsBy.set(c.employee_id, list);
  }

  type Acc = {
    shifts: number;
    expected: number;
    submitted: number;
    done: number;
    onTime: number;
    inOnTime: number;
    noClockIn: number;
    checklistShifts: number;
  };
  const acc = new Map<string, Acc>();

  for (const sh of input.shifts) {
    const type = typeFor(input.shiftTypes, sh.shift_type, sh.branch_id);
    if (!type) continue;
    const { startsAt, endsAt } = shiftWindow(sh.shift_date, type);
    if (endsAt.getTime() > now) continue; // not finished yet

    const a =
      acc.get(sh.employee_id) ??
      { shifts: 0, expected: 0, submitted: 0, done: 0, onTime: 0, inOnTime: 0, noClockIn: 0, checklistShifts: 0 };
    a.shifts += 1;

    // Their first clock-in between a few hours before the start and the end
    // that belongs to this shift: one clock-in counts for one shift only,
    // the rostered shift that day starting nearest to it.
    const from = startsAt.getTime() - CLOCK_IN_EARLY_WINDOW_HOURS * 3600000;
    const sameDayStarts = input.shifts
      .filter((o) => o !== sh && o.employee_id === sh.employee_id && Math.abs(dayDiff(o.shift_date, sh.shift_date)) <= 1)
      .map((o) => {
        const t = typeFor(input.shiftTypes, o.shift_type, o.branch_id);
        return t ? shiftWindow(o.shift_date, t).startsAt.getTime() : null;
      })
      .filter((x): x is number => x != null);
    const firstIn = (clockInsBy.get(sh.employee_id) ?? [])
      .filter((t) => t >= from && t < endsAt.getTime())
      .filter((t) => sameDayStarts.every((os) => Math.abs(t - startsAt.getTime()) <= Math.abs(t - os)))
      .sort((x, y) => x - y)[0];
    if (firstIn == null) a.noClockIn += 1;
    else if (firstIn <= startsAt.getTime() + CLOCK_IN_GRACE_MINUTES * 60000) a.inOnTime += 1;

    if ([...input.checklists].some((c) => c.shifts.has(sh.shift_type))) a.checklistShifts += 1;
    for (const { id: checklistId, shifts } of input.checklists) {
      if (!shifts.has(sh.shift_type)) continue;
      a.expected += 1;
      const sub = bySlot.get(`${sh.branch_id}|${checklistId}|${sh.shift_date}|${sh.shift_type}`);
      if (!sub) continue;
      a.submitted += 1;
      a.done += sub.total > 0 ? Math.min(1, (sub.ticked + (sub.notNeeded ?? 0)) / sub.total) : 0;
      const deadline = endsAt.getTime() + ON_TIME_GRACE_MINUTES * 60000;
      if (new Date(sub.submitted_at).getTime() <= deadline) a.onTime += 1;
    }
    acc.set(sh.employee_id, a);
  }

  const out = new Map<string, EmployeeKpi>();
  for (const [employeeId, a] of acc) {
    const doneRate = a.expected ? a.done / a.expected : 0;
    const onTimeRate = a.expected ? a.onTime / a.expected : 0;
    const clockInRate = a.shifts ? a.inOnTime / a.shifts : 0;
    // Checklist parts only weigh in for the share of shifts that had checklists.
    const checklistShare = a.shifts ? a.checklistShifts / a.shifts : 0;
    const wChecklist = (KPI_WEIGHTS.done + KPI_WEIGHTS.onTime) * checklistShare;
    const wClock = KPI_WEIGHTS.clockIn + (KPI_WEIGHTS.done + KPI_WEIGHTS.onTime) * (1 - checklistShare);
    const checklistScore = KPI_WEIGHTS.done + KPI_WEIGHTS.onTime
      ? (doneRate * KPI_WEIGHTS.done + onTimeRate * KPI_WEIGHTS.onTime) / (KPI_WEIGHTS.done + KPI_WEIGHTS.onTime)
      : 0;
    out.set(employeeId, {
      employeeId,
      shifts: a.shifts,
      clockedInOnTime: a.inOnTime,
      noClockIn: a.noClockIn,
      clockInRate,
      expected: a.expected,
      submitted: a.submitted,
      doneRate,
      onTimeRate,
      score: Math.round((clockInRate * wClock + checklistScore * wChecklist) * 1000) / 10,
    });
  }
  return out;
}
