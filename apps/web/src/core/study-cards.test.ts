import { describe, expect, it } from "vitest";
import { addCardsSchema, cardStage, intervalLabel, nextReview, studyToday } from "./study-cards";

describe("study card scheduling", () => {
  it("matches the Leitner rules in app_review_card", () => {
    expect(nextReview(0, "good")).toEqual({ box: 1, days: 1 });
    expect(nextReview(1, "good")).toEqual({ box: 2, days: 3 });
    expect(nextReview(4, "good")).toEqual({ box: 5, days: 35 });
    expect(nextReview(5, "good")).toEqual({ box: 5, days: 35 });
    expect(nextReview(2, "hard")).toEqual({ box: 2, days: 1 });
    expect(nextReview(4, "hard")).toEqual({ box: 4, days: 8 });
    expect(nextReview(0, "hard")).toEqual({ box: 1, days: 1 });
    expect(nextReview(5, "again")).toEqual({ box: 1, days: 0 });
  });

  it("labels intervals and stages for learners", () => {
    expect(intervalLabel(0)).toBe("ôn lại ngay");
    expect(intervalLabel(7)).toBe("7 ngày");
    expect(intervalLabel(35)).toBe("1 tháng");
    expect([cardStage(0), cardStage(2), cardStage(3)]).toEqual(["Mới", "Đang học", "Đã thuộc"]);
  });

  it("uses the Vietnam calendar day", () => {
    expect(studyToday(new Date("2026-11-30T18:30:00Z"))).toBe("2026-12-01");
    expect(studyToday(new Date("2026-11-30T16:00:00Z"))).toBe("2026-11-30");
  });

  it("rejects malformed or oversized batches", () => {
    const card = { id: "318b12a1-0c59-45a3-bd28-5304d98b92e9", front: "Câu hỏi", back: "Đáp án" };
    const plan = "418b12a1-0c59-45a3-bd28-5304d98b92e9";
    expect(addCardsSchema.safeParse({ plan, cards: [card] }).success).toBe(true);
    expect(addCardsSchema.safeParse({ plan, cards: [{ ...card, front: " " }] }).success).toBe(false);
    expect(addCardsSchema.safeParse({ plan, cards: Array.from({ length: 51 }, () => card) }).success).toBe(false);
    expect(addCardsSchema.safeParse({ plan, cards: [card], userId: plan }).success).toBe(false);
  });
});
