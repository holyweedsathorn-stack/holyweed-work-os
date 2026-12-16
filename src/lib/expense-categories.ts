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

