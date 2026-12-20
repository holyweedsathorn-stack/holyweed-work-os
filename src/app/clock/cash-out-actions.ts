"use server";

import { revalidatePath } from "next/cache";
import { requireEmployee } from "@/lib/guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkingBranch } from "@/lib/working-branch";
import { addDays, bangkokToday } from "@/lib/types";
import { CASH_MOVEMENTS_BUCKET, type CashMoveKind } from "@/lib/money";
import { SHOP_SALES_MAX_DAYS_BACK } from "@/lib/shop-sales";

export type CashOutSetup =
  | {
      ok: true;
      branchName: string;
      accounts: { id: string; label: string }[];
      recent: { date: string; kind: CashMoveKind; amount: number; where: string; by: string; confirmed: boolean }[];
    }
  | { ok: false; error: string };

/** The staff member's branch, the bank accounts cash can go to, and the last week's cash taken out. */
export async function getCashOutSetup(): Promise<CashOutSetup> {
  const guard = await requireEmployee("clock.getCashOutSetup", { silent: true });
  if (!guard.ok) return { ok: false, error: guard.error };
  const admin = createAdminClient();
  const branchId = await resolveWorkingBranch(guard.employeeId, guard.branchId);
  const [{ data: branch }, accRes, moveRes] = await Promise.all([
    admin.from("branches").select("name").eq("id", branchId).maybeSingle(),
    admin.from("bank_accounts").select("id, label, active").eq("org_id", guard.orgId).order("created_at"),
    admin
      .from("cash_movements")
      .select("move_date, kind, amount, account_id, handed_to, recorded_by_name, confirmed_at")
      .eq("branch_id", branchId)
      .gte("move_date", addDays(bangkokToday(), -SHOP_SALES_MAX_DAYS_BACK))
      .order("created_at", { ascending: false }),
  ]);
  if (moveRes.error) return { ok: false, error: "Not set up yet: ask a manager to run migration 0062." };
  const accounts = ((accRes.data ?? []) as any[]).filter((a) => a.active !== false).map((a) => ({ id: a.id as string, label: a.label as string }));
  const label = new Map(accounts.map((a) => [a.id, a.label]));
  return {
    ok: true,
    branchName: (branch?.name as string) ?? "",
    accounts,
    recent: ((moveRes.data ?? []) as any[]).map((m) => ({
      date: m.move_date,
      kind: m.kind,
      amount: Number(m.amount),
      where: m.kind === "bank_deposit" ? label.get(m.account_id) ?? "Bank" : m.kind === "to_management" ? m.handed_to || "Management" : "Float",
      by: m.recorded_by_name,
      confirmed: !!m.confirmed_at,
    })),
  };
}

/**
 * Cash taken out of the drawer (deposited at a bank, or handed to
 * management) or added to the float, with a photo of the deposit slip or
 * the handover. Managers confirm it on Cash & banks.
 */
export async function recordCashMove(formData: FormData): Promise<{ ok: true } | { ok: false; error: string }> {
  const guard = await requireEmployee("clock.recordCashMove");
  if (!guard.ok) return { ok: false, error: guard.error };

  const today = bangkokToday();
  const date = String(formData.get("move_date") ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) return { ok: false, error: "Pick the date." };
  if (date < addDays(today, -SHOP_SALES_MAX_DAYS_BACK)) return { ok: false, error: "That's too long ago. Ask a manager." };

  const kind = String(formData.get("kind") ?? "") as CashMoveKind;
  if (!["bank_deposit", "to_management", "top_up"].includes(kind)) return { ok: false, error: "Pick where the cash went." };
  const amount = Number(String(formData.get("amount") ?? "").replace(/[,\s฿]/g, ""));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) return { ok: false, error: "Enter the amount." };

  const admin = createAdminClient();
  let accountId: string | null = null;
  let handedTo: string | null = null;
  if (kind === "bank_deposit") {
    accountId = String(formData.get("account_id") ?? "") || null;
    const { data: acc } = accountId
      ? await admin.from("bank_accounts").select("id").eq("id", accountId).eq("org_id", guard.orgId).maybeSingle()
      : { data: null };
    if (!acc) return { ok: false, error: "Pick which bank account it went into." };
  }
  if (kind === "to_management") {
    handedTo = String(formData.get("handed_to") ?? "").trim().slice(0, 60);
    if (!handedTo) return { ok: false, error: "Who did you hand it to?" };
  }

  const photo = formData.get("photo");
  const needsPhoto = kind !== "top_up";
  if (needsPhoto && (!(photo instanceof File) || photo.size === 0)) {
    return { ok: false, error: kind === "bank_deposit" ? "Take a photo of the deposit slip." : "Take a photo of the handover (cash and who took it)." };
  }

  const branchId = await resolveWorkingBranch(guard.employeeId, guard.branchId);
  let photoPath: string | null = null;
  if (photo instanceof File && photo.size > 0) {
    if (!photo.type.startsWith("image/")) return { ok: false, error: "It must be a photo." };
    if (photo.size > 10 * 1024 * 1024) return { ok: false, error: "That photo is too big (10MB max)." };
    photoPath = `${guard.orgId}/${branchId}/${date}/${crypto.randomUUID()}.jpg`;
    const { error: upErr } = await admin.storage.from(CASH_MOVEMENTS_BUCKET).upload(photoPath, photo, { contentType: photo.type || "image/jpeg" });
    if (upErr) return { ok: false, error: upErr.message };
  }

  const { error } = await admin.from("cash_movements").insert({
    org_id: guard.orgId,
    branch_id: branchId,
    move_date: date,
    kind,
    amount: Math.round(amount * 100) / 100,
    account_id: accountId,
    handed_to: handedTo,
    photo_path: photoPath,
    note: String(formData.get("note") ?? "").trim().slice(0, 300) || null,
    recorded_by_employee_id: guard.employeeId,
    recorded_by_name: guard.fullName,
  });
  if (error) {
    if (photoPath) await admin.storage.from(CASH_MOVEMENTS_BUCKET).remove([photoPath]);
    return { ok: false, error: error.message };
  }
  revalidatePath("/clock");
  revalidatePath("/money");
  return { ok: true };
}
