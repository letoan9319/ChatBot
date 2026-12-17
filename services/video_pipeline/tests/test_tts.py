"""Tests for TTS language inference, caching, VieNeu-TTS batching, and fallbacks."""

import json
from pathlib import Path

import pytest

from video_pipeline.models import SegmentSpec, VideoScript
from video_pipeline import tts


def _sample_script() -> VideoScript:
    return VideoScript(
        title="TTS Test",
        segments=[
            SegmentSpec(id="seg_1", narration="Đoạn một", code="self.wait(1)"),
            SegmentSpec(id="seg_2", narration="Đoạn hai", code="self.wait(1)"),
        ],
    )


def test_infer_gtts_lang() -> None:
    assert tts.infer_gtts_lang("vi-VN-HoaiMyNeural") == "vi"
    assert tts.infer_gtts_lang("en-US-AriaNeural") == "en"
    assert tts.infer_gtts_lang("") == "vi"


def test_split_narration_sentences_preserves_decimals() -> None:
    text = "Số pi xấp xỉ 3.14 trong hình học. Tiếp theo ta xét x bằng 2.5; rồi kết luận!"
    assert tts.split_narration_sentences(text) == [
        "Số pi xấp xỉ 3.14 trong hình học.",
        "Tiếp theo ta xét x bằng 2.5;",
        "rồi kết luận!",
    ]


def test_vieneu_loads_engine_once_and_reuses_cache(tmp_path: Path, monkeypatch) -> None:
    created_engines: list[object] = []
    infer_calls: list[tuple[str, float]] = []

    class FakeVieneuEngine:
        sample_rate = 10

        def __init__(self) -> None:
            self.closed = False

        def get_preset_voice(self, name: str):
            return {"name": name}

        def infer(self, *, text: str, voice=None, temperature: float = 0.8, **kwargs):
            infer_calls.append((text, temperature))
            return [0.1] * 10

        def save(self, audio, out_path: str) -> None:
            assert out_path.endswith(".part.wav")
            Path(out_path).write_bytes(b"RIFF-fake-wav")

        def close(self) -> None:
            self.closed = True

    def fake_create(device: str):
        eng = FakeVieneuEngine()
        created_engines.append(eng)
        return eng

    monkeypatch.setattr(tts, "_create_vieneu_engine", fake_create)
    monkeypatch.setattr(tts, "probe_duration", lambda p: 2.2)

    script = VideoScript(
        title="Sentence Test",
        segments=[
            SegmentSpec(id="seg_1", narration="Câu một. Câu hai.", code="self.wait(1)"),
            SegmentSpec(id="seg_2", narration="Đoạn hai.", code="self.wait(1)"),
        ],
    )
    timings, timings_path = tts.synthesize_all_segments(
        script,
        tmp_path,
        voice="vi-VN-HoaiMyNeural",
        rate="+0%",
        gap_sec=0.35,
        provider="vieneu",
        vieneu_voice="Trúc Ly",
        vieneu_device="cuda",
        vieneu_temperature=0.45,
    )

    assert len(created_engines) == 1
    assert created_engines[0].closed is True
    assert infer_calls == [("Câu một.", 0.45), ("Câu hai.", 0.45), ("Đoạn hai.", 0.45)]
    assert len(timings) == 2
    assert len(timings[0].sentence_timings) == 2
    assert timings[0].sentence_timings[0].text == "Câu một."
    assert timings[0].sentence_timings[1].text == "Câu hai."
    assert timings[0].sentence_timings[0].end_offset < timings[0].sentence_timings[1].start_offset
    payload = json.loads(timings_path.read_text(encoding="utf-8"))
    assert payload["provider"] == "vieneu"
    assert len(payload["segments"][0]["sentence_timings"]) == 2
    assert list((tmp_path / "audio").glob("*.part.*")) == []

    # Second run with identical text and voice uses cache and restores sentence_timings without loading engine.
    timings_cached, _ = tts.synthesize_all_segments(
        script,
        tmp_path,
        voice="vi-VN-HoaiMyNeural",
        rate="+0%",
        gap_sec=0.35,
        provider="vieneu",
        vieneu_voice="Trúc Ly",
        vieneu_device="cuda",
        vieneu_temperature=0.45,
    )
    assert len(created_engines) == 1
    assert len(infer_calls) == 3
    assert [s.text for s in timings_cached[0].sentence_timings] == ["Câu một.", "Câu hai."]


def test_auto_mode_falls_back_vieneu_to_edge_to_gtts_consistently(tmp_path: Path, monkeypatch) -> None:
    edge_calls: list[str] = []
    gtts_calls: list[tuple[str, str]] = []

    def failing_vieneu(*args, **kwargs):
        raise RuntimeError("vieneu model load error")

    async def fake_edge(text: str, output_path: Path, voice: str, rate: str, **kwargs) -> Path:
        edge_calls.append(text)
        if text == "Đoạn một":
            output_path.parent.mkdir(parents=True, exist_ok=True)
            output_path.write_bytes(b"edge-audio-1")
            return output_path
        raise RuntimeError("close code 1006")

    def fake_gtts(text: str, output_path: Path, lang: str) -> Path:
        gtts_calls.append((text, lang))
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_bytes(b"gtts-audio")
        return output_path

    monkeypatch.setattr(tts, "_synthesize_vieneu_sequential", failing_vieneu)
    monkeypatch.setattr(tts, "synthesize_edge_segment_async", fake_edge)
    monkeypatch.setattr(tts, "synthesize_gtts_segment", fake_gtts)
    monkeypatch.setattr(tts, "probe_duration", lambda p: 2.5)

    messages: list[str] = []
    timings, timings_path = tts.synthesize_all_segments(
        _sample_script(),
        tmp_path,
        voice="vi-VN-HoaiMyNeural",
        rate="+0%",
        gap_sec=0.35,
        provider="auto",
        delay_sec=0.0,
        progress=messages.append,
    )

    assert len(edge_calls) == 2
    assert gtts_calls == [("Đoạn một", "vi"), ("Đoạn hai", "vi")]
    assert len(timings) == 2
    payload = json.loads(timings_path.read_text(encoding="utf-8"))
    assert payload["provider"] == "gtts"
    assert list((tmp_path / "audio").glob("*.part.*")) == []
    assert any("VieNeu-TTS failed" in msg for msg in messages)
    assert any("falling back to gTTS" in msg for msg in messages)


def test_gtts_cache_skips_existing_valid_segment(tmp_path: Path, monkeypatch) -> None:
    calls: list[str] = []

    def fake_gtts(text: str, output_path: Path, lang: str) -> Path:
        calls.append(text)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_bytes(b"gtts-audio")
        return output_path

    monkeypatch.setattr(tts, "synthesize_gtts_segment", fake_gtts)
    monkeypatch.setattr(tts, "probe_duration", lambda p: 1.8)

    script = _sample_script()
    tts.synthesize_all_segments(
        script,
        tmp_path,
        voice="vi-VN-HoaiMyNeural",
        rate="+0%",
        gap_sec=0.35,
        provider="gtts",
        delay_sec=0.0,
    )
    assert calls == ["Đoạn một", "Đoạn hai"]

    tts.synthesize_all_segments(
        script,
        tmp_path,
        voice="vi-VN-HoaiMyNeural",
        rate="+0%",
        gap_sec=0.35,
        provider="gtts",
        delay_sec=0.0,
    )
    assert calls == ["Đoạn một", "Đoạn hai"]


def test_edge_only_mode_raises_on_failure(tmp_path: Path, monkeypatch) -> None:
    async def failing_edge(text: str, output_path: Path, voice: str, rate: str, **kwargs) -> Path:
        raise RuntimeError("close code 1006")

    def fail_if_called(*args, **kwargs):
        raise AssertionError("gTTS must not be called when provider='edge'")

    monkeypatch.setattr(tts, "synthesize_edge_segment_async", failing_edge)
    monkeypatch.setattr(tts, "synthesize_gtts_segment", fail_if_called)

    with pytest.raises(tts.TTSError, match="edge-tts synthesis failed"):
        tts.synthesize_all_segments(
            _sample_script(),
            tmp_path,
            voice="vi-VN-HoaiMyNeural",
            rate="+0%",
            gap_sec=0.35,
            provider="edge",
            delay_sec=0.0,
        )


def test_vieneu_uses_infer_batch_across_segments_and_handles_oom_fallback(tmp_path: Path, monkeypatch) -> None:
    batch_calls: list[tuple[list[str], int]] = []
    single_calls: list[str] = []

    class BatchedVieneuEngine:
        sample_rate = 10
        backend = "pytorch"

        def get_preset_voice(self, name: str):
            return {"name": name}

        def infer_batch(self, texts, *, voice=None, batch_size=None, **kwargs):
            batch_calls.append((list(texts), int(batch_size or 1)))
            if len(batch_calls) == 1 and int(batch_size or 1) > 2:
                raise RuntimeError("CUDA out of memory")
            return [[0.2] * 10 for _ in texts]

        def infer(self, *, text: str, **kwargs):
            single_calls.append(text)
            return [0.1] * 10

        def save(self, audio, out_path: str) -> None:
            Path(out_path).write_bytes(b"RIFF-fake-wav")

        def close(self) -> None:
            pass

    monkeypatch.setattr(tts, "_create_vieneu_engine", lambda _dev: BatchedVieneuEngine())
    monkeypatch.setattr(tts, "_resolve_vieneu_device", lambda _dev: "cuda")
    monkeypatch.setattr(tts, "probe_duration", lambda _p: 2.0)

    script = VideoScript(
        title="Batch Test",
        segments=[
            SegmentSpec(id="seg_1", narration="Một. Hai.", code="self.wait(1)"),
            SegmentSpec(id="seg_2", narration="Ba. Bốn.", code="self.wait(1)"),
        ],
    )
    messages: list[str] = []
    timings, _ = tts.synthesize_all_segments(
        script,
        tmp_path,
        voice="",
        rate="+0%",
        gap_sec=0.35,
        provider="vieneu",
        vieneu_device="cuda",
        vieneu_batch_size=4,
        progress=messages.append,
    )

    assert batch_calls == [
        (["Một.", "Hai.", "Ba.", "Bốn."], 4),
        (["Một.", "Hai.", "Ba.", "Bốn."], 2),
    ]
    assert single_calls == []
    assert [len(t.sentence_timings) for t in timings] == [2, 2]
    assert any("backend=pytorch, device=cuda, batch_size=4" in m for m in messages)

    # Persistent OOM even at batch_size=2 falls back cleanly to single engine.infer calls.
    class AlwaysOOMBatchEngine(BatchedVieneuEngine):
        def infer_batch(self, texts, *, batch_size=None, **kwargs):
            raise RuntimeError("CUDA out of memory")

    monkeypatch.setattr(tts, "_create_vieneu_engine", lambda _dev: AlwaysOOMBatchEngine())
    tts.synthesize_all_segments(
        script,
        tmp_path / "oom_fallback",
        voice="",
        rate="+0%",
        gap_sec=0.35,
        provider="vieneu",
        vieneu_device="cuda",
        vieneu_batch_size=4,
    )
    assert single_calls == ["Một.", "Hai.", "Ba.", "Bốn."]


def test_create_vieneu_engine_forces_pytorch_backend_on_cuda(monkeypatch) -> None:
    import sys
    import types

    seen_calls: list[dict] = []

    def fake_vieneu(**kwargs):
        seen_calls.append(kwargs)
        return object()

    monkeypatch.setattr(tts, "_resolve_vieneu_device", lambda _d: "cuda")
    monkeypatch.setitem(sys.modules, "vieneu", types.SimpleNamespace(Vieneu=fake_vieneu))

    tts._create_vieneu_engine("cuda")
    assert seen_calls == [{"mode": "v3turbo", "device": "cuda", "backend": "pytorch"}]
