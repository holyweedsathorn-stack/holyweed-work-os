import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/** The signed-in owner/manager's organisation (the (app) layout already keeps staff out). */
export async function currentOrgId(): Promise<string> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: me } = await supabase.from("app_users").select("org_id, role").eq("id", user.id).single();
  if (!me || (me.role !== "owner" && me.role !== "manager")) redirect("/clock");
  return me.org_id as string;
}
