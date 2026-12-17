"""Text-to-Speech synthesis (VieNeu-TTS CUDA/CPU, edge-tts, gTTS) and audio probing."""

import asyncio
import gc
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import time
from typing import Any, Callable

import edge_tts
from gtts import gTTS

from .config import VALID_TTS_PROVIDERS, VALID_VIENEU_DEVICES
from .models import SegmentAudioTiming, SentenceTiming, VideoScript

SENTENCE_BOUNDARY_RE = re.compile(r"(?<=[.!?;])\s+")


class TTSError(RuntimeError):
    """Raised when TTS synthesis or audio probing fails."""


def infer_gtts_lang(voice: str) -> str:
    """Extract a 2-letter gTTS language code from an edge-tts voice name."""
    cleaned = (voice or "").strip()
    if not cleaned:
        return "vi"
    prefix = cleaned.replace("_", "-").split("-", 1)[0].lower()
    if len(prefix) == 2 and prefix.isalpha():
        return prefix
    return "vi"


def split_narration_sentences(text: str) -> list[str]:
    """Split narration at sentence boundaries while keeping decimals like 3.14 intact."""
    normalized = " ".join((text or "").split())
    if not normalized:
        return []
    parts = [part.strip() for part in SENTENCE_BOUNDARY_RE.split(normalized) if part.strip()]
    return parts or [normalized]


def _text_sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _meta_path_for(audio_path: Path) -> Path:
    return audio_path.with_suffix(".meta.json")


def _read_cache_meta(
    audio_path: Path,
    meta_path: Path,
    *,
    provider: str,
    voice: str,
    rate: str,
    text: str,
) -> dict[str, Any] | None:
    if not audio_path.is_file() or audio_path.stat().st_size == 0 or not meta_path.is_file():
        return None
    try:
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if (
        meta.get("provider") == provider
        and meta.get("voice") == voice
        and meta.get("rate") == rate
        and meta.get("text_sha256") == _text_sha256(text)
    ):
        return meta
    return None


def _is_cached(
    audio_path: Path,
    meta_path: Path,
    *,
    provider: str,
    voice: str,
    rate: str,
    text: str,
) -> bool:
    return _read_cache_meta(audio_path, meta_path, provider=provider, voice=voice, rate=rate, text=text) is not None


def _write_cache_meta(
    meta_path: Path,
    *,
    provider: str,
    voice: str,
    rate: str,
    text: str,
    extra: dict[str, Any] | None = None,
) -> None:
    payload: dict[str, Any] = {
        "provider": provider,
        "voice": voice,
        "rate": rate,
        "text_sha256": _text_sha256(text),
    }
    if extra:
        payload.update(extra)
    meta_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def _part_path_for(output_path: Path) -> Path:
    # Keep the real audio extension at the end so soundfile/gTTS infer the format cleanly.
    return output_path.with_name(f"{output_path.stem}.part{output_path.suffix}")


def _finalize_part_file(part_path: Path, output_path: Path, provider_label: str) -> Path:
    if not part_path.is_file() or part_path.stat().st_size == 0:
        raise TTSError(f"{provider_label} produced an empty audio file: {output_path}")
    part_path.replace(output_path)
    return output_path


def probe_duration(media_path: Path) -> float:
    """Measure media file duration in seconds using ffprobe."""
    ffprobe_bin = shutil.which("ffprobe")
    if not ffprobe_bin:
        raise TTSError("ffprobe executable was not found on PATH.")
    if not media_path.is_file():
        raise TTSError(f"Media file does not exist: {media_path}")

    cmd = [
        ffprobe_bin,
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        str(media_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if proc.returncode != 0:
        raise TTSError(f"ffprobe failed for {media_path}: {proc.stderr.strip()}")
    try:
        duration = float(proc.stdout.strip())
    except ValueError as exc:
        raise TTSError(f"Invalid ffprobe duration output {proc.stdout!r} for {media_path}") from exc
    if duration <= 0:
        raise TTSError(f"Measured non-positive duration ({duration}) for {media_path}")
    return round(duration, 4)


def _resolve_vieneu_device(requested_device: str) -> str:
    normalized = (requested_device or "cuda").strip().lower()
    if normalized not in VALID_VIENEU_DEVICES:
        raise TTSError(f"Unsupported VieNeu device {requested_device!r}; expected one of {VALID_VIENEU_DEVICES}.")
    if normalized == "cuda":
        try:
            import torch

            if not torch.cuda.is_available():
                return "cpu"
        except Exception:
            return "cpu"
    return normalized


def _create_vieneu_engine(device: str) -> Any:
    resolved_device = _resolve_vieneu_device(device)
    from vieneu import Vieneu

    if resolved_device == "cuda":
        return Vieneu(mode="v3turbo", device=resolved_device, backend="pytorch")
    return Vieneu(mode="v3turbo", device=resolved_device)


def _release_vieneu_engine(engine: Any) -> None:
    if engine is not None:
        close_fn = getattr(engine, "close", None)
        if callable(close_fn):
            try:
                close_fn()
            except Exception:
                pass
    gc.collect()
    try:
        import torch

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception:
        pass


def list_vieneu_voices(device: str = "cuda") -> list[tuple[str, str, bool]]:
    """Return available VieNeu-TTS v3 Turbo voices as (voice_id, description, is_default)."""
    try:
        import vieneu

        voices_json = Path(vieneu.__file__).resolve().parent / "assets" / "voices_v3_turbo.json"
        if voices_json.is_file():
            data = json.loads(voices_json.read_text(encoding="utf-8"))
            default_voice = str(data.get("default_voice") or "")
            presets = data.get("presets", {})
            ordered = sorted(
                presets.items(),
                key=lambda kv: (kv[1].get("featured") is None, kv[1].get("featured") or 0),
            )
            return [
                (name, str(entry.get("description") or ""), name == default_voice)
                for name, entry in ordered
            ]
    except Exception:
        pass

    engine = None
    try:
        engine = _create_vieneu_engine(device)
        default_voice = str(getattr(engine, "_default_voice", "") or "")
        rows: list[tuple[str, str, bool]] = []
        for label, voice_id in engine.list_preset_voices():
            clean_label = str(label).lstrip("\u2b50 ").strip()
            rows.append((str(voice_id), clean_label, str(voice_id) == default_voice))
        return rows
    finally:
        _release_vieneu_engine(engine)


def _extract_cached_sentences(meta: dict[str, Any] | None) -> list[SentenceTiming] | None:
    if not meta or not isinstance(meta.get("sentence_timings"), list):
        return None
    try:
        parsed = [SentenceTiming.model_validate(item) for item in meta["sentence_timings"]]
    except Exception:
        return None
    return parsed if parsed else None


def _infer_vieneu_sentences(
    engine: Any,
    sentences: list[str],
    *,
    voice_arg: Any,
    temperature: float,
    top_p: float,
    repetition_penalty: float,
    batch_size: int,
) -> list[Any]:
    infer_batch_fn = getattr(engine, "infer_batch", None)
    if callable(infer_batch_fn) and len(sentences) > 1 and batch_size > 1:
        active_bs = min(batch_size, len(sentences))
        while active_bs >= 2:
            try:
                results = infer_batch_fn(
                    sentences,
                    voice=voice_arg,
                    temperature=temperature,
                    top_p=top_p,
                    repetition_penalty=repetition_penalty,
                    apply_watermark=False,
                    batch_size=active_bs,
                )
                if len(results) != len(sentences):
                    raise TTSError(
                        f"VieNeu-TTS batched inference returned {len(results)} waveforms for {len(sentences)} sentences."
                    )
                return list(results)
            except RuntimeError as exc:
                if "out of memory" not in str(exc).lower():
                    raise
                try:
                    import torch

                    if torch.cuda.is_available():
                        torch.cuda.empty_cache()
                except Exception:
                    pass
                if active_bs <= 2:
                    break
                active_bs = max(2, active_bs // 2)

    return [
        engine.infer(
            text=sentence,
            voice=voice_arg,
            temperature=temperature,
            top_p=top_p,
            repetition_penalty=repetition_penalty,
            apply_watermark=False,
        )
        for sentence in sentences
    ]


def _synthesize_vieneu_sequential(
    script: VideoScript,
    audio_dir: Path,
    voice: str,
    device: str,
    *,
    temperature: float = 0.45,
    top_p: float = 0.9,
    repetition_penalty: float = 1.2,
    sentence_pause_sec: float = 0.18,
    batch_size: int = 8,
    progress: Callable[[str], None] | None = None,
) -> tuple[list[Path], list[list[SentenceTiming]]]:
    import numpy as np

    requested_voice = (voice or "").strip()
    voice_key = requested_voice or "default"
    rate_key = f"t={temperature:.2f}|p={top_p:.2f}|r={repetition_penalty:.2f}|mode=sentence_v1"

    plan: list[tuple[int, str, Path, Path, list[SentenceTiming] | None]] = []
    for idx, seg in enumerate(script.segments, start=1):
        out_path = audio_dir / f"{idx:02d}_{seg.id}.wav"
        meta_path = _meta_path_for(out_path)
        meta = _read_cache_meta(
            out_path,
            meta_path,
            provider="vieneu",
            voice=voice_key,
            rate=rate_key,
            text=seg.narration,
        )
        cached_sentences = _extract_cached_sentences(meta)
        plan.append((idx, seg.narration, out_path, meta_path, cached_sentences))

    if all(item[4] is not None for item in plan):
        return [item[2] for item in plan], [item[4] or [] for item in plan]

    resolved_device = _resolve_vieneu_device(device)
    normalized_batch_size = max(1, int(batch_size))
    engine = None
    try:
        engine = _create_vieneu_engine(device)
        if progress is not None:
            if (device or "").strip().lower() == "cuda" and resolved_device == "cpu":
                progress("[2/5] CUDA unavailable; VieNeu-TTS running on CPU.")
            else:
                backend_name = getattr(engine, "backend", "unknown")
                progress(
                    f"[2/5] VieNeu-TTS ready (backend={backend_name}, device={resolved_device}, batch_size={normalized_batch_size})."
                )

        voice_arg = engine.get_preset_voice(requested_voice) if requested_voice else None
        sample_rate = int(getattr(engine, "sample_rate", 48_000) or 48_000)
        pause_samples = max(0, int(round(sample_rate * max(0.0, sentence_pause_sec))))

        uncached_slices: dict[int, tuple[list[str], int, int]] = {}
        flat_sentences: list[str] = []
        for plan_idx, (_, narration, _out_path, _meta_path, cached_sentences) in enumerate(plan):
            if cached_sentences is not None:
                continue
            sentences = split_narration_sentences(narration)
            if not sentences:
                raise TTSError("Cannot synthesize empty narration.")
            start_offset = len(flat_sentences)
            flat_sentences.extend(sentences)
            uncached_slices[plan_idx] = (sentences, start_offset, len(flat_sentences))

        raw_wavs = _infer_vieneu_sentences(
            engine,
            flat_sentences,
            voice_arg=voice_arg,
            temperature=temperature,
            top_p=top_p,
            repetition_penalty=repetition_penalty,
            batch_size=normalized_batch_size,
        )

        out_paths: list[Path] = []
        all_sentence_timings: list[list[SentenceTiming]] = []

        for plan_idx, (_, narration, out_path, meta_path, cached_sentences) in enumerate(plan):
            if cached_sentences is not None:
                out_paths.append(out_path)
                all_sentence_timings.append(cached_sentences)
                continue

            sentences, start_offset, end_offset = uncached_slices[plan_idx]
            seg_raw_wavs = raw_wavs[start_offset:end_offset]

            out_path.parent.mkdir(parents=True, exist_ok=True)
            part_path = _part_path_for(out_path)
            part_path.unlink(missing_ok=True)
            try:
                wav_parts: list[np.ndarray] = []
                sent_timings: list[SentenceTiming] = []
                cursor = 0.0

                for s_idx, (sentence, wav) in enumerate(zip(sentences, seg_raw_wavs, strict=True)):
                    wav_arr = np.asarray(wav, dtype=np.float32).reshape(-1)
                    if wav_arr.size == 0:
                        raise TTSError(f"VieNeu-TTS returned empty audio for sentence: {sentence!r}")
                    dur = len(wav_arr) / float(sample_rate)
                    sent_timings.append(
                        SentenceTiming(
                            text=sentence,
                            start_offset=round(cursor, 4),
                            end_offset=round(cursor + dur, 4),
                        )
                    )
                    wav_parts.append(wav_arr)
                    cursor += dur
                    if s_idx < len(sentences) - 1 and pause_samples > 0:
                        wav_parts.append(np.zeros(pause_samples, dtype=np.float32))
                        cursor += pause_samples / float(sample_rate)

                joined_wav = wav_parts[0] if len(wav_parts) == 1 else np.concatenate(wav_parts)
                engine.save(joined_wav, str(part_path))
                _finalize_part_file(part_path, out_path, "VieNeu-TTS")
                _write_cache_meta(
                    meta_path,
                    provider="vieneu",
                    voice=voice_key,
                    rate=rate_key,
                    text=narration,
                    extra={"sentence_timings": [st.model_dump() for st in sent_timings]},
                )
                out_paths.append(out_path)
                all_sentence_timings.append(sent_timings)
            except Exception:
                part_path.unlink(missing_ok=True)
                raise
        return out_paths, all_sentence_timings
    finally:
        _release_vieneu_engine(engine)


async def synthesize_edge_segment_async(
    text: str,
    output_path: Path,
    voice: str,
    rate: str,
    *,
    receive_timeout: int = 20,
    max_retries: int = 2,
    retry_delay: float = 1.0,
) -> Path:
    """Synthesize a single narration string via edge-tts using atomic temp writes."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    part_path = _part_path_for(output_path)
    part_path.unlink(missing_ok=True)
    try:
        communicator = edge_tts.Communicate(
            text=text,
            voice=voice,
            rate=rate,
            connect_timeout=10,
            receive_timeout=receive_timeout,
            max_retries=max_retries,
            retry_delay=retry_delay,
        )
        await communicator.save(str(part_path))
        return _finalize_part_file(part_path, output_path, "edge-tts")
    except Exception:
        part_path.unlink(missing_ok=True)
        raise


def synthesize_gtts_segment(text: str, output_path: Path, lang: str) -> Path:
    """Synthesize a single narration string via gTTS using atomic temp writes."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    part_path = _part_path_for(output_path)
    part_path.unlink(missing_ok=True)
    try:
        tts = gTTS(text=text, lang=lang)
        tts.save(str(part_path))
        return _finalize_part_file(part_path, output_path, "gTTS")
    except Exception:
        part_path.unlink(missing_ok=True)
        raise


async def _synthesize_edge_sequential(
    script: VideoScript,
    audio_dir: Path,
    voice: str,
    rate: str,
    delay_sec: float,
) -> list[Path]:
    paths: list[Path] = []
    uncached_count = 0
    for idx, seg in enumerate(script.segments, start=1):
        out_path = audio_dir / f"{idx:02d}_{seg.id}.mp3"
        meta_path = _meta_path_for(out_path)
        if _is_cached(out_path, meta_path, provider="edge", voice=voice, rate=rate, text=seg.narration):
            paths.append(out_path)
            continue
        if uncached_count > 0 and delay_sec > 0:
            await asyncio.sleep(delay_sec)
        await synthesize_edge_segment_async(seg.narration, out_path, voice=voice, rate=rate)
        _write_cache_meta(meta_path, provider="edge", voice=voice, rate=rate, text=seg.narration)
        uncached_count += 1
        paths.append(out_path)
    return paths


def _synthesize_gtts_sequential(
    script: VideoScript,
    audio_dir: Path,
    lang: str,
    delay_sec: float,
) -> list[Path]:
    paths: list[Path] = []
    uncached_count = 0
    polite_delay = min(max(0.0, delay_sec), 0.3)
    for idx, seg in enumerate(script.segments, start=1):
        out_path = audio_dir / f"{idx:02d}_{seg.id}.mp3"
        meta_path = _meta_path_for(out_path)
        if _is_cached(out_path, meta_path, provider="gtts", voice=lang, rate="1.0", text=seg.narration):
            paths.append(out_path)
            continue
        if uncached_count > 0 and polite_delay > 0:
            time.sleep(polite_delay)
        synthesize_gtts_segment(seg.narration, out_path, lang=lang)
        _write_cache_meta(meta_path, provider="gtts", voice=lang, rate="1.0", text=seg.narration)
        uncached_count += 1
        paths.append(out_path)
    return paths


def synthesize_all_segments(
    script: VideoScript,
    run_dir: Path,
    voice: str,
    rate: str,
    gap_sec: float,
    *,
    provider: str = "vieneu",
    delay_sec: float = 0.6,
    vieneu_voice: str = "",
    vieneu_device: str = "cuda",
    vieneu_batch_size: int = 8,
    vieneu_temperature: float = 0.45,
    vieneu_top_p: float = 0.9,
    vieneu_repetition_penalty: float = 1.2,
    progress: Callable[[str], None] | None = None,
) -> tuple[list[SegmentAudioTiming], Path]:
    """Generate TTS audio files for all segments, measure durations, and write timings.json."""
    resolved_provider = (provider or "vieneu").strip().lower()
    if resolved_provider not in VALID_TTS_PROVIDERS:
        raise TTSError(f"Unsupported tts provider {provider!r}; expected one of {VALID_TTS_PROVIDERS}.")

    audio_dir = run_dir / "audio"
    audio_dir.mkdir(parents=True, exist_ok=True)

    used_provider = resolved_provider
    audio_paths: list[Path] | None = None
    per_segment_sentences: list[list[SentenceTiming]] = [[] for _ in script.segments]

    if resolved_provider in ("vieneu", "auto"):
        try:
            audio_paths, per_segment_sentences = _synthesize_vieneu_sequential(
                script,
                audio_dir,
                voice=vieneu_voice,
                device=vieneu_device,
                temperature=vieneu_temperature,
                top_p=vieneu_top_p,
                repetition_penalty=vieneu_repetition_penalty,
                batch_size=vieneu_batch_size,
                progress=progress,
            )
            used_provider = "vieneu"
        except Exception as exc:
            if resolved_provider == "vieneu":
                raise TTSError(f"VieNeu-TTS synthesis failed: {exc}") from exc
            if progress is not None:
                progress(f"[2/5] VieNeu-TTS failed ({exc}); trying edge-tts...")

    if audio_paths is None and resolved_provider in ("auto", "edge"):
        try:
            audio_paths = asyncio.run(
                _synthesize_edge_sequential(script, audio_dir, voice=voice, rate=rate, delay_sec=max(0.0, delay_sec))
            )
            used_provider = "edge"
        except Exception as exc:
            if resolved_provider == "edge":
                raise TTSError(f"edge-tts synthesis failed: {exc}") from exc
            if progress is not None:
                progress(
                    f"[2/5] edge-tts failed ({exc}); falling back to gTTS for all segments to keep voice consistent."
                )

    if audio_paths is None:
        lang = infer_gtts_lang(voice)
        try:
            audio_paths = _synthesize_gtts_sequential(script, audio_dir, lang=lang, delay_sec=delay_sec)
        except Exception as exc:
            raise TTSError(f"gTTS synthesis failed: {exc}") from exc
        used_provider = "gtts"

    timings: list[SegmentAudioTiming] = []
    for seg, audio_path, sent_timings in zip(script.segments, audio_paths, per_segment_sentences, strict=True):
        audio_duration = probe_duration(audio_path)
        target_duration = round(audio_duration + max(0.0, gap_sec), 4)
        timings.append(
            SegmentAudioTiming(
                id=seg.id,
                narration=seg.narration,
                subtitle=seg.narration.strip(),
                audio_path=str(audio_path),
                audio_duration=audio_duration,
                target_duration=target_duration,
                sentence_timings=sent_timings,
            )
        )

    timings_path = run_dir / "timings.json"
    timings_payload = {
        "provider": used_provider,
        "segments": [item.model_dump() for item in timings],
    }
    timings_path.write_text(json.dumps(timings_payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return timings, timings_path
