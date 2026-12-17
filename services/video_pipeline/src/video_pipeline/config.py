"""Configuration loader for the experimental video pipeline."""

from dataclasses import dataclass, field
import os
from pathlib import Path

from dotenv import load_dotenv

PIPELINE_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = Path(__file__).resolve().parents[4]
VALID_QUALITIES = ("l", "m", "h")
VALID_TTS_PROVIDERS = ("auto", "vieneu", "edge", "gtts")
VALID_VIENEU_DEVICES = ("cuda", "cpu")
VALID_VIDEO_ENCODERS = ("auto", "nvenc", "cpu")
VALID_VIDEO_THEMES = ("dark", "light")
VALID_REASONING_EFFORTS = ("", "none", "low", "medium", "high", "max")


@dataclass(frozen=True)
class PipelineConfig:
    """Runtime settings for LLM, TTS, Manim rendering, and output paths."""

    llm_base_url: str = "https://openrouter.ai/api/v1"
    llm_api_key: str = field(default="", repr=False)
    llm_model: str = "qwen/qwen3-coder:free"
    llm_reasoning_effort: str = "medium"
    llm_timeout_sec: float = 120.0
    llm_temperature: float = 0.2
    tts_provider: str = "vieneu"
    vieneu_voice: str = ""
    vieneu_device: str = "cuda"
    vieneu_batch_size: int = 8
    vieneu_temperature: float = 0.45
    vieneu_top_p: float = 0.9
    vieneu_repetition_penalty: float = 1.2
    video_encoder: str = "auto"
    default_theme: str = "dark"
    tts_voice: str = "vi-VN-HoaiMyNeural"
    tts_rate: str = "+0%"
    tts_delay_sec: float = 0.6
    segment_gap_sec: float = 0.35
    max_retries: int = 2
    enable_script_review: bool = True
    default_quality: str = "h"
    output_root: Path = REPO_ROOT / "output" / "video_pipeline"

    @property
    def llm_configured(self) -> bool:
        return bool(self.llm_base_url.strip() and self.llm_model.strip() and self.llm_api_key.strip())


def _parse_float(raw: str | None, default: float) -> float:
    if raw is None or not raw.strip():
        return default
    return float(raw.strip())


def _parse_int(raw: str | None, default: int) -> int:
    if raw is None or not raw.strip():
        return default
    return int(raw.strip())


def _parse_bool(raw: str | None, default: bool) -> bool:
    if raw is None or not raw.strip():
        return default
    lowered = raw.strip().lower()
    if lowered in ("1", "true", "yes", "on"):
        return True
    if lowered in ("0", "false", "no", "off"):
        return False
    return default


def load_config(env_path: Path | None = None) -> PipelineConfig:
    """Load configuration from services/video_pipeline/.env, repo root .env, and process env."""
    if env_path is not None:
        if env_path.is_file():
            load_dotenv(env_path, override=False)
    else:
        for candidate in (PIPELINE_ROOT / ".env", REPO_ROOT / ".env"):
            if candidate.is_file():
                load_dotenv(candidate, override=False)

    quality = os.environ.get("VIDEO_DEFAULT_QUALITY", "h").strip().lower() or "h"
    if quality not in VALID_QUALITIES:
        raise ValueError(f"VIDEO_DEFAULT_QUALITY must be one of {VALID_QUALITIES}, got {quality!r}.")

    tts_provider = os.environ.get("VIDEO_TTS_PROVIDER", "vieneu").strip().lower() or "vieneu"
    if tts_provider not in VALID_TTS_PROVIDERS:
        raise ValueError(f"VIDEO_TTS_PROVIDER must be one of {VALID_TTS_PROVIDERS}, got {tts_provider!r}.")

    vieneu_device = os.environ.get("VIDEO_VIENEU_DEVICE", "cuda").strip().lower() or "cuda"
    if vieneu_device not in VALID_VIENEU_DEVICES:
        raise ValueError(f"VIDEO_VIENEU_DEVICE must be one of {VALID_VIENEU_DEVICES}, got {vieneu_device!r}.")

    vieneu_batch_size = max(1, min(32, _parse_int(os.environ.get("VIDEO_VIENEU_BATCH_SIZE"), 8)))

    video_encoder = os.environ.get("VIDEO_ENCODER", "auto").strip().lower() or "auto"
    if video_encoder not in VALID_VIDEO_ENCODERS:
        raise ValueError(f"VIDEO_ENCODER must be one of {VALID_VIDEO_ENCODERS}, got {video_encoder!r}.")

    default_theme = os.environ.get("VIDEO_DEFAULT_THEME", "dark").strip().lower() or "dark"
    if default_theme not in VALID_VIDEO_THEMES:
        raise ValueError(f"VIDEO_DEFAULT_THEME must be one of {VALID_VIDEO_THEMES}, got {default_theme!r}.")

    output_raw = os.environ.get("VIDEO_OUTPUT_ROOT", "").strip()
    output_root = Path(output_raw).expanduser() if output_raw else (REPO_ROOT / "output" / "video_pipeline")

    vieneu_temp = max(0.1, min(1.0, _parse_float(os.environ.get("VIDEO_VIENEU_TEMPERATURE"), 0.45)))
    vieneu_top_p = max(0.1, min(1.0, _parse_float(os.environ.get("VIDEO_VIENEU_TOP_P"), 0.9)))
    vieneu_rep_pen = max(1.0, min(1.5, _parse_float(os.environ.get("VIDEO_VIENEU_REPETITION_PENALTY"), 1.2)))

    raw_effort = os.environ.get("VIDEO_LLM_REASONING_EFFORT")
    reasoning_effort = "medium" if raw_effort is None else raw_effort.strip().lower()
    if reasoning_effort not in VALID_REASONING_EFFORTS:
        raise ValueError(
            f"VIDEO_LLM_REASONING_EFFORT must be one of {VALID_REASONING_EFFORTS}, got {reasoning_effort!r}."
        )

    return PipelineConfig(
        llm_base_url=os.environ.get("VIDEO_LLM_BASE_URL", "https://openrouter.ai/api/v1").strip().rstrip("/"),
        llm_api_key=os.environ.get("VIDEO_LLM_API_KEY", "").strip(),
        llm_model=os.environ.get("VIDEO_LLM_MODEL", "qwen/qwen3-coder:free").strip(),
        llm_reasoning_effort=reasoning_effort,
        llm_timeout_sec=_parse_float(os.environ.get("VIDEO_LLM_TIMEOUT_SEC"), 120.0),
        llm_temperature=_parse_float(os.environ.get("VIDEO_LLM_TEMPERATURE"), 0.2),
        tts_provider=tts_provider,
        vieneu_voice=os.environ.get("VIDEO_VIENEU_VOICE", "").strip(),
        vieneu_device=vieneu_device,
        vieneu_batch_size=vieneu_batch_size,
        vieneu_temperature=vieneu_temp,
        vieneu_top_p=vieneu_top_p,
        vieneu_repetition_penalty=vieneu_rep_pen,
        video_encoder=video_encoder,
        default_theme=default_theme,
        tts_voice=os.environ.get("VIDEO_TTS_VOICE", "vi-VN-HoaiMyNeural").strip() or "vi-VN-HoaiMyNeural",
        tts_rate=os.environ.get("VIDEO_TTS_RATE", "+0%").strip() or "+0%",
        tts_delay_sec=max(0.0, _parse_float(os.environ.get("VIDEO_TTS_DELAY_SEC"), 0.6)),
        segment_gap_sec=max(0.0, _parse_float(os.environ.get("VIDEO_SEGMENT_GAP_SEC"), 0.35)),
        max_retries=max(0, _parse_int(os.environ.get("VIDEO_MAX_RETRIES"), 2)),
        enable_script_review=_parse_bool(os.environ.get("VIDEO_ENABLE_SCRIPT_REVIEW"), True),
        default_quality=quality,
        output_root=output_root,
    )
