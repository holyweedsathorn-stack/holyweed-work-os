"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { assistantConfigured } from "@/lib/assistant/claude";
import { bangkokYesterday, makeDailySummary } from "@/lib/assistant/daily-summary";

export type DailySummary = { date: string; body: string; createdAt: string };

export async function listDailySummaries(): Promise<{ items: DailySummary[] } | { error: string }> {
  const guard = await requireManager("assistant.listSummaries");
  if (!guard.ok) return { error: guard.error };
  const { data, error } = await createAdminClient()
    .from("ai_daily_summaries")
    .select("summary_date, body, created_at")
    .eq("org_id", guard.orgId)
    .order("summary_date", { ascending: false })
    .limit(14);
  if (error) return { error: error.message };
  return {
    items: (data ?? []).map((d: any) => ({ date: d.summary_date, body: d.body, createdAt: d.created_at })),
  };
}

/** Manager button: write yesterday's summary now instead of waiting for the morning. */
export async function makeSummaryNow(): Promise<{ ok: true } | { ok: false; error: string }> {
  const guard = await requireManager("assistant.makeSummaryNow");
  if (!guard.ok) return { ok: false, error: guard.error };
  if (!assistantConfigured()) return { ok: false, error: "Add ANTHROPIC_API_KEY in Vercel first, then redeploy." };
  try {
    await makeDailySummary(guard.orgId, bangkokYesterday());
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Couldn't write the summary." };
  }
  revalidatePath("/assistant");
  return { ok: true };
}
