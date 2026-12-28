export const dynamic = "force-dynamic";

/** Which build is live now. AppVersionWatcher compares it with the one a phone has open. */
export function GET() {
  return Response.json({ version: process.env.NEXT_PUBLIC_APP_VERSION ?? "" }, { headers: { "Cache-Control": "no-store" } });
}
