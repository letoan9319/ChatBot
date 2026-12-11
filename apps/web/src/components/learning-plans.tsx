"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  completedLessons, contentFromTemplate, emptyPlanContent, findChapterByTopic, hasUnsavedDocuments, isValidChapterTopic,
  lessons, localDate, paceOptions, parseNoteSource, planProgress, planTemplates, recordAttempt, reviewStatus,
  selfStudySteps, sortByReview, sortSourcesForSubject, subjectChapterTopics,
  type LearningPlan, type PlanInput, type PlanTemplate, type SelfStudyTab,
} from "@/core/learning-plan";
import { subjects, type Subject } from "@/core/validation";
import { MAX_JSON_BYTES } from "@/core/request-security";
import type { CardSummary, StudyCard } from "@/core/study-cards";
import "@fontsource-variable/inter";
import { CardReview } from "./card-review";
import { CoursePath } from "./course-path";
import { Markdown } from "./markdown";
import { PlanCards } from "./plan-cards";
import { PlanPractice } from "./plan-practice";
import styles from "./learning-plans.module.css";

type Content = PlanInput["content"];
export type PlanDocument = {
  id: string;
  name: string;
  status: string;
  subject?: string;
  scope?: "personal" | "knowledge";
};

const wizardSteps = ["Môn và chủ đề", "Mục tiêu và nhịp học", "Tài liệu nguồn"] as const;
const selfTabs: { id: SelfStudyTab; label: string }[] = [
  { id: "overview", label: "Tài liệu & Mục tiêu" },
  { id: "cards", label: "Thẻ ghi nhớ" },
  { id: "practice", label: "Luyện tập" },
  { id: "notes", label: "Ghi chú & Tóm tắt" },
];

export function LearningPlans({ documents, onAsk, onAskLesson, reviewRequest = 0, onCardsChanged, initialMode = "guided" }: {
  documents: PlanDocument[];
  onAsk: (ids: string[], topic: string, subject: Subject) => void;
  onAskLesson: (subject: Subject, lessonId: string) => void;
  /** Incremented by the workspace to open self study and review every due card. */
  reviewRequest?: number;
  onCardsChanged?: () => void;
  initialMode?: PlanInput["mode"];
}) {
  const [summary, setSummary] = useState<CardSummary | null>(null);
  const [summaryReload, setSummaryReload] = useState(0);
  const [cardReload, setCardReload] = useState(0);
  const [reviewing, setReviewing] = useState<{ cards: StudyCard[]; title: string } | null>(null);
  const [plans, setPlans] = useState<LearningPlan[]>([]);
  const [legacy, setLegacy] = useState(false);
  const [mode, setMode] = useState<PlanInput["mode"]>(initialMode);
  const [draft, setDraft] = useState<PlanInput | null>(null);
  const [step, setStep] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<SelfStudyTab>("overview");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const [planQuery, setPlanQuery] = useState("");
  const [sourceQuery, setSourceQuery] = useState("");
  const [sameSubjectOnly, setSameSubjectOnly] = useState(false);
  const [note, setNote] = useState("");
  const [noteDocId, setNoteDocId] = useState("");
  const [source, setSource] = useState("");
  const [summaryPreview, setSummaryPreview] = useState(false);
  const [lessonIndex, setLessonIndex] = useState(0);
  const tabRefs = useRef<Partial<Record<SelfStudyTab, HTMLButtonElement | null>>>({});
  const today = localDate();
  const savedPlan = draft ? plans.find(plan => plan.id === draft.id) ?? null : null;
  const savedContent = draft ? (savedPlan?.content ?? emptyPlanContent) : null;
  const dirty = Boolean(draft && (JSON.stringify(draft.content) !== JSON.stringify(savedContent) || note || source || noteDocId));

  useEffect(() => {
    if (mode !== "self") return;
    let active = true;
    fetch("/api/cards/summary", { signal: AbortSignal.timeout(12000) })
      .then(response => response.ok ? response.json() : null)
      .then(data => { if (active && data) setSummary(data); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [mode, summaryReload]);

  useEffect(() => {
    if (!reviewRequest) return;
    setMode("self");
    setLegacy(false);
    void reviewAllDue();
    // reviewAllDue only reads stable setters; rerun solely when a new request arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewRequest]);

  async function reviewAllDue() {
    try {
      const response = await fetch("/api/cards/due", { signal: AbortSignal.timeout(12000) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Không tải được thẻ đến hạn.");
      if (!data.length) { setMessage("Hôm nay không còn thẻ nào đến hạn ôn."); return; }
      setReviewing({ cards: data, title: "Tất cả kế hoạch" });
    } catch (error) {
      setMessage((error as Error).message);
    }
  }

  function finishReview() {
    setReviewing(null);
    setSummaryReload(value => value + 1);
    setCardReload(value => value + 1);
    onCardsChanged?.();
  }

  const cardCounts = new Map((summary?.plans ?? []).map(item => [item.plan_id, item]));
  const dueTotal = (summary?.plans ?? []).reduce((sum, item) => sum + item.due, 0);
  const duePlans = (summary?.plans ?? []).filter(item => item.due > 0).length;
  const payload = draft ? JSON.stringify(draft) : "";
  const payloadBytes = new TextEncoder().encode(payload).byteLength;

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/learning-plans", { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]) })
      .then(async response => {
        if (!response.ok) throw new Error("Không tải được danh sách kế hoạch.");
        setPlans(await response.json());
        setReady(true);
      })
      .catch(() => { if (!controller.signal.aborted) setLoadError("Không tải được danh sách kế hoạch. Hãy thử lại."); });
    return () => controller.abort();
  }, [reload]);

  const docById = useMemo(() => new Map(documents.map(item => [item.id, item])), [documents]);
  const allowedDocIds = useMemo(() => new Set(documents.map(item => item.id)), [documents]);

  function open(plan: PlanInput | null, wizardStep: number | null = null) {
    setDraft(plan);
    setStep(wizardStep);
    setActiveTab("overview");
    setLessonIndex(plan ? Math.min(completedLessons(plan.content), 2) : 0);
    setNote("");
    setNoteDocId("");
    setSource("");
    setSourceQuery("");
    setSameSubjectOnly(false);
    setSummaryPreview(false);
    setMessage("");
  }

  function select(plan: PlanInput | null, wizardStep: number | null = null) {
    if (plan && plan.id === draft?.id) return false;
    if (dirty && !window.confirm("Bạn có thay đổi chưa lưu. Bỏ các thay đổi này?")) return false;
    open(plan, wizardStep);
    return true;
  }

  function edit<K extends keyof Content>(key: K, value: Content[K]) {
    setDraft(previous => previous && ({ ...previous, content: { ...previous.content, [key]: value } }));
  }

  function revertChanges() {
    if (!savedPlan || busy) return;
    setDraft(savedPlan);
    setNote("");
    setNoteDocId("");
    setSource("");
    setMessage("Đã khôi phục phiên bản đã lưu.");
  }

  async function savePlan() {
    if (!draft || busy || payloadBytes > MAX_JSON_BYTES) return;
    if (draft.mode === "self" && !isValidChapterTopic(draft.content.subject, draft.content.topic)) {
      setActiveTab("overview");
      setMessage("Hãy chọn một chương đề xuất của môn học trước khi lưu.");
      return;
    }
    if (!draft.content.topic.trim() || !draft.content.goal.trim()) {
      setActiveTab("overview");
      setMessage("Hãy nhập chủ đề và mục tiêu trước khi lưu kế hoạch.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/learning-plans", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: payload,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Không lưu được kế hoạch.");
      setDraft(result);
      setPlans(previous => [result, ...previous.filter(plan => plan.id !== result.id)]);
      setMessage(step === null ? "Đã lưu kế hoạch." : "Đã tạo kế hoạch. Bắt đầu học thôi.");
      setStep(null);
    } catch (error) {
      setMessage((error as Error).message);
    } finally { setBusy(false); }
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    await savePlan();
  }

  async function remove() {
    if (!draft || busy || draft.revision === null) return;
    if (!window.confirm(`Xóa kế hoạch "${draft.content.topic}"? Ghi chú, thẻ và lịch sử kiểm tra sẽ mất.`)) return;
    setBusy(true);
    try {
      const response = await fetch("/api/learning-plans/" + draft.id, { method: "DELETE", headers: { "Content-Type": "application/json" } });
      if (!response.ok && response.status !== 404) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || "Không xóa được kế hoạch.");
      }
      const id = draft.id;
      setPlans(previous => previous.filter(plan => plan.id !== id));
      open(null);
      setSummaryReload(value => value + 1);
      onCardsChanged?.();
      setMessage("Đã xóa kế hoạch.");
    } catch (error) {
      setMessage((error as Error).message);
    } finally { setBusy(false); }
  }

  function addNote() {
    if (!draft || !note.trim()) return;
    const rawSource = source.trim() || noteDocId;
    const parsed = parseNoteSource(rawSource, allowedDocIds);
    if (!parsed.ok) {
      setMessage("Chọn tài liệu bạn có quyền đọc, dán liên kết hợp lệ hoặc để trống.");
      return;
    }
    edit("notes", [...draft.content.notes, { text: note.trim(), source: parsed.source, chunk: parsed.chunk }]);
    setNote("");
    setNoteDocId("");
    setSource("");
    setMessage("");
  }

  function switchTab(next: SelfStudyTab) {
    setActiveTab(next);
  }

  function onTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    let target: number | null = null;
    if (event.key === "ArrowRight") target = (index + 1) % selfTabs.length;
    else if (event.key === "ArrowLeft") target = (index - 1 + selfTabs.length) % selfTabs.length;
    else if (event.key === "Home") target = 0;
    else if (event.key === "End") target = selfTabs.length - 1;
    if (target === null) return;
    event.preventDefault();
    const tab = selfTabs[target].id;
    setActiveTab(tab);
    tabRefs.current[tab]?.focus();
  }

  const content = draft?.content;
  const course = content ? lessons[content.subject] : null;
  const lesson = course?.[lessonIndex];
  const progress = content ? completedLessons(content) : 0;
  const attempt = content?.attempts.find(item => item.lesson === lessonIndex);
  const update = (value: PlanInput["mode"]) => {
    if (value !== mode && select(null)) { setMode(value); setLegacy(false); }
  };

  const allModePlans = sortByReview(plans.filter(plan => plan.mode === mode), today);
  const normalizedPlanQuery = planQuery.trim().toLocaleLowerCase("vi-VN");
  const visiblePlans = normalizedPlanQuery
    ? allModePlans.filter(plan =>
      `${plan.content.topic} ${subjects[plan.content.subject]}`.toLocaleLowerCase("vi-VN").includes(normalizedPlanQuery))
    : allModePlans;
  const readySources = documents.filter(item => item.status === "ready");
  // Only saved document choices are sent to the tutor, so generation matches what the plan stores.
  const readyPlanDocuments = (savedContent?.documents ?? []).filter(id => readySources.some(item => item.id === id));
  const unsavedDocuments = Boolean(
    draft && draft.revision !== null && content && savedContent
    && hasUnsavedDocuments(content.documents, savedContent.documents),
  );
  const sortedSources = content ? sortSourcesForSubject(readySources, content.documents, content.subject) : readySources;
  const visibleSources = sortedSources.filter(item => {
    if (sameSubjectOnly && content && item.subject && item.subject !== content.subject && !content.documents.includes(item.id)) {
      return false;
    }
    const query = sourceQuery.trim().toLocaleLowerCase("vi-VN");
    if (!query) return true;
    const subjectName = item.subject ? (subjects[item.subject as Subject] ?? item.subject) : "";
    return `${item.name} ${subjectName}`.toLocaleLowerCase("vi-VN").includes(query);
  });
  const createPlan = (template: PlanTemplate | null = null) =>
    select({ id: crypto.randomUUID(), mode, revision: null, content: contentFromTemplate(template, mode, today) }, 0);
  const chapterOptions = content ? subjectChapterTopics(content.subject) : [];
  const selectedChapter = content ? findChapterByTopic(content.subject, content.topic) : null;
  const stepValid = content
    ? [
      mode === "self" ? isValidChapterTopic(content.subject, content.topic) : content.topic.trim() !== "",
      content.goal.trim() !== "",
      true,
    ]
    : [];

  const activeCounts = draft ? cardCounts.get(draft.id) : undefined;
  const activeReview = content ? reviewStatus(content.review, today) : null;
  const activePlanned = draft && content
    ? planProgress(draft.mode, content, draft.mode === "self" ? activeCounts?.total ?? 0 : undefined)
    : null;
  const checklist = content && draft?.mode === "self" ? selfStudySteps(content, activeCounts?.total ?? 0) : [];
  const noteSourceOptions = content
    ? sortSourcesForSubject(readySources, content.documents, content.subject)
    : readySources;

  const sourcePicker = content && <>
    <div className={styles.sourceControls}>
      <label className={styles.sourceSearch}>Tìm tài liệu
        <input type="search" value={sourceQuery} placeholder="Tên tài liệu hoặc môn học..."
          onChange={event => setSourceQuery(event.target.value)} />
      </label>
      <label className={styles.inlineToggle}>
        <input type="checkbox" checked={sameSubjectOnly} onChange={event => setSameSubjectOnly(event.target.checked)} />
        <span>Chỉ hiện môn {subjects[content.subject]}</span>
      </label>
    </div>
    <p className={styles.meta}>
      Đã chọn {content.documents.length}/5 tài liệu
      {content.documents.length === 0 ? ` · Chưa chọn sẽ tự tra giáo trình chung môn ${subjects[content.subject]}.` : ""}
    </p>
    <div className={styles.sources}>
      {visibleSources.map(item => {
        const subjectLabel = item.subject ? (subjects[item.subject as Subject] ?? item.subject) : "";
        const scopeLabel = item.scope === "knowledge" ? "Kho chung" : item.scope === "personal" ? "Cá nhân" : "";
        return <label className={styles.check} key={item.id}>
          <input type="checkbox" checked={content.documents.includes(item.id)}
            disabled={!content.documents.includes(item.id) && content.documents.length >= 5}
            onChange={event => edit("documents", event.target.checked ? [...content.documents, item.id] : content.documents.filter(id => id !== item.id))} />
          <span className={styles.sourceItem}>
            <a href={"/study/documents/" + item.id} target="_blank" rel="noreferrer">{item.name}</a>
            {(subjectLabel || scopeLabel) && <span className={styles.sourceMeta}>
              {[subjectLabel, scopeLabel].filter(Boolean).join(" · ")}
            </span>}
          </span>
        </label>;
      })}
      {visibleSources.length === 0 && <p className={styles.meta}>{readySources.length ? "Không tìm thấy tài liệu phù hợp." : "Chưa có tài liệu sẵn sàng."}</p>}
    </div>
  </>;

  const scheduleFields = content && <>
    <label>Mục tiêu <textarea required maxLength={400} value={content.goal} onChange={event => edit("goal", event.target.value)} /></label>
    {mode === "guided" && <label>Kiến thức ban đầu <textarea maxLength={300} value={content.baseline}
      onChange={event => edit("baseline", event.target.value)} /></label>}
    <label>Nhịp học hoặc thời gian dự kiến <input maxLength={300} value={content.schedule}
      onChange={event => edit("schedule", event.target.value)} /></label>
    <div className={styles.chips} role="group" aria-label="Chọn nhanh nhịp học">
      {paceOptions.map(pace => <button type="button" key={pace} aria-pressed={content.schedule === pace}
        onClick={() => edit("schedule", pace)}>{pace}</button>)}
    </div>
    <label>Ngày ôn lại <input type="date" min={draft?.revision === null ? today : undefined} value={content.review}
      onChange={event => edit("review", event.target.value)} /></label>
  </>;

  function changeSubject(nextSubject: Content["subject"]) {
    setDraft(previous => {
      if (!previous) return previous;
      const nextTopic = previous.mode === "self"
        ? (step !== null ? "" : subjectChapterTopics(nextSubject)[0].topic)
        : previous.content.topic;
      return { ...previous, content: { ...previous.content, subject: nextSubject, topic: nextTopic } };
    });
    setLessonIndex(0);
  }

  const subjectFields = content && <>
    <label>Môn học <select value={content.subject} disabled={content.attempts.length > 0}
      onChange={event => changeSubject(event.target.value as Content["subject"])}>
      {Object.entries(subjects).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
    </select></label>
    {mode === "self" ? (
      step !== null ? <div className={styles.chapterPicker}>
        <span className={styles.fieldLabel}>Chủ đề (chọn một chương đề xuất)</span>
        <div className={styles.chapterGrid} role="group" aria-label={`Danh sách chương môn ${subjects[content.subject]}`}>
          {chapterOptions.map(chapter => <button type="button" key={chapter.id} className={styles.chapterOption}
            aria-pressed={content.topic === chapter.topic}
            onClick={() => edit("topic", chapter.topic)}>
            <span className={styles.chapterTag}>Chương {chapter.number}</span>
            <strong>{chapter.title}</strong>
            <span className={styles.chapterDesc}>{chapter.summary}</span>
          </button>)}
        </div>
        {selectedChapter && <div className={styles.chapterDetail}>
          <strong>Nội dung trong {selectedChapter.topic}</strong>
          <ul>{selectedChapter.lessons.map((item, index) => <li key={item.id}>
            {selectedChapter.number}.{index + 1} {item.title}
          </li>)}</ul>
        </div>}
      </div> : <div className={styles.chapterPicker}>
        <label>Chủ đề (chương đề xuất)
          <select required value={selectedChapter ? selectedChapter.topic : ""}
            onChange={event => edit("topic", event.target.value)}>
            {!selectedChapter && <option value="" disabled>Chọn một chương môn {subjects[content.subject]}...</option>}
            {chapterOptions.map(chapter => <option key={chapter.id} value={chapter.topic}>{chapter.topic}</option>)}
          </select>
        </label>
        {!selectedChapter && content.topic.trim() && (
          <p className={styles.meta}>Chủ đề cũ "{content.topic}" không nằm trong danh sách chương chuẩn. Hãy chọn một chương đề xuất ở trên.</p>
        )}
        {selectedChapter && <div className={styles.chapterDetail}>
          <p className={styles.meta}>{selectedChapter.summary}</p>
          <ul>{selectedChapter.lessons.map((item, index) => <li key={item.id}>
            {selectedChapter.number}.{index + 1} {item.title}
          </li>)}</ul>
        </div>}
      </div>
    ) : (
      <label>Chủ đề <input required maxLength={120} value={content.topic} onChange={event => edit("topic", event.target.value)} /></label>
    )}
  </>;

  const unsavedDocNotice = unsavedDocuments && (
    <div className={styles.syncNotice} role="status">
      <span>Danh sách tài liệu đã thay đổi nhưng chưa lưu. Lưu kế hoạch để AI dùng tài liệu mới.</span>
      <button type="button" className={styles.primary} disabled={busy || payloadBytes > MAX_JSON_BYTES} onClick={savePlan}>
        {busy ? "Đang lưu..." : "Lưu kế hoạch"}
      </button>
    </div>
  );

  return <section className={styles.plans} aria-label="Kế hoạch học tập">
    <div className={styles.scene} aria-hidden="true" />
    <nav className={styles.modes} aria-label="Phương thức học">
      <button disabled={busy} aria-pressed={mode === "guided"} onClick={() => update("guided")}>
        <strong>Học theo tiến trình</strong><span>Chọn môn, học lần lượt từng chương với bài giảng và bài kiểm tra cuối bài.</span>
      </button>
      <button disabled={busy} aria-pressed={mode === "self"} onClick={() => update("self")}>
        <strong>Tự học</strong><span>Chọn chủ đề, ghi chú và tạo thẻ để ôn theo nhịp của bạn.</span>
      </button>
    </nav>
    {mode === "guided" && !legacy && <>
      <CoursePath onAsk={onAskLesson} />
      {allModePlans.length > 0 && <p className={styles.legacy}>
        <button type="button" onClick={() => setLegacy(true)}>Xem {allModePlans.length} kế hoạch theo tiến trình đã tạo trước đây</button>
      </p>}
    </>}
    {mode === "guided" && legacy && <p className={styles.legacy}>
      <button type="button" disabled={busy} onClick={() => { if (select(null)) setLegacy(false); }}>Quay lại lộ trình môn học</button>
    </p>}
    {(mode === "self" || legacy) && !ready && <div className={styles.state} role="status">
      <p>{loadError || "Đang tải kế hoạch học tập…"}</p>
      {loadError && <button onClick={() => { setLoadError(""); setReload(value => value + 1); }}>Thử lại</button>}
    </div>}
    {mode === "self" && dueTotal > 0 && <section className={styles.dueBanner} aria-labelledby="due-heading">
      <div>
        <h2 id="due-heading">Ôn hôm nay</h2>
        <p>{dueTotal} thẻ đến hạn ở {duePlans} kế hoạch. Ôn đúng hạn giúp bạn nhớ lâu hơn.</p>
      </div>
      <button type="button" className={styles.primary} disabled={busy} onClick={reviewAllDue}>Ôn {dueTotal} thẻ</button>
    </section>}
    {reviewing && <CardReview cards={reviewing.cards} title={reviewing.title} onClose={finishReview} />}
    {(mode === "self" || legacy) && ready && <div className={styles.workspace}>
      <section className={styles.saved} aria-labelledby="saved-plans-heading">
        <h2 id="saved-plans-heading">Kế hoạch của bạn</h2>
        <button className={styles.primary} disabled={busy} onClick={() => createPlan()}>Tạo kế hoạch</button>
        {allModePlans.length > 3 && <label className={styles.planFilter}>
          <span className="sr-only">Tìm kế hoạch</span>
          <input type="search" value={planQuery} placeholder="Tìm kế hoạch..."
            onChange={event => setPlanQuery(event.target.value)} />
        </label>}
        {visiblePlans.length > 0 && <ul>{visiblePlans.map(plan => {
          const status = reviewStatus(plan.content.review, today);
          const counts = cardCounts.get(plan.id);
          const planned = planProgress(plan.mode, plan.content, plan.mode === "self" ? counts?.total ?? 0 : undefined);
          return <li key={plan.id}><button className={styles.card} disabled={busy}
            aria-current={draft?.id === plan.id ? "true" : undefined} onClick={() => select(plan)}>
            <strong>{plan.content.topic}</strong>
            <span>{subjects[plan.content.subject]} · {planned.label}</span>
            <progress value={planned.done} max={planned.total} aria-label={`Tiến độ ${planned.label}`} />
            <span className={styles.review} data-tone={status.tone}>{status.label}</span>
            {counts && <span className={styles.review} data-tone={counts.due ? "today" : "upcoming"}>
              {counts.due ? `${counts.due} thẻ đến hạn` : `${counts.learned}/${counts.total} thẻ đã thuộc`}
            </span>}
          </button></li>;
        })}</ul>}
        {allModePlans.length > 0 && visiblePlans.length === 0 && <p className={styles.meta}>Không tìm thấy kế hoạch phù hợp.</p>}
      </section>
      <div className={styles.detail}>
        {message && <p className={styles.message} role="status">{message}</p>}
        {!draft && <section className={styles.state}>
          <h2>{allModePlans.length ? "Chọn kế hoạch để tiếp tục" : "Bắt đầu kế hoạch đầu tiên"}</h2>
          <p>{allModePlans.length ? "Mở một kế hoạch đã lưu để xem mục tiêu, tài liệu và tiến độ, hoặc bắt đầu nhanh từ mẫu." : "Chọn một mẫu để điền sẵn mục tiêu và nhịp học, hoặc tự tạo từ đầu."}</p>
          <h3 className={styles.subheading}>Bắt đầu nhanh</h3>
          <div className={styles.templates}>
            {planTemplates.map(template => <button type="button" key={template.id} disabled={busy} onClick={() => createPlan(template)}>
              <strong>{template.title}</strong><span>{template.description}</span><span className={styles.meta}>{template.schedule}</span>
            </button>)}
          </div>
        </section>}
        {draft && content && step !== null && <form className={styles.wizard} onSubmit={event => {
          if (step < wizardSteps.length - 1) { event.preventDefault(); if (stepValid[step]) setStep(step + 1); return; }
          void save(event);
        }}>
          <ol className={styles.steps} aria-label="Các bước tạo kế hoạch">
            {wizardSteps.map((label, index) => <li key={label} aria-current={index === step ? "step" : undefined}
              data-done={index < step ? "true" : undefined}><span>{index + 1}</span>{label}</li>)}
          </ol>
          <fieldset disabled={busy}>
            <legend>{wizardSteps[step]}</legend>
            {step === 0 && subjectFields}
            {step === 1 && scheduleFields}
            {step === 2 && <>
              <p className={styles.meta}>Chọn tối đa 5 tài liệu để trợ giảng trả lời theo đúng nội dung. Có thể bỏ qua và thêm sau.</p>
              {sourcePicker}
            </>}
          </fieldset>
          {payloadBytes > MAX_JSON_BYTES && <p role="alert">Kế hoạch vượt giới hạn lưu. Hãy rút ngắn nội dung.</p>}
          <div className={styles.actions}>
            <button type="button" disabled={busy} onClick={() => select(null)}>Hủy</button>
            {step > 0 && <button type="button" disabled={busy} onClick={() => setStep(step - 1)}>Quay lại</button>}
            <button className={styles.primary} type="submit" disabled={busy || !stepValid[step] || payloadBytes > MAX_JSON_BYTES}>
              {step < wizardSteps.length - 1 ? "Tiếp tục" : busy ? "Đang tạo…" : "Tạo kế hoạch"}
            </button>
          </div>
        </form>}

        {draft && content && step === null && mode === "self" && <div className={styles.planShell}>
          <header className={styles.planHeader}>
            <div className={styles.planHeaderMain}>
              <div className={styles.planTitleRow}>
                <h2>{content.topic.trim() || "Kế hoạch tự học"}</h2>
                <span className={styles.subjectBadge}>{subjects[content.subject]}</span>
                {activeReview && <span className={styles.review} data-tone={activeReview.tone}>{activeReview.label}</span>}
              </div>
              {activePlanned && <div className={styles.headerProgress}>
                <progress value={activePlanned.done} max={activePlanned.total} aria-label={`Tiến độ ${activePlanned.label}`} />
                <span className={styles.meta}>
                  {activePlanned.label}
                  {activeCounts ? ` · ${activeCounts.due ? `${activeCounts.due} thẻ đến hạn` : `${activeCounts.learned}/${activeCounts.total} thẻ đã thuộc`}` : ""}
                </span>
              </div>}
            </div>
            <div className={styles.headerActions}>
              <button type="button" disabled={busy}
                onClick={() => onAsk(content.documents, content.topic, content.subject)}>
                Hỏi trợ giảng
              </button>
              <button type="button" className={styles.primary} disabled={busy || payloadBytes > MAX_JSON_BYTES || !dirty}
                onClick={savePlan}>
                {busy ? "Đang lưu…" : dirty ? "Lưu thay đổi" : "Đã lưu"}
              </button>
              {draft.revision !== null && <button type="button" className={styles.dangerInline} disabled={busy} onClick={remove}>
                Xóa
              </button>}
            </div>
          </header>

          {dirty && <div className={styles.unsavedBar} role="status">
            <span>{note.trim() ? "Bạn có ghi chú đang soạn chưa bấm Thêm ghi chú, cùng thay đổi kế hoạch chưa lưu." : "Kế hoạch có thay đổi chưa lưu."}</span>
            <div className={styles.unsavedActions}>
              {savedPlan && <button type="button" disabled={busy} onClick={revertChanges}>Hoàn tác</button>}
              <button type="button" className={styles.primary} disabled={busy || payloadBytes > MAX_JSON_BYTES} onClick={savePlan}>
                {busy ? "Đang lưu…" : "Lưu ngay"}
              </button>
            </div>
          </div>}

          {payloadBytes > MAX_JSON_BYTES && <p className={styles.alertBox} role="alert">Kế hoạch vượt giới hạn lưu. Hãy rút ngắn ghi chú hoặc tóm tắt.</p>}

          <div className={styles.planTabs} role="tablist" aria-label="Các mục trong kế hoạch tự học">
            {selfTabs.map((tab, index) => {
              let badge = "";
              if (tab.id === "overview" && content.documents.length > 0) badge = `${content.documents.length}/5`;
              else if (tab.id === "cards" && activeCounts) badge = activeCounts.due ? `${activeCounts.due} đến hạn` : String(activeCounts.total);
              else if (tab.id === "notes" && content.notes.length > 0) badge = String(content.notes.length);
              return <button key={tab.id} ref={element => { tabRefs.current[tab.id] = element; }}
                type="button" role="tab" id={`self-tab-${tab.id}`} aria-controls={`self-panel-${tab.id}`}
                aria-selected={activeTab === tab.id} tabIndex={activeTab === tab.id ? 0 : -1}
                className={styles.planTab} onClick={() => switchTab(tab.id)} onKeyDown={event => onTabKeyDown(event, index)}>
                <span>{tab.label}</span>
                {badge && <span className={styles.tabBadge} data-urgent={tab.id === "cards" && Boolean(activeCounts?.due) || undefined}>{badge}</span>}
              </button>;
            })}
          </div>

          <div id="self-panel-overview" role="tabpanel" aria-labelledby="self-tab-overview" hidden={activeTab !== "overview"}
            className={styles.tabPanel}>
            <section className={styles.checklistCard} aria-label="Tiến độ các bước tự học">
              <div className={styles.checklistHeader}>
                <strong>Các bước tự học</strong>
                <span className={styles.meta}>Bấm vào một bước để chuyển nhanh tới mục tương ứng.</span>
              </div>
              <ul className={styles.checklist}>
                {checklist.map(item => <li key={item.id}>
                  <button type="button" className={styles.stepButton} data-done={item.done || undefined}
                    onClick={() => switchTab(item.tab)}>
                    <span className={styles.stepState}>{item.done ? "Xong" : "Chưa"}</span>
                    <span>{item.label}</span>
                  </button>
                </li>)}
              </ul>
            </section>

            <form className={styles.tabForm} onSubmit={save}>
              <fieldset disabled={busy}>
                <legend>Mục tiêu và lịch học</legend>
                {subjectFields}
                {scheduleFields}
              </fieldset>
              <fieldset disabled={busy}>
                <legend>Tài liệu nguồn</legend>
                {sourcePicker}
                <div className={styles.actions}>
                  <button type="button" onClick={() => onAsk(content.documents, content.topic, content.subject)}>
                    {content.documents.length ? "Hỏi trợ giảng theo tài liệu đã chọn" : `Hỏi trợ giảng theo kho chung môn ${subjects[content.subject]}`}
                  </button>
                </div>
              </fieldset>
              <fieldset disabled={busy}>
                <legend>Đánh giá và điều chỉnh</legend>
                <label>Mức đạt mục tiêu và nội dung cần ôn
                  <textarea maxLength={400} value={content.assessment}
                    placeholder="Ghi lại phần đã nắm vững và phần cần tập trung ôn trong lần tới..."
                    onChange={event => edit("assessment", event.target.value)} />
                </label>
              </fieldset>
              <div className={styles.actions}>
                <button className={styles.primary} disabled={busy || payloadBytes > MAX_JSON_BYTES} type="submit">
                  {busy ? "Đang lưu…" : "Lưu kế hoạch"}
                </button>
                {draft.revision !== null && <button type="button" className={styles.danger} disabled={busy} onClick={remove}>Xóa kế hoạch</button>}
              </div>
            </form>
          </div>

          <div id="self-panel-cards" role="tabpanel" aria-labelledby="self-tab-cards" hidden={activeTab !== "cards"}
            className={styles.tabPanel}>
            {unsavedDocNotice}
            <PlanCards key={draft.id} planId={draft.id} saved={draft.revision !== null} reload={cardReload}
              subject={content.subject} documentIds={readyPlanDocuments} defaultScope={content.topic}
              onReview={cards => setReviewing({ cards, title: content.topic || "Kế hoạch" })}
              onChanged={() => { setSummaryReload(value => value + 1); onCardsChanged?.(); }} />
          </div>

          <div id="self-panel-practice" role="tabpanel" aria-labelledby="self-tab-practice" hidden={activeTab !== "practice"}
            className={styles.tabPanel}>
            {unsavedDocNotice}
            <PlanPractice key={draft.id} planId={draft.id} saved={draft.revision !== null}
              subject={content.subject} documentIds={readyPlanDocuments} defaultScope={content.topic}
              onCardsAdded={() => { setCardReload(value => value + 1); setSummaryReload(value => value + 1); onCardsChanged?.(); }} />
          </div>

          <div id="self-panel-notes" role="tabpanel" aria-labelledby="self-tab-notes" hidden={activeTab !== "notes"}
            className={styles.tabPanel}>
            <form className={styles.tabForm} onSubmit={save}>
              <fieldset disabled={busy}>
                <legend>Ghi chú theo nguồn ({content.notes.length}/12)</legend>
                <label>Nội dung ghi chú (hỗ trợ Markdown và công thức $...$)
                  <textarea maxLength={600} value={note} placeholder="Ghi lại định lý, công thức quan trọng hoặc lưu ý khi làm bài..."
                    onChange={event => setNote(event.target.value)} />
                </label>
                <div className={styles.noteSourceGrid}>
                  <label>Gắn nhanh tài liệu (tùy chọn)
                    <select value={noteDocId} onChange={event => { setNoteDocId(event.target.value); if (event.target.value) setSource(""); }}>
                      <option value="">Không gắn tài liệu</option>
                      {noteSourceOptions.map(item => <option key={item.id} value={item.id}>
                        {content.documents.includes(item.id) ? "[Trong kế hoạch] " : ""}{item.name}
                      </option>)}
                    </select>
                  </label>
                  <label>Hoặc dán liên kết đoạn trích dẫn (tùy chọn)
                    <input value={source} placeholder="/study/documents/...?chunk=..."
                      onChange={event => { setSource(event.target.value); if (event.target.value.trim()) setNoteDocId(""); }} />
                  </label>
                </div>
                <div className={styles.actions}>
                  <button type="button" disabled={!note.trim() || content.notes.length >= 12} onClick={addNote}>Thêm ghi chú</button>
                  <span className={styles.meta}>{note.length}/600 ký tự</span>
                </div>
                {content.notes.length > 0 ? <ul className={styles.noteList}>
                  {content.notes.map((item, index) => {
                    const linkedDoc = item.source ? docById.get(item.source) : null;
                    return <li key={index} className={styles.noteItem}>
                      <div className={styles.noteBody}><Markdown content={item.text} chatMath /></div>
                      <div className={styles.noteFooter}>
                        {item.source && <a href={"/study/documents/" + item.source + (item.chunk ? "?chunk=" + item.chunk : "")}
                          target="_blank" rel="noreferrer">
                          {linkedDoc ? `Mở nguồn: ${linkedDoc.name}` : "Mở nguồn"}
                        </a>}
                        <button type="button" onClick={() => edit("notes", content.notes.filter((_, i) => i !== index))}>Bỏ ghi chú</button>
                      </div>
                    </li>;
                  })}
                </ul> : <p className={styles.meta}>Chưa có ghi chú nào cho kế hoạch này.</p>}
              </fieldset>

              <fieldset disabled={busy}>
                <legend>Tóm tắt kiến thức</legend>
                <div className={styles.summaryHeader}>
                  <span className={styles.meta}>{content.summary.length}/800 ký tự · Hỗ trợ Markdown và công thức $...$</span>
                  <button type="button" onClick={() => setSummaryPreview(value => !value)}>
                    {summaryPreview ? "Chỉnh sửa" : "Xem trước công thức"}
                  </button>
                </div>
                {summaryPreview ? <div className={styles.summaryPreview}>
                  {content.summary.trim()
                    ? <Markdown content={content.summary} chatMath />
                    : <p className={styles.meta}>Chưa có nội dung tóm tắt để xem trước.</p>}
                </div> : <label>Tóm tắt trọng tâm
                  <textarea maxLength={800} rows={5} value={content.summary}
                    placeholder="Hệ thống lại các khái niệm, công thức cốt lõi và lỗi thường gặp..."
                    onChange={event => edit("summary", event.target.value)} />
                </label>}
              </fieldset>

              <div className={styles.actions}>
                <button className={styles.primary} disabled={busy || payloadBytes > MAX_JSON_BYTES} type="submit">
                  {busy ? "Đang lưu…" : "Lưu kế hoạch"}
                </button>
              </div>
            </form>
          </div>
        </div>}

        {draft && content && lesson && step === null && mode === "guided" && <form onSubmit={save}>
          <fieldset disabled={busy}>
            <legend>Mục tiêu và lịch học</legend>
            {subjectFields}
            {scheduleFields}
          </fieldset>
          <fieldset disabled={busy}>
            <legend>Tài liệu nguồn</legend>
            {sourcePicker}
            <button type="button" onClick={() => onAsk(content.documents, lesson.title, content.subject)}>
              Hỏi trợ giảng theo nội dung này
            </button>
          </fieldset>
          <fieldset disabled={busy}>
            <legend>Bài học theo thứ tự</legend>
            <p>Đã đạt {progress}/3 bài. Trả lời đúng để mở bài tiếp theo.</p>
            <nav aria-label="Bài học">{course?.map((item, index) => <button type="button" key={item.title}
              aria-pressed={index === lessonIndex} disabled={index > progress}
              onClick={() => setLessonIndex(index)}>{item.title}</button>)}</nav>
            <p>{lesson.explanation}</p><p>{lesson.practice}</p><strong>{lesson.question}</strong>
            <div>{lesson.options.map((answer, index) => <button type="button" key={answer}
              onClick={() => edit("attempts", recordAttempt(content, lessonIndex, index))}>{answer}</button>)}</div>
            {attempt && <p role="status">{attempt.answer === lesson.correct ? "Trả lời đúng." : "Chưa đúng. Đọc lại phần giải thích và thử lại."}</p>}
            <details><summary>Lịch sử tự kiểm tra</summary><ol>{content.attempts.map((item, index) =>
              <li key={index}>{course?.[item.lesson].title} · {item.answer === course?.[item.lesson].correct ? "Đúng" : "Cần ôn"} · {new Date(item.date).toLocaleString("vi-VN")}</li>)}</ol></details>
          </fieldset>
          <fieldset disabled={busy}>
            <legend>Đánh giá và điều chỉnh</legend>
            <label>Mức đạt mục tiêu và nội dung cần ôn <textarea maxLength={400} value={content.assessment}
              onChange={event => edit("assessment", event.target.value)} /></label>
          </fieldset>
          {payloadBytes > MAX_JSON_BYTES && <p role="alert">Kế hoạch vượt giới hạn lưu. Hãy rút ngắn ghi chú, tóm tắt hoặc thẻ ghi nhớ.</p>}
          <div className={styles.actions}>
            <button className={styles.primary} disabled={busy || payloadBytes > MAX_JSON_BYTES} type="submit">{busy ? "Đang lưu…" : "Lưu kế hoạch"}</button>
            {draft.revision !== null && <button type="button" className={styles.danger} disabled={busy} onClick={remove}>Xóa kế hoạch</button>}
          </div>
        </form>}
      </div>
    </div>}
  </section>;
}
