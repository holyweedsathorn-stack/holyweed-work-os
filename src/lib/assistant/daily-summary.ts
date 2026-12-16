import { createAdminClient } from "@/lib/supabase/admin";
import { bangkokToday } from "@/lib/types";
import { ASSISTANT_MODEL, assistantConfigured, writeDailySummary } from "@/lib/assistant/claude";

/** Yesterday in Bangkok, YYYY-MM-DD. */
export function bangkokYesterday(now: Date = new Date()) {
  return bangkokToday(new Date(now.getTime() - 86400000));
}

/** Write (or rewrite) one org's summary for `date` and store it. */
export async function makeDailySummary(orgId: string, date: string) {
  const body = await writeDailySummary(orgId, date);
  const { error } = await createAdminClient()
    .from("ai_daily_summaries")
    .upsert(
      { org_id: orgId, summary_date: date, body, model: ASSISTANT_MODEL, created_at: new Date().toISOString() },
      { onConflict: "org_id,summary_date" }
    );
  if (error) throw new Error(error.message);
  return body;
}

/** The cron: yesterday's summary for every organization. */
export async function makeAllDailySummaries(date = bangkokYesterday()) {
  if (!assistantConfigured()) return { date, skipped: "ANTHROPIC_API_KEY is not set" };
  const { data: orgs, error } = await createAdminClient().from("organizations").select("id");
  if (error) throw new Error(error.message);
  const results: { org: string; ok: boolean; error?: string }[] = [];
  for (const o of orgs ?? []) {
    try {
      await makeDailySummary(o.id as string, date);
      results.push({ org: o.id as string, ok: true });
    } catch (e) {
      results.push({ org: o.id as string, ok: false, error: e instanceof Error ? e.message : "failed" });
    }
  }
  return { date, results };
}
