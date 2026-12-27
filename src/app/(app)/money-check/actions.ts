"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/guard";
import { getAuthContext } from "@/lib/auth-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { RECEIPT_BUCKET } from "@/lib/expense-log";

type Result = { ok: true } | { ok: false; error: string };

const BUSINESSES = new Set(["shop", "hostel", "bistro", "shared"]);

/** Attach a slip (photo or Google Drive link) and/or a note to one bank transaction. */
export async function saveTxnCheck(formData: FormData): Promise<Result> {
  const guard = await requireManager("moneyCheck.save", "Only owners and managers can check bank transactions.");
  if (!guard.ok) return { ok: false, error: guard.error };

  const id = String(formData.get("id") || "");
  const note = String(formData.get("note") || "").trim() || null;
  const driveRaw = String(formData.get("drive_url") || "").trim();
  const businessRaw = String(formData.get("business") || "");
  const business = BUSINESSES.has(businessRaw) ? businessRaw : null;
  const file = formData.get("slip");
  const hasFile = file instanceof File && file.size > 0;

  let driveUrl: string | null = null;
  if (driveRaw) {
    try {
      const u = new URL(driveRaw);
      if (!/(^|\.)google\.com$/.test(u.hostname)) return { ok: false, error: "Paste a Google Drive link." };
      driveUrl = u.toString();
    } catch {
      return { ok: false, error: "That link doesn't look right. Paste the Google Drive link." };
    }
  }

  const admin = createAdminClient();
  const { data: txn } = await admin.from("bank_transactions").select("id").eq("id", id).eq("org_id", guard.orgId).maybeSingle();
  if (!txn) return { ok: false, error: "Couldn't find that transaction. Reload the page." };
  const { data: existing } = await admin.from("bank_txn_checks").select("slip_path, drive_url").eq("transaction_id", id).maybeSingle();

  let slipPath = (existing?.slip_path as string | null) ?? null;
  if (hasFile) {
    if ((file as File).size > 10 * 1024 * 1024) return { ok: false, error: "That photo is over 10 MB." };
    const ext = (file as File).type === "application/pdf" ? "pdf" : "jpg";
    const path = `bank-slips/${guard.orgId}/${id}-${Date.now()}.${ext}`;
    const { error: upErr } = await admin.storage
      .from(RECEIPT_BUCKET)
      .upload(path, file as File, { contentType: (file as File).type || "image/jpeg" });
    if (upErr) return { ok: false, error: `Couldn't save the photo: ${upErr.message}` };
    if (slipPath) await admin.storage.from(RECEIPT_BUCKET).remove([slipPath]);
    slipPath = path;
  }
  const finalDrive = driveUrl ?? ((existing?.drive_url as string | null) ?? null);
  if (!slipPath && !finalDrive && !note) return { ok: false, error: "Add a slip photo, a Drive link or a note." };

  const { me } = await getAuthContext();
  const { error } = await admin.from("bank_txn_checks").upsert({
    transaction_id: id,
    org_id: guard.orgId,
    slip_path: slipPath,
    drive_url: finalDrive,
    note,
    business,
    checked_by_name: (me?.full_name as string) ?? "Manager",
    checked_at: new Date().toISOString(),
  });
  if (error) return { ok: false, error: error.message };

  revalidatePath("/money-check");
  return { ok: true };
}

/** Undo a check: the transaction goes back to "needs a slip" (or whatever it matches automatically). */
export async function clearTxnCheck(id: string): Promise<Result> {
  const guard = await requireManager("moneyCheck.clear", "Only owners and managers can check bank transactions.");
  if (!guard.ok) return { ok: false, error: guard.error };
  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("bank_txn_checks")
    .select("slip_path")
    .eq("transaction_id", id)
    .eq("org_id", guard.orgId)
    .maybeSingle();
  if (!existing) return { ok: true };
  const { error } = await admin.from("bank_txn_checks").delete().eq("transaction_id", id).eq("org_id", guard.orgId);
  if (error) return { ok: false, error: error.message };
  if (existing.slip_path) await admin.storage.from(RECEIPT_BUCKET).remove([existing.slip_path as string]);
  revalidatePath("/money-check");
  return { ok: true };
}
