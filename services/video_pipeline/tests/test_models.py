"""Tests for Pydantic models, JSON extraction, and RITL narration preservation."""

import pytest

from video_pipeline.llm import LLMError, extract_json_payload, merge_repaired_code
from video_pipeline.models import SegmentSpec, VideoScript


def test_video_script_rejects_duplicate_and_invalid_ids() -> None:
    with pytest.raises(ValueError, match="Duplicate segment id"):
        VideoScript(
            title="Test",
            segments=[
                SegmentSpec(id="seg_1", narration="Mot", code="self.wait(1)"),
                SegmentSpec(id="seg_1", narration="Hai", code="self.wait(1)"),
            ],
        )

    with pytest.raises(ValueError, match="Invalid segment id"):
        SegmentSpec(id="1bad-id", narration="Mot", code="self.wait(1)")


def test_extract_json_payload_strips_think_and_fences() -> None:
    raw = (
        "<think>Let me design a scene with {braces} inside thinking.</think>\n"
        "```json\n"
        '{"title": "Dao ham", "symbol_ledger": {"f(x)": "x^2"}, '
        '"segments": [{"id": "seg_1", "narration": "Xin chao", "code": "self.wait(1)"}]}\n'
        "```\n"
        "Extra trailing note."
    )
    extracted = extract_json_payload(raw)
    assert extracted.startswith("{")
    assert extracted.endswith("}")
    assert '"title": "Dao ham"' in extracted


def test_extract_json_payload_fails_without_json() -> None:
    with pytest.raises(LLMError):
        extract_json_payload("No JSON object here.")


def test_merge_repaired_code_preserves_narration_when_ids_match() -> None:
    original = VideoScript(
        title="Original",
        symbol_ledger={"x": "bien so"},
        segments=[
            SegmentSpec(id="seg_1", narration="Loi thoai goc", subtitle="Sub goc", code="broken("),
            SegmentSpec(id="seg_2", narration="Phan hai", code="self.wait(1)"),
        ],
    )
    repaired = VideoScript(
        title="Changed Title",
        symbol_ledger={"x": "bien thuc"},
        segments=[
            SegmentSpec(id="seg_1", narration="Loi thoai moi bi sua", subtitle="Sub moi", code="self.wait(1)"),
            SegmentSpec(id="seg_2", narration="Phan hai moi", code="self.wait(0.5)"),
        ],
    )

    merged, needs_refresh = merge_repaired_code(original, repaired)
    assert needs_refresh is False
    assert merged.segments[0].narration == "Loi thoai goc"
    assert merged.segments[0].subtitle == "Sub goc"
    assert merged.segments[0].code == "self.wait(1)"
    assert merged.segments[1].code == "self.wait(0.5)"


def test_merge_repaired_code_flags_refresh_when_ids_change() -> None:
    original = VideoScript(
        title="Original",
        segments=[SegmentSpec(id="seg_1", narration="Mot", code="self.wait(1)")],
    )
    repaired = VideoScript(
        title="Repaired",
        segments=[
            SegmentSpec(id="seg_1", narration="Mot", code="self.wait(1)"),
            SegmentSpec(id="seg_2", narration="Hai", code="self.wait(1)"),
        ],
    )

    merged, needs_refresh = merge_repaired_code(original, repaired)
    assert needs_refresh is True
    assert len(merged.segments) == 2


def test_display_subtitle_uses_verbatim_narration() -> None:
    seg = SegmentSpec(
        id="seg_1",
        narration="  Encoder ở bên trái và Decoder ở bên phải.  ",
        subtitle="Tóm tắt không liên quan",
        code="self.wait(1)",
    )
    assert seg.display_subtitle() == "Encoder ở bên trái và Decoder ở bên phải."
