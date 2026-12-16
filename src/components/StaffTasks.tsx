"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateMyProjectStatus } from "@/app/clock/task-actions";
import { OneOffTaskRow } from "./OneOffTaskRow";

export type OneOffTask = {
  id: string;
  title: string;
  note: string | null;
  done: boolean;
  due: string | null;
  photoAttached?: boolean;
};
export type MyProject = {
  id: string;
  title: string;
  status: "todo" | "inprogress" | "review" | "done";
  due: string | null;
};

const STATUS_LABEL: Record<MyProject["status"], string> = {
  todo: "Not started",
  inprogress: "Working on it",
  review: "Ready for review",
  done: "Done",
};

export function StaffTasks({
  tasks,
  projects,
  hideEmptyMessage = false,
}: {
  tasks: OneOffTask[];
  projects: MyProject[];
  /** Skip "Nothing assigned…" — e.g. while shift checklists are still due. */
  hideEmptyMessage?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function run(fn: () => Promise<{ ok: boolean; error?: string }>) {
    setError(null);
    start(async () => {
      const res = await fn();
      if (!res.ok) setError(res.error ?? "Something went wrong.");
      else router.refresh();
    });
  }

  const openTasks = tasks.filter((t) => !t.done);
  const doneTasks = tasks.filter((t) => t.done);

  const nothingAtAll = tasks.length === 0 && projects.length === 0;

  if (nothingAtAll) {
    if (hideEmptyMessage) return null;
    return (
      <div className="card">
        <p className="text-[13px] text-inkMuted">
          Nothing assigned to you right now. Enjoy your shift.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {error && (
        <p
          className="text-[12.5px] font-medium rounded-[9px] px-3 py-2"
          style={{ background: "var(--critical-soft)", color: "var(--critical)" }}
        >
          {error}
        </p>
      )}

      {(openTasks.length > 0 || doneTasks.length > 0) && (
        <div className="card">
          <h2 className="font-display text-[15px] font-semibold mb-3">Your tasks</h2>
          <div className="flex flex-col">
            {[...openTasks, ...doneTasks].map((t) => (
              <OneOffTaskRow key={t.id} task={t} />
            ))}
          </div>
        </div>
      )}

      {projects.length > 0 && (
        <div className="card">
          <h2 className="font-display text-[15px] font-semibold mb-1">Your projects</h2>
          <p className="text-[12px] text-inkMuted mb-3">
            Bigger jobs assigned to you. Update where you&apos;re up to.
          </p>
          <div className="flex flex-col">
            {projects.map((p) => (
              <div key={p.id} className="py-3" style={{ borderTop: "1px solid var(--line)" }}>
                <div className="text-[13.5px] font-medium">{p.title}</div>
                {p.due && <div className="text-[11.5px] text-inkMuted mt-0.5">Due {p.due}</div>}
                <div className="flex gap-1.5 mt-2 flex-wrap">
                  {(["todo", "inprogress", "review", "done"] as const).map((s) => (
                    <button
                      key={s}
                      disabled={pending}
                      onClick={() => run(() => updateMyProjectStatus(p.id, s))}
                      className="rounded-full px-2.5 py-1 text-[11.5px] font-semibold disabled:opacity-60"
                      style={{
                        border: `1px solid ${p.status === s ? "var(--accent)" : "var(--line-strong)"}`,
                        background: p.status === s ? "var(--accent-soft)" : "transparent",
                        color: p.status === s ? "var(--accent)" : "var(--ink-secondary)",
                      }}
                    >
                      {STATUS_LABEL[s]}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
