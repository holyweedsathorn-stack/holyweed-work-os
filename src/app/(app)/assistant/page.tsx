import { Topbar } from "@/components/Topbar";
import { AssistantChat } from "@/components/AssistantChat";
import { DailySummaries } from "@/components/DailySummaries";
import { LineShareHost } from "@/components/ShareToLine";
import { assistantConfigured } from "@/lib/assistant/claude";
import { listDailySummaries } from "./actions";

export const dynamic = "force-dynamic";
// "Write yesterday's summary now" runs as a server action on this page.
export const maxDuration = 300;

export default async function AssistantPage() {
  const configured = assistantConfigured();
  const summaries = await listDailySummaries();

  return (
    <>
      <Topbar title="Assistant" sub="Ask Claude about your sales, staff, expenses, hostel and stock" branch="all" />
      <div className="flex-1 overflow-y-auto px-4 md:px-7 py-6 pb-16">
        {!configured && (
          <div
            className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium mb-4"
            style={{ background: "var(--warning-soft, #fff4e0)", color: "var(--warning, #9a6200)" }}
          >
            Not set up yet: add the <b>ANTHROPIC_API_KEY</b> environment variable in Vercel (Production), then redeploy.
          </div>
        )}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)] items-start">
          <AssistantChat disabled={!configured} />
          <DailySummaries
            disabled={!configured}
            items={"items" in summaries ? summaries.items : []}
            error={"error" in summaries ? summaries.error : null}
          />
        </div>
      </div>
      <LineShareHost />
    </>
  );
}
