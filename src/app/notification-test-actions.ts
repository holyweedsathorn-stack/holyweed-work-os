"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { notify } from "@/lib/notify";

export type TestNotificationResult =
  | { ok: true; devices: number }
  | { ok: false; error: string };

/**
 * Push a test notification to the signed-in person only, on every device
 * they've turned notifications on from. Anyone signed in may use it (staff
 * too) — it can only ever reach themselves.
 *
 * Unlike the other notify() call sites this reports back what happened,
 * because the whole point is to find out whether pushes reach this person.
 */
export async function sendTestNotification(): Promise<TestNotificationResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "You're not signed in." };

  const { data: me } = await supabase.from("app_users").select("org_id").eq("id", user.id).single();
  if (!me?.org_id) return { ok: false, error: "Your account isn't set up in the app yet." };

  if (
    !process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ||
    !process.env.VAPID_PRIVATE_KEY ||
    !process.env.VAPID_CONTACT_EMAIL
  ) {
    return { ok: false, error: "Push isn't configured on the server (VAPID keys missing)." };
  }

  const admin = createAdminClient();
  const { count } = await admin
    .from("push_subscriptions")
    .select("id", { count: "exact", head: true })
    .eq("app_user_id", user.id);
  if (!count) {
    return { ok: false, error: "No device has notifications turned on for your account yet." };
  }

  const sentAt = new Date();
  const title = "Test notification";
  await notify({
    orgId: me.org_id as string,
    recipientAppUserId: user.id,
    kind: "announcement",
    title,
    body: `If you can see this, notifications work on this device. (${sentAt.toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Asia/Bangkok",
    })})`,
    link: "/clock",
  });

  // notify() never throws, so read back what it recorded.
  const { data: row } = await admin
    .from("notifications")
    .select("push_sent_at, push_error")
    .eq("recipient_app_user_id", user.id)
    .eq("title", title)
    .gte("created_at", new Date(sentAt.getTime() - 5000).toISOString())
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (row?.push_error && !row.push_sent_at) {
    return { ok: false, error: `The push service refused it: ${String(row.push_error).slice(0, 200)}` };
  }
  if (!row?.push_sent_at) {
    return { ok: false, error: "It couldn't be delivered. Try turning notifications off and on again on this device." };
  }
  return { ok: true, devices: count };
}
