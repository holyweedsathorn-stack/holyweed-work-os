/**
 * Checklist KPI: how reliably each person's shifts were covered by finished,
 * photographed, on-time checklists.
 *
 * The rule, in plain words:
 *   - Every rostered shift (shifts table) expects each active checklist that
 *     has tasks on that shift (Midnight / Morning / Evening) to be submitted
 *     once. The checklists belong to the SHIFT,
 *     not one person, so everyone rostered on that shift shares the result —
 *     nobody is marked down because a colleague pressed Submit.
 *   - "Done with photo" (85%): a submission needs a photo to exist at all, so
 *     completion and photo are one thing. Within a submission, the share of
 *     tasks ticked is used (a list with 8 of 10 ticked counts 80%). Tasks
 *     marked "Not needed this shift" (no guests) count as done.
 *     A missing submission counts 0.
 *   - "On time" (15%): submitted before the shift ended (plus a short grace).
 *     A missing submission counts 0.
 *
 * Only shifts that have already ended are counted, so a shift in progress
 * never drags anyone's score down.
 */

import { shiftWindow, typeFor, type ShiftCode, type ShiftType } from "@/lib/shifts";

export const KPI_WEIGHTS = { done: 0.85, onTime: 0.15 };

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

export type EmployeeKpi = {
  employeeId: string;
  shifts: number;
  expected: number;
  submitted: number;
  /** Average of (ticked / total) across expected checklists, missing = 0. 0–1. */
  doneRate: number;
  /** Share of expected checklists submitted on time. 0–1. */
  onTimeRate: number;
  /** 0–100, weighted. */
  score: number;
};

export function computeChecklistKpi(input: {
  shifts: RosteredShift[];
  submissions: SubmissionLite[];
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

  type Acc = { shifts: number; expected: number; submitted: number; done: number; onTime: number };
  const acc = new Map<string, Acc>();

  for (const sh of input.shifts) {
    const type = typeFor(input.shiftTypes, sh.shift_type, sh.branch_id);
    if (!type) continue;
    const { endsAt } = shiftWindow(sh.shift_date, type);
    if (endsAt.getTime() > now) continue; // not finished yet

    const a = acc.get(sh.employee_id) ?? { shifts: 0, expected: 0, submitted: 0, done: 0, onTime: 0 };
    a.shifts += 1;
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
    out.set(employeeId, {
      employeeId,
      shifts: a.shifts,
      expected: a.expected,
      submitted: a.submitted,
      doneRate,
      onTimeRate,
      score: Math.round((doneRate * KPI_WEIGHTS.done + onTimeRate * KPI_WEIGHTS.onTime) * 1000) / 10,
    });
  }
  return out;
}
