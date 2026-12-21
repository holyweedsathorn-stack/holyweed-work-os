"use client";

import { OneOffTaskRow } from "./OneOffTaskRow";

export type OneOffTask = {
  id: string;
  title: string;
  note: string | null;
  done: boolean;
  due: string | null;
  photoAttached?: boolean;
};
export function StaffTasks({
  tasks,
  hideEmptyMessage = false,
}: {
  tasks: OneOffTask[];
  /** Skip "Nothing assigned…" — e.g. while shift checklists are still due. */
  hideEmptyMessage?: boolean;
}) {
  const openTasks = tasks.filter((t) => !t.done);
  const doneTasks = tasks.filter((t) => t.done);

  const nothingAtAll = tasks.length === 0;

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

    </div>
  );
}
