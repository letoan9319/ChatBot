"""Command-line interface for the experimental LearnStep video pipeline."""

import argparse
import importlib.util
import json
from pathlib import Path
import shutil
import sys

from .composer import has_nvenc_encoder
from .config import load_config
from .demo import build_demo_script
from .models import PipelineResult, VideoScript
from .pipeline import create_run_dir, run_pipeline
from .tts import list_vieneu_voices


def _check_doctor() -> int:
    config = load_config()
    required_binaries = ("ffmpeg", "ffprobe", "latex", "dvisvgm")
    required_modules = ("manim", "vieneu", "torch", "edge_tts", "gtts", "httpx", "pydantic")

    all_ok = True
    ffmpeg_path = None
    print("Environment check (learnstep-video):")
    for binary in required_binaries:
        resolved = shutil.which(binary)
        if binary == "ffmpeg":
            ffmpeg_path = resolved
        status = "OK" if resolved else "MISSING"
        if not resolved:
            all_ok = False
        print(f"  [{status}] bin:{binary} -> {resolved or 'not found on PATH'}")

    if ffmpeg_path:
        nvenc_status = "OK" if has_nvenc_encoder(ffmpeg_path) else "WARN"
        nvenc_note = "available" if nvenc_status == "OK" else "unavailable (will fall back to libx264)"
        print(f"  [{nvenc_status}] ffmpeg:h264_nvenc -> {nvenc_note}")

    for mod in required_modules:
        found = importlib.util.find_spec(mod) is not None
        status = "OK" if found else "MISSING"
        if not found:
            all_ok = False
        print(f"  [{status}] python:{mod}")

    try:
        import torch

        if torch.cuda.is_available():
            print(f"  [OK] cuda:available ({torch.cuda.get_device_name(0)})")
        else:
            print("  [WARN] cuda:unavailable (VieNeu-TTS will fall back to CPU/ONNX)")
    except Exception:
        print("  [WARN] cuda:unavailable")

    llm_status = "OK" if config.llm_configured else "WARN"
    key_note = "configured" if config.llm_api_key else "empty (required for non-local LLM endpoints)"
    print(f"  [OK] quality:default={config.default_quality} theme={config.default_theme} encoder={config.video_encoder}")
    print(
        f"  [OK] tts:provider={config.tts_provider} vieneu_device={config.vieneu_device} "
        f"vieneu_batch_size={config.vieneu_batch_size} "
        f"vieneu_voice={config.vieneu_voice or 'default'} edge_voice={config.tts_voice}"
    )
    print(f"  [{llm_status}] llm:{config.llm_base_url} model={config.llm_model} key={key_note}")
    return 0 if all_ok else 1


def _list_voices() -> int:
    config = load_config()
    rows = list_vieneu_voices(device=config.vieneu_device)
    print("Available VieNeu-TTS v3 Turbo preset voices:")
    for voice_id, description, is_default in rows:
        tag = " [default]" if is_default else ""
        print(f"  - {voice_id}{tag}: {description}")
    return 0


def _print_summary(result: PipelineResult) -> None:
    print("\nCompleted pipeline run:")
    print(f"  Run dir:      {result.run_dir}")
    print(f"  Final MP4:    {result.final_video_path}")
    print(f"  Subtitles:    {result.subtitle_path}")
    print(f"  Scene script: {result.scene_path}")
    print(f"  Render tries: {result.attempts}")
    print("  Segment timings:")
    for audio, rendered in zip(result.audio_timings, result.actual_timeline, strict=True):
        print(
            f"    - {rendered.id}: start={rendered.start_time:.2f}s end={rendered.end_time:.2f}s "
            f"(audio={audio.audio_duration:.2f}s, anim={rendered.animation_duration:.2f}s, "
            f"wait_added={rendered.wait_added:.2f}s)"
        )


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="learnstep-video",
        description="Experimental Question -> LLM (Manim + Narration) -> TTS -> FFmpeg pipeline.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("doctor", help="Verify FFmpeg, LaTeX, dvisvgm, Manim, VieNeu CUDA, edge-tts, gTTS, and LLM.")
    sub.add_parser("voices", help="List available VieNeu-TTS v3 Turbo preset Vietnamese voices.")

    demo_p = sub.add_parser("demo", help="Run the built-in Vietnamese Calculus demo without calling an LLM.")
    demo_p.add_argument("--quality", choices=("l", "m", "h"), default=None, help="Manim render quality.")
    demo_p.add_argument("--theme", choices=("dark", "light"), default=None, help="Video background theme.")
    demo_p.add_argument("--voice", default=None, help="TTS voice name (VieNeu preset or edge-tts voice).")
    demo_p.add_argument("--tts-provider", choices=("auto", "vieneu", "edge", "gtts"), default=None, help="TTS provider mode.")
    demo_p.add_argument("--output-dir", type=Path, default=None, help="Explicit output directory for this run.")
    demo_p.add_argument("--softsub", action="store_true", help="Mux SRT as soft subtitle track instead of burn-in.")

    gen_p = sub.add_parser("generate", help="Generate a narrated Manim video from a question or saved script JSON.")
    gen_p.add_argument("question", nargs="?", default=None, help="STEM question to explain.")
    gen_p.add_argument("--from-script", type=Path, default=None, help="Load an existing VideoScript JSON file.")
    gen_p.add_argument("--quality", choices=("l", "m", "h"), default=None, help="Manim render quality.")
    gen_p.add_argument("--theme", choices=("dark", "light"), default=None, help="Video background theme.")
    gen_p.add_argument("--voice", default=None, help="TTS voice name (VieNeu preset or edge-tts voice).")
    gen_p.add_argument("--tts-provider", choices=("auto", "vieneu", "edge", "gtts"), default=None, help="TTS provider mode.")
    gen_p.add_argument("--output-dir", type=Path, default=None, help="Explicit output directory for this run.")
    gen_p.add_argument("--max-retries", type=int, default=None, help="Maximum RITL repair retries.")
    gen_p.add_argument("--no-review", action="store_true", help="Skip pre-render LLM factual/spatial review pass.")
    gen_p.add_argument("--softsub", action="store_true", help="Mux SRT as soft subtitle track instead of burn-in.")

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)

    if args.command == "doctor":
        return _check_doctor()
    if args.command == "voices":
        return _list_voices()

    config = load_config()
    if args.command == "demo":
        run_dir = args.output_dir or create_run_dir(config.output_root, run_id=None)
        result = run_pipeline(
            config,
            script=build_demo_script(),
            quality=args.quality,
            theme=args.theme,
            voice=args.voice,
            tts_provider=args.tts_provider,
            hardsub=not args.softsub,
            max_retries=0,
            run_dir=run_dir,
            progress=print,
        )
        _print_summary(result)
        return 0

    if args.command == "generate":
        loaded_script: VideoScript | None = None
        if args.from_script is not None:
            raw = json.loads(args.from_script.read_text(encoding="utf-8"))
            loaded_script = VideoScript.model_validate(raw)
        elif not args.question:
            parser.error("Provide either a question or --from-script <path>.")

        run_dir = args.output_dir or create_run_dir(config.output_root, run_id=None)
        result = run_pipeline(
            config,
            question=args.question,
            script=loaded_script,
            quality=args.quality,
            theme=args.theme,
            voice=args.voice,
            tts_provider=args.tts_provider,
            hardsub=not args.softsub,
            max_retries=args.max_retries,
            review_script=False if args.no_review else None,
            run_dir=run_dir,
            progress=print,
        )
        _print_summary(result)
        return 0

    return 2


if __name__ == "__main__":
    sys.exit(main())
