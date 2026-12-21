import { bangkokToday } from "@/lib/types";

/** Days before expiry when managers get a reminder. */
export const REMIND_DAYS = [60, 30, 14, 7, 1];
/** Within this many days an item shows as "due soon". */
export const DUE_SOON_DAYS = 30;

export const CATEGORIES = [
  { id: "licence", label: "Licence" },
  { id: "permit", label: "Permit" },
  { id: "tax", label: "Tax" },
  { id: "insurance", label: "Insurance" },
  { id: "safety", label: "Safety / inspection" },
  { id: "staff", label: "Staff work permit / visa" },
  { id: "other", label: "Other" },
] as const;

/** Common things to track, offered as one-tap suggestions. */
export const SUGGESTIONS = [
  "Cannabis shop licence",
  "Hotel / hostel licence",
  "Liquor licence",
  "Tobacco licence",
  "Signboard tax",
  "Fire safety inspection",
  "Business insurance",
  "Food handling licence",
  "Work permit",
  "Visa",
];

export type ComplianceItem = {
  id: string;
  name: string;
  category: string;
  branch_id: string | null;
  employee_id: string | null;
  reference: string | null;
  expires_on: string;
  notes: string | null;
  last_reminded_on: string | null;
};

export const daysLeft = (expiresOn: string, today = bangkokToday()) =>
  Math.round((Date.parse(`${expiresOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);

export function statusOf(expiresOn: string, today = bangkokToday()) {
  const d = daysLeft(expiresOn, today);
  if (d < 0) return { tone: "critical" as const, label: `Expired ${-d} day${d === -1 ? "" : "s"} ago` };
  if (d === 0) return { tone: "critical" as const, label: "Expires today" };
  if (d <= DUE_SOON_DAYS) return { tone: "warning" as const, label: `${d} day${d === 1 ? "" : "s"} left` };
  return { tone: "good" as const, label: `${d} days left` };
}

