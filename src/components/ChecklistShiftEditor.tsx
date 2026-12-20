"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  addChecklistItem,
  prepareReferencePhoto,
  removeChecklistItem,
  setReferencePhoto,
  setShopAiMode,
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
type Shop = { id: string; name: string; aiBlocks: boolean };

export function ChecklistShiftEditor({ checklists, shops = [] }: { checklists: Setup; shops?: Shop[] }) {
  const router = useRouter();
  const [data, setData] = useState(checklists);
  // A task added on the server shows up after refresh: take the new list.
  const [seen, setSeen] = useState(checklists);
  if (seen !== checklists) {
    setSeen(checklists);
    setData(checklists);
  }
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
  // Editing a task's name / group / description, or adding one to a checklist.
  const [editing, setEditing] = useState<{ id: string; title: string; section: string; standard: string } | null>(null);
  const [adding, setAdding] = useState<{ checklistId: string; title: string; section: string; standard: string } | null>(null);
  const [saving, setSaving] = useState(false);

  async function saveEdit() {
    if (!editing) return;
    setSaving(true);
    setError(null);
    const res = await updateChecklistItem(editing.id, {
      title: editing.title,
      section: editing.section,
      standard: editing.standard,
    });
    setSaving(false);
    if (!res.ok) return setError(res.error);
    const e = editing;
    setData((prev) =>
      prev.map((c) => ({
        ...c,
        items: c.items.map((it) =>
          it.id === e.id ? { ...it, title: e.title.trim(), section: e.section.trim(), standard: e.standard.trim() || null } : it
        ),
      }))
    );
    setEditing(null);
    router.refresh();
  }

  async function removeTask(itemId: string, title: string) {
    if (!window.confirm(`Remove "${title}"? Staff won't see it from their next checklist. Past checklists keep it.`)) return;
    setError(null);
    const res = await removeChecklistItem(itemId);
    if (!res.ok) return setError(res.error);
    setData((prev) => prev.map((c) => ({ ...c, items: c.items.filter((it) => it.id !== itemId) })));
    setEditing(null);
    router.refresh();
  }

  async function saveNew() {
    if (!adding) return;
    setSaving(true);
    setError(null);
    const res = await addChecklistItem(adding);
    setSaving(false);
    if (!res.ok) return setError(res.error);
    setAdding(null);
    router.refresh();
  }
  const [testing, setTesting] = useState<string | null>(null);
  // Which shop "Test a photo" checks as (its reference photo and layout).
  const [testShop, setTestShop] = useState<string>(shops[0]?.id ?? "");
  const [aiMode, setAiMode] = useState<Record<string, boolean>>(() => Object.fromEntries(shops.map((b) => [b.id, b.aiBlocks])));

  function switchAiMode(branchId: string, blocks: boolean) {
    setError(null);
    setAiMode((m) => ({ ...m, [branchId]: blocks }));
    start(async () => {
      const res = await setShopAiMode(branchId, blocks);
      if (!res.ok) {
        setError(res.error);
        setAiMode((m) => ({ ...m, [branchId]: !blocks }));
      }
    });
  }
  const [tests, setTests] = useState<Record<string, { verdict: string; reason: string; preview: string }>>({});

  async function testPhoto(itemId: string, original: File) {
    setError(null);
    setTesting(itemId);
    try {
      const small = await shrinkPhoto(original);
      const file = small ? new File([small], "test.jpg", { type: "image/jpeg" }) : original;
      const shop = testShop || null;
      const prep = await prepareReferencePhoto(itemId, true);
      if (!prep.ok) throw new Error(prep.error);
      const { error: upErr } = await createClient()
        .storage.from("checklist-photos")
        .uploadToSignedUrl(prep.path, prep.token, file, { contentType: file.type || "image/jpeg" });
      if (upErr) throw new Error(upErr.message);
      const res = await testTaskPhoto(itemId, prep.path, shop);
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
  async function uploadReference(itemId: string, original: File, branchId: string | null = null) {
    setError(null);
    setRefBusy(`${itemId}:${branchId ?? "all"}`);
    try {
      const small = await shrinkPhoto(original);
      const file = small ? new File([small], "reference.jpg", { type: "image/jpeg" }) : original;
      const prep = await prepareReferencePhoto(itemId, false, branchId);
      if (!prep.ok) throw new Error(prep.error);
      const { error: upErr } = await createClient()
        .storage.from("checklist-photos")
        .uploadToSignedUrl(prep.path, prep.token, file, { contentType: file.type || "image/jpeg" });
      if (upErr) throw new Error(upErr.message);
      const res = await setReferencePhoto(itemId, prep.path, branchId);
      if (!res.ok) throw new Error(res.error);
      const preview = URL.createObjectURL(file);
      setData((prev) =>
        prev.map((c) => ({
          ...c,
          items: c.items.map((it) =>
            it.id !== itemId
              ? it
              : branchId
                ? { ...it, shopRefs: { ...it.shopRefs, [branchId]: preview } }
                : { ...it, referenceUrl: preview }
          ),
        }))
      );
      router.refresh();
    } catch (e) {
      setError(`Reference photo didn't save: ${e instanceof Error ? e.message : "try again"}.`);
    } finally {
      setRefBusy(null);
    }
  }

  async function removeReference(itemId: string, branchId: string | null = null) {
    setError(null);
    setRefBusy(`${itemId}:${branchId ?? "all"}`);
    const res = await setReferencePhoto(itemId, null, branchId);
    setRefBusy(null);
    if (!res.ok) return setError(res.error);
    setData((prev) =>
      prev.map((c) => ({
        ...c,
        items: c.items.map((it) => {
          if (it.id !== itemId) return it;
          if (!branchId) return { ...it, referenceUrl: null };
          const { [branchId]: _gone, ...rest } = it.shopRefs;
          return { ...it, shopRefs: rest };
        }),
      }))
    );
    router.refresh();
  }

  const countFor = (code: ShiftCode) => data.reduce((n, c) => n + c.items.filter((it) => it.shifts.includes(code)).length, 0);
  const countRequired = (code: ShiftCode) =>
    data.reduce((n, c) => n + c.items.filter((it) => it.shifts.includes(code) && !it.optional).length, 0);

  return (
    <div className="flex flex-col gap-3">
      {shops.length > 0 && (
        <div className="rounded-[10px] px-3 py-2.5 mb-1" style={{ border: "1px solid var(--line)" }}>
          <div className="text-[12.5px] font-semibold mb-1">AI photo check</div>
          {shops.map((b) => (
            <div key={b.id} className="flex flex-wrap items-center gap-2 py-1 text-[12.5px]">
              <span className="min-w-[110px] font-semibold">{b.name}</span>
              {[
                { blocks: true, label: "Reject wrong photos" },
                { blocks: false, label: "Flag only" },
              ].map((o) => (
                <button
                  key={o.label}
                  type="button"
                  onClick={() => aiMode[b.id] !== o.blocks && switchAiMode(b.id, o.blocks)}
                  className="rounded-full px-3 py-1 text-[12px] font-semibold"
                  style={
                    aiMode[b.id] === o.blocks
                      ? { background: "var(--accent)", color: "var(--on-accent, #fff)" }
                      : { border: "1px solid var(--line-strong)", color: "var(--ink-secondary)" }
                  }
                >
                  {o.label}
                </button>
              ))}
            </div>
          ))}
          <div className="text-[11.5px] text-inkMuted mt-1">
            Flag only: staff photos are always accepted, and ones the AI doubts are flagged for a manager. Use it until a shop&apos;s reference photos are added.
          </div>
        </div>
      )}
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
                    {editing?.id === it.id ? (
                      <div className="flex flex-col gap-1.5 mb-2">
                        <label className="text-[11.5px] text-inkMuted">
                          Task name
                          <input
                            value={editing.title}
                            onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                            maxLength={120}
                            className="block w-full rounded-[8px] border px-2.5 py-1.5 text-[13px] mt-0.5"
                            style={{ borderColor: "var(--line-strong)", background: "var(--surface)", color: "var(--ink)" }}
                          />
                        </label>
                        <label className="text-[11.5px] text-inkMuted">
                          Group
                          <input
                            value={editing.section}
                            onChange={(e) => setEditing({ ...editing, section: e.target.value })}
                            list={`sections-${c.id}`}
                            maxLength={80}
                            className="block w-full rounded-[8px] border px-2.5 py-1.5 text-[13px] mt-0.5"
                            style={{ borderColor: "var(--line-strong)", background: "var(--surface)", color: "var(--ink)" }}
                          />
                        </label>
                        <label className="text-[11.5px] text-inkMuted">
                          What to do (staff see this; the AI uses it to check photos)
                          <textarea
                            value={editing.standard}
                            onChange={(e) => setEditing({ ...editing, standard: e.target.value })}
                            maxLength={500}
                            rows={2}
                            className="block w-full rounded-[8px] border px-2.5 py-1.5 text-[13px] mt-0.5"
                            style={{ borderColor: "var(--line-strong)", background: "var(--surface)", color: "var(--ink)" }}
                          />
                        </label>
                        <div className="flex gap-2 items-center">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void saveEdit()}
                            className="rounded-[8px] px-3 py-1.5 text-[12.5px] font-semibold text-white"
                            style={{ background: "var(--accent)", opacity: saving ? 0.6 : 1 }}
                          >
                            {saving ? "Saving…" : "Save"}
                          </button>
                          <button type="button" onClick={() => setEditing(null)} className="text-[12.5px] font-semibold text-inkSecondary px-2">
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => void removeTask(it.id, it.title)}
                            className="ml-auto text-[12.5px] font-semibold"
                            style={{ color: "var(--critical)" }}
                          >
                            Remove task
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="text-[13px] font-semibold">{it.title}</div>
                          <div className="text-[11.5px] text-inkMuted">{it.section}</div>
                          {it.standard && <div className="text-[11.5px] text-inkSecondary mb-1.5">{it.standard}</div>}
                        </div>
                        <button
                          type="button"
                          onClick={() => setEditing({ id: it.id, title: it.title, section: it.section, standard: it.standard ?? "" })}
                          className="text-[12px] font-semibold flex-none"
                          style={{ color: "var(--accent)" }}
                        >
                          Edit
                        </button>
                      </div>
                    )}
                    <div className="mb-1.5" />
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
                    <div className="flex flex-wrap items-center gap-2 mt-2">
                      {(shops.length ? shops.map((b) => ({ key: b.id, branchId: b.id as string | null, label: b.name, url: (it.shopRefs[b.id] ?? null) as string | null })) : [])
                        .concat(
                          !shops.length || it.referenceUrl
                            ? [{ key: "all", branchId: null, label: shops.length ? "All shops (old)" : "", url: it.referenceUrl }]
                            : []
                        )
                        .map((slot) => {
                          const busy = refBusy === `${it.id}:${slot.branchId ?? "all"}`;
                          return (
                            <div key={slot.key} className="flex items-center gap-1.5 rounded-[8px] pr-1.5" style={{ border: "1px solid var(--line)" }}>
                              {slot.url ? (
                                <a href={slot.url} target="_blank" rel="noreferrer" className="flex-none">
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img src={slot.url} alt="" className="w-11 h-11 rounded-[8px] object-cover" />
                                </a>
                              ) : null}
                              <label
                                className="inline-flex items-center px-2 py-1 text-[12px] font-semibold cursor-pointer"
                                style={{ color: "var(--ink-secondary)", opacity: busy ? 0.6 : 1 }}
                              >
                                {busy
                                  ? "Saving…"
                                  : slot.label
                                    ? `${slot.url ? "Change" : "📷 Add"} ${slot.label}`
                                    : slot.url
                                      ? "Change reference photo"
                                      : "📷 Add reference photo"}
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  disabled={busy}
                                  onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    e.target.value = "";
                                    if (f) void uploadReference(it.id, f, slot.branchId);
                                  }}
                                />
                              </label>
                              {slot.url && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void removeReference(it.id, slot.branchId)}
                                  className="text-[12px] font-semibold"
                                  style={{ color: "var(--critical)" }}
                                  aria-label={`Remove ${slot.label || "reference"} photo`}
                                >
                                  ✕
                                </button>
                              )}
                            </div>
                          );
                        })}
                      {shops.length > 1 && (
                        <select
                          value={testShop}
                          onChange={(e) => setTestShop(e.target.value)}
                          className="rounded-[8px] border px-1.5 py-1 text-[12px]"
                          style={{ borderColor: "var(--line-strong)", background: "var(--surface)", color: "var(--ink)" }}
                          aria-label="Test as shop"
                        >
                          {shops.map((b) => (
                            <option key={b.id} value={b.id}>
                              Test at {b.name}
                            </option>
                          ))}
                        </select>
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
                    {!it.referenceUrl && !Object.keys(it.shopRefs).length && (
                      <div className="text-[11.5px] text-inkMuted mt-1">
                        No reference photo: AI checks staff photos against the task name.
                        {shops.length > 1 ? " Add one per shop, taken from the angle you want." : ""}
                      </div>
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
                <datalist id={`sections-${c.id}`}>
                  {Array.from(new Set(c.items.map((it) => it.section))).map((sec) => (
                    <option key={sec} value={sec} />
                  ))}
                </datalist>
                {adding?.checklistId === c.id ? (
                  <div className="flex flex-col gap-1.5 py-2.5" style={{ borderTop: "1px solid var(--line)" }}>
                    <div className="text-[13px] font-semibold">New task</div>
                    <input
                      value={adding.title}
                      onChange={(e) => setAdding({ ...adding, title: e.target.value })}
                      placeholder="Task name, e.g. Wipe 2nd floor tables"
                      maxLength={120}
                      className="rounded-[8px] border px-2.5 py-1.5 text-[13px]"
                      style={{ borderColor: "var(--line-strong)", background: "var(--surface)", color: "var(--ink)" }}
                    />
                    <input
                      value={adding.section}
                      onChange={(e) => setAdding({ ...adding, section: e.target.value })}
                      list={`sections-${c.id}`}
                      placeholder="Group (pick one or type a new one)"
                      maxLength={80}
                      className="rounded-[8px] border px-2.5 py-1.5 text-[13px]"
                      style={{ borderColor: "var(--line-strong)", background: "var(--surface)", color: "var(--ink)" }}
                    />
                    <textarea
                      value={adding.standard}
                      onChange={(e) => setAdding({ ...adding, standard: e.target.value })}
                      placeholder="What to do (optional)"
                      maxLength={500}
                      rows={2}
                      className="rounded-[8px] border px-2.5 py-1.5 text-[13px]"
                      style={{ borderColor: "var(--line-strong)", background: "var(--surface)", color: "var(--ink)" }}
                    />
                    <div className="text-[11.5px] text-inkMuted">Starts on all three shifts — untick the ones it isn&apos;t on after saving.</div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void saveNew()}
                        className="rounded-[8px] px-3 py-1.5 text-[12.5px] font-semibold text-white"
                        style={{ background: "var(--accent)", opacity: saving ? 0.6 : 1 }}
                      >
                        {saving ? "Adding…" : "Add task"}
                      </button>
                      <button type="button" onClick={() => setAdding(null)} className="text-[12.5px] font-semibold text-inkSecondary px-2">
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAdding({ checklistId: c.id, title: "", section: c.items[c.items.length - 1]?.section ?? "", standard: "" })}
                    className="self-start mt-2 rounded-[8px] px-3 py-1.5 text-[12.5px] font-semibold"
                    style={{ border: "1px dashed var(--accent)", color: "var(--accent)" }}
                  >
                    + Add task
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
