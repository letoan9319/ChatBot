"use client";

import { useEffect, useRef, useState } from "react";
import { cardPrompt, parseCards } from "@/core/self-study-ai";
import { subjects, type Subject } from "@/core/validation";
import { Markdown } from "./markdown";
import { GenerationCancelled, generateWithTutor, stopGeneration } from "./tutor-generation";
import styles from "./self-study-ai.module.css";

type Candidate = { key: string; front: string; back: string; selected: boolean };

export function AiCardGenerator({ planId, subject, documentIds, defaultScope, remaining, onAdded }: {
  planId: string;
  subject: Subject;
  documentIds: string[];
  defaultScope: string;
  remaining: number;
  onAdded: (count: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState(defaultScope);
  const [count, setCount] = useState(10);
  const [running, setRunning] = useState<{
    startedAt: number; jobId: string | null; drafted: number; retrying: boolean;
  } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const cancelled = useRef(false);

  useEffect(() => () => { cancelled.current = true; }, []);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);

  async function generate() {
    if (running || !scope.trim()) return;
    const startedAt = Date.now();
    cancelled.current = false;
    setMessage(null);
    setCandidates([]);
    setNow(startedAt);
    setRunning({ startedAt, jobId: null, drafted: 0, retrying: false });
    try {
      const answer = await generateWithTutor({
        question: cardPrompt(scope, subject, count, documentIds.length > 0),
        // The chat rejects documents from another subject, so the subject only scopes the shared library.
        documentIds, subject: documentIds.length ? undefined : subject,
        onJob: jobId => setRunning(current => current && { ...current, jobId }),
        onPartial: content => setRunning(current => current && { ...current, drafted: parseCards(content, count).length }),
        onStatus: status => setRunning(current => current && { ...current, retrying: status === "interrupted" }),
        isCancelled: () => cancelled.current,
      });
      const cards = parseCards(answer.content, count);
      if (!cards.length) throw new Error("AI chưa trả về thẻ đúng định dạng. Hãy thử lại hoặc thu hẹp phạm vi.");
      setCandidates(cards.map(card => ({ ...card, key: crypto.randomUUID(), selected: true })));
      setMessage({ error: false, text: `AI đề xuất ${cards.length} thẻ. Bỏ chọn hoặc sửa thẻ chưa đúng trước khi thêm.` });
    } catch (reason) {
      if (!(reason instanceof GenerationCancelled) && !cancelled.current) setMessage({ error: true, text: (reason as Error).message });
    } finally {
      setRunning(null);
    }
  }

  async function stop() {
    const jobId = running?.jobId ?? null;
    cancelled.current = true;
    setRunning(null);
    setMessage({ error: false, text: "Đã dừng tạo thẻ." });
    await stopGeneration(jobId);
  }

  async function add() {
    const chosen = candidates.filter(item => item.selected && item.front.trim() && item.back.trim());
    if (!chosen.length || saving) return;
    if (chosen.length > remaining) {
      setMessage({ error: true, text: `Kế hoạch chỉ còn chỗ cho ${remaining} thẻ.` });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const response = await fetch("/api/cards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: planId, cards: chosen.map(item => ({ id: item.key, front: item.front.trim(), back: item.back.trim() })) }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Không thêm được thẻ.");
      setCandidates([]);
      setMessage({ error: false, text: `Đã thêm ${chosen.length} thẻ. Các thẻ mới đến hạn ôn ngay hôm nay.` });
      onAdded(chosen.length);
    } catch (reason) {
      setMessage({ error: true, text: (reason as Error).message });
    } finally { setSaving(false); }
  }

  const edit = (key: string, change: Partial<Candidate>) =>
    setCandidates(current => current.map(item => item.key === key ? { ...item, ...change } : item));
  const selected = candidates.filter(item => item.selected).length;
  const elapsed = running ? Math.max(0, Math.round((now - running.startedAt) / 1000)) : 0;

  if (!open) {
    return <button type="button" className={styles.launch} onClick={() => setOpen(true)}>Tạo thẻ bằng AI</button>;
  }
  return <div className={styles.panel} role="group" aria-label="Tạo thẻ bằng AI">
    <div className={styles.heading}>
      <strong>Tạo thẻ bằng AI</strong>
      <button type="button" disabled={Boolean(running)} onClick={() => { setOpen(false); setCandidates([]); setMessage(null); }}>Đóng</button>
    </div>
    <p className={styles.meta}>
      {documentIds.length
        ? `AI đọc ${documentIds.length} tài liệu đã chọn trong kế hoạch.`
        : `Kế hoạch chưa chọn tài liệu, AI dùng giáo trình trong kho chung môn ${subjects[subject]}.`}
    </p>
    <div className={styles.controls}>
      <label>Phạm vi (chương, mục hoặc chủ đề)
        <input value={scope} maxLength={200} disabled={Boolean(running)} placeholder="Ví dụ: Chương 3 - Đạo hàm và vi phân"
          onChange={event => setScope(event.target.value)} />
      </label>
      <label>Số thẻ
        <select value={count} disabled={Boolean(running)} onChange={event => setCount(Number(event.target.value))}>
          {[5, 10, 15].map(value => <option key={value} value={value}>{value} thẻ</option>)}
        </select>
      </label>
    </div>
    <div className={styles.actions}>
      {!running && <button type="button" className={styles.primary} disabled={!scope.trim()} onClick={generate}>
        {candidates.length ? "Tạo lại" : "Tạo thẻ"}
      </button>}
      {running && <>
        <span role="status">
          {running.retrying
            ? `AI gặp gián đoạn, đang thử lại… ${elapsed} giây`
            : running.drafted > 0
              ? `AI đang soạn thẻ… (${running.drafted}/${count} thẻ · ${elapsed} giây)`
              : `AI đang soạn thẻ… ${elapsed} giây`}
        </span>
        <button type="button" onClick={stop}>Dừng</button>
      </>}
    </div>
    {message && <p className={message.error ? styles.error : styles.notice} role={message.error ? "alert" : "status"}>{message.text}</p>}

    {candidates.length > 0 && <>
      <ul className={styles.candidates}>
        {candidates.map((item, index) => <li key={item.key} data-off={!item.selected || undefined}>
          <label className={styles.pick}>
            <input type="checkbox" checked={item.selected} onChange={event => edit(item.key, { selected: event.target.checked })} />
            Thẻ {index + 1}
          </label>
          <textarea value={item.front} maxLength={500} rows={2} aria-label={`Mặt trước thẻ ${index + 1}`}
            onChange={event => edit(item.key, { front: event.target.value })} />
          <textarea value={item.back} maxLength={1000} rows={2} aria-label={`Mặt sau thẻ ${index + 1}`}
            onChange={event => edit(item.key, { back: event.target.value })} />
          <details className={styles.preview}>
            <summary>Xem trước công thức</summary>
            <Markdown content={item.front} chatMath />
            <Markdown content={item.back} chatMath />
          </details>
        </li>)}
      </ul>
      <div className={styles.actions}>
        <button type="button" className={styles.primary} disabled={!selected || saving} onClick={add}>
          {saving ? "Đang thêm…" : `Thêm ${selected} thẻ đã chọn`}
        </button>
        <span className={styles.meta}>Nội dung do AI tạo có thể chưa chính xác, hãy đối chiếu với tài liệu.</span>
      </div>
    </>}
  </div>;
}
