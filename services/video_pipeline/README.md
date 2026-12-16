# LearnStep Experimental Video Pipeline

Standalone Python CLI prototype implementing a segment-synchronized video generation pipeline:

`Question -> LLM (structured VideoScript JSON) -> edge-tts per segment -> ffprobe duration -> dynamic self.wait(...) via GeneratedLessonScene -> Manim CLI render (with RITL retries) -> FFmpeg audio concat + SRT subtitles -> final.mp4`

## Prerequisites

- Python 3.12 (managed via `uv sync --python 3.12`)
- `ffmpeg` and `ffprobe` on `PATH`
- LaTeX (`latex` + `dvisvgm`) for Manim `MathTex` rendering

## Setup

```powershell
cd services/video_pipeline
uv sync --python 3.12
Copy-Item .env.example .env
```

Edit `.env` with your OpenAI-compatible LLM credentials (`VIDEO_LLM_BASE_URL`, `VIDEO_LLM_API_KEY`, `VIDEO_LLM_MODEL`) when using `generate`.

## Usage

Check local tools, CUDA GPU, and environment configuration:

```powershell
uv run learnstep-video doctor
uv run learnstep-video voices
```

Run the built-in offline Vietnamese Calculus demo (defaults to `vieneu` local TTS and `-qh` 1080p60):

```powershell
uv run learnstep-video demo
```

Generate a video from a question using your configured LLM:

```powershell
uv run learnstep-video generate "Giải thích ý nghĩa hình học của đạo hàm tại một điểm"
```

Select a preset VieNeu voice or fall back to another TTS provider (`vieneu`, `auto`, `edge`, `gtts`):

```powershell
uv run learnstep-video generate "Giải thích ý nghĩa hình học của đạo hàm tại một điểm" --voice "Trúc Ly" --quality h
uv run learnstep-video generate --from-script path/to/script.json --tts-provider auto --quality m
```

## How Timing Sync Works

1. Each segment in `script.json` carries a spoken `narration` and Manim body `code`.
2. `tts.py` synthesizes one MP3 per segment, measures exact `audio_duration` using `ffprobe`, and writes `timings.json` with `target_duration = audio_duration + VIDEO_SEGMENT_GAP_SEC`.
3. `scene_builder.py` wraps every segment in `_run_segment(...)` inside `GeneratedLessonScene`, measures `self.time` before and after the animations, and automatically inserts `self.wait(target_duration - animation_duration)` when needed.
4. During rendering, Manim records exact segment timestamps to `actual_timeline.json`.
5. `composer.py` pads and concatenates segment audio to match those exact slots and generates `subtitles.srt` aligned to each segment's start time and speech duration.

## Checks

```powershell
uv run ruff check src tests
uv run pytest -v
```
