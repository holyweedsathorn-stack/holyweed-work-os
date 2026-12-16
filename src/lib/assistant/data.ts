import { createAdminClient } from "@/lib/supabase/admin";
import { shiftWindow, typeFor, SHIFT_NAME, type ShiftCode, type ShiftType } from "@/lib/shifts";

/**
 * Read-only data the manager assistant and the daily summary can look at.
 * Every function takes the caller's org id (from the manager guard or the
 * cron), so a question can only ever see its own organization's rows.
 * Nothing here writes.
 */

export type BranchFilter = "sathorn" | "sukhumvit" | "all";
type Range = { from: string; to: string; branch: BranchFilter };

const MAX_ROWS = 400;
const BKK = "+07:00";

type Branch = { id: string; name: string; slug: string };

async function branchesOf(orgId: string): Promise<Branch[]> {
  const { data } = await createAdminClient().from("branches").select("id, name, slug").eq("org_id", orgId);
  return (data ?? []) as Branch[];
}

/** Branch ids for the filter, plus an id -> name lookup. */
async function scope(orgId: string, branch: BranchFilter) {
  const all = await branchesOf(orgId);
  const picked = branch === "all" ? all : all.filter((b) => b.slug === branch);
  return { ids: picked.map((b) => b.id), nameOf: new Map(all.map((b) => [b.id, b.name])) };
}

/** Bangkok-day bounds as UTC instants, for timestamptz columns. */
function instants(from: string, to: string) {
  const start = new Date(`${from}T00:00:00${BKK}`).toISOString();
  const end = new Date(new Date(`${to}T00:00:00${BKK}`).getTime() + 86400000).toISOString();
  return { start, end };
}

function bkkDateTime(iso: string | null) {
  if (!iso) return null;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

const num = (v: unknown) => (v == null ? 0 : Number(v));
const round = (v: number) => Math.round(v * 100) / 100;

function capped<T>(rows: T[]) {
  return rows.length > MAX_ROWS
    ? { rows: rows.slice(0, MAX_ROWS), note: `Only the first ${MAX_ROWS} of ${rows.length} rows are shown; ask for a shorter date range.` }
    : { rows };
}

export async function getBranches(orgId: string) {
  return (await branchesOf(orgId)).map((b) => ({ name: b.name, slug: b.slug }));
}

export async function getStaff(orgId: string) {
  const admin = createAdminClient();
  const [{ data }, { nameOf }] = await Promise.all([
    admin.from("employees").select("full_name, role_title, status, branch_id").eq("org_id", orgId).order("full_name"),
    scope(orgId, "all"),
  ]);
  return (data ?? []).map((e: any) => ({
    name: e.full_name,
    role: e.role_title,
    home_branch: nameOf.get(e.branch_id) ?? null,
    clocked_status_now: e.status,
  }));
}

/** Shop sales per day (from the POS), plus the bistro's daily takings. */
export async function getSales(orgId: string, r: Range) {
  const admin = createAdminClient();
  const { ids, nameOf } = await scope(orgId, r.branch);
  const [{ data: days }, { data: bistro }] = await Promise.all([
    admin
      .from("sales_daily")
      .select("branch_id, sale_date, revenue, gross_sales, discount, cost, profit, bill_count")
      .eq("org_id", orgId)
      .in("branch_id", ids)
      .gte("sale_date", r.from)
      .lte("sale_date", r.to)
      .order("sale_date"),
    admin
      .from("bistro_sales_daily")
      .select("sale_date, cash, promptpay, grab, line_man, notes")
      .eq("org_id", orgId)
      .gte("sale_date", r.from)
      .lte("sale_date", r.to)
      .order("sale_date"),
  ]);

  const rows = (days ?? []).map((d: any) => ({
    date: d.sale_date,
    branch: nameOf.get(d.branch_id),
    revenue: num(d.revenue),
    gross_sales: d.gross_sales == null ? null : num(d.gross_sales),
    discount: d.discount == null ? null : num(d.discount),
    profit: d.profit == null ? null : num(d.profit),
    bills: d.bill_count,
  }));
  const totals: Record<string, { revenue: number; profit: number; bills: number; days: number }> = {};
  for (const x of rows) {
    const t = (totals[x.branch ?? "?"] ??= { revenue: 0, profit: 0, bills: 0, days: 0 });
    t.revenue = round(t.revenue + x.revenue);
    t.profit = round(t.profit + (x.profit ?? 0));
    t.bills += x.bills ?? 0;
    t.days += 1;
  }
  const bistroRows = (bistro ?? []).map((b: any) => ({
    date: b.sale_date,
    cash: num(b.cash),
    promptpay: num(b.promptpay),
    grab: num(b.grab),
    line_man: num(b.line_man),
    total: round(num(b.cash) + num(b.promptpay) + num(b.grab) + num(b.line_man)),
    notes: b.notes,
  }));
  return {
    currency: "THB",
    shop_totals_by_branch: totals,
    shop_days: capped(rows),
    bistro_total: round(bistroRows.reduce((s, b) => s + b.total, 0)),
    bistro_days: capped(bistroRows),
  };
}

/** Expenses: each logged entry (app or Google Sheet), and totals by category. */
export async function getExpenses(orgId: string, r: Range) {
  const admin = createAdminClient();
  const { ids, nameOf } = await scope(orgId, r.branch);
  const [{ data: entries }, { data: daily }] = await Promise.all([
    admin
      .from("expense_entries")
      .select("branch_id, expense_date, category, amount, description, logged_by_name, source")
      .eq("org_id", orgId)
      .in("branch_id", ids)
      .gte("expense_date", r.from)
      .lte("expense_date", r.to)
      .order("expense_date"),
    // Daily totals per category, including months imported from the old sheets.
    admin
      .from("expenses")
      .select("branch_id, expense_date, category, amount")
      .eq("org_id", orgId)
      .in("branch_id", ids)
      .gte("expense_date", r.from)
      .lte("expense_date", r.to),
  ]);

  const byCategory: Record<string, number> = {};
  const byBranch: Record<string, number> = {};
  for (const d of daily ?? []) {
    byCategory[(d as any).category] = round((byCategory[(d as any).category] ?? 0) + num((d as any).amount));
    const b = nameOf.get((d as any).branch_id) ?? "?";
    byBranch[b] = round((byBranch[b] ?? 0) + num((d as any).amount));
  }
  return {
    currency: "THB",
    total: round(Object.values(byCategory).reduce((s, v) => s + v, 0)),
    totals_by_category: byCategory,
    totals_by_branch: byBranch,
    entries: capped(
      (entries ?? []).map((e: any) => ({
        date: e.expense_date,
        branch: nameOf.get(e.branch_id),
        category: e.category,
        amount: num(e.amount),
        description: e.description,
        logged_by: e.logged_by_name,
        from: e.source,
      }))
    ),
  };
}

/** Rostered shifts against clock-ins: who came, how late, who didn't show, hours worked. */
export async function getAttendance(orgId: string, r: Range) {
  const admin = createAdminClient();
  const { ids, nameOf } = await scope(orgId, r.branch);
  const { start, end } = instants(r.from, r.to);
  const [{ data: shifts }, { data: types }, { data: entries }] = await Promise.all([
    admin
      .from("shifts")
      .select("employee_id, branch_id, shift_date, shift_type, employee:employees(full_name)")
      .eq("org_id", orgId)
      .in("branch_id", ids)
      .gte("shift_date", r.from)
      .lte("shift_date", r.to)
      .order("shift_date"),
    admin.from("shift_types").select("*").eq("org_id", orgId).eq("active", true),
    admin
      .from("time_entries")
      .select("employee_id, branch_id, clock_in, clock_out, employee:employees(full_name)")
      .eq("org_id", orgId)
      .in("branch_id", ids)
      // Clock-ins up to 3h before the range: someone early for the first shift.
      .gte("clock_in", new Date(new Date(start).getTime() - 3 * 3600000).toISOString())
      .lt("clock_in", end)
      .order("clock_in"),
  ]);

  const used = new Set<number>();
  const now = Date.now();
  const rows = (shifts ?? []).map((s: any) => {
    const type = typeFor((types ?? []) as ShiftType[], s.shift_type as ShiftCode, s.branch_id);
    const name = s.employee?.full_name ?? "?";
    const base = {
      date: s.shift_date,
      shift: type?.label ?? SHIFT_NAME[s.shift_type as ShiftCode],
      branch: nameOf.get(s.branch_id),
      staff: name,
    };
    if (!type) return { ...base, status: "unknown shift time" };
    const { startsAt, endsAt } = shiftWindow(s.shift_date, type);
    if (startsAt.getTime() > now) return { ...base, status: "upcoming" };
    // The clock-in that belongs to this shift: from 3h before start until the shift ends.
    const idx = (entries ?? []).findIndex(
      (e: any, i) =>
        !used.has(i) &&
        e.employee_id === s.employee_id &&
        new Date(e.clock_in).getTime() >= startsAt.getTime() - 3 * 3600000 &&
        new Date(e.clock_in).getTime() < endsAt.getTime()
    );
    if (idx < 0) return { ...base, status: endsAt.getTime() > now ? "not clocked in yet" : "no show" };
    used.add(idx);
    const e: any = entries![idx];
    const lateMin = Math.round((new Date(e.clock_in).getTime() - startsAt.getTime()) / 60000);
    const hours = e.clock_out ? round((new Date(e.clock_out).getTime() - new Date(e.clock_in).getTime()) / 3600000) : null;
    return {
      ...base,
      status: lateMin > 5 ? "late" : "on time",
      minutes_late: lateMin > 0 ? lateMin : 0,
      clock_in: bkkDateTime(e.clock_in),
      clock_out: bkkDateTime(e.clock_out),
      hours_worked: hours,
    };
  });

  // Clock-ins with no rostered shift (covering, swaps, or the roster not updated).
  const unrostered = (entries ?? [])
    .filter((e: any, i) => !used.has(i) && new Date(e.clock_in).getTime() >= new Date(start).getTime())
    .map((e: any) => ({
      staff: e.employee?.full_name ?? "?",
      branch: nameOf.get(e.branch_id),
      clock_in: bkkDateTime(e.clock_in),
      clock_out: bkkDateTime(e.clock_out),
    }));

  const summary: Record<string, { shifts: number; late: number; no_show: number; minutes_late: number }> = {};
  for (const x of rows as any[]) {
    if (x.status === "upcoming") continue;
    const t = (summary[x.staff] ??= { shifts: 0, late: 0, no_show: 0, minutes_late: 0 });
    t.shifts += 1;
    if (x.status === "late") {
      t.late += 1;
      t.minutes_late += x.minutes_late;
    }
    if (x.status === "no show") t.no_show += 1;
  }
  return {
    rule: "Late = clocked in more than 5 minutes after the shift start. Times are Bangkok time.",
    by_staff: summary,
    shifts: capped(rows),
    clock_ins_without_a_rostered_shift: capped(unrostered),
  };
}

/** Shift checklist submissions: done/total, on time, not done reasons. */
export async function getChecklists(orgId: string, r: Range) {
  const admin = createAdminClient();
  const { ids, nameOf } = await scope(orgId, r.branch);
  const [{ data: subs }, { data: lists }] = await Promise.all([
    admin
      .from("shift_checklist_submissions")
      .select("branch_id, checklist_id, shift_anchor_date, shift_code, submitted_by_name, ticked_item_ids, not_needed_item_ids, total_items, on_time, note, submitted_at")
      .eq("org_id", orgId)
      .in("branch_id", ids)
      .gte("shift_anchor_date", r.from)
      .lte("shift_anchor_date", r.to)
      .order("shift_anchor_date"),
    admin.from("shift_checklists").select("id, title").eq("org_id", orgId),
  ]);
  const titleOf = new Map((lists ?? []).map((l: any) => [l.id, l.title]));
  return {
    note: "Each row is one checklist submitted for one shift. Missing rows mean that checklist was not submitted for that shift.",
    submissions: capped(
      (subs ?? []).map((s: any) => ({
        date: s.shift_anchor_date,
        shift: SHIFT_NAME[s.shift_code as ShiftCode],
        branch: nameOf.get(s.branch_id),
        checklist: titleOf.get(s.checklist_id),
        submitted_by: s.submitted_by_name,
        done: (s.ticked_item_ids ?? []).length,
        not_needed: (s.not_needed_item_ids ?? []).length,
        total: s.total_items,
        on_time: s.on_time,
        not_done_reasons_or_note: s.note,
      }))
    ),
  };
}

/** Hostel check-ins and check-outs in the range, and who is staying now. */
export async function getHostel(orgId: string, r: Range) {
  const admin = createAdminClient();
  const { ids, nameOf } = await scope(orgId, r.branch);
  const { start, end } = instants(r.from, r.to);
  const cols =
    "branch_id, guest_name, room_type, room_number, bed_number, booking_source, payment_method, checked_in_at, checked_in_employee_name, checked_out_at, checked_out_employee_name";
  const [{ data: ins }, { data: outs }, { data: staying }] = await Promise.all([
    admin.from("hostel_stays").select(cols).eq("org_id", orgId).in("branch_id", ids).gte("checked_in_at", start).lt("checked_in_at", end).order("checked_in_at"),
    admin.from("hostel_stays").select(cols).eq("org_id", orgId).in("branch_id", ids).gte("checked_out_at", start).lt("checked_out_at", end).order("checked_out_at"),
    admin.from("hostel_stays").select(cols).eq("org_id", orgId).in("branch_id", ids).is("checked_out_at", null),
  ]);
  const shape = (s: any) => ({
    branch: nameOf.get(s.branch_id),
    guest: s.guest_name,
    room: `${s.room_type} ${s.room_number}${s.bed_number ? ` bed ${s.bed_number}` : ""}`,
    source: s.booking_source,
    payment: s.payment_method,
    checked_in: bkkDateTime(s.checked_in_at),
    checked_in_by: s.checked_in_employee_name,
    checked_out: bkkDateTime(s.checked_out_at),
    checked_out_by: s.checked_out_employee_name,
  });
  const bySource: Record<string, number> = {};
  for (const s of ins ?? []) bySource[(s as any).booking_source] = (bySource[(s as any).booking_source] ?? 0) + 1;
  return {
    check_ins: (ins ?? []).length,
    check_outs: (outs ?? []).length,
    check_ins_by_booking_source: bySource,
    staying_now: (staying ?? []).length,
    check_in_list: capped((ins ?? []).map(shape)),
    check_out_list: capped((outs ?? []).map(shape)),
    staying_now_list: capped((staying ?? []).map(shape)),
  };
}

/** Received deliveries and low-stock flags staff raised. */
export async function getStock(orgId: string, r: Range) {
  const admin = createAdminClient();
  const { ids, nameOf } = await scope(orgId, r.branch);
  const { start, end } = instants(r.from, r.to);
  const { data } = await admin
    .from("received_items")
    .select("branch_id, type, note, employee_name, created_at, reply, resolved_at, resolved_by_name")
    .eq("org_id", orgId)
    .in("branch_id", ids)
    .gte("created_at", start)
    .lt("created_at", end)
    .order("created_at");
  const rows = (data ?? []).map((x: any) => ({
    when: bkkDateTime(x.created_at),
    branch: nameOf.get(x.branch_id),
    type: x.type === "low_stock" ? "low stock" : "received",
    note: x.note,
    by: x.employee_name,
    manager_reply: x.reply,
    resolved: x.resolved_at ? `${bkkDateTime(x.resolved_at)} by ${x.resolved_by_name ?? "?"}` : null,
  }));
  return {
    note: "Low-stock flags are deleted 30 days after they're raised, so older ones won't show.",
    low_stock_open: rows.filter((x) => x.type === "low stock" && !x.resolved).length,
    items: capped(rows),
  };
}

/** Currency exchange done at the counter. */
export async function getCurrency(orgId: string, r: Range) {
  const admin = createAdminClient();
  const { ids, nameOf } = await scope(orgId, r.branch);
  const { start, end } = instants(r.from, r.to);
  const { data } = await admin
    .from("currency_transactions")
    .select("branch_id, employee_name, currency_code, foreign_amount, rate_thb_per_unit, fee_thb, total_thb, created_at")
    .eq("org_id", orgId)
    .in("branch_id", ids)
    .gte("created_at", start)
    .lt("created_at", end)
    .order("created_at");
  const byCurrency: Record<string, { foreign: number; thb: number; fees: number; count: number }> = {};
  for (const t of data ?? []) {
    const x = t as any;
    const c = (byCurrency[x.currency_code] ??= { foreign: 0, thb: 0, fees: 0, count: 0 });
    c.foreign = round(c.foreign + num(x.foreign_amount));
    c.thb = round(c.thb + num(x.total_thb));
    c.fees = round(c.fees + num(x.fee_thb));
    c.count += 1;
  }
  return {
    by_currency: byCurrency,
    transactions: capped(
      (data ?? []).map((x: any) => ({
        when: bkkDateTime(x.created_at),
        branch: nameOf.get(x.branch_id),
        by: x.employee_name,
        currency: x.currency_code,
        amount: num(x.foreign_amount),
        rate: num(x.rate_thb_per_unit),
        fee_thb: num(x.fee_thb),
        total_thb: num(x.total_thb),
      }))
    ),
  };
}
