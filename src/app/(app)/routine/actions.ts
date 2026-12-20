"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { addDays, bangkokToday } from "@/lib/types";
import { ROUTINE, periodKey } from "@/lib/manager-routine";

const DENY = "Only owners and managers can use the manager routine.";

export type RoutineTick = { doneByName: string | null; doneAt: string; note: string | null };

export type RoutineBoard =
  | {
      ok: true;
      /** item key -> tick for the current period (missing = not done). */
      current: Record<string, RoutineTick>;
      /** Daily item key -> which of the last 7 days (oldest first) were ticked. */
      lastWeek: Record<string, boolean[]>;
      lastWeekDates: string[];
    }
  | { ok: false; error: string; needsMigration?: boolean };

export async function loadRoutine(): Promise<RoutineBoard> {
  const guard = await requireManager("routine.load", DENY);
  if (!guard.ok) return { ok: false, error: guard.error };

  const today = bangkokToday();
  const lastWeekDates = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  const keys = Array.from(
    new Set([...ROUTINE.map((i) => periodKey(i.cadence)), ...lastWeekDates])
  );

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("manager_routine_checks")
    .select("item_key, period_key, done_by_name, done_at, note")
    .eq("org_id", guard.orgId)
    .in("period_key", keys);
  if (error) {
    return {
      ok: false,
      error: "Run migration 0059_manager_routine.sql in Supabase, then reload.",
      needsMigration: true,
    };
  }

  const current: Record<string, RoutineTick> = {};
  const done = new Set((data ?? []).map((r: any) => `${r.item_key}|${r.period_key}`));
  for (const item of ROUTINE) {
    const row = (data ?? []).find((r: any) => r.item_key === item.key && r.period_key === periodKey(item.cadence));
    if (row) current[item.key] = { doneByName: (row as any).done_by_name, doneAt: (row as any).done_at, note: (row as any).note };
  }
  const lastWeek: Record<string, boolean[]> = {};
  for (const item of ROUTINE.filter((i) => i.cadence === "daily")) {
    lastWeek[item.key] = lastWeekDates.map((d) => done.has(`${item.key}|${d}`));
  }
  return { ok: true, current, lastWeek, lastWeekDates };
}

/** Tick (or untick) a routine item for its current period, with an optional note. */
export async function setRoutineItem(
  itemKey: string,
  done: boolean,
  note?: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const guard = await requireManager("routine.set", DENY);
  if (!guard.ok) return { ok: false, error: guard.error };
  const item = ROUTINE.find((i) => i.key === itemKey);
  if (!item) return { ok: false, error: "That item no longer exists — reload the page." };
  const period = periodKey(item.cadence);
  const admin = createAdminClient();

  if (!done) {
    const { error } = await admin
      .from("manager_routine_checks")
      .delete()
      .eq("org_id", guard.orgId)
      .eq("item_key", itemKey)
      .eq("period_key", period);
    if (error) return { ok: false, error: error.message };
  } else {
    const { data: me } = await admin.from("app_users").select("full_name").eq("id", guard.userId).maybeSingle();
    const { error } = await admin.from("manager_routine_checks").upsert(
      {
        org_id: guard.orgId,
        item_key: itemKey,
        period_key: period,
        done_by: guard.userId,
        done_by_name: (me?.full_name as string | undefined) ?? "Manager",
        done_at: new Date().toISOString(),
        note: String(note ?? "").trim().slice(0, 300) || null,
      },
      { onConflict: "org_id,item_key,period_key" }
    );
    if (error) return { ok: false, error: error.message };
  }
  revalidatePath("/routine");
  return { ok: true };
}
