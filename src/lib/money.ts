import { bangkokToday } from "@/lib/types";
import { SHOP_SALES_DAY_ROLLOVER_HOUR, SHOP_SALES_TOLERANCE } from "@/lib/shop-sales";

/** Private bucket for deposit slips / handover photos of cash taken out of a drawer. */
export const CASH_MOVEMENTS_BUCKET = "cash-movements";

export type AccountRole = "incoming" | "operations" | "card" | "other";

export const ROLE_LABEL: Record<AccountRole, string> = {
  incoming: "A · Incoming (OTA, PromptPay)",
  operations: "B · Operations (bills, rent, buying)",
  card: "C · Card machine",
  other: "Other",
};

export const ENTRY_KINDS = {
  card_settlement: { label: "Card settlement", direction: "in" },
  card_fee: { label: "Card fee", direction: "out" },
  bill: { label: "Bill / utilities", direction: "out" },
  rent: { label: "Rent", direction: "out" },
  purchase: { label: "Purchase (online, supplies)", direction: "out" },
  salary: { label: "Salary", direction: "out" },
  cash_deposit: { label: "Cash deposit", direction: "in" },
  interest: { label: "Interest", direction: "in" },
  other: { label: "Other", direction: null },
} as const;
export type EntryKind = keyof typeof ENTRY_KINDS;

export type CashMoveKind = "bank_deposit" | "to_management" | "top_up";
export const CASH_MOVE_LABEL: Record<CashMoveKind, string> = {
  bank_deposit: "Deposited at the bank",
  to_management: "Handed to management",
  top_up: "Added to the float",
};

/**
 * The business day a moment belongs to (Bangkok): before 06:00 still counts
 * as the day before, like the closing shift's end-of-day sales.
 */
export function businessDay(ts: string | Date): string {
  const t = typeof ts === "string" ? new Date(ts) : ts;
  return bangkokToday(new Date(t.getTime() - SHOP_SALES_DAY_ROLLOVER_HOUR * 3600_000));
}

export type ClosingDay = {
  date: string;
  /** Cash still above the float from the day before (not taken out). */
  carriedIn: number;
  shopCash: number | null;
  hostelCash: number;
  expenses: number;
  /** Cash that should be in the drawer above the float at closing. */
  expected: number;
  /** What staff counted (above the float), if they logged the day. */
  counted: number | null;
  /** counted − expected; null when not counted. */
  difference: number | null;
  takenOut: number;
  /** Left above the float after cash was taken out. */
  leftOver: number;
  flagged: boolean;
};

/**
 * Daily closing for one drawer, oldest day first. Expected (above the
 * float) = carried in + shop cash sales + hostel cash − cash expenses.
 * Counted is the staff's end-of-day count (above the float). What's left
 * after cash is taken out carries into the next day.
 */
export function closingDays(
  days: string[],
  input: {
    shop: Map<string, { cash: number; counted: number }>;
    hostel: Map<string, number>;
    expenses: Map<string, number>;
    takenOut: Map<string, number>;
  }
): ClosingDay[] {
  let carry = 0;
  return days.map((date) => {
    const shop = input.shop.get(date) ?? null;
    const hostelCash = input.hostel.get(date) ?? 0;
    const expenses = input.expenses.get(date) ?? 0;
    const takenOut = input.takenOut.get(date) ?? 0;
    const expected = carry + (shop?.cash ?? 0) + hostelCash - expenses;
    const counted = shop ? shop.counted : null;
    const difference = counted === null ? null : counted - expected;
    const leftOver = (counted ?? expected) - takenOut;
    const row: ClosingDay = {
      date,
      carriedIn: carry,
      shopCash: shop ? shop.cash : null,
      hostelCash,
      expenses,
      expected,
      counted,
      difference,
      takenOut,
      leftOver,
      flagged: difference !== null && Math.abs(difference) > SHOP_SALES_TOLERANCE,
    };
    carry = Math.max(0, leftOver);
    return row;
  });
}
