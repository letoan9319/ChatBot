"""Mocked end-to-end pipeline test verifying RITL recovery without reusing TTS."""

import json
from pathlib import Path

from video_pipeline.config import PipelineConfig
from video_pipeline.models import RenderedSegmentTiming, SegmentAudioTiming, SegmentSpec, VideoScript
from video_pipeline import pipeline
from video_pipeline.renderer import RenderError


class FakeLLMClient:
    def __init__(self, initial: VideoScript, repaired: VideoScript, reviewed: VideoScript | None = None) -> None:
        self._initial = initial
        self._reviewed = reviewed or initial
        self._repaired = repaired
        self.generate_calls = 0
        self.review_calls = 0
        self.repair_calls = 0

    def generate_script(self, question: str) -> VideoScript:
        self.generate_calls += 1
        return self._initial

    def review_script(self, question: str, script: VideoScript) -> VideoScript:
        self.review_calls += 1
        return self._reviewed

    def repair_script(self, script: VideoScript, error_log: str) -> VideoScript:
        self.repair_calls += 1
        return self._repaired


def test_run_pipeline_recovers_with_ritl_and_reuses_tts(tmp_path: Path, monkeypatch) -> None:
    initial_script = VideoScript(
        title="Test RITL",
        segments=[
            SegmentSpec(id="seg_1", narration="Đoạn một", code="self.play(Create(BadObject()))"),
        ],
    )
    repaired_script = VideoScript(
        title="Test RITL",
        segments=[
            SegmentSpec(id="seg_1", narration="Thay đổi không cần dùng", code="self.play(Create(Circle()))"),
        ],
    )
    fake_llm = FakeLLMClient(initial_script, repaired_script)

    tts_calls = 0
    render_calls = 0

    def fake_tts(script: VideoScript, run_dir: Path, *, voice: str, rate: str, gap_sec: float, **kwargs):
        nonlocal tts_calls
        tts_calls += 1
        audio_dir = run_dir / "audio"
        audio_dir.mkdir(parents=True, exist_ok=True)
        timings = []
        for idx, segment in enumerate(script.segments, start=1):
            audio_path = audio_dir / f"{idx:02d}_{segment.id}.mp3"
            audio_path.write_bytes(b"fake-mp3")
            timings.append(
                SegmentAudioTiming(
                    id=segment.id,
                    narration=segment.narration,
                    subtitle=segment.display_subtitle(),
                    audio_path=str(audio_path),
                    audio_duration=2.5,
                    target_duration=2.85,
                )
            )
        timings_path = run_dir / "timings.json"
        timings_path.write_text(
            json.dumps({"segments": [t.model_dump() for t in timings]}),
            encoding="utf-8",
        )
        return timings, timings_path

    def fake_render(scene_path: Path, run_dir: Path, *, quality: str = "l"):
        nonlocal render_calls
        render_calls += 1
        source = scene_path.read_text(encoding="utf-8")
        if "BadObject" in source:
            raise RenderError("NameError: name 'BadObject' is not defined")
        assert 'BG_COLOR = "#F8FAFC"' in source
        assert "self.camera.background_color = BG_COLOR" in source
        raw_mp4 = run_dir / "raw_video.mp4"
        raw_mp4.write_bytes(b"fake-mp4")
        timeline = [
            RenderedSegmentTiming(
                id="seg_1",
                start_time=0.0,
                end_time=2.9,
                animation_duration=1.0,
                wait_added=1.9,
                target_duration=2.85,
            ),
            RenderedSegmentTiming(
                id="seg_outro",
                start_time=2.9,
                end_time=5.8,
                animation_duration=1.0,
                wait_added=1.9,
                target_duration=2.85,
            ),
        ]
        (run_dir / "actual_timeline.json").write_text(
            json.dumps({"segments": [t.model_dump() for t in timeline]}),
            encoding="utf-8",
        )
        return raw_mp4, timeline

    def fake_master_audio(audio_timings, actual_timeline, output_path: Path, run_dir: Path) -> Path:
        output_path.write_bytes(b"fake-m4a")
        return output_path

    def fake_mux(
        raw_video: Path,
        master_audio: Path,
        srt_path: Path,
        output_path: Path,
        run_dir: Path,
        hardsub: bool = True,
        **kwargs,
    ) -> Path:
        assert srt_path.is_file()
        assert hardsub is True
        assert kwargs.get("encoder") == "auto"
        assert kwargs.get("theme") == "light"
        output_path.write_bytes(b"fake-final-mp4")
        return output_path

    monkeypatch.setattr(pipeline, "synthesize_all_segments", fake_tts)
    monkeypatch.setattr(pipeline, "render_scene", fake_render)
    monkeypatch.setattr(pipeline, "build_master_audio", fake_master_audio)
    monkeypatch.setattr(pipeline, "mux_video_audio_subtitles", fake_mux)

    config = PipelineConfig(output_root=tmp_path, max_retries=2)
    run_dir = tmp_path / "run_1"
    progress_lines: list[str] = []
    result = pipeline.run_pipeline(
        config,
        question="Ve hinh tron",
        run_dir=run_dir,
        theme="light",
        llm_client=fake_llm,
        progress=progress_lines.append,
    )

    assert fake_llm.generate_calls == 1
    assert fake_llm.review_calls == 1
    assert fake_llm.repair_calls == 1
    assert (run_dir / "attempts" / "draft_script.json").is_file()
    assert tts_calls == 1
    assert render_calls == 2
    assert result.attempts == 2
    assert result.audio_timings[0].narration == "Đoạn một"
    assert [t.id for t in result.audio_timings] == ["seg_1", "seg_outro"]
    assert (run_dir / "attempts" / "attempt_1_error.log").is_file()
    assert result.final_video_path.is_file()
    subtitle_text = result.subtitle_path.read_text(encoding="utf-8")
    assert "Đoạn một" in subtitle_text
    assert "Cảm ơn bạn đã theo dõi bài giảng" in subtitle_text
    assert "Chúc bạn học tập thật hiệu quả!" in subtitle_text
    assert any("[timing] stage=total" in line for line in progress_lines)


def test_run_pipeline_skips_review_when_disabled(tmp_path: Path, monkeypatch) -> None:
    script = VideoScript(
        title="No Review",
        segments=[SegmentSpec(id="seg_1", narration="Đoạn một", code="self.play(Create(Circle()))")],
    )
    fake_llm = FakeLLMClient(script, script)

    def fake_tts(script: VideoScript, run_dir: Path, **kwargs):
        audio_dir = run_dir / "audio"
        audio_dir.mkdir(parents=True, exist_ok=True)
        timings = []
        for idx, segment in enumerate(script.segments, start=1):
            audio_path = audio_dir / f"{idx:02d}_{segment.id}.wav"
            audio_path.write_bytes(b"wav")
            timings.append(
                SegmentAudioTiming(
                    id=segment.id,
                    narration=segment.narration,
                    subtitle=segment.display_subtitle(),
                    audio_path=str(audio_path),
                    audio_duration=2.0,
                    target_duration=2.35,
                )
            )
        timings_path = run_dir / "timings.json"
        timings_path.write_text(json.dumps({"segments": [t.model_dump() for t in timings]}), encoding="utf-8")
        return timings, timings_path

    def fake_render(scene_path: Path, run_dir: Path, *, quality: str = "l"):
        raw_mp4 = run_dir / "raw_video.mp4"
        raw_mp4.write_bytes(b"mp4")
        tl = [
            RenderedSegmentTiming(
                id="seg_1", start_time=0.0, end_time=2.35, animation_duration=1.0, wait_added=1.35, target_duration=2.35
            ),
            RenderedSegmentTiming(
                id="seg_outro", start_time=2.35, end_time=4.7, animation_duration=1.0, wait_added=1.35, target_duration=2.35
            ),
        ]
        (run_dir / "actual_timeline.json").write_text(
            json.dumps({"segments": [t.model_dump() for t in tl]}), encoding="utf-8"
        )
        return raw_mp4, tl

    def _touch(path: Path) -> Path:
        path.write_bytes(b"stub")
        return path

    monkeypatch.setattr(pipeline, "synthesize_all_segments", fake_tts)
    monkeypatch.setattr(pipeline, "render_scene", fake_render)
    monkeypatch.setattr(pipeline, "build_master_audio", lambda *a, **kw: _touch(a[2]))
    monkeypatch.setattr(pipeline, "mux_video_audio_subtitles", lambda *a, **kw: _touch(a[3]))

    config = PipelineConfig(output_root=tmp_path)
    run_dir = tmp_path / "run_no_rev"
    pipeline.run_pipeline(config, question="Test", review_script=False, run_dir=run_dir, llm_client=fake_llm)
    assert fake_llm.generate_calls == 1
    assert fake_llm.review_calls == 0
    assert not (run_dir / "attempts" / "draft_script.json").exists()


def test_openai_compat_client_sends_reasoning_effort_and_falls_back_to_low() -> None:
    import httpx
    from video_pipeline.llm import OpenAICompatClient

    seen_efforts = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        seen_efforts.append(body.get("reasoning_effort"))
        if body.get("reasoning_effort") == "medium":
            return httpx.Response(422, json={"error": "unsupported medium"})
        payload = json.dumps({
            "title": "Demo",
            "segments": [{"id": "seg_1", "narration": "Xin chào", "code": "self.play(Create(Circle()))"}],
        })
        return httpx.Response(200, json={"choices": [{"message": {"content": payload}}]})

    transport = httpx.MockTransport(handler)
    cfg = PipelineConfig(llm_api_key="test-key", llm_model="deepseek-ai/deepseek-v4.1-flash-1214")
    with httpx.Client(base_url="https://example.test/v1", transport=transport) as http_client:
        client = OpenAICompatClient(cfg, http_client=http_client)
        result = client.generate_script("Giải thích hình tròn")

    assert result.title == "Demo"
    assert seen_efforts == ["medium", "low"]
