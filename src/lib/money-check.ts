import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays } from "@/lib/types";

/**
 * Money check: every bank transaction, in and out, either backed by
 * something or flagged to check.
 *
 * Money out is OK when it has a slip (photo or Google Drive link) or a note,
 * matches a logged expense of the same amount, or is money moved between
 * our own accounts. Money in is OK when it's tagged (PromptPay sales, OTA
 * payouts, hostel or tab transfers), is a card machine payout, interest, a
 * move between our accounts, or has a note.
 */

export type CheckStatus = "slip" | "explained" | "matched" | "own_transfer" | "tagged" | "needs";

export type MoneyRow = {
  id: string;
  accountId: string;
  account: string; // "••••3726 · Business payments"
  date: string;
  time: string | null;
  direction: "in" | "out";
  amount: number;
  description: string;
  category: string;
  status: CheckStatus;
  reason: string; // why it's OK, or what's missing
  note: string | null;
  driveUrl: string | null;
  slipPath: string | null;
  business: string | null;
  checkedBy: string | null;
};

export type CardDay = {
  date: string; // payout date
  payout: number;
  cardSales: number; // card sales the payout covers: Silom plus Holy Bistro
  bistroCard: number; // Holy Bistro's part, logged by its staff
  covers: string; // "18 Dec" or "15–17 Dec"
  /** Payout dates added together in this row: one day's sales paid in parts. */
  paidOn: string[];
  /** Sales days in this row whose Silom payment split (cash/card/...) wasn't imported. */
  splitMissing: string[];
};

export type MoneyCheckData = {
  out: MoneyRow[];
  inn: MoneyRow[];
  /** Totals leave out rows with a missing Silom payment split. */
  card: { days: CardDay[]; payout: number; cardSales: number; splitMissing: string[] };
  accounts: { id: string; label: string; role: string | null; last: string | null }[];
};

const ROLE_LABEL: Record<string, string> = {
  incoming: "Money in",
  operations: "Business payments",
  card: "Card machine (EDC)",
};
const last4 = (label: string) => label.match(/(\d{4})\)?\s*$/)?.[1] ?? label;
const near = (a: number, b: number) => Math.abs(a - b) < 0.01;

async function all<T>(q: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

export async function loadMoneyCheck(admin: SupabaseClient, orgId: string): Promise<MoneyCheckData> {
  const [{ data: accountRows }, txns, checks, expenses] = await Promise.all([
    admin.from("bank_accounts").select("id, label, role").eq("org_id", orgId).eq("active", true).order("created_at"),
    all<any>((f, t) =>
      admin
        .from("bank_transactions")
        .select("id, bank_account_id, txn_date, txn_time, direction, amount, description, category")
        .eq("org_id", orgId)
        .order("txn_date", { ascending: false })
        .order("line_seq", { ascending: false, nullsFirst: false })
        .order("id")
        .range(f, t)
    ),
    all<any>((f, t) =>
      admin
        .from("bank_txn_checks")
        .select("transaction_id, slip_path, drive_url, note, business, checked_by_name")
        .eq("org_id", orgId)
        .range(f, t)
    ),
    all<any>((f, t) =>
      admin
        .from("expense_entries")
        .select("id, expense_date, amount, description, category")
        .eq("org_id", orgId)
        .range(f, t)
    ),
  ]);

  const accounts = ((accountRows ?? []) as any[]).map((a) => ({
    id: a.id as string,
    label: a.label as string,
    role: (a.role as string | null) ?? null,
    last: null as string | null,
  }));
  const accountName = new Map(
    accounts.map((a) => [a.id, `••••${last4(a.label)} · ${ROLE_LABEL[a.role ?? ""] ?? "Account"}`])
  );
  for (const a of accounts) a.last = txns.find((t) => t.bank_account_id === a.id)?.txn_date ?? null;
  const checkById = new Map(checks.map((c) => [c.transaction_id as string, c]));

  // Money moved between our own accounts: an out on one and an in of the
  // same amount on another, the same day or the next; or a transfer whose
  // description names one of our other accounts (the other side may be on
  // a statement that isn't uploaded yet).
  const ownTransfer = new Set<string>();
  const accLast4 = new Map(accounts.map((a) => [a.id, last4(a.label)]));
  for (const t of txns) {
    const nums = (t.description as string).match(/\d{8,}/g) ?? [];
    for (const [id, l4] of accLast4) {
      if (id !== t.bank_account_id && nums.some((n) => n.endsWith(l4))) ownTransfer.add(t.id);
    }
  }
  const ins = txns.filter((t) => t.direction === "in");
  for (const o of txns.filter((t) => t.direction === "out")) {
    const m = ins.find(
      (i) =>
        !ownTransfer.has(i.id) &&
        i.bank_account_id !== o.bank_account_id &&
        near(Number(i.amount), Number(o.amount)) &&
        (i.txn_date === o.txn_date || i.txn_date === addDays(o.txn_date, 1))
    );
    if (m) {
      ownTransfer.add(o.id);
      ownTransfer.add(m.id);
    }
  }

  // Payments out that match a logged expense: same amount, logged from 3
  // days before to 7 days after the bank date. Each expense matches once.
  const usedExpense = new Set<string>();
  const matchExpense = (t: any) => {
    const e = expenses.find(
      (x) =>
        !usedExpense.has(x.id) &&
        near(Number(x.amount), Number(t.amount)) &&
        x.expense_date >= addDays(t.txn_date, -3) &&
        x.expense_date <= addDays(t.txn_date, 7)
    );
    if (e) usedExpense.add(e.id);
    return e;
  };

  const TAGGED: Record<string, string> = {
    pos_sale: "PromptPay sales (checked against Silom on Bank reconciliation)",
    ota_payout: "OTA payout",
    hostel_transfer: "Hostel guest transfer",
    branch_transfer: "Tab customer paying",
  };

  const rows: MoneyRow[] = txns.map((t) => {
    const c = checkById.get(t.id);
    const base = {
      id: t.id as string,
      accountId: t.bank_account_id as string,
      account: accountName.get(t.bank_account_id) ?? "Account",
      date: t.txn_date as string,
      time: (t.txn_time as string | null)?.slice(0, 5) ?? null,
      direction: t.direction as "in" | "out",
      amount: Number(t.amount),
      description: t.description as string,
      category: t.category as string,
      note: (c?.note as string | null) ?? null,
      driveUrl: (c?.drive_url as string | null) ?? null,
      slipPath: (c?.slip_path as string | null) ?? null,
      business: (c?.business as string | null) ?? null,
      checkedBy: (c?.checked_by_name as string | null) ?? null,
    };
    if (c && (c.slip_path || c.drive_url)) return { ...base, status: "slip", reason: "Slip attached" };
    if (c && c.note) return { ...base, status: "explained", reason: "Explained" };
    if (ownTransfer.has(t.id)) return { ...base, status: "own_transfer", reason: "Moved between your own accounts" };
    if (/^(Interest|Withholding tax on interest)/i.test(t.description))
      return { ...base, status: "tagged", reason: "Bank interest" };
    if (t.direction === "in") {
      if (/^Card machine payout/i.test(t.description)) return { ...base, status: "tagged", reason: "Card machine payout" };
      if (TAGGED[t.category]) return { ...base, status: "tagged", reason: TAGGED[t.category] };
      return { ...base, status: "needs", reason: "Say where this money came from" };
    }
    const e = matchExpense(t);
    if (e) {
      return {
        ...base,
        status: "matched",
        reason: `Matches logged expense: ${e.description || e.category} (${e.expense_date})`,
      };
    }
    return { ...base, status: "needs", reason: "Needs a slip" };
  });

  // Card machine payouts vs card sales: Silom's, plus Holy Bistro's, which
  // go through the same machine but not through Silom. The machine pays a day's card
  // sales out two days later (sales on the 7th arrive on the 9th), minus
  // the bank's 2–3% fee; when no payout lands that day they roll into the
  // next one. So each day's card sales go to the first payout on or after
  // the day + 2. Card days too recent to have been paid out yet are left
  // out of the totals.
  const payouts = rows
    .filter((r) => r.direction === "in" && /^Card machine payout/i.test(r.description))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  let days: CardDay[] = [];
  if (payouts.length) {
    const from = addDays(payouts[0].date, -10);
    const to = addDays(payouts[payouts.length - 1].date, -2);
    const sales = await all<any>((f, t) =>
      admin
        .from("sales_daily")
        .select("sale_date, cash, card, promptpay, delivery")
        .eq("org_id", orgId)
        .gte("sale_date", from)
        .lte("sale_date", to)
        .range(f, t)
    );
    const cardByDay = new Map<string, number>();
    // A day imported with only its total (no cash / card / PromptPay split)
    // has unknown card sales, not zero.
    const noSplit = new Set<string>();
    for (const s of sales) {
      cardByDay.set(s.sale_date, (cardByDay.get(s.sale_date) ?? 0) + (Number(s.card) || 0));
      if (s.cash == null && s.card == null && s.promptpay == null && s.delivery == null) noSplit.add(s.sale_date);
    }
    const bistroRows = await all<any>((f, t) =>
      admin
        .from("bistro_sales_daily")
        .select("sale_date, card")
        .eq("org_id", orgId)
        .gt("card", 0)
        .gte("sale_date", from)
        .lte("sale_date", to)
        .order("sale_date")
        .range(f, t)
    );
    const bistroByDay = new Map<string, number>(bistroRows.map((b) => [b.sale_date, Number(b.card) || 0]));
    for (const [day, amt] of bistroByDay) cardByDay.set(day, (cardByDay.get(day) ?? 0) + amt);
    // Payouts on the same date are added together.
    const byDate = new Map<string, number>();
    for (const p of payouts) byDate.set(p.date, (byDate.get(p.date) ?? 0) + p.amount);
    const dates = [...byDate.keys()].sort();
    const covered = new Map<string, string[]>(dates.map((d) => [d, []]));
    const silom = new Map<string, number>(dates.map((d) => [d, 0]));
    const missing = new Map<string, string[]>(dates.map((d) => [d, []]));
    // Before the first payout, only the day it most likely covers counts:
    // earlier days were paid out before this statement starts.
    const firstStart = addDays(dates[0], -2);
    for (const [day, amt] of [...cardByDay.entries()].sort()) {
      if ((amt <= 0 && !noSplit.has(day)) || day < addDays(firstStart, -3)) continue;
      const due = addDays(day, 2);
      const target = dates.find((d) => d >= due);
      if (!target) continue;
      // A day long before the first payout was paid out earlier.
      if (target === dates[0] && day < addDays(dates[0], -4)) continue;
      covered.get(target)!.push(day);
      silom.set(target, silom.get(target)! + amt);
      if (noSplit.has(day)) missing.get(target)!.push(day);
    }
    type Draft = { dates: string[]; payout: number; silom: number; covered: string[]; missing: string[] };
    const drafts: Draft[] = dates.map((d) => ({
      dates: [d],
      payout: byDate.get(d)!,
      silom: silom.get(d)!,
      covered: covered.get(d)!,
      missing: missing.get(d)!,
    }));
    // The machine sometimes pays one day's sales in two parts on
    // neighbouring days (payments after its cut-off time come a day later).
    // A payout with no sales of its own is added to the payout next to it.
    for (let i = 0; i < drafts.length; i++) {
      const d = drafts[i];
      if (d.covered.length) continue;
      const next = drafts[i + 1];
      const prev = drafts[i - 1];
      const near = (a: Draft | undefined) =>
        a && Math.abs(Date.parse(a.dates[0]) - Date.parse(d.dates[0])) <= 2 * 86400000;
      const into = near(next) ? next : near(prev) ? prev : null;
      if (!into) continue;
      into.dates = [...d.dates, ...into.dates].sort();
      into.payout += d.payout;
      drafts.splice(i, 1);
      i--;
    }
    // Payouts don't always land exactly two days later (a Sunday's sales can
    // come on Monday, one day's sales can be paid in two parts). When
    // neighbouring payouts don't line up on their own but do together, they
    // are shown as one row.
    const fits = (pay: number, sil: number) => sil > 0 && 1 - pay / sil >= 0 && 1 - pay / sil <= 0.04;
    for (let i = 0; i < drafts.length; i++) {
      const d = drafts[i];
      if (d.missing.length || fits(d.payout, d.silom)) continue;
      let pay = d.payout;
      let sil = d.silom;
      let k = i;
      let found = -1;
      while (k + 1 < drafts.length && k - i < 3) {
        const o = drafts[k + 1];
        if (o.missing.length || fits(o.payout, o.silom)) break;
        pay += o.payout;
        sil += o.silom;
        k++;
        if (fits(pay, sil)) {
          found = k;
          break;
        }
      }
      if (found < 0) continue;
      for (let j = i + 1; j <= found; j++) {
        const o = drafts[j];
        d.dates = [...d.dates, ...o.dates].sort();
        d.payout += o.payout;
        d.silom += o.silom;
        d.covered = [...d.covered, ...o.covered].sort();
      }
      drafts.splice(i + 1, found - i);
    }
    // A day without its Silom split can't be placed exactly, so payouts next
    // to it that don't line up are put in the same row, to be checked once
    // that day is imported again.
    const odd = (d: Draft) => {
      if (d.missing.length || d.silom <= 0) return true;
      const fee = 1 - d.payout / d.silom;
      return fee < 0 || fee > 0.04;
    };
    for (let i = 0; i < drafts.length; i++) {
      const d = drafts[i];
      if (!d.missing.length) continue;
      const absorb = (j: number) => {
        const o = drafts[j];
        d.dates = [...d.dates, ...o.dates].sort();
        d.payout += o.payout;
        d.silom += o.silom;
        d.covered = [...d.covered, ...o.covered].sort();
        d.missing = [...d.missing, ...o.missing].sort();
        drafts.splice(j, 1);
      };
      while (i + 1 < drafts.length && odd(drafts[i + 1])) absorb(i + 1);
      while (i > 0 && odd(drafts[i - 1])) {
        absorb(i - 1);
        i--;
      }
    }
    days = drafts.map((d) => {
      const c = d.covered;
      return {
        date: d.dates[d.dates.length - 1],
        payout: d.payout,
        cardSales: d.silom,
        bistroCard: c.reduce((t, day) => t + (bistroByDay.get(day) ?? 0), 0),
        covers: c.length === 0 ? "" : c.length === 1 ? c[0] : `${c[0]}|${c[c.length - 1]}`,
        paidOn: d.dates,
        splitMissing: d.missing,
      };
    });
  }
  const complete = days.filter((d) => d.splitMissing.length === 0);

  return {
    out: rows.filter((r) => r.direction === "out"),
    inn: rows.filter((r) => r.direction === "in"),
    card: {
      days: days.reverse(),
      payout: complete.reduce((t, d) => t + d.payout, 0),
      cardSales: complete.reduce((t, d) => t + d.cardSales, 0),
      splitMissing: days.flatMap((d) => d.splitMissing).sort(),
    },
    accounts,
  };
}
