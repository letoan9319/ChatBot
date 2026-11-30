import { z } from "zod";
import { uuid } from "./validation";

export type StudyCard = {
  id: string;
  plan_id: string;
  front: string;
  back: string;
  box: number;
  due_on: string;
  reviews: number;
  lapses: number;
  last_reviewed_at: string | null;
  created_at: string;
};
export type CardSummary = { today: string; plans: { plan_id: string; total: number; due: number; learned: number }[] };
export type Grade = "again" | "hard" | "good";

export const CARD_COLUMNS = "id,plan_id,front,back,box,due_on,reviews,lapses,last_reviewed_at,created_at";
export const MAX_CARDS_PER_PLAN = 500;

const cardText = { front: z.string().trim().min(1).max(500), back: z.string().trim().min(1).max(1000) };
export const addCardsSchema = z.object({
  plan: uuid,
  cards: z.array(z.object({ id: uuid, ...cardText }).strict()).min(1).max(50),
}).strict();
export const editCardSchema = z.object(cardText).strict();
export const reviewSchema = z.object({ grade: z.enum(["again", "hard", "good"]) }).strict();

/** Mirrors app_review_card so buttons can show the next interval before the learner answers. */
const intervals = [1, 3, 7, 16, 35];
export function nextReview(box: number, grade: Grade): { box: number; days: number } {
  if (grade === "again") return { box: 1, days: 0 };
  if (grade === "hard") {
    const next = Math.max(box, 1);
    return { box: next, days: Math.max(1, Math.floor(intervals[next - 1] / 2)) };
  }
  const next = Math.min(box + 1, 5);
  return { box: next, days: intervals[next - 1] };
}

export function intervalLabel(days: number) {
  if (days === 0) return "ôn lại ngay";
  if (days === 1) return "1 ngày";
  if (days < 30) return `${days} ngày`;
  return `${Math.round(days / 30)} tháng`;
}

export const gradeLabels: Record<Grade, string> = { again: "Quên", hard: "Khó", good: "Nhớ" };

/** Calendar day in Vietnam, matching app_private.study_today() in the database. */
export function studyToday(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(now);
}

export const cardStage = (box: number) => (box === 0 ? "Mới" : box >= 3 ? "Đã thuộc" : "Đang học");
