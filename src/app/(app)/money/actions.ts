"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { addDays, bangkokToday } from "@/lib/types";
import {
  CASH_MOVEMENTS_BUCKET,
  ENTRY_KINDS,
  businessDay,
  closingDays,
  type AccountRole,
  type CashMoveKind,
  type ClosingDay,
  type EntryKind,
} from "@/lib/money";

const DENY = "Only owners and managers can use Cash & banks.";
type Result = { ok: true } | { ok: false; error: string };

const num = (v: unknown) => Number(v ?? 0) || 0;

export type AccountView = {
  id: string;
  label: string;
  bankName: string | null;
  last4: string | null;
  role: AccountRole;
  openingBalance: number;
  openingDate: string | null;
  /** Read from uploaded statements (true) or entered by hand (false). */
  fromStatements: boolean;
  balance: number | null;
  balanceAsOf: string | null;
  activity: { date: string; text: string; amount: number; id?: string; kind: "entry" | "transfer" | "expense" | "statement" }[];
};

export type DrawerView = {
  branchId: string;
  branchName: string;
  float: number;
  days: ClosingDay[];
};

export type CashMoveView = {
  id: string;
  branchName: string;
  date: string;
  kind: CashMoveKind;
  amount: number;
  where: string;
  photoUrl: string | null;
  note: string | null;
  recordedBy: string;
  confirmedBy: string | null;
};

export type MoneyBoard =
  | {
      ok: true;
      accounts: AccountView[];
      drawers: DrawerView[];
      cashMoves: CashMoveView[];
      card: { month: string; cardSales: number; settled: number; fees: number };
      transfers: { id: string; date: string; from: string; to: string; amount: number; note: string | null; onStatement: boolean }[];
    }
  | { ok: false; error: string; needsMigration?: boolean };

const DRAWER_DAYS = 14;

export async function loadMoney(): Promise<MoneyBoard> {
  const guard = await requireManager("money.load", DENY);
  if (!guard.ok) return { ok: false, error: guard.error };
  const admin = createAdminClient();
  const org = guard.orgId;
  const today = bangkokToday();
  const month = today.slice(0, 7);
  // A week before the window, so cash carried over from earlier days counts.
  const from = addDays(today, -(DRAWER_DAYS + 7));

  const [accRes, entRes, trRes, drawerRes, moveRes, branchRes] = await Promise.all([
    admin
      .from("bank_accounts")
      .select("id, label, bank_name, account_number_masked, role, opening_balance, opening_date, active")
      .eq("org_id", org)
      .order("created_at"),
    admin.from("account_entries").select("id, account_id, entry_date, direction, amount, kind, note").eq("org_id", org),
    admin
      .from("account_transfers")
      .select("id, from_account_id, to_account_id, transfer_date, amount, note, statement_txn_id")
      .eq("org_id", org)
      .order("transfer_date", { ascending: false }),
    admin.from("cash_drawers").select("branch_id, float_amount").eq("org_id", org),
    admin
      .from("cash_movements")
      .select("id, branch_id, move_date, kind, amount, account_id, handed_to, photo_path, note, recorded_by_name, confirmed_by_name")
      .eq("org_id", org)
      .gte("move_date", from)
      .order("move_date", { ascending: false }),
    admin.from("branches").select("id, name").eq("org_id", org).order("name"),
  ]);
  if (accRes.error || entRes.error || trRes.error || drawerRes.error || moveRes.error) {
    return { ok: false, error: "Run migration 0062_cash_and_banks.sql in Supabase, then reload.", needsMigration: true };
  }
  const accounts = (accRes.data ?? []).filter((a: any) => a.active !== false) as any[];
  const entries = (entRes.data ?? []) as any[];
  const transfers = (trRes.data ?? []) as any[];
  const branches = (branchRes.data ?? []) as { id: string; name: string }[];
  const accName = new Map(accounts.map((a) => [a.id as string, a.label as string]));

  // Statement accounts: balance = the bank's own balance on the latest line.
  const [{ data: stmts }, opsExpRes] = await Promise.all([
    admin.from("bank_statements").select("bank_account_id").eq("org_id", org),
    admin
      .from("expense_entries")
      .select("expense_date, amount, description, category")
      .eq("org_id", org)
      .eq("paid_from", "expenses_account"),
  ]);
  const withStatements = new Set((stmts ?? []).map((s: any) => s.bank_account_id as string));
  const latest = new Map<string, { balance: number | null; date: string; recent: any[] }>();
  await Promise.all(
    [...withStatements].map(async (id) => {
      const { data } = await admin
        .from("bank_transactions")
        .select("txn_date, txn_time, direction, amount, balance_after, description")
        .eq("bank_account_id", id)
        .order("txn_date", { ascending: false })
        .order("txn_time", { ascending: false })
        .limit(8);
      const top = (data ?? [])[0] as any;
      if (top) latest.set(id, { balance: top.balance_after == null ? null : num(top.balance_after), date: top.txn_date, recent: data ?? [] });
    })
  );
  const opsAccountId = accounts.find((a) => a.role === "operations")?.id as string | undefined;
  const opsExpenses = opsExpRes.error ? [] : ((opsExpRes.data ?? []) as any[]);

  const accountViews: AccountView[] = accounts.map((a) => {
    const id = a.id as string;
    const fromStatements = withStatements.has(id);
    const since = (a.opening_date as string | null) ?? "0000-01-01";
    const activity: AccountView["activity"] = [];
    let balance: number | null = null;
    let balanceAsOf: string | null = null;
    if (fromStatements) {
      const l = latest.get(id);
      balance = l?.balance ?? null;
      balanceAsOf = l?.date ?? null;
      for (const t of l?.recent ?? []) {
        activity.push({
          date: t.txn_date,
          text: String(t.description).slice(0, 70),
          amount: (t.direction === "in" ? 1 : -1) * num(t.amount),
          kind: "statement",
        });
      }
    } else {
      balance = num(a.opening_balance);
      for (const e of entries.filter((e) => e.account_id === id && e.entry_date >= since)) {
        const signed = (e.direction === "in" ? 1 : -1) * num(e.amount);
        balance += signed;
        activity.push({
          id: e.id,
          date: e.entry_date,
          text: `${ENTRY_KINDS[e.kind as EntryKind]?.label ?? e.kind}${e.note ? ` · ${e.note}` : ""}`,
          amount: signed,
          kind: "entry",
        });
      }
      for (const t of transfers.filter((t) => (t.to_account_id === id || t.from_account_id === id) && t.transfer_date >= since)) {
        const into = t.to_account_id === id;
        const signed = (into ? 1 : -1) * num(t.amount);
        balance += signed;
        activity.push({
          id: t.id,
          date: t.transfer_date,
          text: into ? `Transfer from ${accName.get(t.from_account_id) ?? "another account"}` : `Transfer to ${accName.get(t.to_account_id) ?? "another account"}`,
          amount: signed,
          kind: "transfer",
        });
      }
      if (id === opsAccountId) {
        for (const x of opsExpenses.filter((x) => x.expense_date >= since)) {
          balance -= num(x.amount);
          activity.push({
            date: x.expense_date,
            text: `Expense${x.description ? ` · ${String(x.description).slice(0, 50)}` : ""}`,
            amount: -num(x.amount),
            kind: "expense",
          });
        }
      }
      balanceAsOf = today;
    }
    activity.sort((p, q) => (p.date < q.date ? 1 : p.date > q.date ? -1 : 0));
    return {
      id,
      label: a.label,
      bankName: a.bank_name ?? null,
      last4: a.account_number_masked ?? null,
      role: (a.role ?? "other") as AccountRole,
      openingBalance: num(a.opening_balance),
      openingDate: a.opening_date ?? null,
      fromStatements,
      balance,
      balanceAsOf,
      activity: activity.slice(0, 12),
    };
  });

  // Cash drawers: one per branch that logs end-of-day sales.
  const [shopRes, stayRes, extRes, expRes] = await Promise.all([
    admin.from("shop_sales_log").select("branch_id, sale_date, cash, cash_counted").eq("org_id", org).gte("sale_date", from),
    admin
      .from("hostel_stays")
      .select("branch_id, amount_thb, payment_method, checked_in_at")
      .eq("org_id", org)
      .eq("payment_method", "cash")
      .gte("checked_in_at", `${from}T00:00:00+07:00`),
    admin
      .from("hostel_stay_extensions")
      .select("branch_id, amount_thb, payment_method, created_at")
      .eq("org_id", org)
      .eq("payment_method", "cash")
      .gte("created_at", `${from}T00:00:00+07:00`),
    admin
      .from("expense_entries")
      .select("branch_id, expense_date, amount, logged_by")
      .eq("org_id", org)
      .not("logged_by", "is", null)
      .gte("expense_date", from),
  ]);
  const floatOf = new Map((drawerRes.data ?? []).map((d: any) => [d.branch_id as string, num(d.float_amount)]));
  const moves = (moveRes.data ?? []) as any[];
  const shopBranches = new Set([...(shopRes.data ?? []).map((r: any) => r.branch_id as string), ...floatOf.keys()]);
  const windowDays = Array.from({ length: DRAWER_DAYS + 7 }, (_, i) => addDays(from, i + 1)).filter((d) => d <= today);

  const drawers: DrawerView[] = branches
    .filter((b) => shopBranches.has(b.id))
    .map((b) => {
      const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
      const shop = new Map<string, { cash: number; counted: number }>();
      for (const r of (shopRes.data ?? []) as any[]) {
        if (r.branch_id === b.id) shop.set(r.sale_date, { cash: num(r.cash), counted: num(r.cash_counted) });
      }
      const hostel = new Map<string, number>();
      for (const s of (stayRes.data ?? []) as any[]) if (s.branch_id === b.id) add(hostel, businessDay(s.checked_in_at), num(s.amount_thb));
      for (const s of (extRes.data ?? []) as any[]) if (s.branch_id === b.id) add(hostel, businessDay(s.created_at), num(s.amount_thb));
      const expenses = new Map<string, number>();
      for (const x of (expRes.data ?? []) as any[]) if (x.branch_id === b.id) add(expenses, x.expense_date, num(x.amount));
      const takenOut = new Map<string, number>();
      for (const m of moves) if (m.branch_id === b.id && m.kind !== "top_up") add(takenOut, m.move_date, num(m.amount));
      const days = closingDays(windowDays, { shop, hostel, expenses, takenOut });
      return { branchId: b.id, branchName: b.name, float: floatOf.get(b.id) ?? 0, days: days.slice(-DRAWER_DAYS).reverse() };
    });

  const photoPaths = moves.map((m) => m.photo_path).filter(Boolean) as string[];
  const { data: signed } = photoPaths.length
    ? await admin.storage.from(CASH_MOVEMENTS_BUCKET).createSignedUrls(photoPaths, 60 * 30)
    : { data: [] as { path: string | null; signedUrl: string }[] };
  const urlOf = new Map((signed ?? []).map((s) => [s.path as string, s.signedUrl]));
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const cashMoves: CashMoveView[] = moves.map((m) => ({
    id: m.id,
    branchName: branchName.get(m.branch_id) ?? "",
    date: m.move_date,
    kind: m.kind,
    amount: num(m.amount),
    where:
      m.kind === "bank_deposit"
        ? accName.get(m.account_id) ?? "Bank"
        : m.kind === "to_management"
          ? m.handed_to || "Management"
          : "Drawer float",
    photoUrl: m.photo_path ? urlOf.get(m.photo_path) ?? null : null,
    note: m.note ?? null,
    recordedBy: m.recorded_by_name,
    confirmedBy: m.confirmed_by_name ?? null,
  }));

  // Card machine this month: card sales vs what the card account received.
  const { data: sales } = await admin
    .from("sales_daily")
    .select("card")
    .eq("org_id", org)
    .gte("sale_date", `${month}-01`)
    .lte("sale_date", today);
  const cardIds = new Set(accounts.filter((a) => a.role === "card").map((a) => a.id as string));
  const monthEntries = entries.filter((e) => cardIds.has(e.account_id) && String(e.entry_date).startsWith(month));
  const card = {
    month,
    cardSales: (sales ?? []).reduce((s, r: any) => s + num(r.card), 0),
    settled: monthEntries.filter((e) => e.kind === "card_settlement").reduce((s, e) => s + num(e.amount), 0),
    fees: monthEntries.filter((e) => e.kind === "card_fee").reduce((s, e) => s + num(e.amount), 0),
  };

  return {
    ok: true,
    accounts: accountViews,
    drawers,
    cashMoves,
    card,
    transfers: transfers.slice(0, 20).map((t) => ({
      id: t.id,
      date: t.transfer_date,
      from: accName.get(t.from_account_id) ?? "?",
      to: accName.get(t.to_account_id) ?? "?",
      amount: num(t.amount),
      note: t.note ?? null,
      onStatement: !!t.statement_txn_id,
    })),
  };
}

async function myName(admin: ReturnType<typeof createAdminClient>, userId: string) {
  const { data } = await admin.from("app_users").select("full_name").eq("id", userId).maybeSingle();
  return (data?.full_name as string | undefined) ?? "Manager";
}

const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);
const money = (v: unknown) => {
  const n = Number(String(v ?? "").replace(/[,\s฿]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
};

function done(): Result {
  revalidatePath("/money");
  return { ok: true };
}

/** Add an account, or change one (id given). */
export async function saveAccount(input: {
  id?: string;
  label: string;
  bankName: string;
  last4: string;
  role: AccountRole;
  openingBalance: string;
  openingDate: string;
}): Promise<Result> {
  const guard = await requireManager("money.saveAccount", DENY);
  if (!guard.ok) return { ok: false, error: guard.error };
  const label = input.label.trim().slice(0, 60);
  if (!label) return { ok: false, error: "Give the account a name, e.g. Bank B – Operations." };
  if (!["incoming", "operations", "card", "other"].includes(input.role)) return { ok: false, error: "Pick what the account is for." };
  const opening = input.openingBalance.trim() ? money(input.openingBalance) : 0;
  if (!Number.isFinite(opening)) return { ok: false, error: "Opening balance: numbers only." };
  if (input.openingDate && !isDate(input.openingDate)) return { ok: false, error: "Pick the opening balance date." };
  const last4 = input.last4.replace(/\D/g, "").slice(-4);
  const row = {
    label,
    bank_name: input.bankName.trim().slice(0, 40) || null,
    account_number_masked: last4 ? `xxx-${last4}` : null,
    role: input.role,
    opening_balance: opening,
    opening_date: input.openingDate || null,
  };
  const admin = createAdminClient();
  const { error } = input.id
    ? await admin.from("bank_accounts").update(row).eq("id", input.id).eq("org_id", guard.orgId)
    : await admin.from("bank_accounts").insert({ ...row, org_id: guard.orgId });
  if (error) return { ok: false, error: error.message };
  return done();
}

/** A hand-entered transaction on an account without statement uploads. */
export async function logEntry(input: {
  accountId: string;
  date: string;
  kind: EntryKind;
  direction: "in" | "out";
  amount: string;
  fee?: string;
  note: string;
}): Promise<Result> {
  const guard = await requireManager("money.logEntry", DENY);
  if (!guard.ok) return { ok: false, error: guard.error };
  if (!isDate(input.date) || input.date > bangkokToday()) return { ok: false, error: "Pick the date (not in the future)." };
  if (!(input.kind in ENTRY_KINDS)) return { ok: false, error: "Pick what it was." };
  const amount = money(input.amount);
  if (!(amount > 0)) return { ok: false, error: "Enter the amount." };
  const fee = input.fee?.trim() ? money(input.fee) : 0;
  if (!Number.isFinite(fee) || fee < 0) return { ok: false, error: "Fee: numbers only." };
  const fixed = ENTRY_KINDS[input.kind].direction;
  const direction = fixed ?? (input.direction === "in" ? "in" : "out");
  const admin = createAdminClient();
  const { data: acc } = await admin.from("bank_accounts").select("id").eq("id", input.accountId).eq("org_id", guard.orgId).maybeSingle();
  if (!acc) return { ok: false, error: "Pick the account." };
  const name = await myName(admin, guard.userId);
  const base = { org_id: guard.orgId, account_id: input.accountId, entry_date: input.date, logged_by: guard.userId, logged_by_name: name };
  const rows: any[] = [{ ...base, direction, amount, kind: input.kind, note: input.note.trim().slice(0, 200) || null }];
  if (input.kind === "card_settlement" && fee > 0) rows.push({ ...base, direction: "out", amount: fee, kind: "card_fee", note: "Fee on settlement" });
  const { error } = await admin.from("account_entries").insert(rows);
  if (error) return { ok: false, error: error.message };
  return done();
}

export async function deleteEntry(id: string): Promise<Result> {
  const guard = await requireManager("money.deleteEntry", DENY);
  if (!guard.ok) return { ok: false, error: guard.error };
  const { error } = await createAdminClient().from("account_entries").delete().eq("id", id).eq("org_id", guard.orgId);
  if (error) return { ok: false, error: error.message };
  return done();
}

/**
 * Money moved between our own accounts (e.g. Bank A → Bank B). If the
 * sending account has statements, the matching line (same amount, within a
 * day) is tagged as an internal transfer so it's never counted as revenue.
 */
export async function logTransfer(input: { fromId: string; toId: string; date: string; amount: string; note: string }): Promise<Result> {
  const guard = await requireManager("money.logTransfer", DENY);
  if (!guard.ok) return { ok: false, error: guard.error };
  if (!input.fromId || !input.toId || input.fromId === input.toId) return { ok: false, error: "Pick two different accounts." };
  if (!isDate(input.date) || input.date > bangkokToday()) return { ok: false, error: "Pick the date (not in the future)." };
  const amount = money(input.amount);
  if (!(amount > 0)) return { ok: false, error: "Enter the amount." };
  const admin = createAdminClient();
  const { data: accs } = await admin.from("bank_accounts").select("id").eq("org_id", guard.orgId).in("id", [input.fromId, input.toId]);
  if ((accs ?? []).length !== 2) return { ok: false, error: "Pick the accounts again." };

  const { data: line } = await admin
    .from("bank_transactions")
    .select("id")
    .eq("bank_account_id", input.fromId)
    .eq("direction", "out")
    .eq("amount", amount)
    .gte("txn_date", addDays(input.date, -1))
    .lte("txn_date", addDays(input.date, 1))
    .neq("category", "internal_transfer")
    .limit(1)
    .maybeSingle();
  if (line) await admin.from("bank_transactions").update({ category: "internal_transfer" }).eq("id", line.id);

  const { error } = await admin.from("account_transfers").insert({
    org_id: guard.orgId,
    from_account_id: input.fromId,
    to_account_id: input.toId,
    transfer_date: input.date,
    amount,
    note: input.note.trim().slice(0, 200) || null,
    statement_txn_id: line?.id ?? null,
    logged_by: guard.userId,
    logged_by_name: await myName(admin, guard.userId),
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/reconciliation");
  return done();
}

export async function deleteTransfer(id: string): Promise<Result> {
  const guard = await requireManager("money.deleteTransfer", DENY);
  if (!guard.ok) return { ok: false, error: guard.error };
  const admin = createAdminClient();
  const { data: t } = await admin.from("account_transfers").select("statement_txn_id").eq("id", id).eq("org_id", guard.orgId).maybeSingle();
  if (t?.statement_txn_id) await admin.from("bank_transactions").update({ category: "uncategorized" }).eq("id", t.statement_txn_id);
  const { error } = await admin.from("account_transfers").delete().eq("id", id).eq("org_id", guard.orgId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/reconciliation");
  return done();
}

/** The float a branch's drawer keeps. */
export async function setFloat(branchId: string, amount: string): Promise<Result> {
  const guard = await requireManager("money.setFloat", DENY);
  if (!guard.ok) return { ok: false, error: guard.error };
  const value = money(amount);
  if (!(value >= 0)) return { ok: false, error: "Float: numbers only." };
  const admin = createAdminClient();
  const { data: b } = await admin.from("branches").select("id").eq("id", branchId).eq("org_id", guard.orgId).maybeSingle();
  if (!b) return { ok: false, error: "That branch doesn't exist." };
  const { error } = await admin
    .from("cash_drawers")
    .upsert({ branch_id: branchId, org_id: guard.orgId, float_amount: value, updated_at: new Date().toISOString() });
  if (error) return { ok: false, error: error.message };
  return done();
}

/** A manager confirms cash taken out arrived (deposit slip / handover checked). */
export async function confirmCashMove(id: string): Promise<Result> {
  const guard = await requireManager("money.confirmCashMove", DENY);
  if (!guard.ok) return { ok: false, error: guard.error };
  const admin = createAdminClient();
  const { error } = await admin
    .from("cash_movements")
    .update({ confirmed_by_name: await myName(admin, guard.userId), confirmed_at: new Date().toISOString() })
    .eq("id", id)
    .eq("org_id", guard.orgId);
  if (error) return { ok: false, error: error.message };
  return done();
}
