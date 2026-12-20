import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The reference photo to check a staff photo against: the shop's own one
 * (migration 0060) if there is one, else the task's old all-shops photo,
 * else none (the AI then goes by the task name).
 */
export async function referencePathFor(
  admin: SupabaseClient,
  orgId: string,
  itemId: string,
  branchId: string | null,
  fallback: string | null | undefined
): Promise<string | null> {
  if (branchId) {
    const { data, error } = await admin
      .from("checklist_reference_photos")
      .select("photo_path")
      .eq("org_id", orgId)
      .eq("item_id", itemId)
      .eq("branch_id", branchId)
      .maybeSingle();
    if (!error && data?.photo_path) return data.photo_path as string;
  }
  return fallback ?? null;
}

/**
 * Whether the AI check at this shop makes staff retake a photo it doubts
 * (true), or only flags it for a manager (false, "flag only"). True when
 * migration 0061 hasn't been run.
 */
export async function shopAiBlocks(admin: SupabaseClient, branchId: string): Promise<boolean> {
  const { data, error } = await admin.from("branches").select("checklist_ai_blocks").eq("id", branchId).maybeSingle();
  if (error || !data) return true;
  return (data as { checklist_ai_blocks: boolean | null }).checklist_ai_blocks !== false;
}
