"""Tests for AST safety validation and Manim scene code generation."""

import ast

import pytest

from video_pipeline.models import SegmentSpec, VideoScript
from video_pipeline.scene_builder import (
    ValidationError,
    build_scene_source,
    sanitize_manim_text,
    validate_segment_code,
)


@pytest.mark.parametrize(
    "bad_code",
    [
        "import os\nself.wait(1)",
        "from subprocess import run\nself.wait(1)",
        "class Hack(Scene):\n    pass",
        "def construct(self):\n    pass",
        "eval('1+1')",
        "open('secret.txt', 'r')",
        "().__class__.__subclasses__()",
        "self.play(",
        "note.to_edge(DOWN, buff=0.35)",
        "note.to_edge(edge=DOWN)",
    ],
)
def test_validate_segment_code_blocks_unsafe_or_invalid(bad_code: str) -> None:
    issues = validate_segment_code("seg_1", bad_code)
    assert issues, f"Expected violation for: {bad_code}"


def test_build_scene_source_generates_valid_python() -> None:
    script = VideoScript(
        title='Lesson """with quotes""" and\nnewline',
        segments=[
            SegmentSpec(
                id="seg_1",
                narration="Ve do thi",
                code="""
                axes = Axes().to_edge(LEFT, buff=0.5)
                title = Text("Tieu de").to_edge(UP, buff=0.35)
                curve = axes.plot(lambda x: x**2, color=BLUE)
                self.play(Create(axes), Create(curve), run_time=2)
                self.state["axes"] = axes
                """,
            ),
            SegmentSpec(
                id="seg_2",
                narration="Them diem",
                code="""
                dot = Dot(self.state["axes"].c2p(1, 1), color=RED)
                self.play(FadeIn(dot), run_time=1)
                """,
            ),
        ],
    )

    source = build_scene_source(script)
    ast.parse(source)
    assert "class GeneratedLessonScene(Scene):" in source
    assert 'self._run_segment("seg_1", self._segment_seg_1)' in source
    assert 'self._run_segment("seg_2", self._segment_seg_2)' in source
    assert "def _segment_seg_1(self):" in source
    assert "BG_COLOR =" in source
    assert "COLOR_BODY =" in source
    assert "def Text(text, *args, **kwargs):" in source
    assert "def fit_in_box(mobject, box, pad=0.35):" in source


def test_sanitize_manim_text_prevents_tofu_boxes() -> None:
    assert sanitize_manim_text("Đạo hàm tại x₀ và x²") == "Đạo hàm tại x0 và x^2"
    assert sanitize_manim_text("Cho Δx → 0 thì f(x) − 1 ≤ 2") == "Cho Delta x -> 0 thì f(x) - 1 <= 2"


def test_build_scene_source_raises_on_unsafe_segment() -> None:
    script = VideoScript(
        title="Unsafe",
        segments=[SegmentSpec(id="seg_1", narration="Bad", code="import sys\nself.wait(1)")],
    )
    with pytest.raises(ValidationError):
        build_scene_source(script)
