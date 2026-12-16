"""Built-in offline Vietnamese STEM demo script for end-to-end verification."""

from .models import SegmentSpec, VideoScript


def build_demo_script() -> VideoScript:
    """Return a 3-segment calculus lesson script without calling an LLM."""
    return VideoScript(
        title="Ý nghĩa hình học của đạo hàm",
        symbol_ledger={
            "f(x)": "x^2",
            "x_0": "1",
            "f'(1)": "2",
        },
        segments=[
            SegmentSpec(
                id="seg_1",
                narration=(
                    "Hôm nay chúng ta tìm hiểu ý nghĩa hình học của đạo hàm qua hàm số ép ích bằng ích bình phương."
                ),
                subtitle="Ý nghĩa hình học của đạo hàm: f(x) = x^2",
                code="""
title = Text("Ý nghĩa hình học của đạo hàm", font=DEFAULT_FONT, font_size=32, color=COLOR_TITLE)
title.to_edge(UP, buff=0.35)

axes = Axes(
    x_range=[-1, 3, 1],
    y_range=[-0.5, 5, 1],
    x_length=6.4,
    y_length=4.3,
    axis_config={"include_numbers": True, "font_size": 22, "color": COLOR_AUX},
)
axes.shift(DOWN * 0.4 + LEFT * 1.4)

curve = axes.plot(lambda x: x**2, x_range=[-0.6, 2.2], color=COLOR_PRIMARY, stroke_width=4)
curve_label = MathTex(r"f(x) = x^2", font_size=38, color=COLOR_PRIMARY)
curve_label.next_to(axes, RIGHT, buff=0.6).shift(UP * 1.1)

self.play(FadeIn(title, shift=DOWN * 0.15), run_time=1.0)
self.play(Create(axes), run_time=1.2)
self.play(Create(curve), Write(curve_label), run_time=1.4)

self.state["title"] = title
self.state["axes"] = axes
self.state["curve"] = curve
self.state["curve_label"] = curve_label
""",
            ),
            SegmentSpec(
                id="seg_2",
                narration=(
                    "Xét điểm M có hoành độ ích không bằng một và tung độ bằng một trên đồ thị."
                ),
                subtitle="Xét điểm M(1, 1) trên parabol f(x) = x^2",
                code="""
axes = self.state["axes"]
point_m = Dot(axes.c2p(1, 1), color=COLOR_ACCENT, radius=0.09)
point_label = MathTex(r"M(1, 1)", font_size=32, color=COLOR_ACCENT)
point_label.next_to(point_m, UL, buff=0.18)

v_line = axes.get_vertical_line(axes.c2p(1, 1), color=COLOR_AUX, line_func=DashedLine)
h_line = axes.get_horizontal_line(axes.c2p(1, 1), color=COLOR_AUX, line_func=DashedLine)

self.play(FadeIn(point_m, scale=1.4), Write(point_label), run_time=1.0)
self.play(Create(v_line), Create(h_line), run_time=0.9)

self.state["point_m"] = point_m
self.state["point_label"] = point_label
self.state["guides"] = VGroup(v_line, h_line)
""",
            ),
            SegmentSpec(
                id="seg_3",
                narration=(
                    "Đạo hàm tại ích bằng một là ép phẩy tại một bằng hai, chính là hệ số góc của tiếp tuyến màu xanh tại điểm M."
                ),
                subtitle="f'(1) = 2 là hệ số góc của tiếp tuyến tại M(1, 1)",
                code="""
axes = self.state["axes"]
curve_label = self.state["curve_label"]

tangent = axes.plot(lambda x: 2 * x - 1, x_range=[0.0, 2.3], color=COLOR_RESULT, stroke_width=4)
deriv_formula = MathTex(r"f'(1) = 2", font_size=38, color=COLOR_RESULT)
deriv_formula.next_to(curve_label, DOWN, buff=0.5, aligned_edge=LEFT)

note = Text("Hệ số góc tiếp tuyến = 2", font=DEFAULT_FONT, font_size=24, color=COLOR_BODY)
note.next_to(deriv_formula, DOWN, buff=0.35, aligned_edge=LEFT)

self.play(Create(tangent), run_time=1.3)
self.play(Write(deriv_formula), FadeIn(note, shift=UP * 0.15), run_time=1.2)
""",
            ),
        ],
    )
