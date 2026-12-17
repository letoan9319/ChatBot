from contextlib import contextmanager, suppress
import hashlib
import json
import logging
import threading
import time

import httpx
from qdrant_client import QdrantClient, models
from tokenizers import Tokenizer

from .config import RESEARCH_CONTEXT_TOKENS, RESEARCH_OUTPUT_TOKENS, Settings, is_qwen35_model
from .openrouter import OutputLimit

LOG = logging.getLogger("study_worker")
DEFAULT_CONTEXT_TOKENS = 8192
DEFAULT_OUTPUT_TOKENS = 3584
THINKING_CONTEXT_TOKENS = 8192
THINKING_OUTPUT_TOKENS = 4096
FALLBACK_CONTEXT_TOKENS = 6144
LOCAL_FALLBACK_CHAT_MODELS = ("qwen3.5:4b-q4_K_M", "qwen3.5:4b")


class LocalModels:
    supports_thinking_progress = True
    supports_thinking_stream = True

    @property
    def supports_question_vision(self):
        return is_qwen35_model(self.settings.chat_model)
    dimensions = 1024

    def __init__(self, settings: Settings):
        self.settings = settings
        self.http = httpx.Client(base_url=settings.ollama_url, timeout=httpx.Timeout(180, connect=10))
        self._gpu_lock = threading.RLock()
        self._gpu_semaphore = None
        self._unloaded_models: set[str] = set()
        self._installed_models: set[str] | None = None
        self._active_fallback_model: str = ""
        self.tokenizer = (
            Tokenizer.from_file(settings.tokenizer_path)
            if settings.tokenizer_path
            else Tokenizer.from_pretrained(settings.tokenizer_model)
        )

    def _gpu_lock_obj(self):
        lock = getattr(self, "_gpu_lock", None)
        if lock is None:
            lock = threading.RLock()
            self._gpu_lock = lock
        return lock

    def set_gpu_semaphore(self, semaphore):
        self._gpu_semaphore = semaphore

    @contextmanager
    def _gpu_guard(self):
        sem = getattr(self, "_gpu_semaphore", None)
        lock = self._gpu_lock_obj()
        if sem is not None:
            with sem, lock:
                yield
        else:
            with lock:
                yield

    def _unloaded_set(self) -> set[str]:
        unloaded = getattr(self, "_unloaded_models", None)
        if unloaded is None:
            unloaded = set()
            self._unloaded_models = unloaded
        return unloaded

    def _unload_quietly(self, model: str) -> None:
        self._unloaded_set().discard(model)
        with suppress(httpx.HTTPError):
            self._unload_unlocked(model)

    def release_gpu(self) -> None:
        """Unload active Ollama models so external CUDA tasks (e.g., VieNeu-TTS) can claim VRAM."""
        candidates: list[str] = []
        for attr in ("chat_model", "thinking_model", "embed_model"):
            name = getattr(self.settings, attr, "")
            if name and name not in candidates:
                candidates.append(name)
        fallback_model = getattr(self, "_active_fallback_model", "")
        if fallback_model and fallback_model not in candidates:
            candidates.append(fallback_model)
        with self._gpu_lock_obj():
            for model in candidates:
                self._unload_quietly(model)

    def _local_fallback_chat_model(self) -> str | None:
        primary = getattr(self.settings, "chat_model", "")
        if not is_qwen35_model(primary) or primary in LOCAL_FALLBACK_CHAT_MODELS:
            return None
        installed = getattr(self, "_installed_models", None)
        if installed is None:
            with suppress(httpx.HTTPError, ValueError, KeyError, TypeError):
                resp = self.http.get("/api/tags")
                if resp.is_success:
                    installed = {item["name"] for item in resp.json().get("models", []) if isinstance(item, dict) and item.get("name")}
                    self._installed_models = installed
        if not installed:
            return None
        for candidate in LOCAL_FALLBACK_CHAT_MODELS:
            if candidate != primary and (candidate in installed or f"{candidate}:latest" in installed):
                return candidate
        return None

    def count(self, text):
        return len(self.tokenizer.encode(text, add_special_tokens=False).ids)

    def _unload_unlocked(self, model):
        unloaded = self._unloaded_set()
        if model in unloaded:
            return
        response = self.http.post("/api/generate", json={"model": model, "keep_alive": 0})
        if response.status_code == 404:
            # A missing chat model consumes no VRAM and must not block BGE embedding.
            unloaded.add(model)
            if model == self.settings.embed_model:
                unloaded.discard(self.settings.chat_model)
            return
        response.raise_for_status()
        unloaded.add(model)
        if model == self.settings.embed_model:
            # Unloading embed_model precedes local chat or direct vision OCR.
            unloaded.discard(self.settings.chat_model)

    def unload(self, model):
        with self._gpu_guard():
            self._unload_unlocked(model)

    def close(self):
        self.http.close()

    def prepare(self, *, require_chat=True):
        installed = self.http.get("/api/tags")
        installed.raise_for_status()
        tags = {item["name"] for item in installed.json()["models"]}
        self._installed_models = set(tags)
        required = (self.settings.chat_model, self.settings.embed_model) if require_chat else (self.settings.embed_model,)
        if any(
            model not in tags and f"{model}:latest" not in tags
            for model in required
        ):
            raise ValueError("Pull CHAT_MODEL and EMBED_MODEL in Ollama before starting the worker.")

    def rerank(self, query, candidates):
        return candidates

    def embed(self, texts: list[str], *, query=False):
        with self._gpu_guard():
            self._unload_unlocked(self.settings.chat_model)
            fallback_model = getattr(self, "_active_fallback_model", "")
            if fallback_model and fallback_model != self.settings.chat_model:
                self._unload_unlocked(fallback_model)
            if self.settings.thinking_model and self.settings.thinking_model != self.settings.chat_model:
                self._unload_unlocked(self.settings.thinking_model)
            self._unloaded_set().discard(self.settings.embed_model)
            response = self.http.post(
                "/api/embed",
                json={"model": self.settings.embed_model, "input": texts, "truncate": False, "keep_alive": "5m"},
            )
            response.raise_for_status()
            vectors = response.json()["embeddings"]
            if len(vectors) != len(texts) or any(len(vector) != 1024 for vector in vectors):
                raise ValueError("Expected BGE-M3 dense embeddings of dimension 1024")
            return vectors

    def generate(
        self,
        messages,
        *,
        on_reset=None,
        research=False,
        on_thinking=None,
        on_thinking_token=None,
        question_images=(),
    ):
        with self._gpu_guard():
            self._unload_unlocked(self.settings.embed_model)
            use_thinking = on_thinking is not None or on_thinking_token is not None
            thinking_model = self.settings.thinking_model if use_thinking else ""
            fallback_ctx = None
            if thinking_model:
                if thinking_model != self.settings.chat_model:
                    self._unload_unlocked(self.settings.chat_model)
                emitted_answer = False
                try:
                    self._unloaded_set().discard(thinking_model)
                    for content in self._stream_chat(
                        messages, thinking_model, research, on_thinking, on_thinking_token, question_images
                    ):
                        emitted_answer = emitted_answer or bool(content)
                        yield content
                    if emitted_answer:
                        return
                except OutputLimit:
                    if emitted_answer:
                        raise
                except httpx.HTTPStatusError as error:
                    status = error.response.status_code
                    if emitted_answer or (status not in (400, 404) and status < 500):
                        raise
                    if status >= 500:
                        fallback_ctx = FALLBACK_CONTEXT_TOKENS
                        self._unload_quietly(thinking_model)
                if on_reset is not None:
                    on_reset()
                if thinking_model != self.settings.chat_model and thinking_model not in self._unloaded_set():
                    with suppress(httpx.HTTPError):
                        self._unload_unlocked(thinking_model)

            active_model = self.settings.chat_model
            active_ctx = fallback_ctx
            tried_fallback_model = False
            while True:
                emitted_standard = False
                self._unloaded_set().discard(active_model)
                try:
                    for content in self._stream_chat(
                        messages,
                        active_model,
                        research,
                        None,
                        None,
                        question_images,
                        num_ctx_override=active_ctx,
                    ):
                        emitted_standard = emitted_standard or bool(content)
                        yield content
                    return
                except httpx.HTTPStatusError as error:
                    if emitted_standard or error.response.status_code < 500:
                        raise
                    if active_ctx != FALLBACK_CONTEXT_TOKENS and not tried_fallback_model:
                        if on_reset is not None:
                            on_reset()
                        self._unload_quietly(active_model)
                        active_ctx = FALLBACK_CONTEXT_TOKENS
                        continue
                    alt = None if tried_fallback_model else self._local_fallback_chat_model()
                    if not alt:
                        raise
                    tried_fallback_model = True
                    LOG.warning("local_chat_model_oom_fallback primary=%s fallback=%s", self.settings.chat_model, alt)
                    if on_reset is not None:
                        on_reset()
                    self._unload_quietly(active_model)
                    self._active_fallback_model = alt
                    active_model = alt
                    active_ctx = DEFAULT_CONTEXT_TOKENS

    def _stream_chat(
        self,
        messages,
        model,
        research,
        on_thinking,
        on_thinking_token,
        question_images,
        *,
        num_ctx_override=None,
    ):
        use_thinking = on_thinking is not None or on_thinking_token is not None
        if question_images and is_qwen35_model(model):
            messages = [*messages[:-1], {**messages[-1], "images": list(question_images)}]
        if num_ctx_override is not None:
            num_ctx = num_ctx_override
            num_predict = (
                THINKING_OUTPUT_TOKENS
                if use_thinking
                else (RESEARCH_OUTPUT_TOKENS if research else DEFAULT_OUTPUT_TOKENS)
            )
        elif research:
            num_ctx = RESEARCH_CONTEXT_TOKENS
            num_predict = RESEARCH_OUTPUT_TOKENS
        elif use_thinking:
            num_ctx = THINKING_CONTEXT_TOKENS
            num_predict = THINKING_OUTPUT_TOKENS
        else:
            num_ctx = DEFAULT_CONTEXT_TOKENS
            num_predict = DEFAULT_OUTPUT_TOKENS
        with self.http.stream(
            "POST",
            "/api/chat",
            json={
                "model": model,
                "messages": messages,
                "think": use_thinking,
                "stream": True,
                "keep_alive": "5m",
                "options": {
                    "num_ctx": num_ctx,
                    "num_predict": num_predict,
                    "temperature": 0.2,
                },
            },
        ) as response:
            response.raise_for_status()
            completed = False
            started = None
            answered = False
            try:
                for line in response.iter_lines():
                    if not line:
                        continue
                    event = json.loads(line)
                    if event.get("error"):
                        raise RuntimeError("Ollama generation failed")
                    message = event.get("message", {})
                    thinking_piece = message.get("thinking") or ""
                    if use_thinking and thinking_piece and not answered:
                        if started is None:
                            started = time.monotonic()
                            if on_thinking is not None:
                                on_thinking(None)
                        if on_thinking_token is not None:
                            on_thinking_token(thinking_piece)
                    content = message.get("content", "")
                    if content:
                        if started is not None:
                            elapsed = round((time.monotonic() - started) * 1000)
                            started = None
                            if on_thinking is not None:
                                on_thinking(elapsed)
                        answered = True
                        yield content
                    elif started is not None:
                        yield ""
                    if event.get("done"):
                        if event.get("done_reason") == "length":
                            raise OutputLimit()
                        completed = True
            finally:
                if started is not None and on_thinking is not None:
                    on_thinking(round((time.monotonic() - started) * 1000))
            if not completed:
                raise RuntimeError("Ollama stream ended before completion")


def create_models(settings):
    if settings.ai_provider == "openrouter":
        from .openrouter import OpenRouterModels
        return OpenRouterModels(settings)
    if settings.ai_provider == "deploy":
        from .fallback import DeployFallbackModels
        return DeployFallbackModels(settings)
    if settings.chat_fallback == "openrouter":
        from .fallback import ChatFallbackModels
        return ChatFallbackModels(settings)
    return LocalModels(settings)


class VectorStore:
    def __init__(self, settings: Settings, dimensions=1024):
        self.settings = settings
        self.dimensions = dimensions
        self.collection = settings.collection
        if settings.ai_provider == "openrouter" and not settings.cloud_embedding_url:
            # Even equal-dimensional models must never share an embedding space.
            fingerprint = hashlib.sha256(settings.embedding_profile.encode()).hexdigest()[:16]
            self.collection = f"{settings.collection}_or_{fingerprint}_{dimensions}"
        self.client = QdrantClient(url=settings.qdrant_url, api_key=settings.qdrant_key or None, timeout=30)

    def setup(self):
        name = self.collection
        if not self.client.collection_exists(name):
            self.client.create_collection(
                name, vectors_config=models.VectorParams(size=self.dimensions, distance=models.Distance.COSINE)
            )
        config = self.client.get_collection(name).config.params.vectors
        if (
            not isinstance(config, models.VectorParams)
            or config.size != self.dimensions
            or config.distance != models.Distance.COSINE
        ):
            raise ValueError("Collection schema does not match the configured embedding dimensions")
        for field in ("user_id", "document_id", "chunk_id"):
            schema = (
                models.KeywordIndexParams(type="keyword", is_tenant=True)
                if field == "user_id"
                else models.PayloadSchemaType.KEYWORD
            )
            self.client.create_payload_index(name, field, field_schema=schema, wait=True)
        self.client.create_payload_index(
            name, "index_version", field_schema=models.PayloadSchemaType.INTEGER, wait=True
        )

    @staticmethod
    def filters(user_id, document_ids, versions=None, owners=None):
        if owners is not None:
            if not document_ids:
                raise ValueError("At least one authorized document is required.")
            # Each allowed document keeps its canonical tenant and index version.
            # Never use separate owner/doc OR lists, which form a cross product.
            groups = {}
            for doc_id in document_ids:
                key = (str(owners[str(doc_id)]), int(versions[str(doc_id)]))
                groups.setdefault(key, []).append(str(doc_id))
            return models.Filter(should=[
                models.Filter(must=[
                    models.FieldCondition(key="user_id", match=models.MatchValue(value=owner)),
                    models.FieldCondition(key="document_id", match=models.MatchAny(any=ids)),
                    models.FieldCondition(key="index_version", match=models.MatchValue(value=version)),
                ]) for (owner, version), ids in groups.items()
            ])
        conditions = [models.FieldCondition(key="user_id", match=models.MatchValue(value=str(user_id)))]
        if versions:
            alternatives = [
                models.Filter(
                    must=[
                        models.FieldCondition(key="document_id", match=models.MatchValue(value=str(doc_id))),
                        models.FieldCondition(
                            key="index_version", match=models.MatchValue(value=int(versions[str(doc_id)]))
                        ),
                    ]
                )
                for doc_id in document_ids
            ]
            conditions.append(models.Filter(should=alternatives))
        else:
            conditions.append(
                models.FieldCondition(
                    key="document_id", match=models.MatchAny(any=[str(value) for value in document_ids])
                )
            )
        return models.Filter(must=conditions)

    def upsert(self, user_id, document_id, version, chunks, embeddings):
        self.client.upsert(
            self.collection,
            points=[
                models.PointStruct(
                    id=chunk["id"],
                    vector=vector,
                    payload={
                        "user_id": str(user_id),
                        "document_id": str(document_id),
                        "chunk_id": chunk["id"],
                        "index_version": version,
                    },
                )
                for chunk, vector in zip(chunks, embeddings, strict=True)
            ],
            wait=True,
        )

    def delete(self, user_id, document_id, collection=None):
        name = collection or self.collection
        if not self.client.collection_exists(name):
            return
        self.client.delete(
            name,
            points_selector=models.FilterSelector(filter=self.filters(user_id, [document_id])),
            wait=True,
        )

    def search(self, user_id, document_ids, versions, vector, owners=None, limit=24):
        return self.client.query_points(
            self.collection,
            query=vector,
            query_filter=self.filters(user_id, document_ids, versions, owners),
            limit=limit,
            score_threshold=self.settings.min_score,
            with_payload=True,
        ).points
