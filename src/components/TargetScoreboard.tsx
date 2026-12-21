import { fmtTHB } from "@/lib/types";
import type { ShopScore } from "@/lib/sales-targets";

const monthLabel = (m: string) =>
  new Date(`${m}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const dayLabel = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

function Bar({ value, max, marker }: { value: number; max: number; marker?: number }) {
  const w = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  const m = marker != null && max > 0 ? Math.min(100, (marker / max) * 100) : null;
  const ahead = marker == null || value >= marker;
  return (
    <div className="relative h-2.5 rounded-full mt-1.5" style={{ background: "var(--surface-2)" }}>
      <div className="h-full rounded-full" style={{ width: `${w}%`, background: ahead ? "var(--good)" : "var(--warning)" }} />
      {m != null && (
        <div
          className="absolute -top-1 -bottom-1 w-[2px] rounded"
          style={{ left: `calc(${m}% - 1px)`, background: "var(--ink)" }}
          title="Where you should be by now"
        />
      )}
    </div>
  );
}

/**
 * One shop's progress against its monthly target. `compact` is the staff
 * version on the Shift tab: same numbers, less detail.
 */
export function TargetScoreboard({ score, compact = false }: { score: ShopScore; compact?: boolean }) {
  if (score.target == null) {
    return (
      <div className="card">
        <div className="font-semibold text-[14px]">{score.name}</div>
        <p className="text-[12.5px] text-inkMuted mt-1 mb-0">No sales target for {monthLabel(score.month)} yet.</p>
      </div>
    );
  }

  const gap = score.actual - score.targetToDate;
  const y = score.yesterday;
  const yHit = y.actual != null && y.actual >= y.target;

  return (
    <div className="card">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-semibold text-[14px]">
          {compact ? "Shop target" : score.name} · {monthLabel(score.month)}
        </span>
        {score.streak > 0 && (
          <span className="chip" style={{ background: "var(--good-soft)", color: "var(--good)" }}>
            🔥 {score.streak} day{score.streak > 1 ? "s" : ""} in a row
          </span>
        )}
      </div>

      <div className="flex items-baseline gap-2 mt-2 flex-wrap">
        <span className="num text-[24px] font-semibold">{fmtTHB(score.actual)}</span>
        <span className="text-[12.5px] text-inkMuted">
          of {fmtTHB(score.target)} · {pct(score.actual, score.target)}%
        </span>
      </div>
      <Bar value={score.actual} max={score.target} marker={score.targetToDate} />
      <div className="text-[12.5px] mt-1.5" style={{ color: gap >= 0 ? "var(--good)" : "var(--warning)" }}>
        {gap >= 0 ? `Ahead of plan by ${fmtTHB(gap)}` : `Behind plan by ${fmtTHB(-gap)}`}
        {score.projected != null && <span className="text-inkMuted"> · on pace for {fmtTHB(Math.round(score.projected / 1000) * 1000)}</span>}
      </div>

      <div className="grid grid-cols-2 gap-3 mt-3">
        <div className="rounded-[10px] p-2.5" style={{ background: "var(--surface-2)" }}>
          <div className="text-[11.5px] text-inkMuted">Yesterday · {dayLabel(y.date)}</div>
          <div className="num text-[16px] font-semibold mt-0.5" style={{ color: y.actual == null ? undefined : yHit ? "var(--good)" : "var(--critical)" }}>
            {y.actual == null ? "No sales yet" : fmtTHB(y.actual)}
          </div>
          <div className="text-[11.5px] text-inkMuted">
            target {fmtTHB(y.target)}
            {y.actual != null && (yHit ? " · hit ✓" : ` · missed by ${fmtTHB(y.target - y.actual)}`)}
          </div>
        </div>
        <div className="rounded-[10px] p-2.5" style={{ background: "var(--surface-2)" }}>
          <div className="text-[11.5px] text-inkMuted">This week so far</div>
          <div className="num text-[16px] font-semibold mt-0.5">{fmtTHB(score.week.actual)}</div>
          <div className="text-[11.5px] text-inkMuted">
            target {fmtTHB(score.week.target)} · {pct(score.week.actual, score.week.target)}%
          </div>
        </div>
      </div>

      {!compact && score.days.length > 0 && (
        <>
          <div className="flex items-end gap-[3px] h-12 mt-3.5" aria-label="Each day this month against its target">
            {score.days.map((d) => {
              const max = Math.max(...score.days.map((x) => Math.max(x.actual ?? 0, x.target)), 1);
              const hit = d.actual != null && d.actual >= d.target;
              return (
                <div
                  key={d.date}
                  className="flex-1 rounded-t-[3px]"
                  title={`${dayLabel(d.date)}: ${d.actual == null ? "no sales" : fmtTHB(d.actual)} / ${fmtTHB(d.target)}`}
                  style={{
                    height: `${Math.max(4, ((d.actual ?? 0) / max) * 100)}%`,
                    background: d.actual == null ? "var(--line)" : hit ? "var(--good)" : "var(--critical)",
                    opacity: hit ? 1 : 0.55,
                  }}
                />
              );
            })}
          </div>
          <div className="text-[11.5px] text-inkMuted mt-1">
            {score.days.filter((d) => d.actual != null && d.actual >= d.target).length} of {score.days.length} days hit target
            {score.best && ` · best day ${dayLabel(score.best.date)} ${fmtTHB(score.best.actual)}`}
          </div>
        </>
      )}
    </div>
  );
}
