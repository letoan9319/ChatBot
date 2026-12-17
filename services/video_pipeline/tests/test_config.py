"""Tests for .env discovery precedence in video_pipeline.config."""

from pathlib import Path

import pytest

from video_pipeline import config as config_mod


def _clear_video_env(monkeypatch) -> None:
    for key in (
        "VIDEO_LLM_BASE_URL",
        "VIDEO_LLM_API_KEY",
        "VIDEO_LLM_MODEL",
        "VIDEO_LLM_REASONING_EFFORT",
        "VIDEO_TTS_PROVIDER",
        "VIDEO_VIENEU_VOICE",
        "VIDEO_VIENEU_DEVICE",
        "VIDEO_VIENEU_BATCH_SIZE",
        "VIDEO_ENCODER",
        "VIDEO_DEFAULT_QUALITY",
        "VIDEO_OUTPUT_ROOT",
    ):
        monkeypatch.delenv(key, raising=False)


def test_load_config_falls_back_to_repo_root_env(tmp_path: Path, monkeypatch) -> None:
    _clear_video_env(monkeypatch)
    pipeline_dir = tmp_path / "services" / "video_pipeline"
    pipeline_dir.mkdir(parents=True)
    (tmp_path / ".env").write_text(
        "VIDEO_LLM_BASE_URL=https://example.test/v1\n"
        "VIDEO_LLM_API_KEY=root-test-key\n"
        "VIDEO_LLM_MODEL=root-test-model\n",
        encoding="utf-8",
    )

    monkeypatch.setattr(config_mod, "PIPELINE_ROOT", pipeline_dir)
    monkeypatch.setattr(config_mod, "REPO_ROOT", tmp_path)

    cfg = config_mod.load_config()
    assert cfg.llm_base_url == "https://example.test/v1"
    assert cfg.llm_api_key == "root-test-key"
    assert cfg.llm_model == "root-test-model"
    assert cfg.default_quality == "h"
    assert cfg.tts_provider == "vieneu"
    assert cfg.vieneu_device == "cuda"
    assert cfg.llm_configured is True


def test_load_config_prefers_pipeline_env_over_repo_root_env(tmp_path: Path, monkeypatch) -> None:
    _clear_video_env(monkeypatch)
    pipeline_dir = tmp_path / "services" / "video_pipeline"
    pipeline_dir.mkdir(parents=True)
    (tmp_path / ".env").write_text(
        "VIDEO_LLM_API_KEY=root-key\nVIDEO_LLM_MODEL=root-model\n",
        encoding="utf-8",
    )
    (pipeline_dir / ".env").write_text(
        "VIDEO_LLM_API_KEY=pipeline-key\n",
        encoding="utf-8",
    )

    monkeypatch.setattr(config_mod, "PIPELINE_ROOT", pipeline_dir)
    monkeypatch.setattr(config_mod, "REPO_ROOT", tmp_path)

    cfg = config_mod.load_config()
    assert cfg.llm_api_key == "pipeline-key"
    assert cfg.llm_model == "root-model"


def test_load_config_reads_tts_and_quality_overrides(tmp_path: Path, monkeypatch) -> None:
    _clear_video_env(monkeypatch)
    pipeline_dir = tmp_path / "services" / "video_pipeline"
    pipeline_dir.mkdir(parents=True)
    (pipeline_dir / ".env").write_text(
        "VIDEO_TTS_PROVIDER=auto\n"
        "VIDEO_VIENEU_VOICE=Trúc Ly\n"
        "VIDEO_VIENEU_DEVICE=cpu\n"
        "VIDEO_DEFAULT_QUALITY=m\n",
        encoding="utf-8",
    )

    monkeypatch.setattr(config_mod, "PIPELINE_ROOT", pipeline_dir)
    monkeypatch.setattr(config_mod, "REPO_ROOT", tmp_path)

    cfg = config_mod.load_config()
    assert cfg.tts_provider == "auto"
    assert cfg.vieneu_voice == "Trúc Ly"
    assert cfg.vieneu_device == "cpu"
    assert cfg.default_quality == "m"
    assert cfg.llm_reasoning_effort == "medium"


def test_load_config_reads_reasoning_effort_override(tmp_path: Path, monkeypatch) -> None:
    _clear_video_env(monkeypatch)
    pipeline_dir = tmp_path / "services" / "video_pipeline"
    pipeline_dir.mkdir(parents=True)
    (pipeline_dir / ".env").write_text("VIDEO_LLM_REASONING_EFFORT=low\n", encoding="utf-8")

    monkeypatch.setattr(config_mod, "PIPELINE_ROOT", pipeline_dir)
    monkeypatch.setattr(config_mod, "REPO_ROOT", tmp_path)

    cfg = config_mod.load_config()
    assert cfg.llm_reasoning_effort == "low"


def test_load_config_reads_batch_size_and_encoder_with_clamping(tmp_path: Path, monkeypatch) -> None:
    _clear_video_env(monkeypatch)
    pipeline_dir = tmp_path / "services" / "video_pipeline"
    pipeline_dir.mkdir(parents=True)
    monkeypatch.setattr(config_mod, "PIPELINE_ROOT", pipeline_dir)
    monkeypatch.setattr(config_mod, "REPO_ROOT", tmp_path)

    (pipeline_dir / ".env").write_text(
        "VIDEO_VIENEU_BATCH_SIZE=64\nVIDEO_ENCODER=nvenc\n",
        encoding="utf-8",
    )
    cfg = config_mod.load_config()
    assert cfg.vieneu_batch_size == 32
    assert cfg.video_encoder == "nvenc"

    monkeypatch.setenv("VIDEO_VIENEU_BATCH_SIZE", "0")
    monkeypatch.setenv("VIDEO_ENCODER", "cpu")
    cfg2 = config_mod.load_config()
    assert cfg2.vieneu_batch_size == 1
    assert cfg2.video_encoder == "cpu"

    monkeypatch.setenv("VIDEO_ENCODER", "unknown")
    with pytest.raises(ValueError, match="VIDEO_ENCODER"):
        config_mod.load_config()
