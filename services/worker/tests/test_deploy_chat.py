from dataclasses import replace

import httpx
import pytest

from study_worker.config import DEEPSEEK_FLASH, Settings
from study_worker.deploy_chat import CHAT_URL, generate
from study_worker.openrouter import OpenRouterModels, OutputLimit, ProviderError


def test_deepseek_uses_deploy_credentials_and_retains_truncated_content(monkeypatch):
    def post(url, *, headers, json, timeout):
        assert url == CHAT_URL
        assert headers == {"Authorization": "Bearer deploy-test-key"}
        assert json == {
            "model": DEEPSEEK_FLASH, "messages": prompt, "stream": False,
            "max_completion_tokens": 4096, "reasoning_effort": "medium", "temperature": 0.2,
        }
        return httpx.Response(200, json={"choices": [{
            "message": {"content": "Phần trả lời [S1]", "reasoning_content": "hidden"},
            "finish_reason": "length",
        }]})

    prompt = [{"role": "user", "content": "Đạo hàm là gì?"}]
    monkeypatch.setattr("study_worker.deploy_chat.httpx.post", post)
    model = OpenRouterModels.__new__(OpenRouterModels)
    model.settings = replace(Settings("db", "storage", "key", "vectors", "key"),
                             chat_model=DEEPSEEK_FLASH, deploy_api_key="deploy-test-key",
                             openrouter_key="embedding-test-key")
    stream = model.generate(prompt)
    assert next(stream) == "Phần trả lời [S1]"
    with pytest.raises(OutputLimit):
        next(stream)
    assert model.last_generation_provider == "deploy"


def test_deploy_reasoning_effort_research_none_and_medium_to_low_fallback(monkeypatch):
    calls = []

    def post(url, *, headers, json, timeout):
        calls.append(json)
        if json["reasoning_effort"] == "medium":
            return httpx.Response(422, json={"error": "unsupported reasoning_effort"})
        return httpx.Response(200, json={"choices": [{
            "message": {"content": "Ok"},
            "finish_reason": "stop",
        }]})

    monkeypatch.setattr("study_worker.deploy_chat.httpx.post", post)
    out = list(generate("deploy-test-key", [{"role": "user", "content": "hi"}], research=True))
    assert out == ["Ok"]
    assert [c["reasoning_effort"] for c in calls] == ["medium", "low"]
    assert calls[0]["max_completion_tokens"] == 8192

    calls.clear()
    out_none = list(generate("deploy-test-key", [{"role": "user", "content": "hi"}], reasoning_effort="none"))
    assert out_none == ["Ok"]
    assert calls[0]["reasoning_effort"] == "none"
    assert calls[0]["max_completion_tokens"] == 2048

    calls.clear()
    out_custom = list(
        generate(
            "deploy-test-key",
            [{"role": "user", "content": "hi"}],
            reasoning_effort="low",
            max_output_tokens=12288,
        )
    )
    assert out_custom == ["Ok"]
    assert calls[0]["reasoning_effort"] == "low"
    assert calls[0]["max_completion_tokens"] == 12288


def test_deploy_429_respects_clamped_retry_after_and_is_retryable(monkeypatch):
    monkeypatch.setattr(
        "study_worker.deploy_chat.httpx.post",
        lambda *_args, **_kwargs: httpx.Response(429, headers={"Retry-After": "95"}),
    )
    with pytest.raises(ProviderError) as err:
        list(generate("deploy-test-key", [{"role": "user", "content": "hi"}]))
    assert err.value.permanent is False
    assert err.value.retry_after == 95

    monkeypatch.setattr(
        "study_worker.deploy_chat.httpx.post",
        lambda *_args, **_kwargs: httpx.Response(429, headers={"Retry-After": "999"}),
    )
    with pytest.raises(ProviderError) as clamped:
        list(generate("deploy-test-key", [{"role": "user", "content": "hi"}]))
    assert clamped.value.permanent is False
    assert clamped.value.retry_after == 300


def test_deploy_chat_formats_multimodal_question_images(monkeypatch):
    seen = []

    def post(url, *, headers, json, timeout):
        seen.append(json)
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": "x = 3"}, "finish_reason": "stop"}]},
        )

    monkeypatch.setattr("study_worker.deploy_chat.httpx.post", post)
    out = list(
        generate(
            "deploy-test-key",
            [
                {"role": "system", "content": "Tutor"},
                {"role": "user", "content": "Giải phương trình"},
            ],
            question_images=["abc123", ("png456", "image/png")],
        )
    )
    assert out == ["x = 3"]
    last_msg = seen[0]["messages"][-1]
    assert last_msg["role"] == "user"
    assert last_msg["content"] == [
        {"type": "text", "text": "Giải phương trình"},
        {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,abc123"}},
        {"type": "image_url", "image_url": {"url": "data:image/png;base64,png456"}},
    ]


def test_deploy_empty_content_with_reasoning_retries_with_none_and_8192_tokens(monkeypatch):
    seen = []

    def post(url, *, headers, json, timeout):
        seen.append(json)
        if len(seen) == 1:
            return httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "message": {"content": None, "reasoning_content": "long reasoning"},
                            "finish_reason": "length",
                        }
                    ]
                },
            )
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": "Câu 1: A?"}, "finish_reason": "stop"}]},
        )

    monkeypatch.setattr("study_worker.deploy_chat.httpx.post", post)
    out = list(
        generate(
            "deploy-test-key",
            [{"role": "user", "content": "Soạn 20 câu"}],
            reasoning_effort="low",
            max_output_tokens=16384,
        )
    )
    assert out == ["Câu 1: A?"]
    assert len(seen) == 2
    assert seen[0]["reasoning_effort"] == "low"
    assert seen[0]["max_completion_tokens"] == 16384
    assert seen[1]["reasoning_effort"] == "none"
    assert seen[1]["max_completion_tokens"] == 8192
