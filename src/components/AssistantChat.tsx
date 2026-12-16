"use client";

import { useEffect, useRef, useState } from "react";

type Turn = { role: "user" | "assistant"; content: string };

const EXAMPLES = [
  "How were sales yesterday at each branch?",
  "Who was late this week?",
  "Expenses this month by category vs last month",
  "Which checklists were missed or late in the last 7 days?",
  "How many hostel check-ins this week, by booking site?",
];

/** Manager chat with Claude. The conversation lives in this tab only; nothing is saved. */
export function AssistantChat({ disabled }: { disabled: boolean }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns, busy]);

  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    const next: Turn[] = [...turns, { role: "user", content: q }];
    setTurns(next);
    setInput("");
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ turns: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.answer) {
        setError(data.error ?? "Couldn't get an answer. Try again.");
        setTurns(turns); // drop the unanswered question so it can be re-sent
        setInput(q);
        return;
      }
      setTurns([...next, { role: "assistant", content: data.answer }]);
    } catch {
      setError("No connection. Try again.");
      setTurns(turns);
      setInput(q);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card flex flex-col gap-3 min-h-[420px]">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[15px] font-bold m-0">Ask the assistant</h2>
        {turns.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setTurns([]);
              setError(null);
            }}
            className="text-[12px] underline text-inkMuted bg-transparent border-0 p-0"
          >
            New chat
          </button>
        )}
      </div>

      <div className="flex flex-col gap-2.5 flex-1">
        {turns.length === 0 && (
          <div className="flex flex-col gap-2">
            <p className="text-[12.5px] text-inkMuted m-0">
              Claude reads the live Work OS data — it can&apos;t change anything. Answers in English or Thai. Try:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {EXAMPLES.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  disabled={disabled || busy}
                  onClick={() => ask(ex)}
                  className="rounded-full px-3 py-1.5 text-[12px] border text-left disabled:opacity-50"
                  style={{ borderColor: "var(--line-strong)" }}
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>
        )}
        {turns.map((t, i) => (
          <div
            key={i}
            className={`rounded-[12px] px-3 py-2.5 text-[13.5px] whitespace-pre-wrap leading-relaxed ${
              t.role === "user" ? "self-end max-w-[85%] text-white" : "self-start max-w-full"
            }`}
            style={{ background: t.role === "user" ? "var(--accent)" : "var(--surface-2)" }}
          >
            {t.content}
          </div>
        ))}
        {busy && (
          <div className="self-start rounded-[12px] px-3 py-2.5 text-[13px] text-inkMuted" style={{ background: "var(--surface-2)" }}>
            Looking at the data…
          </div>
        )}
        <div ref={endRef} />
      </div>

      {error && (
        <div className="rounded-[9px] px-3 py-2 text-[12.5px] font-medium" style={{ background: "var(--critical-soft)", color: "var(--critical)" }}>
          {error}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
        className="flex gap-2"
      >
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              ask(input);
            }
          }}
          rows={2}
          maxLength={4000}
          disabled={disabled}
          placeholder={disabled ? "Add the API key in Vercel to start" : "Ask about sales, staff, expenses, hostel, stock…"}
          className="flex-1 rounded-[10px] border px-3 py-2 text-[13.5px] resize-none"
          style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}
        />
        <button
          type="submit"
          disabled={disabled || busy || !input.trim()}
          className="rounded-[10px] px-4 text-[13.5px] font-bold text-white disabled:opacity-50"
          style={{ background: "var(--accent)" }}
        >
          Ask
        </button>
      </form>
    </section>
  );
}
