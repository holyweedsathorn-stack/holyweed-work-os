import Anthropic from "@anthropic-ai/sdk";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { bangkokToday } from "@/lib/types";
import {
  getAttendance,
  getBranches,
  getChecklists,
  getCurrency,
  getExpenses,
  getHostel,
  getSales,
  getStaff,
  getStock,
} from "@/lib/assistant/data";

/**
 * Claude inside Work OS: the manager assistant chat and the nightly summary.
 *
 * Read-only by design: the tools below only query. Claude can't change the
 * roster, log anything or message anyone. The key lives in the Vercel env
 * var ANTHROPIC_API_KEY and never reaches the browser.
 */

export const ASSISTANT_MODEL = "claude-opus-5-5";

export function assistantConfigured() {
  return !!process.env.ANTHROPIC_API_KEY;
}

function client() {
  return new Anthropic({ maxRetries: 2 });
}

const BUSINESS = `Holyweed runs two branches in Bangkok: Sathorn (slug "sathorn") and Sukhumvit 22 (slug "sukhumvit", also called S22). Each branch is a cannabis shop with a hostel; there is also a bistro. The shop is open around the clock in three shifts: Midnight (starts 01:00), Morning (starts 09:00) and Evening (starts 17:00, ends after midnight). A shift belongs to the date it starts. Money is Thai baht (THB, ฿). All times are Bangkok time (UTC+7).`;

const SYSTEM = `You are the Holyweed Work OS assistant for the owners and managers. You answer questions about the business using the read-only tools, which query the live Work OS database.

${BUSINESS}

How to answer:
- Look the numbers up with the tools; never guess or invent figures. If a tool returns nothing for the period, say there is no data rather than assuming zero activity — sales arrive from the POS each night, so today's sales may not be in yet.
- Work out date ranges yourself from today's date (given in each question). "This week" is Monday to today; "last month" is the previous calendar month.
- Lead with the answer in one or two sentences, then the key figures. Use short bullet lists or a small table when comparing staff, days or branches. Format baht as ฿12,345.
- Point out anything a manager should act on (no-shows, repeated lateness, missed or late checklists, unusual expenses, open low-stock flags), but keep it brief.
- Reply in the language the question was asked in (Thai or English).
- You can only read data. If asked to change something (edit the roster, approve, message staff), say where in Work OS the manager can do it.`;

/** The read-only tools, bound to one organization. */
function tools(orgId: string) {
  const range = z.object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("First day, YYYY-MM-DD (Bangkok date)"),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Last day, inclusive, YYYY-MM-DD (Bangkok date)"),
    branch: z.enum(["sathorn", "sukhumvit", "all"]).describe("Which branch, or all"),
  });
  const json = (v: unknown) => JSON.stringify(v);
  return [
    betaZodTool({
      name: "list_branches_and_staff",
      description: "Branches, and every staff member with their role, home branch and whether they're clocked in right now.",
      inputSchema: z.object({}),
      run: async () => json({ branches: await getBranches(orgId), staff: await getStaff(orgId) }),
    }),
    betaZodTool({
      name: "get_sales",
      description:
        "Shop sales per day and branch from the POS (revenue, gross, discount, profit, number of bills) with totals, plus the bistro's daily takings by payment type.",
      inputSchema: range,
      run: async (r) => json(await getSales(orgId, r)),
    }),
    betaZodTool({
      name: "get_expenses",
      description:
        "Expenses: totals by category (operating, cogs = cost of goods, salary = salary advance, other) and by branch, and each logged entry with description and who logged it.",
      inputSchema: range,
      run: async (r) => json(await getExpenses(orgId, r)),
    }),
    betaZodTool({
      name: "get_attendance",
      description:
        "Rostered shifts matched to clock-ins: on time, late (minutes), no-show, hours worked, a per-staff summary, and clock-ins with no rostered shift.",
      inputSchema: range,
      run: async (r) => json(await getAttendance(orgId, r)),
    }),
    betaZodTool({
      name: "get_checklists",
      description:
        "Shift checklist submissions: which checklist, shift, who submitted, tasks done / not needed / total, on time or late, and reasons for tasks not done.",
      inputSchema: range,
      run: async (r) => json(await getChecklists(orgId, r)),
    }),
    betaZodTool({
      name: "get_hostel",
      description: "Hostel check-ins and check-outs in the range (guest, room, booking source, payment, staff) and who is staying now.",
      inputSchema: range,
      run: async (r) => json(await getHostel(orgId, r)),
    }),
    betaZodTool({
      name: "get_stock",
      description: "Deliveries received and low-stock flags raised by staff, with manager replies and whether each flag was resolved.",
      inputSchema: range,
      run: async (r) => json(await getStock(orgId, r)),
    }),
    betaZodTool({
      name: "get_currency_exchange",
      description: "Currency exchange done at the counter: totals per currency and each transaction (rate, fee, THB paid out).",
      inputSchema: range,
      run: async (r) => json(await getCurrency(orgId, r)),
    }),
  ];
}

export type ChatTurn = { role: "user" | "assistant"; content: string };

function textOf(msg: Anthropic.Beta.Messages.BetaMessage) {
  return msg.content
    .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}

/** Answer a manager's question. `turns` is the chat so far, ending with the new question. */
export async function askAssistant(orgId: string, turns: ChatTurn[]): Promise<string> {
  const today = bangkokToday();
  const weekday = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", weekday: "long" }).format(new Date());
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = turns.map((t, i) => ({
    role: t.role,
    content: i === turns.length - 1 && t.role === "user" ? `(Today is ${weekday} ${today}.)\n\n${t.content}` : t.content,
  }));

  const final = await client().beta.messages.toolRunner({
    model: ASSISTANT_MODEL,
    max_tokens: 16000,
    max_iterations: 10,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium" },
    system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
    tools: tools(orgId),
    messages,
  });

  if (final.stop_reason === "refusal") return "Sorry — I can't help with that one. Try asking it a different way.";
  const text = textOf(final);
  if (final.stop_reason === "max_tokens") return `${text}\n\n(The answer was cut off — ask for a shorter period or a narrower question.)`;
  return text || "I couldn't find an answer to that. Try naming the branch and the dates.";
}

/**
 * The nightly summary: one report on yesterday, written for the managers'
 * LINE group. The data is gathered here and handed over in one request.
 */
export async function writeDailySummary(orgId: string, date: string): Promise<string> {
  const r = { from: date, to: date, branch: "all" as const };
  const [sales, expenses, attendance, checklists, hostel, stock] = await Promise.all([
    getSales(orgId, r),
    getExpenses(orgId, r),
    getAttendance(orgId, r),
    getChecklists(orgId, r),
    getHostel(orgId, r),
    // Low-stock flags stay open across days: look back 30 days for open ones.
    getStock(orgId, { ...r, from: new Date(Date.parse(`${date}T00:00:00Z`) - 29 * 86400000).toISOString().slice(0, 10) }),
  ]);
  const label = new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

  const res = await client().beta.messages.create({
    model: ASSISTANT_MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium" },
    system: `You write the daily summary for Holyweed's managers, posted to their LINE group each morning.

${BUSINESS}

Write in English, plain text for LINE (no markdown: no #, no **, no tables). Use short lines and these emoji section headers, skipping a section only if it has no data at all:
📊 Daily summary — {date}
💰 Sales — each branch's revenue and bills, the bistro total; say "not in yet" if a branch has no sales row.
💸 Expenses — total, then the notable entries.
👥 Staff — late arrivals (name, shift, minutes) and no-shows; one line saying everyone else was on time.
✅ Checklists — submitted vs late; tasks not done and the reasons.
🛏️ Hostel — check-ins, check-outs, staying now.
📦 Stock — deliveries received that day, and low-stock flags still open (any age).
⚠️ To follow up — at most 3 bullets of things a manager should act on today, or "Nothing urgent".

Keep it under 25 lines. Use only the figures in the data; don't invent or estimate. Format baht as ฿12,345.`,
    messages: [
      {
        role: "user",
        content: `Summary for ${label} (${date}). Data from Work OS as JSON:\n\n${JSON.stringify({
          sales,
          expenses,
          attendance,
          checklists,
          hostel,
          stock,
        })}`,
      },
    ],
  });

  if (res.stop_reason === "refusal") throw new Error("Claude declined to write the summary.");
  const text = textOf(res);
  if (!text) throw new Error("Claude returned an empty summary.");
  return text;
}
