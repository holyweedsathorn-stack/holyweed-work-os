import { Topbar } from "@/components/Topbar";
import { MoneyCheckBoard } from "@/components/MoneyCheckBoard";
import { requireManager } from "@/lib/guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadMoneyCheck } from "@/lib/money-check";
import { RECEIPT_BUCKET } from "@/lib/expense-log";

export const dynamic = "force-dynamic";

export default async function MoneyCheckPage() {
  const guard = await requireManager("moneyCheck.view");
  if (!guard.ok) {
    return (
      <>
        <Topbar title="Money check" sub="" branch="all" />
        <p className="p-7 text-[13px] text-inkMuted">{guard.error}</p>
      </>
    );
  }
  const admin = createAdminClient();
  const data = await loadMoneyCheck(admin, guard.orgId);

  // Short-lived links to the slip photos that have been attached.
  const paths = [...data.out, ...data.inn].map((r) => r.slipPath).filter((p): p is string => !!p);
  const slipUrls: Record<string, string> = {};
  if (paths.length) {
    const { data: signed } = await admin.storage.from(RECEIPT_BUCKET).createSignedUrls(paths, 60 * 60);
    for (const s of signed ?? []) if (s.path && s.signedUrl) slipUrls[s.path] = s.signedUrl;
  }

  return (
    <>
      <Topbar title="Money check" sub="Every bank transaction backed by a slip, a sale or a note" branch="all" />
      <div className="flex-1 overflow-y-auto px-4 md:px-7 py-6 pb-16">
        <MoneyCheckBoard data={data} slipUrls={slipUrls} />
      </div>
    </>
  );
}
