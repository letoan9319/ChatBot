"""Subtitle (.srt) generation and FFmpeg audio/video/subtitle composition."""

from functools import lru_cache
import math
from pathlib import Path
import re
import shutil
import subprocess
from typing import Callable

from .config import VALID_VIDEO_ENCODERS, VALID_VIDEO_THEMES
from .models import RenderedSegmentTiming, SegmentAudioTiming

SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?;,])\s+")


class ComposerError(RuntimeError):
    """Raised when subtitle creation or FFmpeg muxing fails."""


def format_srt_timestamp(seconds: float) -> str:
    """Format seconds as SRT timestamp HH:MM:SS,mmm."""
    total_ms = max(0, int(round(seconds * 1000)))
    hours, rem = divmod(total_ms, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    secs, millis = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{millis:03d}"


def _greedy_wrap(text: str, limit: int) -> list[str]:
    phrases = [p.strip() for p in SENTENCE_SPLIT_RE.split(text) if p.strip()]
    chunks: list[str] = []
    current = ""

    def _flush_words(segment_text: str) -> None:
        nonlocal current
        for word in segment_text.split():
            candidate = f"{current} {word}".strip() if current else word
            if len(candidate) <= limit:
                current = candidate
            else:
                if current:
                    chunks.append(current)
                current = word

    for phrase in phrases:
        candidate = f"{current} {phrase}".strip() if current else phrase
        if len(candidate) <= limit:
            current = candidate
        elif len(phrase) <= limit:
            if current:
                chunks.append(current)
            current = phrase
        else:
            _flush_words(phrase)

    if current:
        chunks.append(current)
    return chunks


def _wrap_chunks(text: str, max_chars: int) -> list[str]:
    normalized = " ".join(text.split())
    if not normalized:
        return []
    if len(normalized) <= max_chars:
        return [normalized]

    min_lines = math.ceil(len(normalized) / max_chars)
    target_limit = math.ceil(len(normalized) / min_lines)

    best_chunks: list[str] | None = None
    for limit in range(target_limit, max_chars + 1):
        candidate = _greedy_wrap(normalized, limit)
        if best_chunks is None or len(candidate) < len(best_chunks):
            best_chunks = candidate
        if len(candidate) <= min_lines:
            best_chunks = candidate
            break

    chunks = best_chunks if best_chunks is not None else _greedy_wrap(normalized, max_chars)
    # Rebalance a short trailing orphan cue with the previous cue when possible.
    if len(chunks) >= 2 and len(chunks[-1]) < 16:
        words = f"{chunks[-2]} {chunks[-1]}".split()
        best_split: tuple[str, str] | None = None
        best_diff = 10**9
        for idx in range(1, len(words)):
            left = " ".join(words[:idx])
            right = " ".join(words[idx:])
            if len(left) <= max_chars and len(right) <= max_chars:
                diff = abs(len(left) - len(right))
                if diff < best_diff:
                    best_diff = diff
                    best_split = (left, right)
        if best_split is not None:
            chunks[-2], chunks[-1] = best_split
    return chunks


def split_subtitle_cues(
    text: str,
    start_time: float,
    end_time: float,
    max_chars: int = 58,
    cue_gap: float = 0.05,
) -> list[tuple[float, float, str]]:
    """Split a narration block into proportional strictly non-overlapping timed subtitle cues."""
    chunks = _wrap_chunks(text, max_chars=max_chars)
    if not chunks:
        return []

    start = max(0.0, float(start_time))
    end = max(start + 0.1, float(end_time))
    total_dur = end - start
    weights = [max(1, len(chunk)) for chunk in chunks]
    total_weight = sum(weights)

    cues: list[tuple[float, float, str]] = []
    cursor = start
    for idx, (chunk, weight) in enumerate(zip(chunks, weights, strict=True)):
        cue_start = round(cursor, 3)
        if idx == len(chunks) - 1:
            cue_end = round(end, 3)
            cues.append((cue_start, cue_end, chunk))
        else:
            raw_end = min(end, cursor + total_dur * (weight / total_weight))
            gap = cue_gap if (raw_end - cursor > cue_gap + 0.1) else 0.0
            cue_end = round(raw_end - gap, 3)
            cues.append((cue_start, cue_end, chunk))
            cursor = raw_end
    return cues


def write_srt(
    audio_timings: list[SegmentAudioTiming],
    actual_timeline: list[RenderedSegmentTiming],
    output_path: Path,
    max_chars: int = 64,
    cue_gap: float = 0.05,
) -> Path:
    """Write UTF-8 SRT subtitles synced verbatim to spoken sentences without cue overlap."""
    timeline_by_id = {item.id: item for item in actual_timeline}
    entries: list[str] = []
    cue_index = 1
    prev_end = -1.0

    for audio in audio_timings:
        rendered = timeline_by_id.get(audio.id)
        if rendered is None:
            raise ComposerError(f"Missing rendered timeline entry for segment {audio.id!r}.")
        slot_cap = (
            max(rendered.start_time + 0.1, rendered.end_time - cue_gap)
            if (rendered.end_time - rendered.start_time > 0.2)
            else rendered.end_time
        )

        if audio.sentence_timings:
            for sent in audio.sentence_timings:
                s_start = round(rendered.start_time + sent.start_offset, 3)
                if prev_end >= 0:
                    s_start = max(s_start, round(prev_end + cue_gap, 3))
                s_end = min(slot_cap, round(rendered.start_time + sent.end_offset, 3))
                if s_end <= s_start + 0.05:
                    s_end = max(s_start + 0.1, slot_cap)

                cues = split_subtitle_cues(
                    sent.text,
                    start_time=s_start,
                    end_time=s_end,
                    max_chars=max_chars,
                    cue_gap=cue_gap,
                )
                for cue_start, cue_end, cue_text in cues:
                    entries.append(
                        f"{cue_index}\n"
                        f"{format_srt_timestamp(cue_start)} --> {format_srt_timestamp(cue_end)}\n"
                        f"{cue_text}\n"
                    )
                    cue_index += 1
                if cues:
                    prev_end = cues[-1][1]
            continue

        spoken_text = audio.narration.strip() or audio.subtitle
        seg_start = rendered.start_time if prev_end < 0 else max(rendered.start_time, round(prev_end + cue_gap, 3))
        spoken_end = min(slot_cap, rendered.start_time + audio.audio_duration)
        if spoken_end <= seg_start + 0.05:
            spoken_end = max(seg_start + 0.1, rendered.end_time)

        cues = split_subtitle_cues(
            spoken_text,
            start_time=seg_start,
            end_time=spoken_end,
            max_chars=max_chars,
            cue_gap=cue_gap,
        )
        for cue_start, cue_end, cue_text in cues:
            entries.append(
                f"{cue_index}\n"
                f"{format_srt_timestamp(cue_start)} --> {format_srt_timestamp(cue_end)}\n"
                f"{cue_text}\n"
            )
            cue_index += 1
        if cues:
            prev_end = cues[-1][1]

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text("\n".join(entries), encoding="utf-8")
    return output_path


def build_master_audio_filter(
    audio_timings: list[SegmentAudioTiming],
    actual_timeline: list[RenderedSegmentTiming],
) -> tuple[list[Path], str]:
    """Construct FFmpeg inputs and filter_complex string to pad and concat segment audio."""
    if not audio_timings:
        raise ComposerError("Cannot build master audio with empty audio_timings.")

    timeline_by_id = {item.id: item for item in actual_timeline}
    ordered_pairs: list[tuple[SegmentAudioTiming, RenderedSegmentTiming]] = []
    for audio in audio_timings:
        rendered = timeline_by_id.get(audio.id)
        if rendered is None:
            raise ComposerError(f"Missing rendered timeline entry for segment {audio.id!r}.")
        ordered_pairs.append((audio, rendered))

    inputs: list[Path] = []
    filter_parts: list[str] = []
    concat_labels: list[str] = []

    lead_gap = ordered_pairs[0][1].start_time
    if lead_gap > 0.02:
        filter_parts.append(f"anullsrc=r=48000:cl=stereo:d={lead_gap:.4f}[alead]")
        concat_labels.append("[alead]")

    total_segments = len(ordered_pairs)
    for idx, (audio, rendered) in enumerate(ordered_pairs):
        inputs.append(Path(audio.audio_path))
        if idx < total_segments - 1:
            next_start = ordered_pairs[idx + 1][1].start_time
            slot_dur = max(0.05, next_start - rendered.start_time)
        else:
            slot_dur = max(0.05, rendered.end_time - rendered.start_time)

        label = f"[a{idx}]"
        filter_parts.append(
            f"[{idx}:a]aresample=48000,aformat=channel_layouts=stereo,"
            f"apad=whole_dur={slot_dur:.4f},atrim=0:{slot_dur:.4f}{label}"
        )
        concat_labels.append(label)

    filter_parts.append(f"{''.join(concat_labels)}concat=n={len(concat_labels)}:v=0:a=1[aout]")
    return inputs, ";".join(filter_parts)


def _require_ffmpeg() -> str:
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise ComposerError("ffmpeg executable was not found on PATH.")
    return ffmpeg_bin


def build_master_audio(
    audio_timings: list[SegmentAudioTiming],
    actual_timeline: list[RenderedSegmentTiming],
    output_path: Path,
    run_dir: Path,
) -> Path:
    """Concatenate segment audio files padded to match exact rendered segment durations."""
    ffmpeg_bin = _require_ffmpeg()
    inputs, filter_complex = build_master_audio_filter(audio_timings, actual_timeline)

    cmd: list[str] = [ffmpeg_bin, "-y"]
    for path in inputs:
        cmd.extend(["-i", str(path)])
    cmd.extend(
        [
            "-filter_complex",
            filter_complex,
            "-map",
            "[aout]",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            str(output_path),
        ]
    )

    proc = subprocess.run(cmd, cwd=run_dir, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if proc.returncode != 0 or not output_path.is_file():
        raise ComposerError(f"FFmpeg master audio build failed:\n{proc.stderr.strip()}")
    return output_path


@lru_cache(maxsize=4)
def has_nvenc_encoder(ffmpeg_bin: str) -> bool:
    """Return True if FFmpeg reports h264_nvenc support."""
    try:
        proc = subprocess.run(
            [ffmpeg_bin, "-hide_banner", "-encoders"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=10,
        )
    except Exception:
        return False
    return proc.returncode == 0 and "h264_nvenc" in (proc.stdout or "")


def build_hardsub_video_codec_args(use_nvenc: bool) -> list[str]:
    """Return FFmpeg video codec flags for NVENC hardware encoding or libx264 CPU encoding."""
    if use_nvenc:
        return [
            "-c:v",
            "h264_nvenc",
            "-preset",
            "p6",
            "-tune",
            "hq",
            "-rc",
            "vbr",
            "-cq",
            "20",
            "-b:v",
            "0",
            "-pix_fmt",
            "yuv420p",
            "-spatial-aq",
            "1",
            "-temporal-aq",
            "1",
        ]
    return [
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-crf",
        "18",
        "-preset",
        "medium",
    ]


def build_subtitle_filter(srt_filename: str = "subtitles.srt", *, theme: str = "dark") -> str:
    """Return an FFmpeg subtitles filter using a relative filename safe on Windows."""
    if ":" in srt_filename or "\\" in srt_filename or "/" in srt_filename:
        raise ComposerError(f"Subtitle filter requires a plain relative filename, got {srt_filename!r}.")
    normalized_theme = (theme or "dark").strip().lower()
    if normalized_theme not in VALID_VIDEO_THEMES:
        raise ComposerError(f"Unsupported video theme {theme!r}; expected one of {VALID_VIDEO_THEMES}.")
    if normalized_theme == "light":
        # Deep slate text with crisp off-white outline for high readability over light backgrounds.
        colors = "PrimaryColour=&H002A170F,OutlineColour=&H00FCFAF8"
    else:
        colors = "PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000"
    style = f"FontName=Segoe UI,FontSize=17,{colors},BorderStyle=1,Outline=2,Shadow=0,MarginV=22"
    return f"subtitles={srt_filename}:force_style='{style}'"


def mux_video_audio_subtitles(
    raw_video: Path,
    master_audio: Path,
    srt_path: Path,
    output_path: Path,
    run_dir: Path,
    hardsub: bool = True,
    *,
    encoder: str = "auto",
    theme: str = "dark",
    progress: Callable[[str], None] | None = None,
) -> Path:
    """Mux raw video, synchronized master audio, and SRT subtitles into final MP4."""
    normalized_encoder = (encoder or "auto").strip().lower()
    if normalized_encoder not in VALID_VIDEO_ENCODERS:
        raise ComposerError(f"Unsupported video encoder {encoder!r}; expected one of {VALID_VIDEO_ENCODERS}.")

    ffmpeg_bin = _require_ffmpeg()
    local_srt = run_dir / srt_path.name
    if srt_path.resolve() != local_srt.resolve():
        shutil.copy2(srt_path, local_srt)

    if hardsub:
        sub_filter = build_subtitle_filter(local_srt.name, theme=theme)

        def _build_hardsub_cmd(use_nvenc: bool) -> list[str]:
            return [
                ffmpeg_bin,
                "-y",
                "-i",
                str(raw_video),
                "-i",
                str(master_audio),
                "-vf",
                sub_filter,
                "-map",
                "0:v:0",
                "-map",
                "1:a:0",
                *build_hardsub_video_codec_args(use_nvenc),
                "-c:a",
                "copy",
                "-shortest",
                "-movflags",
                "+faststart",
                str(output_path),
            ]

        try_nvenc = (normalized_encoder == "nvenc") or (
            normalized_encoder == "auto" and has_nvenc_encoder(ffmpeg_bin)
        )
        proc = subprocess.run(
            _build_hardsub_cmd(try_nvenc),
            cwd=run_dir,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        used_nvenc = try_nvenc
        if try_nvenc and (proc.returncode != 0 or not output_path.is_file()):
            output_path.unlink(missing_ok=True)
            if progress is not None:
                progress("[5/5] NVENC encode failed; falling back to libx264...")
            proc = subprocess.run(
                _build_hardsub_cmd(False),
                cwd=run_dir,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
            )
            used_nvenc = False
        if proc.returncode != 0 or not output_path.is_file():
            raise ComposerError(f"FFmpeg final mux failed:\n{proc.stderr.strip()}")
        if progress is not None:
            codec_label = "h264_nvenc" if used_nvenc else "libx264"
            progress(f"[5/5] Final MP4 encoded with {codec_label}.")
        return output_path

    cmd = [
        ffmpeg_bin,
        "-y",
        "-i",
        str(raw_video),
        "-i",
        str(master_audio),
        "-i",
        local_srt.name,
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-map",
        "2:0",
        "-c:v",
        "copy",
        "-c:a",
        "copy",
        "-c:s",
        "mov_text",
        "-metadata:s:s:0",
        "language=vie",
        "-shortest",
        "-movflags",
        "+faststart",
        str(output_path),
    ]

    proc = subprocess.run(cmd, cwd=run_dir, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if proc.returncode != 0 or not output_path.is_file():
        raise ComposerError(f"FFmpeg final mux failed:\n{proc.stderr.strip()}")
    return output_path
