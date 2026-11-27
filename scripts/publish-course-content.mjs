#!/usr/bin/env node
// Publish curated lesson files from content/course/<lessonId>.md to the course_lessons table.
//
// Usage:
//   node scripts/publish-course-content.mjs --dry-run            # parse and validate only
//   node scripts/publish-course-content.mjs [--draft] [ids...]    # upsert (published unless --draft)
//
// Requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment for upserts.
// The key bypasses RLS: run this only from a trusted machine and never commit it.
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const contentDir = fileURLToPath(new URL("../content/course/", import.meta.url));
const lessonPattern = /^(calculus|linear-algebra|physics)\.c[1-9]\d?\.l[1-9]\d?$/;

/** Same format the admin AI draft uses: lecture, then "## Câu hỏi kiểm tra" with lettered options. */
export function parseLessonFile(text) {
  const marker = text.search(/^#{1,4}\s*Câu hỏi kiểm tra\s*$/im);
  if (marker === -1) return { body: text.trim(), quiz: [] };
  const body = text.slice(0, marker).trim();
  const quiz = [];
  const blocks = text.slice(marker).split(/^\s*\**\s*Câu\s+\d+\s*[:.)]\s*\**\s*/im).slice(1);
  for (const block of blocks) {
    const lines = block.split("\n").map(line => line.trim()).filter(Boolean);
    const options = [];
    const question = [];
    let correct = -1;
    let explanation = "";
    for (const line of lines) {
      const option = line.match(/^\**([A-E])[.)]\**\s+(.+)$/);
      const key = line.match(/^\**Đáp án\**\s*:\s*\**\s*([A-E])\b/i);
      const why = line.match(/^\**Giải thích\**\s*:\s*(.+)$/i);
      if (key) correct = key[1].toUpperCase().charCodeAt(0) - 65;
      else if (why) explanation = why[1].trim();
      else if (option && options.length === option[1].charCodeAt(0) - 65) options.push(option[2].trim());
      else if (!options.length) question.push(line);
    }
    quiz.push({ question: question.join(" ").trim(), options, correct, explanation: explanation || undefined });
  }
  return { body, quiz };
}

export function validateLesson(id, { body, quiz }) {
  const problems = [];
  if (!lessonPattern.test(id)) problems.push("mã bài không hợp lệ");
  if (!body || body.length > 40000) problems.push("bài giảng trống hoặc quá 40.000 ký tự");
  if (quiz.length < 1 || quiz.length > 10) problems.push("cần 1 đến 10 câu hỏi");
  quiz.forEach((item, index) => {
    if (!item.question || item.question.length > 600) problems.push(`câu ${index + 1}: thiếu nội dung`);
    if (item.options.length < 2 || item.options.length > 5) problems.push(`câu ${index + 1}: cần 2 đến 5 phương án`);
    if (item.correct < 0 || item.correct >= item.options.length) problems.push(`câu ${index + 1}: đáp án không hợp lệ`);
    if (item.options.some(option => !option || option.length > 300)) problems.push(`câu ${index + 1}: phương án trống hoặc quá dài`);
    if ((item.explanation ?? "").length > 1000) problems.push(`câu ${index + 1}: giải thích quá dài`);
  });
  return problems;
}

export async function loadLessons(ids = []) {
  const files = (await readdir(contentDir)).filter(name => name.endsWith(".md")).sort();
  const wanted = ids.length ? new Set(ids) : null;
  const lessons = [];
  for (const file of files) {
    const id = file.slice(0, -3);
    if (wanted && !wanted.has(id)) continue;
    lessons.push({ id, ...parseLessonFile(await readFile(path.join(contentDir, file), "utf8")) });
  }
  return lessons;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const draft = args.includes("--draft");
  const ids = args.filter(arg => !arg.startsWith("--"));
  const lessons = await loadLessons(ids);
  if (!lessons.length) throw new Error("Không tìm thấy bài nào trong content/course.");
  let invalid = false;
  for (const lesson of lessons) {
    const problems = validateLesson(lesson.id, lesson);
    if (problems.length) invalid = true;
    console.log(`${lesson.id}: ${lesson.body.length} ký tự, ${lesson.quiz.length} câu hỏi${problems.length ? ` - LỖI: ${problems.join("; ")}` : ""}`);
  }
  if (invalid) throw new Error("Có bài không hợp lệ, chưa nạp gì.");
  if (dryRun) return;

  const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Thiếu SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY.");
  const now = new Date().toISOString();
  const rows = lessons.map(lesson => ({
    lesson_id: lesson.id,
    body: lesson.body,
    quiz: lesson.quiz.map(({ explanation, ...item }) => (explanation ? { ...item, explanation } : item)),
    sources: [],
    status: draft ? "draft" : "published",
    updated_by: null,
    updated_at: now,
    published_at: draft ? null : now,
  }));
  const response = await fetch(`${url}/rest/v1/course_lessons?on_conflict=lesson_id`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=representation",
    },
    body: JSON.stringify(rows),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`Nạp thất bại (${response.status}): ${result?.message ?? "không rõ lỗi"}`);
  console.log(`Đã ${draft ? "lưu nháp" : "công bố"} ${result.length} bài: ${result.map(row => row.lesson_id).join(", ")}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(error => { console.error(error.message); process.exit(1); });
}
