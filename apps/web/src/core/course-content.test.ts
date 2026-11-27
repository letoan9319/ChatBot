import { describe, expect, it } from "vitest";
import { loadLessons, validateLesson } from "../../../../scripts/publish-course-content.mjs";
import { findLesson, lessonSaveSchema, parseDraft } from "./course";

type Loaded = { id: string; body: string; quiz: { question: string; options: string[]; correct: number; explanation?: string }[] };

describe("curated course content", async () => {
  const lessons: Loaded[] = await loadLessons();

  it("covers lessons that exist in the outline", () => {
    expect(lessons.length).toBeGreaterThan(0);
    for (const lesson of lessons) expect(findLesson(lesson.id), lesson.id).toBeDefined();
  });

  it("parses every file the same way the admin editor does and passes save validation", async () => {
    const { readFile } = await import("node:fs/promises");
    for (const lesson of lessons) {
      const text = await readFile(new URL(`../../../../content/course/${lesson.id}.md`, import.meta.url), "utf8");
      const app = parseDraft(text);
      expect(app.body).toBe(lesson.body);
      expect(app.quiz, lesson.id).toEqual(lesson.quiz);
      expect(lesson.quiz.length, lesson.id).toBe(4);
      expect(validateLesson(lesson.id, lesson), lesson.id).toEqual([]);
      expect(lessonSaveSchema.safeParse({ lessonId: lesson.id, body: lesson.body, quiz: lesson.quiz, sources: [], publish: true }).success).toBe(true);
    }
  });

  it("spreads correct answers across options instead of a single letter", () => {
    const letters = new Set(lessons.flatMap(lesson => lesson.quiz.map(item => item.correct)));
    expect(letters.size).toBeGreaterThanOrEqual(4);
  });
});
