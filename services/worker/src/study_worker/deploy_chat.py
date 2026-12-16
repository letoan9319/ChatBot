"""DeepSeek chat on Deploy.com, with credentials separate from embeddings."""

import logging

import httpx

from .config import (
    DEEPSEEK_FLASH,
    DEPLOY_CHAT_OUTPUT_TOKENS,
    DEPLOY_RESEARCH_OUTPUT_TOKENS,
    RESEARCH_OUTPUT_TOKENS,
)
from .openrouter import OutputLimit, ProviderError

LOG = logging.getLogger("study_worker")
CHAT_URL = "https://api-cdn.deploy.com/api/v1/chat/completions"


def generate(
    api_key,
    messages,
    *,
    research=False,
    model=DEEPSEEK_FLASH,
    chat_url=None,
    reasoning_effort="medium",
    max_output_tokens=None,
):
    if not api_key:
        raise ProviderError("Worker chưa được cấu hình DEPLOY_API_KEY.", permanent=True)

    effort = (reasoning_effort or "medium").strip().lower()
    if max_output_tokens is not None:
        max_tokens = int(max_output_tokens)
    elif effort == "none":
        max_tokens = RESEARCH_OUTPUT_TOKENS if research else 2048
    else:
        max_tokens = DEPLOY_RESEARCH_OUTPUT_TOKENS if research else DEPLOY_CHAT_OUTPUT_TOKENS

    target_url = chat_url or CHAT_URL
    headers = {"Authorization": f"Bearer {api_key}"}

    def _post(selected_effort: str):
        return httpx.post(
            target_url,
            headers=headers,
            json={
                "model": model or DEEPSEEK_FLASH,
                "messages": messages,
                "stream": False,
                "max_completion_tokens": max_tokens,
                "reasoning_effort": selected_effort,
                "temperature": 0.2,
            },
            timeout=httpx.Timeout(150, connect=15),
        )

    response = _post(effort)
    if effort == "medium" and response.status_code in (400, 422):
        LOG.warning("deploy_reasoning_effort_fallback from=medium to=low status=%d", response.status_code)
        response = _post("low")
    if not response.is_success:
        status = response.status_code
        if status == 429:
            try:
                delay = min(300, max(15, int(response.headers.get("retry-after", "60"))))
            except ValueError:
                delay = 60
            raise ProviderError(
                "Deploy.com tạm thời từ chối hoặc vượt hạn mức yêu cầu (HTTP 429).",
                permanent=False,
                retry_after=delay,
            )
        raise ProviderError(
            f"Deploy.com từ chối yêu cầu sinh câu trả lời (HTTP {status}).",
            permanent=status in (400, 401, 402, 403, 404, 422),
        )
    try:
        choice = response.json()["choices"][0]
        content = choice["message"]["content"]
        reason = choice["finish_reason"]
    except (KeyError, ValueError, IndexError, TypeError):
        raise ProviderError("Deploy.com trả về phản hồi không hợp lệ.") from None
    if not isinstance(content, str) or not content.strip() or reason not in ("stop", "length"):
        raise ProviderError("Deploy.com chưa hoàn thành câu trả lời.")
    yield content
    if reason == "length":
        raise OutputLimit()
