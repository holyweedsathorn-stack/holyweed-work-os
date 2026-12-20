"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setRoutineItem, type RoutineTick } from "@/app/(app)/routine/actions";
import type { RoutineItem } from "@/lib/manager-routine";

const fmt = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok" });

/** One cadence (Daily / Weekly / Monthly) of the manager routine. */
export function RoutineList({
  title,
  period,
  items,
  current,
  lastWeek,
  lastWeekDates,
}: {
  title: string;
  period: string;
  items: RoutineItem[];
  current: Record<string, RoutineTick>;
  lastWeek?: Record<string, boolean[]>;
  lastWeekDates: string[];
}) {
  const router = useRouter();
  const [, start] = useTransition();
  const [over, setOver] = useState<Record<string, boolean>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [noteOpen, setNoteOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isDone = (key: string) => (key in over ? over[key] : !!current[key]);
  const doneCount = items.filter((i) => isDone(i.key)).length;

  function toggle(key: string, done: boolean) {
    setError(null);
    setOver((o) => ({ ...o, [key]: done }));
    start(async () => {
      const res = await setRoutineItem(key, done, notes[key]);
      if (!res.ok) {
        setError(res.error);
        setOver((o) => {
          const { [key]: _drop, ...rest } = o;
          return rest;
        });
        return;
      }
      setNoteOpen(null);
      router.refresh();
    });
  }

  return (
    <div className="card">
      <div className="flex items-baseline justify-between gap-2 mb-1">
        <h3 className="font-display text-[15px] font-semibold m-0">
          {title} <span className="text-[12.5px] font-normal text-inkMuted">· {period}</span>
        </h3>
        <span
          className="text-[12.5px] font-semibold num"
          style={{ color: doneCount === items.length ? "var(--accent)" : "var(--ink-secondary)" }}
        >
          {doneCount}/{items.length} done
        </span>
      </div>
      {error && (
        <div className="rounded-[8px] px-3 py-2 text-[12.5px] mb-1" style={{ background: "var(--critical-soft)", color: "var(--critical)" }}>
          {error}
        </div>
      )}
      <div className="flex flex-col">
        {items.map((it) => {
          const done = isDone(it.key);
          const tick = current[it.key];
          const week = lastWeek?.[it.key];
          return (
            <div key={it.key} className="py-2.5 flex gap-3 items-start" style={{ borderTop: "1px solid var(--line)" }}>
              <input
                type="checkbox"
                checked={done}
                onChange={(e) => toggle(it.key, e.target.checked)}
                className="mt-0.5 w-[20px] h-[20px] flex-none"
                aria-label={`${it.title} done`}
              />
              <div className="min-w-0 flex-1">
                <div className="text-[13.5px] font-semibold" style={{ opacity: done ? 0.6 : 1, textDecoration: done ? "line-through" : "none" }}>
                  {it.title}
                </div>
                <div className="text-[12px] text-inkMuted">{it.detail}</div>
                {done && tick && !(it.key in over) && (
                  <div className="text-[11.5px] mt-0.5" style={{ color: "var(--accent)" }}>
                    Done by {tick.doneByName ?? "a manager"} · {fmt(tick.doneAt)}
                    {tick.note ? ` · "${tick.note}"` : ""}
                  </div>
                )}
                {!done &&
                  (noteOpen === it.key ? (
                    <input
                      value={notes[it.key] ?? ""}
                      onChange={(e) => setNotes((n) => ({ ...n, [it.key]: e.target.value }))}
                      maxLength={300}
                      placeholder="Note (optional), saved when you tick it"
                      className="mt-1.5 w-full rounded-[8px] border px-2.5 py-1.5 text-[12.5px]"
                      style={{ borderColor: "var(--line-strong)", background: "var(--surface)", color: "var(--ink)" }}
                    />
                  ) : (
                    <button type="button" onClick={() => setNoteOpen(it.key)} className="text-[11.5px] text-inkMuted mt-0.5 underline">
                      Add a note
                    </button>
                  ))}
                {week && (
                  <div className="flex items-center gap-1 mt-1" title="Last 7 days">
                    {week.map((d, i) => (
                      <span
                        key={lastWeekDates[i]}
                        title={lastWeekDates[i]}
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ background: d ? "var(--accent)" : "var(--line-strong)" }}
                      />
                    ))}
                    <span className="text-[10.5px] text-inkMuted ml-1">last 7 days</span>
                  </div>
                )}
              </div>
              {it.href ? (
                <Link href={it.href} className="text-[12px] font-semibold flex-none no-underline" style={{ color: "var(--accent)" }}>
                  {it.linkLabel ?? "Open"} →
                </Link>
              ) : (
                <span className="text-[11px] text-inkMuted flex-none">Not in app yet</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
