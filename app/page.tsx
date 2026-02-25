"use client";

import { useEffect, useMemo, useRef, useState } from "react";

const STORAGE_KEY = "loop_v1_loops";

type SpeechRecognitionType = any;

type LoopItem = {
  id: string;
  text: string;
  done: boolean;
  createdAt: number;

  // Reminder (v1)
  remindAt?: number; // epoch ms
};

function makeLoop(text: string, remindAt?: number): LoopItem {
  return {
    id: crypto.randomUUID(),
    text,
    done: false,
    createdAt: Date.now(),
    remindAt,
  };
}

// Version 1 grouping heuristic (simple on purpose)
function isLater(text: string) {
  const t = text.toLowerCase();
  return (
    t.includes("this weekend") ||
    t.includes("next week") ||
    t.includes("someday") ||
    t.includes("later") ||
    t.includes("eventually")
  );
}

// Default suggestion: tomorrow at 9:00 AM local time
function defaultRemindAtTomorrow9am() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d.getTime();
}

function formatRemindAt(ts: number) {
  const d = new Date(ts);
  const now = new Date();

  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();

  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const isTomorrow =
    d.getFullYear() === tomorrow.getFullYear() &&
    d.getMonth() === tomorrow.getMonth() &&
    d.getDate() === tomorrow.getDate();

  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

  if (sameDay) return `Today ${time}`;
  if (isTomorrow) return `Tomorrow ${time}`;

  const day = d.toLocaleDateString([], { weekday: "short" });
  return `${day} ${time}`;
}

function toDatetimeLocalValue(ts: number) {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function fromDatetimeLocalValue(val: string) {
  const d = new Date(val);
  const t = d.getTime();
  return Number.isFinite(t) ? t : undefined;
}

export default function Home() {
  const [input, setInput] = useState("");
  const [loops, setLoops] = useState<LoopItem[]>([]);
  const [isListening, setIsListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(true);

  // Track items mid-dismiss animation
  const [dismissingIds, setDismissingIds] = useState<Set<string>>(
    () => new Set()
  );

  // In-app reminder UI
  const [activeReminderId, setActiveReminderId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState<string>("");

  const recognitionRef = useRef<SpeechRecognitionType | null>(null);

  const SpeechRecognitionCtor = useMemo(() => {
    const w = typeof window !== "undefined" ? (window as any) : undefined;
    return w?.SpeechRecognition || w?.webkitSpeechRecognition || null;
  }, []);

  // Load saved loops (migrate old formats)
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);

        if (Array.isArray(parsed)) {
          if (parsed.length === 0) {
            setLoops([]);
          } else if (typeof parsed[0] === "string") {
            // migrate string[] -> LoopItem[]
            setLoops((parsed as string[]).map((s) => makeLoop(s)));
          } else {
            // migrate older object shapes
            const migrated = (parsed as any[]).map((x) => ({
              id: String(x.id ?? crypto.randomUUID()),
              text: String(x.text ?? ""),
              done: Boolean(x.done ?? false),
              createdAt: Number(x.createdAt ?? Date.now()),
              remindAt:
                typeof x.remindAt === "number" && Number.isFinite(x.remindAt)
                  ? x.remindAt
                  : undefined,
            })) as LoopItem[];

            setLoops(migrated.filter((l) => l.text));
          }
        } else {
          setLoops([]);
        }
      } else {
        setLoops([
          makeLoop("Text Sarah about Friday", defaultRemindAtTomorrow9am()),
          makeLoop("Book haircut", defaultRemindAtTomorrow9am()),
          makeLoop("Reply to dinner invite", defaultRemindAtTomorrow9am()),
        ]);
      }
    } catch {
      setLoops([]);
    }
  }, []);

  // Save loops any time they change
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(loops));
    } catch {}
  }, [loops]);

  // Init speech recognition once
  useEffect(() => {
    if (!SpeechRecognitionCtor) {
      setSpeechSupported(false);
      return;
    }

    const recognition = new SpeechRecognitionCtor();
    recognitionRef.current = recognition;

    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-US";

    let finalTranscript = "";

    recognition.onresult = (event: any) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          finalTranscript += transcript + " ";
        } else {
          interim += transcript;
        }
      }
      setInput((finalTranscript + interim).trim());
    };

    recognition.onerror = () => setIsListening(false);
    recognition.onend = () => setIsListening(false);
  }, [SpeechRecognitionCtor]);

  const toggleListening = () => {
    const recognition = recognitionRef.current;
    if (!recognition) return;

    if (isListening) {
      recognition.stop();
      setIsListening(false);
    } else {
      try {
        recognition.start();
        setIsListening(true);
      } catch {}
    }
  };

  const handleClearAll = () => {
    setLoops([]);
    setInput("");
    setDismissingIds(new Set());
    setActiveReminderId(null);
    setEditingId(null);
  };

  const clearCompleted = () => {
    setLoops((prev) => prev.filter((l) => !l.done));
  };

  // A1: mark done, animate, then auto-hide (done items stay in storage until cleared)
  const markDone = (id: string) => {
    setDismissingIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });

    setLoops((prev) =>
      prev.map((l) => (l.id === id ? { ...l, done: true } : l))
    );

    if (activeReminderId === id) setActiveReminderId(null);

    window.setTimeout(() => {
      setDismissingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }, 180);
  };

  const snooze1h = (id: string) => {
    const now = Date.now();
    setLoops((prev) =>
      prev.map((l) =>
        l.id === id
          ? { ...l, remindAt: Math.max(l.remindAt ?? now, now) + 60 * 60 * 1000 }
          : l
      )
    );
    if (activeReminderId === id) setActiveReminderId(null);
  };

  const openEdit = (id: string, ts?: number) => {
    const value = ts
      ? toDatetimeLocalValue(ts)
      : toDatetimeLocalValue(Date.now());
    setEditingId(id);
    setEditingValue(value);
  };

  const saveEdit = () => {
    if (!editingId) return;
    const ts = fromDatetimeLocalValue(editingValue);
    if (!ts) return;

    setLoops((prev) =>
      prev.map((l) => (l.id === editingId ? { ...l, remindAt: ts } : l))
    );
    setEditingId(null);
  };

  const handleSave = async () => {
    const raw = input.trim();
    if (!raw) return;

    try {
      const res = await fetch("/api/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: raw }),
      });

      const data = await res.json().catch(() => null);

      // expecting { loop: string }
      const finalText =
        typeof data?.loop === "string" && data.loop.trim()
          ? data.loop.trim()
          : raw;

      const remindAt = defaultRemindAtTomorrow9am();

      setLoops((prev) => [makeLoop(finalText, remindAt), ...prev]);
      setInput("");
    } catch {
      const remindAt = defaultRemindAtTomorrow9am();
      setLoops((prev) => [makeLoop(raw, remindAt), ...prev]);
      setInput("");
    }
  };

  // Sort by recency
  const sorted = useMemo(() => {
    return [...loops].sort((a, b) => b.createdAt - a.createdAt);
  }, [loops]);

  // Only show active (not done) items
  const active = useMemo(() => sorted.filter((l) => !l.done), [sorted]);

  // Group Today/Later
  const today = useMemo(() => active.filter((l) => !isLater(l.text)), [active]);
  const later = useMemo(() => active.filter((l) => isLater(l.text)), [active]);

  const completedCount = useMemo(
    () => loops.filter((l) => l.done).length,
    [loops]
  );

  // Poll for due reminders (simple v1)
  useEffect(() => {
    const t = window.setInterval(() => {
      setActiveReminderId((current) => {
        const now = Date.now();
        const due = active
          .filter(
            (l) => typeof l.remindAt === "number" && (l.remindAt as number) <= now
          )
          .sort((a, b) => (a.remindAt ?? 0) - (b.remindAt ?? 0))[0];

        if (!due) return null;
        if (current) return current; // keep showing until user acts
        return due.id;
      });
    }, 1500);

    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const activeReminder = useMemo(() => {
    if (!activeReminderId) return null;
    return active.find((l) => l.id === activeReminderId) ?? null;
  }, [active, activeReminderId]);

  return (
    <main style={{ maxWidth: 520, margin: "40px auto", padding: 16 }}>
      <h1 style={{ fontSize: 32, fontWeight: 800, marginBottom: 8 }}>Loop</h1>
      <p style={{ color: "#555", marginBottom: 16 }}>
        Capture fast. Get reminded. Move on.
      </p>

      {/* In-app reminder banner */}
      {activeReminder ? (
        <div
          style={{
            border: "1px solid #ddd",
            borderRadius: 12,
            padding: 12,
            marginBottom: 16,
            background: "white",
          }}
        >
          <div style={{ fontWeight: 900, marginBottom: 6 }}>Reminder</div>
          <div style={{ marginBottom: 10 }}>{activeReminder.text}</div>
          <div style={{ display: "flex", gap: 10 }}>
            <button
              onClick={() => markDone(activeReminder.id)}
              style={{
                flex: 1,
                padding: 10,
                borderRadius: 10,
                border: "none",
                background: "black",
                color: "white",
                fontWeight: 800,
                cursor: "pointer",
              }}
            >
              Done
            </button>
            <button
              onClick={() => snooze1h(activeReminder.id)}
              style={{
                flex: 1,
                padding: 10,
                borderRadius: 10,
                border: "1px solid #ddd",
                background: "white",
                fontWeight: 800,
                cursor: "pointer",
              }}
            >
              Snooze 1h
            </button>
            <button
              onClick={() => openEdit(activeReminder.id, activeReminder.remindAt)}
              style={{
                flex: 1,
                padding: 10,
                borderRadius: 10,
                border: "1px solid #ddd",
                background: "white",
                fontWeight: 800,
                cursor: "pointer",
              }}
            >
              Change
            </button>
          </div>
        </div>
      ) : null}

      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <label style={{ fontWeight: 700, flex: 1 }}>
          What do you need to remember?
        </label>

        <button
          onClick={toggleListening}
          disabled={!speechSupported}
          title={
            speechSupported
              ? isListening
                ? "Stop dictation"
                : "Start dictation"
              : "Dictation not supported in this browser"
          }
          style={{
            padding: "10px 12px",
            borderRadius: 10,
            border: "1px solid #ddd",
            background: speechSupported ? (isListening ? "black" : "white") : "#f2f2f2",
            color: speechSupported ? (isListening ? "white" : "#111") : "#999",
            cursor: speechSupported ? "pointer" : "not-allowed",
            fontWeight: 800,
          }}
        >
          {isListening ? "■ Listening…" : "🎤 Dictate"}
        </button>
      </div>

      <textarea
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          // Enter saves; Shift+Enter inserts newline
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            handleSave();
          }
        }}
        placeholder="Type or dictate… (Enter to save, default reminder: Tomorrow 9am)"
        rows={4}
        style={{
          width: "100%",
          padding: 12,
          borderRadius: 10,
          border: "1px solid #ddd",
          marginTop: 8,
          marginBottom: 12,
          fontSize: 16,
        }}
      />

      <button
        onClick={handleSave}
        style={{
          width: "100%",
          padding: 12,
          borderRadius: 10,
          border: "none",
          background: "black",
          color: "white",
          fontSize: 16,
          fontWeight: 800,
          cursor: "pointer",
        }}
      >
        Save loop
      </button>

      <div style={{ display: "flex", gap: 10, marginTop: 10 }}>
        <button
          onClick={handleClearAll}
          style={{
            flex: 1,
            padding: 10,
            borderRadius: 10,
            border: "1px solid #ddd",
            background: "white",
            color: "#111",
            fontSize: 14,
            fontWeight: 800,
            cursor: "pointer",
          }}
        >
          Clear all
        </button>

        <button
          onClick={clearCompleted}
          disabled={completedCount === 0}
          style={{
            flex: 1,
            padding: 10,
            borderRadius: 10,
            border: "1px solid #ddd",
            background: completedCount === 0 ? "#f2f2f2" : "white",
            color: completedCount === 0 ? "#999" : "#111",
            fontSize: 14,
            fontWeight: 800,
            cursor: completedCount === 0 ? "not-allowed" : "pointer",
          }}
        >
          Clear completed ({completedCount})
        </button>
      </div>

      <hr style={{ margin: "24px 0", borderColor: "#eee" }} />

      {/* Inline edit */}
      {editingId ? (
        <div
          style={{
            border: "1px solid #ddd",
            borderRadius: 12,
            padding: 12,
            marginBottom: 16,
            background: "white",
          }}
        >
          <div style={{ fontWeight: 900, marginBottom: 8 }}>
            Change reminder
          </div>
          <input
            type="datetime-local"
            value={editingValue}
            onChange={(e) => setEditingValue(e.target.value)}
            style={{
              width: "100%",
              padding: 10,
              borderRadius: 10,
              border: "1px solid #ddd",
              marginBottom: 10,
              fontSize: 14,
            }}
          />
          <div style={{ display: "flex", gap: 10 }}>
            <button
              onClick={saveEdit}
              style={{
                flex: 1,
                padding: 10,
                borderRadius: 10,
                border: "none",
                background: "black",
                color: "white",
                fontWeight: 900,
                cursor: "pointer",
              }}
            >
              Save
            </button>
            <button
              onClick={() => setEditingId(null)}
              style={{
                flex: 1,
                padding: 10,
                borderRadius: 10,
                border: "1px solid #ddd",
                background: "white",
                fontWeight: 900,
                cursor: "pointer",
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      <Section
        title="Today"
        items={today}
        dismissingIds={dismissingIds}
        onDone={markDone}
        onSnooze={snooze1h}
        onEdit={openEdit}
      />

      <div style={{ height: 16 }} />

      <Section
        title="Later"
        items={later}
        dismissingIds={dismissingIds}
        onDone={markDone}
        onSnooze={snooze1h}
        onEdit={openEdit}
      />
    </main>
  );
}

function Section({
  title,
  items,
  dismissingIds,
  onDone,
  onSnooze,
  onEdit,
}: {
  title: string;
  items: LoopItem[];
  dismissingIds: Set<string>;
  onDone: (id: string) => void;
  onSnooze: (id: string) => void;
  onEdit: (id: string, ts?: number) => void;
}) {
  return (
    <section>
      <h2 style={{ fontSize: 18, fontWeight: 900, marginBottom: 10 }}>
        {title}
      </h2>

      {items.length === 0 ? (
        <p style={{ color: "#666" }}>Nothing here.</p>
      ) : (
        <ul style={{ paddingLeft: 0, listStyle: "none", color: "#333" }}>
          {items.map((loop) => {
            const dismissing = dismissingIds.has(loop.id);

            return (
              <li
                key={loop.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "8px 0",
                  transition: "opacity 180ms ease, transform 180ms ease",
                  opacity: dismissing ? 0 : 1,
                  transform: dismissing ? "translateY(-4px)" : "translateY(0)",
                }}
              >
                <input
                  type="checkbox"
                  checked={false}
                  onChange={() => onDone(loop.id)}
                  style={{ width: 18, height: 18 }}
                />

                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700 }}>{loop.text}</div>

                  {typeof loop.remindAt === "number" ? (
                    <button
                      onClick={() => onEdit(loop.id, loop.remindAt)}
                      style={{
                        marginTop: 4,
                        padding: "4px 8px",
                        borderRadius: 999,
                        border: "1px solid #ddd",
                        background: "white",
                        fontSize: 12,
                        fontWeight: 800,
                        cursor: "pointer",
                      }}
                      title="Change reminder time"
                    >
                      ⏰ {formatRemindAt(loop.remindAt)}
                    </button>
                  ) : null}
                </div>

                <button
                  onClick={() => onSnooze(loop.id)}
                  style={{
                    padding: "6px 10px",
                    borderRadius: 10,
                    border: "1px solid #ddd",
                    background: "white",
                    fontSize: 12,
                    fontWeight: 900,
                    cursor: "pointer",
                  }}
                  title="Snooze 1 hour"
                >
                  Snooze
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}