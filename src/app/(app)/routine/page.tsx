import { Topbar } from "@/components/Topbar";
import { RoutineList } from "@/components/RoutineList";
import { ROUTINE, CADENCE_LABEL, periodLabel, type Cadence } from "@/lib/manager-routine";
import { loadRoutine } from "./actions";

export const dynamic = "force-dynamic";

/**
 * Manager routine: the daily, weekly and monthly checks from the Branch
 * Manager Action Plan, each linked to where it's done, ticked off per
 * period with who did it.
 */
export default async function RoutinePage() {
  const board = await loadRoutine();
  const cadences: Cadence[] = ["daily", "weekly", "monthly"];

  return (
    <>
      <Topbar title="Manager routine" sub="Daily, weekly and monthly checks from the Branch Manager Action Plan" branch="all" />
      <div className="flex-1 overflow-y-auto px-4 md:px-7 py-6 pb-16 flex flex-col gap-3.5 max-w-[900px]">
        {!board.ok ? (
          <div className="card">
            <p className="text-[13px] m-0" style={{ color: "var(--critical)" }}>
              {board.error}
            </p>
          </div>
        ) : (
          <>
            <p className="text-[12.5px] text-inkMuted m-0">
              Core goal: 100% standardised operations, zero untracked cash, and clean accounting ready for owner review.
              Tick an item when it&apos;s done; daily items reset every day, weekly on Monday, monthly on the 1st.
            </p>
            {cadences.map((c) => {
              const items = ROUTINE.filter((i) => i.cadence === c);
              return (
                <RoutineList
                  key={c}
                  title={CADENCE_LABEL[c]}
                  period={periodLabel(c)}
                  items={items}
                  current={board.current}
                  lastWeek={c === "daily" ? board.lastWeek : undefined}
                  lastWeekDates={board.lastWeekDates}
                />
              );
            })}
          </>
        )}
      </div>
    </>
  );
}
