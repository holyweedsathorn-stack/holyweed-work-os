"use client";

import { useEffect, useState } from "react";
import { loadSwapOptions, type SwapOptions } from "@/app/clock/swap-actions";

const selectClass = "w-full rounded-[9px] border px-3 text-[14px] outline-none focus:border-accent mt-1.5";
const selectStyle = { borderColor: "var(--line-strong)", background: "var(--surface)", minHeight: 46 } as const;

/**
 * The shift-swap part of the request form: pick your shift and a colleague
 * from the schedule, and whether they cover it or you trade shifts. The
 * picks go to the server as hidden fields; approving the request moves the
 * shifts on the schedule.
 */
export function SwapShiftPicker() {
  const [opts, setOpts] = useState<SwapOptions | null>(null);
  const [mine, setMine] = useState("");
  const [colleague, setColleague] = useState("");
  const [mode, setMode] = useState<"cover" | "swap">("swap");
  const [theirs, setTheirs] = useState("");

  useEffect(() => {
    loadSwapOptions().then(setOpts);
  }, []);

  if (!opts) return <p className="text-[13px] text-inkMuted m-0">Loading the schedule…</p>;
  if (!opts.ok) {
    return (
      <p className="text-[13px] m-0" style={{ color: "var(--critical)" }}>
        {opts.error}
      </p>
    );
  }
  if (opts.mine.length === 0) {
    return (
      <p className="text-[13px] text-inkMuted m-0">
        You have no upcoming shifts on the schedule to swap. Ask the manager if that looks wrong.
      </p>
    );
  }

  const person = opts.colleagues.find((c) => c.id === colleague);

  return (
    <div className="flex flex-col gap-3">
      <input type="hidden" name="swap_shift_id" value={mine} />
      <input type="hidden" name="swap_with_employee_id" value={colleague} />
      <input type="hidden" name="swap_other_shift_id" value={mode === "swap" ? theirs : ""} />

      <label className="text-[12px] font-semibold text-inkSecondary">
        Your shift
        <select value={mine} onChange={(e) => setMine(e.target.value)} required className={selectClass} style={selectStyle}>
          <option value="">Pick one of your shifts…</option>
          {opts.mine.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </label>

      <label className="text-[12px] font-semibold text-inkSecondary">
        With who
        <select
          value={colleague}
          onChange={(e) => {
            setColleague(e.target.value);
            setTheirs("");
          }}
          required
          className={selectClass}
          style={selectStyle}
        >
          <option value="">Pick a colleague…</option>
          {opts.colleagues.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>

      <div className="flex gap-1.5">
        {(
          [
            { id: "swap", label: "Swap shifts", hint: "I take one of theirs" },
            { id: "cover", label: "Cover", hint: "They take mine" },
          ] as const
        ).map((m) => {
          const on = mode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              className="flex-1 rounded-[10px] px-3 py-2 text-left border"
              style={{
                borderColor: on ? "var(--accent)" : "var(--line-strong)",
                background: on ? "var(--accent-soft)" : "var(--surface)",
              }}
            >
              <div className="text-[13px] font-semibold" style={{ color: on ? "var(--accent)" : undefined }}>
                {m.label}
              </div>
              <div className="text-[11.5px] text-inkMuted">{m.hint}</div>
            </button>
          );
        })}
      </div>

      {mode === "swap" && (
        <label className="text-[12px] font-semibold text-inkSecondary">
          Their shift you&apos;ll take
          <select
            value={theirs}
            onChange={(e) => setTheirs(e.target.value)}
            required
            disabled={!person}
            className={selectClass}
            style={selectStyle}
          >
            <option value="">
              {!person ? "Pick a colleague first" : person.shifts.length === 0 ? "They have no upcoming shifts" : "Pick their shift…"}
            </option>
            {person?.shifts.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      )}

      <p className="text-[11.5px] text-inkMuted m-0">
        Ask your colleague first. When the manager approves, the schedule changes automatically.
      </p>
    </div>
  );
}
