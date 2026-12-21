import { Topbar } from "@/components/Topbar";
import { MoneyBoard } from "@/components/MoneyBoard";
import { loadMoney } from "./actions";

export const dynamic = "force-dynamic";

/**
 * Cash & banks: the accounts (A incoming, B operations, C card machine),
 * transfers between them, each branch's cash drawer (float, daily closing
 * expected vs counted), cash taken out, and card sales vs settlements.
 */
export default async function MoneyPage() {
  const board = await loadMoney();
  return (
    <>
      <Topbar title="Cash & banks" sub="Accounts, transfers, cash drawers and card settlements" branch="all" />
      <div className="flex-1 overflow-y-auto px-4 md:px-7 py-6 pb-16 flex flex-col gap-3.5 max-w-[1100px]">
        {board.ok ? (
          <MoneyBoard board={board} />
        ) : (
          <div className="card">
            <p className="text-[13px] m-0" style={{ color: "var(--critical)" }}>
              {board.error}
            </p>
          </div>
        )}
      </div>
    </>
  );
}
