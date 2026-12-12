import { z } from "zod";
import { parseQuizBlocks, type QuizItem } from "./course";
import { subjects, type Subject, uuid } from "./validation";

/** Remove [S1]-style citation marks and the worker's trailing italic notes from generated text. */
export function cleanGenerated(text: string) {
  const lines = text.replace(/\s*\[S\d{1,2}\]/g, "").trimEnd().split("\n");
  while (lines.length && /^\s*\*[^*].*\*\s*$/.test(lines[lines.length - 1])) lines.pop();
  return lines.join("\n").trim();
}

const scopeText = (scope: string) => scope.trim().replace(/\s+/g, " ").slice(0, 200);
const sourceHint = (withDocuments: boolean) => withDocuments ? "dựa trên tài liệu đã chọn" : "dựa trên giáo trình của môn";

/**
 * Card request. Phrased as a concept request so the worker explains rather than withholds answers
 * (its exercise guidance hides final answers for phrases like "tính đạo hàm" or "giải bài").
 */
export function cardPrompt(scope: string, subject: Subject, count: number, withDocuments: boolean) {
  return [
    `Soạn ${count} thẻ ghi nhớ để ôn khái niệm, định nghĩa, công thức và nguyên lý về "${scopeText(scope)}", môn ${subjects[subject]}, ${sourceHint(withDocuments)}.`,
    "Mỗi thẻ kiểm tra đúng một ý độc lập: mặt trước là 1 câu hỏi ngắn gọn rõ ngữ cảnh, mặt sau là đáp án chính xác trong 1–3 câu hoặc công thức hoàn chỉnh.",
    "Quy tắc công thức KaTeX: bọc công thức ngắn bằng $...$, công thức dài đặt dòng riêng trong $$...$$, cân bằng mọi dấu $, không bọc công thức trong dấu `, không viết \\$ hay xuống dòng bên trong $...$, không đặt chữ tiếng Việt trong $...$.",
    "Chỉ viết các thẻ theo đúng mẫu, không thêm lời dẫn:",
    "Thẻ 1:\nHỏi: <câu hỏi>\nĐáp: <đáp án>",
  ].join("\n");
}

const CARD_TEX_COMMAND = /\\(?:frac|dfrac|tfrac|sqrt|lim|sum|prod|int|sin|cos|tan|cot|log|ln|exp|infty|pi|theta|alpha|beta|gamma|delta|varepsilon|epsilon|lambda|mu|sigma|omega|phi|varphi|psi|rho|tau|Delta|Sigma|Omega|Gamma|partial|nabla|forall|exists|leq|geq|neq|le|ge|ne|approx|equiv|in|notin|subset|cup|cap|to|rightarrow|leftrightarrow|Rightarrow|Leftrightarrow|implies|iff|cdot|times|vec|mathbb|mathrm|mathbf|det|rank|dim)\b/;
const INLINE_MATH_TRIM_HINT = /\\[a-zA-Z]+|[=<>^_+*/|{}()[\]]|^[a-zA-Z0-9'.,-]+$/;
const DISPLAY_BLOCK_RE = /\$\$[\s\S]*?\$\$/g;

function unwrapBacktickMath(text: string): string {
  return text.replace(/(?<!`)`([^`\r\n]+)`(?!`)/g, (match, inner: string) => {
    const trimmed = inner.trim();
    if (!trimmed) return match;
    if (/^\$\$[\s\S]+\$\$$/.test(trimmed) || /^(?<!\\)\$[^$\r\n]+\$$/.test(trimmed)) return trimmed;
    if (/^\\\([\s\S]+\\\)$/.test(trimmed)) return "$" + trimmed.slice(2, -2).trim() + "$";
    if (/^\\\[[\s\S]+\\\]$/.test(trimmed)) return "$$\n" + trimmed.slice(2, -2).trim() + "\n$$";
    if (CARD_TEX_COMMAND.test(trimmed)) return "$" + trimmed + "$";
    return match;
  });
}

function unescapeDollarPairs(text: string): string {
  return text
    .replace(/\\\$((?:[^\r\n$]|\\[^\r\n$])+?)\\\$/g, (match, inner: string) => {
      const trimmed = inner.trim();
      if (!trimmed || /^\d+(?:[.,]\d+)?$/.test(trimmed)) return match;
      return "$" + trimmed + "$";
    })
    .replace(/\\\$(?=[^\s$\r\n])/g, (match, offset: number, source: string) => {
      const rest = source.slice(offset + 2);
      return /^[^$\r\n]{1,120}(?<!\\)\$/.test(rest) && !/^\d+(?:[.,]\d+)?\b/.test(rest) ? "$" : match;
    });
}

function findSingleDollarPositions(line: string): number[] {
  const positions: number[] = [];
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === "\\") {
      i += 1;
      continue;
    }
    if (line[i] === "$") {
      if (line[i + 1] === "$") {
        i += 1;
        continue;
      }
      positions.push(i);
    }
  }
  return positions;
}

function balanceLineSingleDollars(line: string): string {
  const normalized = line.replace(/(?<![\\$])\$(?!\$)([^$\r\n]+?)(?<!\$)\$(?!\$)/g, (match, inner: string) => {
    const trimmed = inner.trim();
    if (!trimmed || trimmed === inner) return match;
    return INLINE_MATH_TRIM_HINT.test(trimmed) ? "$" + trimmed + "$" : match;
  });
  const positions = findSingleDollarPositions(normalized);
  if (positions.length % 2 === 0) return normalized;

  const lastPos = positions[positions.length - 1];
  const before = normalized.slice(0, lastPos);
  const after = normalized.slice(lastPos + 1);
  if (/^\s*$/.test(after)) return before.trimEnd();

  const tailMatch = after.match(/^([\s\S]*?)([.,;:!?]*\s*)$/);
  const body = (tailMatch?.[1] ?? after).trim();
  const suffix = tailMatch?.[2] ?? "";
  const nonTexProse = body
    .replace(/\\(?:text|mathrm|operatorname|mathbf)\{[^{}]*\}/g, "")
    .replace(/\\[a-zA-Z]+/g, "");
  const looksLikeFormula = (CARD_TEX_COMMAND.test(body) || /[=<>^_/+*(){}[\]|]/.test(body))
    && !/[\u00C0-\u1EF9]/.test(nonTexProse);
  if (body && looksLikeFormula) {
    return `${before}$${body}$${suffix}`;
  }
  return normalized;
}

/** Clean common 4B model LaTeX delimiter mistakes in generated flashcards before saving or rendering. */
export function sanitizeCardMath(text: string): string {
  const unescaped = unescapeDollarPairs(unwrapBacktickMath(text.replace(/\r\n?/g, "\n")));
  const blocks: string[] = [];
  const withPlaceholders = unescaped.replace(DISPLAY_BLOCK_RE, (block) => {
    const token = `\u0000BLOCK_${blocks.length}\u0000`;
    blocks.push(block);
    return token;
  });
  const balanced = withPlaceholders
    .split("\n")
    .map(balanceLineSingleDollars)
    .join("\n");
  return balanced.replace(/\u0000BLOCK_(\d+)\u0000/g, (_, idx) => blocks[Number(idx)] ?? "").trim();
}

export function quizPrompt(scope: string, subject: Subject, count: number, withDocuments: boolean) {
  return [
    `Soạn ${count} câu trắc nghiệm tự kiểm tra mức hiểu khái niệm, định nghĩa và công thức về "${scopeText(scope)}", môn ${subjects[subject]}, ${sourceHint(withDocuments)}.`,
    "Mỗi câu có 4 phương án, đúng một phương án đúng, các phương án sai phải hợp lý. Công thức viết bằng $...$.",
    "Chỉ viết các câu theo đúng mẫu, không thêm lời dẫn:",
    "Câu 1: <nội dung>\nA. <phương án>\nB. <phương án>\nC. <phương án>\nD. <phương án>\nĐáp án: <chữ cái>\nGiải thích: <một câu>",
  ].join("\n");
}

export type GeneratedCard = { front: string; back: string };

/** Read "Thẻ N:" blocks with "Hỏi:" and "Đáp:" parts; the answer may span several lines. */
export function parseCards(answer: string, limit = 30): GeneratedCard[] {
  const cards: GeneratedCard[] = [];
  const blocks = cleanGenerated(answer).split(/^\s*\**\s*Thẻ\s+\d+\s*[:.)]\s*\**\s*/im).slice(1);
  for (const block of blocks) {
    const front: string[] = [];
    const back: string[] = [];
    let part: "front" | "back" | null = null;
    for (const raw of block.split("\n")) {
      const line = raw.trim();
      const ask = line.match(/^(?:[-*•]\s*)?\**(?:Hỏi|Mặt trước)\**\s*:\s*\**\s*(.*)$/i);
      const reply = line.match(/^(?:[-*•]\s*)?\**(?:Đáp|Mặt sau)\**\s*:\s*\**\s*(.*)$/i);
      if (ask) { part = "front"; if (ask[1]) front.push(ask[1]); }
      else if (reply) { part = "back"; if (reply[1]) back.push(reply[1]); }
      else if (part === "front" && line) front.push(line);
      else if (part === "back") back.push(raw.trimEnd());
    }
    const card = {
      front: sanitizeCardMath(front.join(" ").trim()),
      back: sanitizeCardMath(back.join("\n").trim()),
    };
    if (card.front && card.back && card.front.length <= 500 && card.back.length <= 1000) cards.push(card);
    if (cards.length === limit) break;
  }
  return cards;
}

export function parseQuiz(answer: string, limit = 10): QuizItem[] {
  return parseQuizBlocks(cleanGenerated(answer), limit);
}

/** A practice question as stored after the learner answered it. */
export type PracticeItem = QuizItem & { answer: number | null };
export type PracticeAttempt = {
  id: string; plan_id: string; scope: string; total: number; correct: number; items: PracticeItem[]; created_at: string;
};

export const practiceSchema = z.object({
  id: uuid,
  plan: uuid,
  scope: z.string().trim().min(1).max(200),
  items: z.array(z.object({
    question: z.string().trim().min(1).max(600),
    options: z.array(z.string().trim().min(1).max(300)).min(2).max(5),
    correct: z.number().int().min(0).max(4),
    explanation: z.string().max(1000).optional(),
    answer: z.number().int().min(0).max(4).nullable(),
  }).strict().refine(item => item.correct < item.options.length && (item.answer === null || item.answer < item.options.length),
    "Đáp án không hợp lệ.")).min(1).max(20),
}).strict();

export const practiceScore = (items: PracticeItem[]) => ({
  correct: items.filter(item => item.answer === item.correct).length,
  total: items.length,
});

/** Turn missed questions into review cards: the question on the front, the right answer and reason on the back. */
export function cardsFromMistakes(items: PracticeItem[]): GeneratedCard[] {
  return items.filter(item => item.answer !== item.correct).map(item => {
    const answer = item.options[item.correct];
    const back = item.explanation ? `${answer}\n\n${item.explanation}` : answer;
    return { front: item.question.slice(0, 500), back: back.slice(0, 1000) };
  });
}
