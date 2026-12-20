/** How management paid an expense. */
export type PaidFrom = "expenses_account" | "company_card" | "cash";

export const PAID_FROM: { id: PaidFrom; label: string }[] = [
  { id: "expenses_account", label: "Expenses account" },
  { id: "company_card", label: "Company card" },
  { id: "cash", label: "Cash" },
];

export function paidFromLabel(p: string | null) {
  return PAID_FROM.find((x) => x.id === p)?.label ?? "Shop (staff)";
}

/** Management may log an expense up to this many days after paying it. */
export const MANAGEMENT_MAX_DAYS_BACK = 60;
