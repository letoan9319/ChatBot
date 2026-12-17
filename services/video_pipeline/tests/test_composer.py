"""Tests for SRT formatting, cue splitting, and FFmpeg filtergraph generation."""

from pathlib import Path
from types import SimpleNamespace

import pytest

from video_pipeline import composer
from video_pipeline.composer import (
    ComposerError,
    build_hardsub_video_codec_args,
    build_master_audio_filter,
    build_subtitle_filter,
    format_srt_timestamp,
    mux_video_audio_subtitles,
    split_subtitle_cues,
    write_srt,
)
from video_pipeline.models import RenderedSegmentTiming, SegmentAudioTiming, SentenceTiming


def test_format_srt_timestamp_handles_boundaries() -> None:
    assert format_srt_timestamp(0.0) == "00:00:00,000"
    assert format_srt_timestamp(1.234) == "00:00:01,234"
    assert format_srt_timestamp(3661.9999) == "01:01:02,000"


def test_split_subtitle_cues_preserves_words_and_order() -> None:
    text = (
        "Hôm nay chúng ta tìm hiểu ý nghĩa hình học của đạo hàm, "
        "chính là hệ số góc của tiếp tuyến tại điểm đang xét."
    )
    cues = split_subtitle_cues(text, start_time=1.0, end_time=7.0, max_chars=45)
    assert len(cues) >= 2
    assert cues[0][0] == 1.0
    assert cues[-1][1] == 7.0
    for idx in range(len(cues) - 1):
        assert cues[idx][1] < cues[idx + 1][0]
    rejoined = " ".join(chunk for _, _, chunk in cues)
    assert rejoined == " ".join(text.split())


def test_write_srt_creates_valid_file(tmp_path: Path) -> None:
    audio = [
        SegmentAudioTiming(
            id="seg_1",
            narration="Đoạn một.",
            subtitle="Đoạn một.",
            audio_path=str(tmp_path / "01.mp3"),
            audio_duration=2.4,
            target_duration=2.75,
        ),
        SegmentAudioTiming(
            id="seg_2",
            narration="Đoạn hai.",
            subtitle="Đoạn hai.",
            audio_path=str(tmp_path / "02.mp3"),
            audio_duration=3.1,
            target_duration=3.45,
        ),
    ]
    timeline = [
        RenderedSegmentTiming(
            id="seg_1", start_time=0.0, end_time=2.8, animation_duration=1.5, wait_added=1.3, target_duration=2.75
        ),
        RenderedSegmentTiming(
            id="seg_2", start_time=2.8, end_time=6.3, animation_duration=1.2, wait_added=2.3, target_duration=3.45
        ),
    ]

    srt_path = write_srt(audio, timeline, tmp_path / "subtitles.srt")
    content = srt_path.read_text(encoding="utf-8")
    assert "00:00:00,000 --> 00:00:02,400" in content
    assert "00:00:02,800 --> 00:00:05,900" in content
    assert "Đoạn một." in content
    assert "Đoạn hai." in content


def test_write_srt_enforces_gap_across_back_to_back_segments(tmp_path: Path) -> None:
    audio = [
        SegmentAudioTiming(
            id="seg_1",
            narration="Mot",
            subtitle="Đoạn một",
            audio_path=str(tmp_path / "01.wav"),
            audio_duration=3.0,
            target_duration=3.35,
        ),
        SegmentAudioTiming(
            id="seg_2",
            narration="Hai",
            subtitle="Đoạn hai",
            audio_path=str(tmp_path / "02.wav"),
            audio_duration=2.5,
            target_duration=2.85,
        ),
    ]
    timeline = [
        RenderedSegmentTiming(
            id="seg_1", start_time=0.0, end_time=3.0, animation_duration=1.5, wait_added=1.5, target_duration=3.35
        ),
        RenderedSegmentTiming(
            id="seg_2", start_time=3.0, end_time=5.85, animation_duration=1.2, wait_added=1.65, target_duration=2.85
        ),
    ]

    srt_path = write_srt(audio, timeline, tmp_path / "subtitles.srt")
    lines = [line for line in srt_path.read_text(encoding="utf-8").splitlines() if "-->" in line]
    assert lines == [
        "00:00:00,000 --> 00:00:02,950",
        "00:00:03,000 --> 00:00:05,500",
    ]


def test_write_srt_uses_sentence_timings_verbatim(tmp_path: Path) -> None:
    audio = [
        SegmentAudioTiming(
            id="seg_1",
            narration="Câu đầu tiên. Câu thứ hai.",
            subtitle="Tagline ngắn gọn không nên hiển thị",
            audio_path=str(tmp_path / "01.wav"),
            audio_duration=4.5,
            target_duration=4.85,
            sentence_timings=[
                SentenceTiming(text="Câu đầu tiên.", start_offset=0.0, end_offset=2.0),
                SentenceTiming(text="Câu thứ hai.", start_offset=2.18, end_offset=4.5),
            ],
        ),
    ]
    timeline = [
        RenderedSegmentTiming(
            id="seg_1", start_time=0.0, end_time=4.85, animation_duration=2.0, wait_added=2.85, target_duration=4.85
        ),
    ]

    srt_path = write_srt(audio, timeline, tmp_path / "subtitles.srt")
    content = srt_path.read_text(encoding="utf-8")
    assert "Tagline" not in content
    assert "00:00:00,000 --> 00:00:02,000\nCâu đầu tiên." in content
    assert "00:00:02,180 --> 00:00:04,500\nCâu thứ hai." in content


def test_build_master_audio_filter_with_lead_gap(tmp_path: Path) -> None:
    audio = [
        SegmentAudioTiming(
            id="seg_1",
            narration="One",
            subtitle="One",
            audio_path=str(tmp_path / "01.mp3"),
            audio_duration=2.0,
            target_duration=2.35,
        ),
        SegmentAudioTiming(
            id="seg_2",
            narration="Two",
            subtitle="Two",
            audio_path=str(tmp_path / "02.mp3"),
            audio_duration=3.0,
            target_duration=3.35,
        ),
    ]
    timeline = [
        RenderedSegmentTiming(
            id="seg_1", start_time=0.5, end_time=2.85, animation_duration=1.0, wait_added=1.35, target_duration=2.35
        ),
        RenderedSegmentTiming(
            id="seg_2", start_time=2.85, end_time=6.2, animation_duration=1.0, wait_added=2.35, target_duration=3.35
        ),
    ]

    inputs, filter_complex = build_master_audio_filter(audio, timeline)
    assert len(inputs) == 2
    assert "anullsrc=r=48000:cl=stereo:d=0.5000[alead]" in filter_complex
    assert "apad=whole_dur=2.3500,atrim=0:2.3500[a0]" in filter_complex
    assert "apad=whole_dur=3.3500,atrim=0:3.3500[a1]" in filter_complex
    assert "[alead][a0][a1]concat=n=3:v=0:a=1[aout]" in filter_complex


def test_split_subtitle_cues_balances_orphan_word() -> None:
    text = "Đạo hàm = hệ số góc tiếp tuyến = tốc độ biến thiên tức thời"
    cues = split_subtitle_cues(text, start_time=0.0, end_time=10.0, max_chars=58)
    assert len(cues) == 2
    assert all(len(chunk) >= 20 and len(chunk) <= 58 for _, _, chunk in cues)
    assert " ".join(chunk for _, _, chunk in cues) == text


def test_build_subtitle_filter_rejects_drive_or_absolute_paths() -> None:
    dark_filter = build_subtitle_filter("subtitles.srt")
    assert dark_filter.startswith("subtitles=subtitles.srt:")
    assert "PrimaryColour=&H00FFFFFF" in dark_filter

    light_filter = build_subtitle_filter("subtitles.srt", theme="light")
    assert light_filter.startswith("subtitles=subtitles.srt:")
    assert "PrimaryColour=&H002A170F" in light_filter
    assert "OutlineColour=&H00FCFAF8" in light_filter

    with pytest.raises(ComposerError):
        build_subtitle_filter("C:\\tmp\\subtitles.srt")


def test_build_hardsub_video_codec_args() -> None:
    nvenc_args = build_hardsub_video_codec_args(True)
    cpu_args = build_hardsub_video_codec_args(False)
    assert "h264_nvenc" in nvenc_args
    assert "-spatial-aq" in nvenc_args
    assert "libx264" in cpu_args
    assert "-crf" in cpu_args


def test_mux_falls_back_from_nvenc_to_libx264_on_failure(tmp_path: Path, monkeypatch) -> None:
    raw = tmp_path / "raw_video.mp4"
    audio = tmp_path / "master_audio.m4a"
    srt = tmp_path / "subtitles.srt"
    out = tmp_path / "final.mp4"
    raw.write_bytes(b"raw")
    audio.write_bytes(b"m4a")
    srt.write_text("1\n00:00:00,000 --> 00:00:01,000\nHi\n", encoding="utf-8")

    commands: list[list[str]] = []
    messages: list[str] = []

    def fake_run(cmd, **_kwargs):
        commands.append(list(cmd))
        if "h264_nvenc" in cmd:
            return SimpleNamespace(returncode=1, stdout="", stderr="nvenc init failed")
        out.write_bytes(b"encoded-mp4")
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    monkeypatch.setattr(composer, "_require_ffmpeg", lambda: "ffmpeg")
    monkeypatch.setattr(composer, "has_nvenc_encoder", lambda _bin: True)
    monkeypatch.setattr(composer.subprocess, "run", fake_run)

    result = mux_video_audio_subtitles(
        raw,
        audio,
        srt,
        out,
        tmp_path,
        hardsub=True,
        encoder="auto",
        progress=messages.append,
    )
    assert result == out
    assert len(commands) == 2
    assert "h264_nvenc" in commands[0]
    assert "libx264" in commands[1]
    assert any("falling back to libx264" in m for m in messages)
    assert any("libx264." in m for m in messages)
