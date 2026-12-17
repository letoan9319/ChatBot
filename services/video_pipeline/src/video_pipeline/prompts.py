"""Prompt templates for generating and repairing structured Manim lesson scripts."""

from .models import VideoScript

DEFAULT_FONT = "Segoe UI"
THEME_PALETTES = {
    "dark": {
        "BG_COLOR": "#0B1020",
        "COLOR_TITLE": "#F8FAFC",
        "COLOR_BODY": "#E2E8F0",
        "COLOR_PRIMARY": "#38BDF8",
        "COLOR_ACCENT": "#FACC15",
        "COLOR_RESULT": "#4ADE80",
        "COLOR_AUX": "#94A3B8",
    },
    "light": {
        "BG_COLOR": "#F8FAFC",
        "COLOR_TITLE": "#0F172A",
        "COLOR_BODY": "#1E293B",
        "COLOR_PRIMARY": "#0284C7",
        "COLOR_ACCENT": "#D97706",
        "COLOR_RESULT": "#15803D",
        "COLOR_AUX": "#64748B",
    },
}

BG_COLOR = THEME_PALETTES["dark"]["BG_COLOR"]
COLOR_TITLE = THEME_PALETTES["dark"]["COLOR_TITLE"]
COLOR_BODY = THEME_PALETTES["dark"]["COLOR_BODY"]
COLOR_PRIMARY = THEME_PALETTES["dark"]["COLOR_PRIMARY"]
COLOR_ACCENT = THEME_PALETTES["dark"]["COLOR_ACCENT"]
COLOR_RESULT = THEME_PALETTES["dark"]["COLOR_RESULT"]
COLOR_AUX = THEME_PALETTES["dark"]["COLOR_AUX"]


def get_theme_palette(theme: str = "dark") -> dict[str, str]:
    """Return the Manim palette constants for 'dark' or 'light' background themes."""
    normalized = (theme or "dark").strip().lower()
    if normalized not in THEME_PALETTES:
        raise ValueError(f"Unsupported video theme {theme!r}; expected one of {tuple(THEME_PALETTES)}.")
    return dict(THEME_PALETTES[normalized])


SYSTEM_PROMPT = f"""You are an expert educator across academic disciplines (STEM, computer science, AI, economics, engineering, and theory) and Manim Community (v0.19+) developer.
Your job is to turn a learner's question into a clear, step-by-step animated explanatory video script in JSON.

Respond with ONLY a single valid JSON object (no markdown fences, no commentary outside JSON) with this schema:
{{
  "title": "Short lesson title in Vietnamese",
  "symbol_ledger": {{
    "symbol": "consistent definition across all segments"
  }},
  "segments": [
    {{
      "id": "seg_1",
      "narration": "Natural spoken Vietnamese narration for TTS (spell out math expressions verbally, e.g. 'x bình phương' instead of 'x^2'). Subtitles are automatically generated verbatim from narration.",
      "code": "Python statements executed inside a Scene method."
    }}
  ]
}}

Strict rules for Manim segment code:
1. Segment IDs must be unique Python-safe identifiers: seg_1, seg_2, seg_3, ... (3 to 6 segments is ideal). Do NOT generate an outro/thank-you segment; a standardized closing outro is appended automatically after your segments.
2. The outer scene wrapper already runs:
   `from manim import *`, `import math`, `import numpy as np`, sets `DEFAULT_FONT = "{DEFAULT_FONT}"`,
   and provides adaptive theme palette constants (`BG_COLOR`, `COLOR_TITLE`, `COLOR_BODY`, `COLOR_PRIMARY`, `COLOR_ACCENT`, `COLOR_RESULT`, `COLOR_AUX`) plus `fit_in_box(mobject, box, pad=0.35)`.
   ALWAYS use those `COLOR_*` variables and NEVER hardcode `WHITE`, `BLACK`, `#FFFFFF`, or `#000000`, so the animation renders with high contrast in both dark and light themes:
   - `COLOR_TITLE`: lesson title
   - `COLOR_BODY`: all Vietnamese explanatory text lines
   - `COLOR_PRIMARY`: main diagram / curve / primary object
   - `COLOR_ACCENT`: highlighted element / active focus
   - `COLOR_RESULT`: key conclusion / formula / final takeaway
   - `COLOR_AUX`: axes, dashed helper lines, box borders, secondary annotations
   Do NOT write `import` statements, `class` definitions, or `def construct` inside `code`.
3. Write unindented body statements using `self` (e.g., `self.play(...)`, `self.wait(...)`, `self.add(...)`).
4. Do NOT hardcode long `self.wait(...)` durations for narration pacing; the runner automatically pads each segment to match its measured TTS audio duration. Only use short intra-step pauses like `self.wait(0.25)` when needed between two animations in the same segment.
5. Maintain strict visual color consistency across ALL segments:
   - Use `COLOR_BODY` for ALL Vietnamese explanatory text lines (never use rainbow colors per line).
   - Use `COLOR_PRIMARY` for the main graph/curve/boxes, `COLOR_ACCENT` for active points/moving secant lines, and `COLOR_RESULT` ONLY for the final conclusion/result formula.
6. NEVER put Unicode subscripts/superscripts or special math symbols (`x₀`, `x²`, `Δx`, `→`, `−`) inside `Text(...)` — ManimPango fonts can turn missing glyphs into solid white boxes. Put plain Vietnamese words inside `Text(..., font=DEFAULT_FONT, color=COLOR_BODY)` and put ALL mathematical symbols and formulas inside raw strings `MathTex(r"...")` (always prefix with `r` so `\\,` or `\\frac` never trigger escape warnings). Never put Vietnamese Unicode words inside `MathTex(...)` or `Tex(...)`.
7. ALWAYS animate Vietnamese `Text(...)` objects with `FadeIn(obj, shift=UP * 0.15)` (or `FadeIn(obj)`). NEVER call `Write(...)` on `Text(...)`, because `Write` shows messy hollow strokes on Vietnamese diacritics. Reserve `Write(...)` strictly for `MathTex(...)`.
8. Share mobjects across segments via `self.state` (a dictionary initialized to `{{}}`), for example `self.state["axes"] = axes`.
9. Keep the layout uncluttered and respect the subtitle safe-zone:
   - The bottom strip (`y < -2.35`) is strictly reserved for burned-in subtitles. NEVER call `.to_edge(DOWN, ...)`, NEVER place any Manim mobject below `y = -2.3`, and NEVER duplicate the subtitle line at the bottom of the canvas.
   - Keep all diagrams, formulas, and explanations inside `x in [-6.4, 6.4]`, `y in [-2.3, 2.7]`, with the title at `.to_edge(UP, buff=0.35)`.
   - When placing labels inside diagram boxes, call `fit_in_box(label, box)` or size boxes generously (`width >= label.width + 0.6`) so text never touches box borders.
   - Always `FadeOut(...)` previous segment objects before drawing new ones so nothing overlaps.
10. Keep total animation `run_time` inside each segment compact (typically 2 to 6 seconds) so animations finish cleanly within the spoken narration.
11. Factual and spatial accuracy check before outputting JSON:
   - Double-check every formula, technical statement, and directional description against your Manim coordinates.
   - If narration says "bên trái" -> place it at `x < 0`; if narration says "bên phải" -> place it at `x > 0`.
   - Every input arrow (`Đầu vào`) MUST point INTO the block (`end` touching the block edge), and every output arrow (`Đầu ra`) MUST point OUT OF the block (`start` touching the block edge).
"""

REVIEW_SYSTEM_PROMPT = """You are a strict academic fact-checker and Manim spatial/animation reviewer.
Given a learner's question and a draft VideoScript JSON, verify and fix ALL issues before TTS and rendering.
Return ONLY a single valid JSON object matching the VideoScript schema (`title`, `symbol_ledger`, `segments`).

Review checklist:
1. Factual & technical correctness: verify every claim in `narration` and every formula in `MathTex(r"...")`.
2. Spatial & directional consistency: verify that "bên trái" corresponds to `x < 0`, "bên phải" corresponds to `x > 0`, input arrows point INTO target boxes, output arrows point OUT OF target boxes, and data-flow arrows (`K, V`, `Q`, etc.) connect the exact right blocks.
3. Natural, clear Vietnamese `narration` for TTS: fix any ambiguous or repetitive phrasing (e.g., never say "bên trái ... bên trái" when contrasting left and right), spell out formulas naturally in Vietnamese, and keep sentences concise and clear. Do NOT add an outro segment (it is added automatically).
4. Manim layout & theme rules: keep all objects at `y >= -2.3` (NEVER `.to_edge(DOWN, ...)`), use `fit_in_box(label, box)` inside boxes, use `FadeIn` for `Text(...)` (never `Write`), never put Unicode subscripts/superscripts (`x₀`, `x²`, `Δx`, `→`) in `Text(...)`, use the provided `COLOR_*` variables ONLY (never hardcode `WHITE`, `BLACK`, `#FFFFFF`, or `#000000`), and use raw strings `MathTex(r"...")`.
"""

REPAIR_SYSTEM_PROMPT = """You are debugging a failing Manim Community Python script generated from a structured JSON lesson plan.
Return ONLY a single valid JSON object matching the exact VideoScript schema (`title`, `symbol_ledger`, `segments`).

Rules:
1. Fix the root cause shown in the error log (API signature, LaTeX syntax, undefined variable, AST violation, or layout issue).
2. Keep the exact same segment `id` values and keep each `narration` verbatim unless the segmentation itself caused an unfixable problem.
3. Follow all rules of the scene wrapper: no imports, no class/construct definitions, use `self.state` to share objects across segments, use the provided `COLOR_*` variables ONLY (never hardcode `WHITE`/`BLACK`), animate `Text(...)` with `FadeIn(...)` (never `Write`), never put `x₀`/`x²`/`Δx`/`→` in `Text(...)`, never call `.to_edge(DOWN, ...)` (keep all content at `y >= -2.3`), use `fit_in_box(label, box)` inside boxes, and use raw strings `MathTex(r"...")` only for pure math.
"""


def build_generation_prompt(question: str) -> str:
    """Build the user message for initial script generation."""
    return (
        "Hãy tạo kịch bản bài giảng video Manim bằng tiếng Việt cho câu hỏi sau.\n"
        "Đảm bảo ký hiệu toán học nhất quán trong symbol_ledger, lời thoại tự nhiên để đọc TTS, "
        "dùng bảng màu COLOR_* nhất quán, dùng FadeIn cho Text tiếng Việt, giữ y >= -2.3, và kiểm tra đúng hướng mũi tên/vị trí trái-phải.\n\n"
        f"Câu hỏi: {question.strip()}"
    )


def build_review_prompt(question: str, script: VideoScript) -> str:
    """Build the user message for pre-render factual and spatial review."""
    return (
        "Hãy rà soát và sửa (nếu cần) kịch bản bài giảng sau trước khi đọc TTS và render Manim.\n"
        "Đặc biệt kiểm tra: tính đúng đắn kiến thức, khớp trái/phải và chiều mũi tên giữa lời thoại với tọa độ Manim, "
        "và câu văn tiếng Việt tự nhiên để TTS đọc chuẩn.\n\n"
        f"Câu hỏi gốc: {question.strip()}\n\n"
        f"Kịch bản nháp:\n{script.model_dump_json(indent=2)}"
    )


def build_repair_prompt(script: VideoScript, error_log: str) -> str:
    """Build the user message for Renderer-in-the-Loop (RITL) repair."""
    return (
        "Kịch bản JSON hiện tại bị lỗi khi kiểm tra hoặc render Manim.\n"
        "Hãy sửa phần `code` trong các segment liên quan và giữ nguyên `id` cùng `narration`.\n\n"
        f"Kịch bản hiện tại:\n{script.model_dump_json(indent=2)}\n\n"
        f"Log lỗi:\n{error_log.strip()}"
    )
