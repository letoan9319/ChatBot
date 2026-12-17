"""End-to-end orchestrator connecting LLM, TTS, Manim RITL rendering, and FFmpeg."""

from datetime import datetime, timezone
from pathlib import Path
import time
from typing import Callable
from uuid import uuid4

from .composer import build_master_audio, mux_video_audio_subtitles, write_srt
from .config import PipelineConfig, VALID_VIDEO_THEMES
from .llm import LLMError, OpenAICompatClient, merge_repaired_code
from .models import PipelineResult, RenderedSegmentTiming, VideoScript
from .renderer import RenderError, render_scene
from .scene_builder import OUTRO_SEGMENT_ID, ValidationError, append_outro_segment, build_scene_source
from .tts import synthesize_all_segments


def create_run_dir(output_root: Path, run_id: str | None = None) -> Path:
    """Create a unique working directory for a single video generation run."""
    resolved_id = run_id or f"{datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S')}-{uuid4().hex[:6]}"
    run_dir = output_root / resolved_id
    run_dir.mkdir(parents=True, exist_ok=True)
    return run_dir


def _emit(progress: Callable[[str], None] | None, message: str) -> None:
    if progress is not None:
        progress(message)


def run_pipeline(
    config: PipelineConfig,
    *,
    question: str | None = None,
    script: VideoScript | None = None,
    quality: str | None = None,
    theme: str | None = None,
    include_outro: bool = True,
    voice: str | None = None,
    tts_provider: str | None = None,
    hardsub: bool = True,
    max_retries: int | None = None,
    review_script: bool | None = None,
    run_dir: Path | None = None,
    llm_client: OpenAICompatClient | None = None,
    progress: Callable[[str], None] | None = None,
) -> PipelineResult:
    """Execute the full Question -> Script -> TTS -> Manim -> FFmpeg pipeline."""
    if script is None and not (question and question.strip()):
        raise ValueError("Either question or script must be provided.")

    resolved_quality = quality or config.default_quality
    resolved_theme = (theme or config.default_theme or "dark").strip().lower()
    if resolved_theme not in VALID_VIDEO_THEMES:
        raise ValueError(f"Unsupported video theme {resolved_theme!r}; expected one of {VALID_VIDEO_THEMES}.")
    resolved_tts_provider = (tts_provider or config.tts_provider).strip().lower()
    if voice and ("Neural" in voice or voice.startswith(("vi-VN-", "en-US-"))):
        resolved_edge_voice = voice
        resolved_vieneu_voice = config.vieneu_voice
    elif voice and resolved_tts_provider in ("vieneu", "auto"):
        resolved_vieneu_voice = voice
        resolved_edge_voice = config.tts_voice
    else:
        resolved_edge_voice = voice or config.tts_voice
        resolved_vieneu_voice = config.vieneu_voice
    retries = config.max_retries if max_retries is None else max(0, max_retries)
    review_enabled = config.enable_script_review if review_script is None else review_script
    work_dir = run_dir or create_run_dir(config.output_root)
    work_dir.mkdir(parents=True, exist_ok=True)
    attempts_dir = work_dir / "attempts"
    attempts_dir.mkdir(parents=True, exist_ok=True)

    owns_llm = False
    client = llm_client
    if client is None and (script is None or retries > 0) and config.llm_configured:
        client = OpenAICompatClient(config)
        owns_llm = True

    try:
        pipeline_started = time.monotonic()
        if script is None:
            if client is None:
                client = OpenAICompatClient(config)
                owns_llm = True
            _emit(progress, f"[1/5] Generating Manim script with {config.llm_model}...")
            t_stage = time.monotonic()
            current_script = client.generate_script(question or "")
            _emit(progress, f"[timing] stage=script seconds={time.monotonic() - t_stage:.2f}")
            if review_enabled:
                (attempts_dir / "draft_script.json").write_text(
                    current_script.model_dump_json(indent=2),
                    encoding="utf-8",
                )
                _emit(progress, "[1.5/5] Reviewing script for factual and visual accuracy...")
                t_review = time.monotonic()
                try:
                    current_script = client.review_script(question or "", current_script)
                except LLMError as exc:
                    _emit(progress, f"[1.5/5] Review skipped ({exc}); using initial script.")
                _emit(progress, f"[timing] stage=review seconds={time.monotonic() - t_review:.2f}")
        else:
            _emit(progress, "[1/5] Using provided structured VideoScript...")
            current_script = script

        if include_outro:
            current_script = append_outro_segment(current_script)

        script_path = work_dir / "script.json"
        script_path.write_text(current_script.model_dump_json(indent=2), encoding="utf-8")

        _emit(progress, f"[2/5] Synthesizing TTS audio ({resolved_tts_provider}) and measuring durations...")
        t_tts = time.monotonic()
        audio_timings, timings_path = synthesize_all_segments(
            current_script,
            work_dir,
            voice=resolved_edge_voice,
            rate=config.tts_rate,
            gap_sec=config.segment_gap_sec,
            provider=resolved_tts_provider,
            delay_sec=config.tts_delay_sec,
            vieneu_voice=resolved_vieneu_voice,
            vieneu_device=config.vieneu_device,
            vieneu_batch_size=config.vieneu_batch_size,
            vieneu_temperature=config.vieneu_temperature,
            vieneu_top_p=config.vieneu_top_p,
            vieneu_repetition_penalty=config.vieneu_repetition_penalty,
            progress=progress,
        )
        _emit(progress, f"[timing] stage=tts seconds={time.monotonic() - t_tts:.2f}")

        scene_path = work_dir / "scene.py"
        raw_video_path: Path | None = None
        actual_timeline: list[RenderedSegmentTiming] = []
        attempts_used = 0
        t_manim = time.monotonic()

        for attempt in range(1, retries + 2):
            attempts_used = attempt
            _emit(progress, f"[3/5] Building and rendering Manim scene (attempt {attempt}/{retries + 1}, -{resolved_quality}, theme={resolved_theme})...")
            try:
                scene_source = build_scene_source(current_script, theme=resolved_theme)
                scene_path.write_text(scene_source, encoding="utf-8")
                (attempts_dir / f"attempt_{attempt}_scene.py").write_text(scene_source, encoding="utf-8")
                raw_video_path, actual_timeline = render_scene(scene_path, work_dir, quality=resolved_quality)
                break
            except (ValidationError, RenderError) as exc:
                error_log_path = attempts_dir / f"attempt_{attempt}_error.log"
                error_log_path.write_text(str(exc), encoding="utf-8")
                if attempt > retries or client is None:
                    raise RuntimeError(
                        f"Pipeline failed on render attempt {attempt}. See log: {error_log_path}\n{exc}"
                    ) from exc

                _emit(progress, f"[3/5] Render attempt {attempt} failed; requesting LLM RITL repair...")
                repair_base = current_script
                if include_outro:
                    repair_base = current_script.model_copy(
                        update={"segments": [seg for seg in current_script.segments if seg.id != OUTRO_SEGMENT_ID]}
                    )
                repaired = client.repair_script(repair_base, str(exc))
                if include_outro:
                    repaired = repaired.model_copy(
                        update={"segments": [seg for seg in repaired.segments if seg.id != OUTRO_SEGMENT_ID]}
                    )
                current_script, needs_audio_refresh = merge_repaired_code(repair_base, repaired)
                if include_outro:
                    current_script = append_outro_segment(current_script)
                script_path.write_text(current_script.model_dump_json(indent=2), encoding="utf-8")
                (attempts_dir / f"attempt_{attempt}_repaired.json").write_text(
                    current_script.model_dump_json(indent=2),
                    encoding="utf-8",
                )
                if needs_audio_refresh:
                    _emit(progress, "[3/5] Repair altered segments; re-synthesizing TTS audio...")
                    t_tts_repair = time.monotonic()
                    audio_timings, timings_path = synthesize_all_segments(
                        current_script,
                        work_dir,
                        voice=resolved_edge_voice,
                        rate=config.tts_rate,
                        gap_sec=config.segment_gap_sec,
                        provider=resolved_tts_provider,
                        delay_sec=config.tts_delay_sec,
                        vieneu_voice=resolved_vieneu_voice,
                        vieneu_device=config.vieneu_device,
                        vieneu_batch_size=config.vieneu_batch_size,
                        vieneu_temperature=config.vieneu_temperature,
                        vieneu_top_p=config.vieneu_top_p,
                        vieneu_repetition_penalty=config.vieneu_repetition_penalty,
                        progress=progress,
                    )
                    _emit(progress, f"[timing] stage=tts_repair seconds={time.monotonic() - t_tts_repair:.2f}")

        _emit(progress, f"[timing] stage=manim seconds={time.monotonic() - t_manim:.2f}")
        assert raw_video_path is not None
        actual_timeline_path = work_dir / "actual_timeline.json"

        _emit(progress, "[4/5] Generating aligned Vietnamese subtitles (.srt)...")
        t_sub = time.monotonic()
        subtitle_path = write_srt(audio_timings, actual_timeline, work_dir / "subtitles.srt")
        _emit(progress, f"[timing] stage=subtitles seconds={time.monotonic() - t_sub:.2f}")

        _emit(progress, "[5/5] Building synchronized master audio and muxing final MP4 via FFmpeg...")
        t_ffmpeg = time.monotonic()
        master_audio_path = build_master_audio(
            audio_timings,
            actual_timeline,
            work_dir / "master_audio.m4a",
            run_dir=work_dir,
        )
        final_video_path = mux_video_audio_subtitles(
            raw_video_path,
            master_audio_path,
            subtitle_path,
            work_dir / "final.mp4",
            run_dir=work_dir,
            hardsub=hardsub,
            encoder=config.video_encoder,
            theme=resolved_theme,
            progress=progress,
        )
        _emit(progress, f"[timing] stage=ffmpeg seconds={time.monotonic() - t_ffmpeg:.2f}")
        _emit(progress, f"[timing] stage=total seconds={time.monotonic() - pipeline_started:.2f}")

        return PipelineResult(
            run_dir=work_dir,
            script_path=script_path,
            scene_path=scene_path,
            timings_path=timings_path,
            actual_timeline_path=actual_timeline_path,
            raw_video_path=raw_video_path,
            master_audio_path=master_audio_path,
            subtitle_path=subtitle_path,
            final_video_path=final_video_path,
            attempts=attempts_used,
            audio_timings=audio_timings,
            actual_timeline=actual_timeline,
        )
    finally:
        if owns_llm and client is not None:
            client.close()
