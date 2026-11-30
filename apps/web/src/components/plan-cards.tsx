"use client";

import { useEffect, useState } from "react";
import { cardStage, MAX_CARDS_PER_PLAN, studyToday, type StudyCard } from "@/core/study-cards";
import type { Subject } from "@/core/validation";
import { AiCardGenerator } from "./ai-card-generator";
import { Markdown } from "./markdown";
import styles from "./plan-cards.module.css";

async function call<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch("/api/" + path, {
    method,
    headers: method === "GET" ? undefined : { "Content-Type": "application/json" },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Không thể hoàn thành yêu cầu. Hãy thử lại.");
  return data as T;
}

const dateLabel = (day: string, today: string) => {
  if (day <= today) return "Đến hạn ôn";
  const [year, month, date] = day.split("-");
  return `Ôn ngày ${date}/${month}${year === today.slice(0, 4) ? "" : `/${year}`}`;
};

export function PlanCards({ planId, saved, reload, subject, documentIds, defaultScope, onReview, onChanged }: {
  planId: string;
  saved: boolean;
  reload: number;
  subject: Subject;
  documentIds: string[];
  defaultScope: string;
  onReview: (cards: StudyCard[]) => void;
  onChanged: () => void;
}) {
  const [cards, setCards] = useState<StudyCard[]>([]);
  const [localReload, setLocalReload] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; front: string; back: string } | null>(null);
  const today = studyToday();

  useEffect(() => {
    if (!saved) return;
    let active = true;
    setLoading(true);
    call<StudyCard[]>(`cards?plan=${planId}`)
      .then(data => { if (active) { setCards(data); setError(""); } })
      .catch(reason => { if (active) setError((reason as Error).message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [planId, saved, reload, localReload]);

  // Rendered inside the plan form, so adding a card must not submit or nest a form.
  async function add() {
    if (busy || !front.trim() || !back.trim()) return;
    setBusy(true);
    setError("");
    try {
      const card = { id: crypto.randomUUID(), front: front.trim(), back: back.trim() };
      await call("cards", "POST", { plan: planId, cards: [card] });
      setCards(current => [...current, {
        ...card, plan_id: planId, box: 0, due_on: today, reviews: 0, lapses: 0, last_reviewed_at: null,
        created_at: new Date().toISOString(),
      }]);
      setFront("");
      setBack("");
      onChanged();
    } catch (reason) {
      setError((reason as Error).message);
    } finally { setBusy(false); }
  }

  async function saveEdit() {
    if (!editing || busy || !editing.front.trim() || !editing.back.trim()) return;
    setBusy(true);
    setError("");
    try {
      const updated = await call<StudyCard>(`cards/${editing.id}`, "POST", { front: editing.front.trim(), back: editing.back.trim() });
      setCards(current => current.map(card => card.id === updated.id ? updated : card));
      setEditing(null);
    } catch (reason) {
      setError((reason as Error).message);
    } finally { setBusy(false); }
  }

  async function remove(card: StudyCard) {
    if (busy || !window.confirm("Xóa thẻ này? Lịch sử ôn của thẻ cũng sẽ mất.")) return;
    setBusy(true);
    setError("");
    try {
      await call(`cards/${card.id}`, "DELETE");
      setCards(current => current.filter(item => item.id !== card.id));
      onChanged();
    } catch (reason) {
      setError((reason as Error).message);
    } finally { setBusy(false); }
  }

  if (!saved) {
    return <section className={styles.cards} aria-labelledby="plan-cards-heading">
      <h3 id="plan-cards-heading">Thẻ ghi nhớ</h3>
      <p className={styles.meta}>Lưu kế hoạch trước, sau đó bạn có thể tạo thẻ và ôn theo lịch.</p>
    </section>;
  }

  const due = cards.filter(card => card.due_on <= today);
  const learned = cards.filter(card => card.box >= 3).length;

  return <section className={styles.cards} aria-labelledby="plan-cards-heading">
    <header className={styles.header}>
      <div>
        <h3 id="plan-cards-heading">Thẻ ghi nhớ</h3>
        <p className={styles.meta}>{cards.length} thẻ · {due.length} đến hạn hôm nay · {learned} đã thuộc</p>
      </div>
      <div className={styles.actions}>
        <button type="button" className={styles.primary} disabled={!due.length || busy} onClick={() => onReview(due)}>
          {due.length ? `Ôn ${due.length} thẻ đến hạn` : "Không có thẻ đến hạn"}
        </button>
        {cards.length > 0 && !due.length && <button type="button" disabled={busy} onClick={() => onReview(cards)}>Luyện thêm tất cả</button>}
      </div>
    </header>
    {cards.length > 0 && <progress value={learned} max={cards.length} aria-label={`Đã thuộc ${learned}/${cards.length} thẻ`} />}

    <AiCardGenerator planId={planId} subject={subject} documentIds={documentIds} defaultScope={defaultScope}
      remaining={MAX_CARDS_PER_PLAN - cards.length}
      onAdded={() => { setLocalReload(value => value + 1); onChanged(); }} />

    <div className={styles.add} role="group" aria-label="Thêm thẻ mới">
      <label>Mặt trước (câu hỏi)
        <textarea value={front} maxLength={500} rows={2} placeholder="Ví dụ: Đạo hàm của $\sin x$ là gì?"
          onChange={event => setFront(event.target.value)} />
      </label>
      <label>Mặt sau (đáp án)
        <textarea value={back} maxLength={1000} rows={2} placeholder="Ví dụ: $\cos x$"
          onChange={event => setBack(event.target.value)} />
      </label>
      <div className={styles.actions}>
        <button type="button" onClick={add} disabled={busy || !front.trim() || !back.trim() || cards.length >= MAX_CARDS_PER_PLAN}>Thêm thẻ</button>
        <span className={styles.meta}>Công thức dùng $...$. Thẻ mới đến hạn ôn ngay hôm nay.</span>
      </div>
    </div>

    {error && <p className={styles.error} role="alert">{error}</p>}
    {loading && <p className={styles.meta} role="status">Đang tải thẻ…</p>}
    {!loading && cards.length === 0 && !error && <p className={styles.meta}>Chưa có thẻ nào. Mỗi thẻ nên hỏi đúng một ý để dễ nhớ.</p>}

    {cards.length > 0 && <ul className={styles.list}>
      {cards.map(card => <li key={card.id}>
        {editing?.id === card.id ? <div className={styles.editor}>
          <textarea value={editing.front} maxLength={500} rows={2} aria-label="Sửa mặt trước"
            onChange={event => setEditing({ ...editing, front: event.target.value })} />
          <textarea value={editing.back} maxLength={1000} rows={2} aria-label="Sửa mặt sau"
            onChange={event => setEditing({ ...editing, back: event.target.value })} />
          <div className={styles.actions}>
            <button type="button" className={styles.primary} disabled={busy} onClick={saveEdit}>Lưu</button>
            <button type="button" disabled={busy} onClick={() => setEditing(null)}>Hủy</button>
          </div>
        </div> : <details>
          <summary>
            <span className={styles.front}><Markdown content={card.front} chatMath /></span>
            <span className={styles.badge} data-stage={card.box === 0 ? "new" : card.box >= 3 ? "learned" : "learning"}>{cardStage(card.box)}</span>
            <span className={styles.meta}>{dateLabel(card.due_on, today)}</span>
          </summary>
          <div className={styles.back}><Markdown content={card.back} chatMath /></div>
          <div className={styles.actions}>
            <button type="button" disabled={busy} onClick={() => setEditing({ id: card.id, front: card.front, back: card.back })}>Sửa</button>
            <button type="button" disabled={busy} onClick={() => remove(card)}>Xóa</button>
            <span className={styles.meta}>Đã ôn {card.reviews} lần{card.lapses ? ` · quên ${card.lapses} lần` : ""}</span>
          </div>
        </details>}
      </li>)}
    </ul>}
  </section>;
}
