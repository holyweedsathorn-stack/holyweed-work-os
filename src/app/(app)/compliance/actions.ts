"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/guard";
import { getAuthContext } from "@/lib/auth-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { CATEGORIES } from "@/lib/compliance";

type Result = { ok: true } | { ok: false; error: string };

export type ComplianceInput = {
  id?: string;
  name: string;
  category: string;
  branchId: string;
  employeeId: string;
  reference: string;
  expiresOn: string;
  notes: string;
};

/** Add or update a licence / permit / document. */
export async function saveComplianceItem(input: ComplianceInput): Promise<Result> {
  const guard = await requireManager("compliance.save");
  if (!guard.ok) return guard;
  const name = input.name.trim().slice(0, 120);
  if (!name) return { ok: false, error: "Enter what it is, e.g. Cannabis shop licence." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.expiresOn)) return { ok: false, error: "Enter the expiry date." };
  if (!CATEGORIES.some((c) => c.id === input.category)) return { ok: false, error: "Pick a type." };

  const admin = createAdminClient();
  if (input.branchId) {
    const { data } = await admin.from("branches").select("id").eq("id", input.branchId).eq("org_id", guard.orgId).maybeSingle();
    if (!data) return { ok: false, error: "That shop isn't in your organisation." };
  }
  if (input.employeeId) {
    const { data } = await admin.from("employees").select("id").eq("id", input.employeeId).eq("org_id", guard.orgId).maybeSingle();
    if (!data) return { ok: false, error: "That staff member isn't in your organisation." };
  }

  const { me } = await getAuthContext();
  const row = {
    org_id: guard.orgId,
    name,
    category: input.category,
    branch_id: input.branchId || null,
    employee_id: input.employeeId || null,
    reference: input.reference.trim().slice(0, 120) || null,
    expires_on: input.expiresOn,
    notes: input.notes.trim().slice(0, 1000) || null,
    updated_by_name: me?.full_name ?? "Manager",
    updated_at: new Date().toISOString(),
  };

  const { error } = input.id
    ? await admin
        .from("compliance_items")
        // A new expiry date restarts the reminders.
        .update({ ...row, last_reminded_on: null })
        .eq("id", input.id)
        .eq("org_id", guard.orgId)
    : await admin.from("compliance_items").insert(row);
  if (error) {
    if (error.message.includes("does not exist")) return { ok: false, error: "Run migration 0066_compliance.sql in Supabase first." };
    return { ok: false, error: error.message };
  }
  revalidatePath("/compliance");
  revalidatePath("/");
  return { ok: true };
}

/** Archive (no longer needed) or bring back an item. */
export async function archiveComplianceItem(id: string, archived: boolean): Promise<Result> {
  const guard = await requireManager("compliance.archive");
  if (!guard.ok) return guard;
  const { error } = await createAdminClient().from("compliance_items").update({ archived }).eq("id", id).eq("org_id", guard.orgId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/compliance");
  revalidatePath("/");
  return { ok: true };
}
