import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

export type AppUserRow = {
  org_id: string;
  role: "owner" | "manager" | "staff";
  full_name: string;
  employee_id: string | null;
  is_maintenance: boolean | null;
};

/**
 * Who is signed in, and their app_users row -- looked up once per request.
 *
 * A page used to ask Supabase "who is this?" three times (layout, page,
 * and every guard the page calls), each a round trip to the auth server.
 * React's cache() keeps the answer for the rest of the request.
 *
 * getClaims() checks the session token's signature locally when the
 * project uses asymmetric signing keys, and falls back to asking the auth
 * server otherwise, so it is never less safe than getUser().
 */
export const getAuthContext = cache(async () => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = (data?.claims?.sub as string | undefined) ?? null;
  if (!userId) return { userId: null, email: null, me: null };

  const { data: me } = await supabase
    .from("app_users")
    .select("org_id, role, full_name, employee_id, is_maintenance")
    .eq("id", userId)
    .maybeSingle();

  return {
    userId,
    email: (data?.claims?.email as string | undefined) ?? null,
    me: (me as AppUserRow | null) ?? null,
  };
});

/** An employee's home branch and name, looked up once per request. */
export const getEmployeeBasics = cache(async (employeeId: string) => {
  const supabase = await createClient();
  const { data } = await supabase.from("employees").select("branch_id, full_name").eq("id", employeeId).maybeSingle();
  return (data as { branch_id: string; full_name: string } | null) ?? null;
});
