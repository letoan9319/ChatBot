"""Pydantic schemas for scripts, audio timings, rendered timelines, and results."""

from pathlib import Path
import re

from pydantic import BaseModel, Field, field_validator, model_validator

SEGMENT_ID_RE = re.compile(r"^[a-zA-Z][a-zA-Z0-9_]{0,31}$")


class SegmentSpec(BaseModel):
    """One narrated visual segment of a generated Manim lesson."""

    id: str = Field(description="Unique identifier, e.g. seg_1")
    narration: str = Field(description="Natural spoken narration text sent to TTS")
    subtitle: str | None = Field(default=None, description="Optional display subtitle text; defaults to narration")
    code: str = Field(description="Python statements executed inside a Scene method using self")

    @field_validator("id")
    @classmethod
    def validate_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not SEGMENT_ID_RE.match(cleaned):
            raise ValueError(
                f"Invalid segment id {value!r}; must match ^[a-zA-Z][a-zA-Z0-9_]{{0,31}}$."
            )
        return cleaned

    @field_validator("narration", "code")
    @classmethod
    def validate_non_empty(cls, value: str) -> str:
        cleaned = value.strip("\r\n")
        if not cleaned.strip():
            raise ValueError("Field must not be empty.")
        return cleaned

    def display_subtitle(self) -> str:
        """Always align displayed subtitles verbatim with spoken narration."""
        return self.narration.strip()


class VideoScript(BaseModel):
    """Structured lesson plan produced by the LLM before TTS and rendering."""

    title: str
    symbol_ledger: dict[str, str] = Field(default_factory=dict)
    segments: list[SegmentSpec] = Field(min_length=1)

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("title must not be empty.")
        return cleaned

    @model_validator(mode="after")
    def validate_unique_ids(self) -> "VideoScript":
        seen: set[str] = set()
        for seg in self.segments:
            if seg.id in seen:
                raise ValueError(f"Duplicate segment id {seg.id!r}.")
            seen.add(seg.id)
        return self


class SentenceTiming(BaseModel):
    """Exact offset timing of one spoken sentence within a segment's audio."""

    text: str
    start_offset: float = Field(ge=0.0)
    end_offset: float = Field(ge=0.0)


class SegmentAudioTiming(BaseModel):
    """Measured TTS audio duration and target segment slot duration."""

    id: str
    narration: str
    subtitle: str
    audio_path: str
    audio_duration: float = Field(ge=0.0)
    target_duration: float = Field(gt=0.0)
    sentence_timings: list[SentenceTiming] = Field(default_factory=list)


class RenderedSegmentTiming(BaseModel):
    """Actual Manim scene timeline recorded during render."""

    id: str
    start_time: float = Field(ge=0.0)
    end_time: float = Field(ge=0.0)
    animation_duration: float = Field(ge=0.0)
    wait_added: float = Field(ge=0.0)
    target_duration: float = Field(ge=0.0)


class PipelineResult(BaseModel):
    """Artifact paths and timing summary for a completed pipeline run."""

    run_dir: Path
    script_path: Path
    scene_path: Path
    timings_path: Path
    actual_timeline_path: Path
    raw_video_path: Path
    master_audio_path: Path
    subtitle_path: Path
    final_video_path: Path
    attempts: int = Field(ge=1)
    audio_timings: list[SegmentAudioTiming]
    actual_timeline: list[RenderedSegmentTiming]
