import { describe, expect, it } from "vitest";
import { normalizeChatMath } from "./chat-math";

describe("normalizeChatMath", () => {
  it("preserves clean inline formulas and normalizes spaced single-dollar math", () => {
    expect(normalizeChatMath("Giới hạn $f(x)$ khi $x$ tiến tới $a$ và $ \\varepsilon > 0 $, $ \\delta > 0 $"))
      .toBe("Giới hạn $f(x)$ khi $x$ tiến tới $a$ và $\\varepsilon > 0$, $\\delta > 0$");
    expect(normalizeChatMath("Đạo hàm $f'(a) = \\lim_{x \\to a} \\frac{f(x) - f(a)}{x - a}$"))
      .toBe("Đạo hàm $f'(a) = \\lim_{x \\to a} \\frac{f(x) - f(a)}{x - a}$");
    expect(normalizeChatMath("Giá sách $ 50 và $ 100 đồng")).toBe("Giá sách $ 50 và $ 100 đồng");
  });

  it("normalizes standalone TeX expressions for calculus, linear algebra, and physics", () => {
    expect(normalizeChatMath("\\forall \\varepsilon > 0, \\exists \\delta > 0")).toBe(
      "$$\n\\forall \\varepsilon > 0, \\exists \\delta > 0\n$$",
    );
    expect(normalizeChatMath("\\det(A - \\lambda I) = 0")).toBe(
      "$$\n\\det(A - \\lambda I) = 0\n$$",
    );
  });

  it("normalizes multi-line parenthesized and bracketed math delimiters", () => {
    expect(normalizeChatMath("Ta có \\(\n  f'(a) =\n  \\lim_{h \\to 0} \\frac{f(a+h)-f(a)}{h}\n\\)"))
      .toBe("Ta có $f'(a) = \\lim_{h \\to 0} \\frac{f(a+h)-f(a)}{h}$");
    expect(normalizeChatMath("Công thức \\[\\int_a^b f(x)\\,dx\\]"))
      .toBe("Công thức \n\n$$\n\\int_a^b f(x)\\,dx\n$$\n\n");
  });

  it("keeps code spans, fenced code blocks, and HTML-like angle tags untouched", () => {
    const code = "Ví dụ `$x + 1$` và:\n```tex\n\\(\n  \\alpha + \\beta\n\\)\n```";
    expect(normalizeChatMath(code)).toBe(code);
    expect(normalizeChatMath("<div>\\alpha</div>")).toBe("<div>\\alpha</div>");
  });
});
