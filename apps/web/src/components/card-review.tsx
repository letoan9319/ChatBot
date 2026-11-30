"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { gradeLabels, intervalLabel, nextReview, type Grade, type StudyCard } from "@/core/study-cards";
import { Markdown } from "./markdown";
import styles from "./card-review.module.css";

const grades: Grade[] = ["again", "hard", "good"];
// A card answered "Quên" returns to the end of the session, at most this many times.
const MAX_REPEATS = 3;

async function review(card: StudyCard, grade: Grade) {
  const response = await fetch(`/api/cards/${card.id}/review`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ grade }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Không lưu được kết quả ôn. Hãy thử lại.");
  return data as { box: number; due_on: string };
}

export function CardReview({ cards, title, onClose }: {
  cards: StudyCard[];
  title: string;
  onClose: (reviewed: number) => void;
}) {
  const [queue, setQueue] = useState(() => cards.map(card => ({ card, repeats: 0 })));
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tally, setTally] = useState<Record<Grade, number>>({ again: 0, hard: 0, good: 0 });
  const [done, setDone] = useState(0);
  const dialog = useRef<HTMLDivElement>(null);
  const current = queue[0];
  const total = cards.length;
  const finished = !current;
  const reviewed = tally.again + tally.hard + tally.good;

  useEffect(() => { dialog.current?.focus(); }, []);

  const answer = useCallback(async (grade: Grade) => {
    if (!current || busy || !revealed) return;
    setBusy(true);
    setError("");
    try {
      await review(current.card, grade);
      setTally(value => ({ ...value, [grade]: value[grade] + 1 }));
      const requeue = grade === "again" && current.repeats < MAX_REPEATS;
      setQueue(([head, ...rest]) => requeue ? [...rest, { card: { ...head.card, box: 1 }, repeats: head.repeats + 1 }] : rest);
      if (!requeue) setDone(value => value + 1);
      setRevealed(false);
    } catch (reason) {
      setError((reason as Error).message);
    } finally { setBusy(false); }
  }, [busy, current, revealed]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.key === "Escape") { onClose(reviewed); return; }
      if (finished) return;
      if (!revealed && (event.key === " " || event.key === "Enter")) { event.preventDefault(); setRevealed(true); return; }
      const index = ["1", "2", "3"].indexOf(event.key);
      if (revealed && index !== -1) { event.preventDefault(); void answer(grades[index]); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [answer, finished, onClose, revealed, reviewed]);

  return <div className={styles.backdrop}>
    <div ref={dialog} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="review-title" tabIndex={-1}>
      <header className={styles.header}>
        <div>
          <h2 id="review-title">Ôn thẻ · {title}</h2>
          <p className={styles.meta}>{finished ? "Đã ôn xong" : `Thẻ ${Math.min(done + 1, total)}/${total}`}</p>
        </div>
        <button type="button" onClick={() => onClose(reviewed)}>Đóng</button>
      </header>
      <progress className={styles.progress} value={done} max={total} aria-label={`Đã ôn ${done}/${total} thẻ`} />

      {!finished && <section className={styles.card} aria-live="polite">
        <div className={styles.face}>
          <span className={styles.label}>Câu hỏi</span>
          <Markdown content={current.card.front} chatMath />
        </div>
        {revealed && <div className={styles.face} data-back="true">
          <span className={styles.label}>Đáp án</span>
          <Markdown content={current.card.back} chatMath />
        </div>}
      </section>}

      {!finished && !revealed && <div className={styles.actions}>
        <button type="button" className={styles.primary} onClick={() => setRevealed(true)}>Hiện đáp án</button>
        <span className={styles.meta}>Phím cách để lật thẻ</span>
      </div>}
      {!finished && revealed && <div className={styles.grades} role="group" aria-label="Bạn nhớ thẻ này thế nào?">
        {grades.map((grade, index) => <button type="button" key={grade} data-grade={grade} disabled={busy}
          onClick={() => answer(grade)}>
          <strong>{gradeLabels[grade]}</strong>
          <span>{intervalLabel(nextReview(current.card.box, grade).days)} · phím {index + 1}</span>
        </button>)}
      </div>}

      {finished && <section className={styles.summary} role="status">
        <strong>Bạn đã ôn {total} thẻ.</strong>
        <p>Nhớ: {tally.good} · Khó: {tally.hard} · Quên: {tally.again} lần</p>
        <p className={styles.meta}>Thẻ sẽ quay lại đúng ngày cần ôn. Ôn đều mỗi ngày giúp nhớ lâu hơn.</p>
        <button type="button" className={styles.primary} onClick={() => onClose(reviewed)}>Hoàn tất</button>
      </section>}

      {error && <p className={styles.error} role="alert">{error}</p>}
    </div>
  </div>;
}
