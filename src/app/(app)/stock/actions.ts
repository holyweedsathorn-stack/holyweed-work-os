"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { MOVEMENT_KINDS, type MovementKind } from "@/lib/stock";

type Result = { ok: true } | { ok: false; error: string };

const done = (): Result => {
  revalidatePath("/stock");
  revalidatePath("/clock");
  return { ok: true };
};

/** Add or edit a strain. */
export async function saveStockItem(input: {
  id?: string;
  name: string;
  pricePerGram: string;
  active: boolean;
  sortOrder: number;
}): Promise<Result> {
  const guard = await requireManager("stock.saveItem");
  if (!guard.ok) return guard;
  const name = input.name.trim().slice(0, 80);
  if (!name) return { ok: false, error: "Enter the strain name." };
  const price = input.pricePerGram.trim() ? Number(input.pricePerGram.replace(/[,\s฿]/g, "")) : null;
  if (price !== null && (!Number.isFinite(price) || price < 0)) return { ok: false, error: "Price per gram must be a number." };

  const admin = createAdminClient();
  const row = { org_id: guard.orgId, name, price_per_gram: price, active: input.active, sort_order: input.sortOrder };
  const { error } = input.id
    ? await admin.from("stock_items").update(row).eq("id", input.id).eq("org_id", guard.orgId)
    : await admin.from("stock_items").insert(row);
  if (error) return { ok: false, error: error.code === "23505" ? "There's already a strain with that name." : error.message };
  return done();
}

/** Replace the Silom products that sell a strain. */
export async function setStockItemProducts(
  stockItemId: string,
  links: { productId: string; gramsPerUnit: string }[]
): Promise<Result> {
  const guard = await requireManager("stock.linkProducts");
  if (!guard.ok) return guard;
  const admin = createAdminClient();
  const { data: item } = await admin.from("stock_items").select("id").eq("id", stockItemId).eq("org_id", guard.orgId).maybeSingle();
  if (!item) return { ok: false, error: "Strain not found." };

  const rows = [];
  for (const l of links) {
    const g = Number(l.gramsPerUnit.replace(",", "."));
    if (!Number.isFinite(g) || g <= 0) return { ok: false, error: "Grams per unit must be more than 0." };
    rows.push({ stock_item_id: stockItemId, product_id: l.productId, grams_per_unit: g });
  }
  const ids = rows.map((r) => r.product_id);
  if (ids.length) {
    const { data: owned } = await admin.from("products").select("id").eq("org_id", guard.orgId).in("id", ids);
    if ((owned ?? []).length !== ids.length) return { ok: false, error: "Unknown product." };
  }

  await admin.from("stock_item_products").delete().eq("stock_item_id", stockItemId);
  if (rows.length) {
    const { error } = await admin.from("stock_item_products").insert(rows);
    if (error) {
      return { ok: false, error: error.code === "23505" ? "One of those Silom products is already linked to another strain." : error.message };
    }
  }
  return done();
}

/** A delivery, transfer or waste entered by a manager (any shop, any date). */
export async function addStockMovement(input: {
  branchId: string;
  itemId: string;
  kind: string;
  grams: string;
  movedOn: string;
  note: string;
}): Promise<Result> {
  const guard = await requireManager("stock.addMovement");
  if (!guard.ok) return guard;
  if (!MOVEMENT_KINDS.includes(input.kind as MovementKind)) return { ok: false, error: "Choose what happened." };
  const g = Number(input.grams.replace(/[,\sg]/gi, ""));
  if (!Number.isFinite(g) || g <= 0) return { ok: false, error: "Enter the grams." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.movedOn)) return { ok: false, error: "Choose the date." };

  const admin = createAdminClient();
  const [{ data: item }, { data: branch }, { data: me }] = await Promise.all([
    admin.from("stock_items").select("id").eq("id", input.itemId).eq("org_id", guard.orgId).maybeSingle(),
    admin.from("branches").select("id").eq("id", input.branchId).eq("org_id", guard.orgId).maybeSingle(),
    admin.from("app_users").select("full_name").eq("id", guard.userId).maybeSingle(),
  ]);
  if (!item) return { ok: false, error: "Choose the strain." };
  if (!branch) return { ok: false, error: "Choose the shop." };

  const { error } = await admin.from("stock_movements").insert({
    org_id: guard.orgId,
    branch_id: input.branchId,
    stock_item_id: input.itemId,
    kind: input.kind,
    grams: g,
    moved_on: input.movedOn,
    note: input.note.trim().slice(0, 300) || null,
    recorded_by_name: (me?.full_name as string) ?? "Manager",
  });
  if (error) return { ok: false, error: error.message };
  return done();
}

export async function deleteStockMovement(id: string): Promise<Result> {
  const guard = await requireManager("stock.deleteMovement");
  if (!guard.ok) return guard;
  const { error } = await createAdminClient().from("stock_movements").delete().eq("id", id).eq("org_id", guard.orgId);
  if (error) return { ok: false, error: error.message };
  return done();
}

export async function deleteStockCount(id: string): Promise<Result> {
  const guard = await requireManager("stock.deleteCount");
  if (!guard.ok) return guard;
  const { error } = await createAdminClient().from("stock_counts").delete().eq("id", id).eq("org_id", guard.orgId);
  if (error) return { ok: false, error: error.message };
  return done();
}
