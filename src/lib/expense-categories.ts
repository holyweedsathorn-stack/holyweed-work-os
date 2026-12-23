/**
 * Expense log shared by the staff screen and the Google Sheet sync.
 * Categories match the existing `expenses` table so the daily totals can
 * feed the dashboard and monthly report.
 */
export type ExpenseLogCategory = "operating" | "cogs" | "salary" | "other";

export const EXPENSE_CATEGORIES: { id: ExpenseLogCategory; label: string }[] = [
  { id: "operating", label: "Operating" },
  { id: "cogs", label: "Cost of goods" },
  { id: "salary", label: "Salary advance" },
  { id: "other", label: "Other" },
];

export function expenseCategoryLabel(c: string) {
  return EXPENSE_CATEGORIES.find((x) => x.id === c)?.label ?? c;
}

/** Read a category typed into the sheet ("Cost of goods", "COGS", "salary"...). */
export function parseExpenseCategory(raw: unknown): ExpenseLogCategory {
  const h = String(raw ?? "").toLowerCase().trim();
  if (h.includes("salary") || h.includes("advance")) return "salary";
  if (h.includes("cogs") || (h.includes("cost") && h.includes("good")) || h.includes("stock")) return "cogs";
  if (h.includes("operat") || h.includes("running") || h.includes("expens")) return "operating";
  return "other";
}


/**
 * The businesses a branch runs, for saying which one an expense was for.
 * Holy Bistro is at Sathorn; both branches have a hostel.
 */
export type ExpenseBusiness = "shop" | "hostel" | "bistro";
const BRANCHES_WITH_HOSTEL = ["sathorn", "sukhumvit"];
const BRANCHES_WITH_BISTRO = ["sathorn"];

export function businessesForBranch(slug: string, name: string): { id: ExpenseBusiness; label: string }[] {
  const out: { id: ExpenseBusiness; label: string }[] = [{ id: "shop", label: `${name} shop` }];
  if (BRANCHES_WITH_HOSTEL.includes(slug)) out.push({ id: "hostel", label: `Holy Hostel ${name}` });
  if (BRANCHES_WITH_BISTRO.includes(slug)) out.push({ id: "bistro", label: "Holy Bistro" });
  return out;
}

export function businessLabel(business: string | null | undefined, branchName: string) {
  if (business === "hostel") return `Holy Hostel ${branchName}`;
  if (business === "bistro") return "Holy Bistro";
  if (business === "shop") return `${branchName} shop`;
  return null;
}

/** Validate a business sent from a form for the given branch; null if it isn't one of its businesses. */
export function parseBusiness(raw: unknown, slug: string): ExpenseBusiness | null {
  const v = String(raw ?? "");
  return businessesForBranch(slug, "").some((b) => b.id === v) ? (v as ExpenseBusiness) : null;
}
