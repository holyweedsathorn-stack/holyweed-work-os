"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  prepareReferencePhoto,
  setReferencePhoto,
  testTaskPhoto,
  updateChecklistItem,
  type ChecklistSetup,
} from "@/app/(app)/checklists/actions";
import { createClient } from "@/lib/supabase/client";
import { shrinkPhoto } from "@/lib/shrink-photo";
import { SHIFT_NAME, type ShiftCode } from "@/lib/shifts";

const CODES: ShiftCode[] = ["open", "mid", "close"];

type Setup = Extract<ChecklistSetup, { checklists: unknown }>["checklists"];

/**
 * Managers choose which shifts each checklist task is on, and whether staff
 * may mark it "Not needed this shift" (for tasks that depend on guests).
 * Changes save straight away and apply from the next time staff open the
 * list; already-submitted checklists keep what they had.
 */
export function ChecklistShiftEditor({ checklists }: { checklists: Setup }) {
  const router = useRouter();
  const [data, setData] = useState(checklists);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();

  function patchItem(itemId: string, patch: { shifts?: ShiftCode[]; optional?: boolean }) {
    setError(null);
    const before = data;
    setData((prev) =>
      prev.map((c) => ({ ...c, items: c.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it)) }))
    );
    start(async () => {
      const res = await updateChecklistItem(itemId, patch);
      if (!res.ok) {
        setData(before);
        setError(res.error);
      } else router.refresh();
    });
  }

  const [refBusy, setRefBusy] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, { verdict: string; reason: string; preview: string }>>({});

  async function testPhoto(itemId: string, original: File) {
    setError(null);
    setTesting(itemId);
    try {
      const small = await shrinkPhoto(original);
      const file = small ? new File([small], "test.jpg", { type: "image/jpeg" }) : original;
      const prep = await prepareReferencePhoto(itemId, true);
      if (!prep.ok) throw new Error(prep.error);
      const { error: upErr } = await createClient()
        .storage.from("checklist-photos")
        .uploadToSignedUrl(prep.path, prep.token, file, { contentType: file.type || "image/jpeg" });
      if (upErr) throw new Error(upErr.message);
      const res = await testTaskPhoto(itemId, prep.path);
      if (!res.ok) throw new Error(res.error);
      setTests((prev) => ({ ...prev, [itemId]: { verdict: res.verdict, reason: res.reason, preview: URL.createObjectURL(file) } }));
    } catch (e) {
      setError(`Test didn't run: ${e instanceof Error ? e.message : "try again"}.`);
    } finally {
      setTesting(null);
    }
  }

  // Reference photo: the view staff photos should match. Upload straight to
  // storage, then save the path on the task.
  async function uploadReference(itemId: string, original: File) {
    setError(null);
    setRefBusy(itemId);
    try {
      const small = await shrinkPhoto(original);
      const file = small ? new File([small], "reference.jpg", { type: "image/jpeg" }) : original;
      const prep = await prepareReferencePhoto(itemId);
      if (!prep.ok) throw new Error(prep.error);
      const { error: upErr } = await createClient()
        .storage.from("checklist-photos")
        .uploadToSignedUrl(prep.path, prep.token, file, { contentType: file.type || "image/jpeg" });
      if (upErr) throw new Error(upErr.message);
      const res = await setReferencePhoto(itemId, prep.path);
      if (!res.ok) throw new Error(res.error);
      const preview = URL.createObjectURL(file);
      setData((prev) => prev.map((c) => ({ ...c, items: c.items.map((it) => (it.id === itemId ? { ...it, referenceUrl: preview } : it)) })));
      router.refresh();
    } catch (e) {
      setError(`Reference photo didn't save: ${e instanceof Error ? e.message : "try again"}.`);
    } finally {
      setRefBusy(null);
    }
  }

  async function removeReference(itemId: string) {
    setError(null);
    setRefBusy(itemId);
    const res = await setReferencePhoto(itemId, null);
    setRefBusy(null);
    if (!res.ok) return setError(res.error);
    setData((prev) => prev.map((c) => ({ ...c, items: c.items.map((it) => (it.id === itemId ? { ...it, referenceUrl: null } : it)) })));
    router.refresh();
  }

  const countFor = (code: ShiftCode) => data.reduce((n, c) => n + c.items.filter((it) => it.shifts.includes(code)).length, 0);
  const countRequired = (code: ShiftCode) =>
    data.reduce((n, c) => n + c.items.filter((it) => it.shifts.includes(code) && !it.optional).length, 0);

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-3 gap-2">
        {CODES.map((code) => (
          <div key={code} className="rounded-[10px] px-3 py-2" style={{ background: "var(--surface-2)" }}>
            <div className="text-[11.5px] font-bold text-inkMuted">{SHIFT_NAME[code].toUpperCase()}</div>
            <div className="text-[18px] font-bold num">{countFor(code)} tasks</div>
            <div className="text-[11.5px] text-inkMuted">{countRequired(code)} always · rest only if guests</div>
          </div>
        ))}
      </div>

      {error && (
        <div className="rounded-[9px] px-3 py-2.5 text-[13px] font-medium" style={{ background: "var(--critical-soft)", color: "var(--critical)" }}>
          {error}
        </div>
      )}

      {data.map((c) => {
        const open = openId === c.id;
        return (
          <div key={c.id} style={{ borderTop: "1px solid var(--line)" }} className="pt-2">
            <button
              type="button"
              onClick={() => setOpenId(open ? null : c.id)}
              className="w-full flex items-center justify-between gap-2 text-left py-1"
            >
              <span className="min-w-0">
                <span className="text-[13.5px] font-semibold block">{c.title}</span>
                <span className="text-[12px] text-inkMuted">
                  {CODES.map((code) => `${SHIFT_NAME[code]} ${c.items.filter((it) => it.shifts.includes(code)).length}`).join(" · ")}
                </span>
              </span>
              <span className="text-[12px] font-semibold flex-none" style={{ color: "var(--accent)" }}>
                {open ? "Hide ▲" : "Edit ▼"}
              </span>
            </button>

            {open && (
              <div className="flex flex-col mt-1">
                {c.items.map((it) => (
                  <div key={it.id} className="py-2.5" style={{ borderTop: "1px solid var(--line)" }}>
                    <div className="text-[13px] font-semibold">{it.title}</div>
                    <div className="text-[11.5px] text-inkMuted mb-1.5">{it.section}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {CODES.map((code) => {
                        const on = it.shifts.includes(code);
                        return (
                          <button
                            key={code}
                            type="button"
                            aria-pressed={on}
                            onClick={() => {
                              const next = on ? it.shifts.filter((s) => s !== code) : [...it.shifts, code];
                              if (next.length === 0) {
                                setError("A task needs at least one shift.");
                                return;
                              }
                              patchItem(it.id, { shifts: CODES.filter((s) => next.includes(s)) });
                            }}
                            className="rounded-full px-3 py-1 text-[12px] font-semibold"
                            style={{
                              border: `1px solid ${on ? "var(--accent)" : "var(--line-strong)"}`,
                              background: on ? "var(--accent)" : "transparent",
                              color: on ? "#fff" : "var(--ink-secondary)",
                            }}
                          >
                            {on ? "✓ " : ""}
                            {SHIFT_NAME[code]}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        aria-pressed={it.optional}
                        onClick={() => patchItem(it.id, { optional: !it.optional })}
                        className="rounded-full px-3 py-1 text-[12px] font-semibold"
                        style={{
                          border: "1px dashed var(--line-strong)",
                          background: it.optional ? "var(--line)" : "transparent",
                          color: "var(--ink-secondary)",
                        }}
                      >
                        {it.optional ? "✓ Only if guests" : "Always needed"}
                      </button>
                    </div>
                    <div className="flex items-center gap-2 mt-2">
                      {it.referenceUrl && (
                        <a href={it.referenceUrl} target="_blank" rel="noreferrer" className="flex-none">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={it.referenceUrl} alt="" className="w-11 h-11 rounded-[8px] object-cover" />
                        </a>
                      )}
                      <label
                        className="inline-flex items-center rounded-[8px] px-2.5 py-1 text-[12px] font-semibold cursor-pointer"
                        style={{ border: "1px solid var(--line-strong)", color: "var(--ink-secondary)", opacity: refBusy === it.id ? 0.6 : 1 }}
                      >
                        {refBusy === it.id ? "Saving…" : it.referenceUrl ? "Change reference photo" : "📷 Add reference photo"}
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          disabled={refBusy === it.id}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (f) void uploadReference(it.id, f);
                          }}
                        />
                      </label>
                      {it.referenceUrl && (
                        <button
                          type="button"
                          disabled={refBusy === it.id}
                          onClick={() => void removeReference(it.id)}
                          className="text-[12px] font-semibold"
                          style={{ color: "var(--critical)" }}
                        >
                          Remove
                        </button>
                      )}
                      <label
                        className="inline-flex items-center rounded-[8px] px-2.5 py-1 text-[12px] font-semibold cursor-pointer"
                        style={{ border: "1px dashed var(--line-strong)", color: "var(--ink-secondary)", opacity: testing === it.id ? 0.6 : 1 }}
                      >
                        {testing === it.id ? "AI checking…" : "Test a photo"}
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          disabled={testing === it.id}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (f) void testPhoto(it.id, f);
                          }}
                        />
                      </label>
                    </div>
                    {!it.referenceUrl && (
                      <div className="text-[11.5px] text-inkMuted mt-1">No reference photo: AI checks staff photos against the task name.</div>
                    )}
                    {tests[it.id] && (
                      <div
                        className="mt-1.5 rounded-[8px] px-2.5 py-1.5 text-[12px] flex gap-2 items-center"
                        style={
                          tests[it.id].verdict === "match"
                            ? { background: "var(--good-soft, var(--accent-soft))", color: "var(--good, var(--accent))" }
                            : tests[it.id].verdict === "mismatch"
                              ? { background: "var(--critical-soft)", color: "var(--critical)" }
                              : { background: "var(--line)", color: "var(--ink-secondary)" }
                        }
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={tests[it.id].preview} alt="" className="w-9 h-9 rounded-[6px] object-cover flex-none" />
                        <span>
                          <b className="font-semibold">
                            {tests[it.id].verdict === "match" ? "Would accept" : tests[it.id].verdict === "mismatch" ? "Would reject" : "Not checked"}
                          </b>{" "}
                          · {tests[it.id].reason}
                        </span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
