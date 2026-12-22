import { redirect } from "next/navigation";
import { getAuthContext } from "@/lib/auth-context";

// Staff go straight to their clock screen. Sending them to /dashboard first started the
// manager-only page loading before the layout bounced them, which logged a "Not a manager"
// refusal every time they opened the app.
export default async function RootPage() {
  const { userId, me } = await getAuthContext();
  if (!userId) redirect("/login");
  redirect(me?.role === "staff" ? "/clock" : "/dashboard");
}
