import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { sanitizeCardMath } from "@/core/self-study-ai";
import { CardReview } from "./card-review";
import { FlashcardBoard } from "./flashcard-board";

const noop = () => {};

describe("FlashcardBoard", () => {
  const sampleItems = [
    {
      id: "c1",
      front: sanitizeCardMath("Định nghĩa giới hạn hữu hạn $f(x)$ khi $x \\to a$?"),
      back: sanitizeCardMath("Với mọi `$\\varepsilon > 0$`, tồn tại $\\delta > 0$ sao cho $|f(x) - L| < \\varepsilon$."),
      badge: "Mới",
      badgeTone: "new" as const,
      meta: "Đến hạn ôn",
    },
    {
      id: "c2",
      front: "Đạo hàm của $\\sin x$?",
      back: "$\\cos x$",
      badge: "Đang học",
      badgeTone: "learning" as const,
    },
  ];

  it("renders front face active, KaTeX math without errors, and Previous/Next navigation", () => {
    const html = renderToStaticMarkup(
      <FlashcardBoard
        items={sampleItems}
        index={0}
        onIndexChange={noop}
        flipped={false}
        onFlip={noop}
      />,
    );
    expect(html).toContain("Thẻ 1/2");
    expect(html).toContain("Mặt trước · Câu hỏi");
    expect(html).toContain("Mặt sau · Đáp án");
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain("Câu trước");
    expect(html).toContain("Câu tiếp theo");
    expect(html).toContain('class="katex"');
    expect(html).not.toContain("katex-error");
  });

  it("reveals rating options when flipped to the back face", () => {
    const html = renderToStaticMarkup(
      <FlashcardBoard
        items={sampleItems}
        index={1}
        onIndexChange={noop}
        flipped
        onFlip={noop}
        gradeOptions={[
          { grade: "again", label: "Quên", hint: "ôn lại ngay", keyHint: "1" },
          { grade: "hard", label: "Khó", hint: "1 ngày", keyHint: "2" },
          { grade: "good", label: "Nhớ", hint: "3 ngày", keyHint: "3" },
        ]}
        onGrade={noop}
      />,
    );
    expect(html).toContain("Thẻ 2/2");
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("Quên");
    expect(html).toContain("Khó");
    expect(html).toContain("Nhớ");
  });

  it("renders live KaTeX preview during inline card editing", () => {
    const html = renderToStaticMarkup(
      <FlashcardBoard
        items={sampleItems}
        index={0}
        onIndexChange={noop}
        flipped={false}
        onFlip={noop}
        editing={{ front: "$\\lim_{x \\to a} f(x)$", back: "$\\varepsilon > 0$" }}
        onChangeEdit={noop}
        onSaveEdit={noop}
        onCancelEdit={noop}
      />,
    );
    expect(html).toContain("Xem trước mặt trước");
    expect(html).toContain("Xem trước mặt sau");
    expect(html).toContain('class="katex"');
    expect(html).not.toContain("katex-error");
  });

  it("renders CardReview modal using the unified FlashcardBoard", () => {
    const html = renderToStaticMarkup(
      <CardReview
        title="Giải tích"
        onClose={noop}
        cards={[
          {
            id: "c1",
            plan_id: "p1",
            front: "Đạo hàm của $x^n$?",
            back: "$n x^{n-1}$",
            box: 1,
            due_on: "2026-12-12",
            reviews: 2,
            lapses: 0,
            last_reviewed_at: null,
            created_at: "2026-12-10T00:00:00Z",
          },
          {
            id: "c2",
            plan_id: "p1",
            front: "Tích phân của $\\cos x$?",
            back: "$\\sin x + C$",
            box: 0,
            due_on: "2026-12-12",
            reviews: 0,
            lapses: 0,
            last_reviewed_at: null,
            created_at: "2026-12-10T00:00:00Z",
          },
        ]}
      />,
    );
    expect(html).toContain("Ôn thẻ · Giải tích");
    expect(html).toContain("Thẻ 1/2");
    expect(html).toContain("Câu trước");
    expect(html).toContain("Câu tiếp theo");
    expect(html).toContain('class="katex"');
    expect(html).not.toContain("katex-error");
  });
});
