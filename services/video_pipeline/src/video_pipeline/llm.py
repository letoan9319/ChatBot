"""OpenAI-compatible LLM client with JSON extraction and RITL repair helpers."""

import json
import re
from urllib.parse import urlparse

import httpx

from .config import PipelineConfig
from .models import VideoScript
from .prompts import (
    REPAIR_SYSTEM_PROMPT,
    REVIEW_SYSTEM_PROMPT,
    SYSTEM_PROMPT,
    build_generation_prompt,
    build_repair_prompt,
    build_review_prompt,
)

THINK_BLOCK_RE = re.compile(r"<think>.*?</think>", flags=re.IGNORECASE | re.DOTALL)
FENCE_RE = re.compile(r"^```(?:json)?\s*\r?\n(.*?)\r?\n```\s*$", flags=re.IGNORECASE | re.DOTALL)


class LLMError(RuntimeError):
    """Raised when the LLM request or response parsing fails."""


def extract_json_payload(raw_text: str) -> str:
    """Strip reasoning blocks/markdown fences and extract the outermost JSON object."""
    cleaned = THINK_BLOCK_RE.sub("", raw_text or "").strip()
    fence_match = FENCE_RE.match(cleaned)
    if fence_match:
        cleaned = fence_match.group(1).strip()

    start = cleaned.find("{")
    if start == -1:
        raise LLMError("LLM response did not contain a JSON object.")

    depth = 0
    in_string = False
    escaped = False
    for idx in range(start, len(cleaned)):
        ch = cleaned[idx]
        if in_string:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_string = False
            continue
        if ch == '"':
            in_string = True
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return cleaned[start : idx + 1]

    raise LLMError("LLM response contained an unterminated JSON object.")


def merge_repaired_code(original: VideoScript, repaired: VideoScript) -> tuple[VideoScript, bool]:
    """Preserve original segment narrations/subtitles when IDs still match.

    Returns (merged_script, audio_needs_refresh).
    """
    orig_ids = [seg.id for seg in original.segments]
    new_ids = [seg.id for seg in repaired.segments]
    if orig_ids != new_ids:
        return repaired, True

    merged_segments = [
        orig_seg.model_copy(update={"code": new_seg.code})
        for orig_seg, new_seg in zip(original.segments, repaired.segments, strict=True)
    ]
    merged = original.model_copy(
        update={
            "symbol_ledger": repaired.symbol_ledger or original.symbol_ledger,
            "segments": merged_segments,
        }
    )
    return merged, False


def _is_local_url(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    return host in ("127.0.0.1", "localhost", "::1")


class OpenAICompatClient:
    """Minimal OpenAI-compatible chat completions client for script generation and repair."""

    def __init__(self, config: PipelineConfig, *, http_client: httpx.Client | None = None) -> None:
        self.config = config
        self._owns_client = http_client is None
        headers = {"Content-Type": "application/json"}
        if config.llm_api_key:
            headers["Authorization"] = f"Bearer {config.llm_api_key}"
        self._client = http_client or httpx.Client(
            base_url=config.llm_base_url,
            headers=headers,
            timeout=httpx.Timeout(config.llm_timeout_sec, connect=15.0),
        )

    def close(self) -> None:
        if self._owns_client:
            self._client.close()

    def __enter__(self) -> "OpenAICompatClient":
        return self

    def __exit__(self, *args: object) -> None:
        self.close()

    def _chat(self, system_prompt: str, user_prompt: str) -> str:
        if not self.config.llm_api_key and not _is_local_url(self.config.llm_base_url):
            raise LLMError(
                "Missing VIDEO_LLM_API_KEY for non-local endpoint. "
                "Set it in services/video_pipeline/.env or the environment."
            )

        payload = {
            "model": self.config.llm_model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": self.config.llm_temperature,
        }
        effort = (self.config.llm_reasoning_effort or "").strip().lower()
        if effort:
            payload["reasoning_effort"] = effort
        try:
            response = self._client.post("/chat/completions", json=payload)
            if effort == "medium" and response.status_code in (400, 422):
                response = self._client.post(
                    "/chat/completions",
                    json={**payload, "reasoning_effort": "low"},
                )
        except httpx.HTTPError as exc:
            raise LLMError(f"LLM HTTP request failed: {exc}") from exc

        if not response.is_success:
            detail = response.text[:400].strip()
            raise LLMError(f"LLM endpoint returned HTTP {response.status_code}: {detail}")

        try:
            data = response.json()
            content = data["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError, ValueError) as exc:
            raise LLMError(f"Unexpected LLM response structure: {exc}") from exc

        if not isinstance(content, str) or not content.strip():
            raise LLMError("LLM returned empty message content.")
        return content

    def _parse_script(self, raw_text: str) -> VideoScript:
        json_text = extract_json_payload(raw_text)
        try:
            parsed = json.loads(json_text)
            return VideoScript.model_validate(parsed)
        except Exception as exc:
            raise LLMError(f"Invalid VideoScript JSON from LLM: {exc}") from exc

    def generate_script(self, question: str) -> VideoScript:
        raw = self._chat(SYSTEM_PROMPT, build_generation_prompt(question))
        return self._parse_script(raw)

    def review_script(self, question: str, script: VideoScript) -> VideoScript:
        raw = self._chat(REVIEW_SYSTEM_PROMPT, build_review_prompt(question, script))
        return self._parse_script(raw)

    def repair_script(self, script: VideoScript, error_log: str) -> VideoScript:
        raw = self._chat(REPAIR_SYSTEM_PROMPT, build_repair_prompt(script, error_log))
        return self._parse_script(raw)
