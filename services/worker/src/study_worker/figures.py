import math
import re
import unicodedata

import pymupdf

FIGURE_REF_RE = re.compile(
    r"\b(?:hình|hinh|sơ\s+đồ|so\s+do|biểu\s+đồ|bieu\s+do|fig(?:ure)?\.?)\s*(\d+(?:[.\-]\d+)*)\b",
    re.IGNORECASE,
)

_CAPTION_STOPWORDS = frozenset({
    "hinh", "hình", "so", "sơ", "do", "đồ", "bieu", "biểu", "fig", "figure",
    "cua", "của", "va", "và", "cac", "các", "mot", "một", "trong", "cho",
    "voi", "với", "la", "là", "duoc", "được", "tren", "trên", "tu", "từ",
    "den", "đến", "theo", "nhu", "như", "sau", "day", "đây", "the", "and",
    "of", "in", "on", "to", "a", "an", "for", "with", "is", "are",
})


def _clean_text(value: str) -> str:
    text = unicodedata.normalize("NFC", value or "")
    return re.sub(r"\s+", " ", text).strip()


def normalize_figure_label(text: str) -> str:
    match = FIGURE_REF_RE.search(unicodedata.normalize("NFC", text or ""))
    if not match:
        return ""
    num = match.group(1).replace("-", ".")
    return f"hinh {num}"


def format_figure_label(text: str) -> str | None:
    match = FIGURE_REF_RE.search(unicodedata.normalize("NFC", text or ""))
    if not match:
        return None
    num = match.group(1).replace("-", ".")
    return f"Hình {num}"


def extract_figure_refs(text: str) -> set[str]:
    refs = set()
    normalized = unicodedata.normalize("NFC", text or "")
    for match in FIGURE_REF_RE.finditer(normalized):
        refs.add(f"hinh {match.group(1).replace('-', '.')}")
    return refs


def pages_with_figure_refs(chunks: list[dict]) -> dict[int, str]:
    by_page: dict[int, list[str]] = {}
    for chunk in chunks or ():
        page = chunk.get("page")
        content = _clean_text(chunk.get("content") or "")
        if not isinstance(page, int) or page < 1 or not content:
            continue
        if not FIGURE_REF_RE.search(content):
            continue
        bucket = by_page.setdefault(page, [])
        if len(bucket) < 2:
            bucket.append(content[:280])
    return {page: " ... ".join(snippets)[:360] for page, snippets in by_page.items()}


def _lexical_tokens(text: str) -> set[str]:
    folded = unicodedata.normalize("NFD", (text or "").lower())
    folded = "".join(ch for ch in folded if unicodedata.category(ch) != "Mn")
    folded = folded.replace("đ", "d")
    return {
        tok
        for tok in re.findall(r"[a-z0-9]{2,}", folded)
        if tok not in _CAPTION_STOPWORDS
    }


def _find_bbox_caption(rect: pymupdf.Rect, text_blocks: list[tuple]) -> tuple[str | None, str]:
    """Find closest figure caption/context block near an embedded image bounding box."""
    best_score = float("inf")
    best_text = ""
    fallback_score = float("inf")
    fallback_text = ""

    for block in text_blocks:
        bx0, by0, bx1, by1, raw_text = block[:5]
        txt = _clean_text(raw_text)
        if not txt:
            continue
        h_overlap = min(rect.x1 + 48, bx1) - max(rect.x0 - 48, bx0)
        if h_overlap <= 0:
            # Allow slight offset when caption wraps near margin, but heavily penalize distant columns.
            h_gap = min(abs(bx0 - rect.x1), abs(rect.x0 - bx1))
            if h_gap > 80:
                continue
            h_penalty = h_gap * 2.0
        else:
            h_penalty = 0.0

        is_fig_caption = bool(FIGURE_REF_RE.search(txt))
        if by0 >= rect.y1 - 8:
            # Below image (standard textbook caption placement).
            v_dist = max(0.0, by0 - rect.y1)
            max_dist = 170.0 if is_fig_caption else 115.0
            dir_bias = 0.0
        elif by1 <= rect.y0 + 8:
            # Above image.
            v_dist = max(0.0, rect.y0 - by1)
            max_dist = 140.0 if is_fig_caption else 90.0
            dir_bias = 18.0
        else:
            # Overlapping text block inside/beside figure.
            v_dist = 12.0
            max_dist = 120.0
            dir_bias = 8.0

        if v_dist > max_dist:
            continue
        score = v_dist + dir_bias + h_penalty
        if is_fig_caption and score < best_score:
            best_score = score
            best_text = txt
        elif score < fallback_score:
            fallback_score = score
            fallback_text = txt

    chosen = best_text or fallback_text
    if not chosen:
        return None, ""
    label = format_figure_label(chosen)
    if best_text and fallback_text and best_text != fallback_text and len(best_text) < 120:
        combined = f"{best_text} — {fallback_text}"
    else:
        combined = chosen
    return label, combined[:320]


def _encode_pixmap_to_bytes(
    doc: pymupdf.Document,
    xref: int,
    *,
    smask: int = 0,
    max_dim: int = 1400,
) -> tuple[bytes, str, int, int] | None:
    pix = pymupdf.Pixmap(doc, xref)
    try:
        if pix.colorspace is None or pix.colorspace.n != 3:
            rgb = pymupdf.Pixmap(pymupdf.csRGB, pix)
            pix = None
            pix = rgb
        if smask > 0 and not pix.alpha:
            mask = pymupdf.Pixmap(doc, smask)
            try:
                if mask.colorspace is not None and mask.colorspace.n == 1 and not mask.alpha and mask.width == pix.width and mask.height == pix.height:
                    composed = pymupdf.Pixmap(pix, mask)
                    pix = None
                    pix = composed
            finally:
                mask = None
        if max(pix.width, pix.height) > max_dim:
            scale = max_dim / max(pix.width, pix.height)
            new_w = max(1, int(round(pix.width * scale)))
            new_h = max(1, int(round(pix.height * scale)))
            scaled = pymupdf.Pixmap(pix, new_w, new_h)
            pix = scaled
        if pix.width < 90 or pix.height < 90:
            return None
        if pix.alpha:
            return pix.tobytes("png"), "image/png", pix.width, pix.height
        return pix.tobytes("jpeg", jpg_quality=85), "image/jpeg", pix.width, pix.height
    finally:
        pix = None


def _render_page_snapshot(page: pymupdf.Page, *, max_width: int = 1280) -> tuple[bytes, str, int, int] | None:
    base_w = max(page.rect.width, 1.0)
    scale = min(1.65, max_width / base_w)
    scale = max(1.0, scale)
    pix = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), alpha=False, colorspace=pymupdf.csRGB)
    try:
        if pix.width < 120 or pix.height < 120:
            return None
        data = pix.tobytes("jpeg", jpg_quality=82)
        return data, "image/jpeg", pix.width, pix.height
    finally:
        pix = None


def extract_pdf_figures(
    pdf_bytes: bytes,
    *,
    chunk_figure_pages: dict[int, str] | None = None,
    max_embedded: int = 80,
    max_snapshots: int = 40,
) -> list[dict]:
    """Extract embedded diagrams (with bbox captions) and page snapshots for figure-referenced scan/vector pages."""
    if not pdf_bytes:
        return []
    chunk_pages = chunk_figure_pages or {}
    figures: list[dict] = []
    embedded_count = 0
    snapshot_count = 0

    with pymupdf.open(stream=pdf_bytes, filetype="pdf") as doc:
        page_count = len(doc)
        if page_count == 0:
            return []

        xref_pages: dict[int, int] = {}
        for page in doc:
            seen_on_page = set()
            for img in page.get_images(full=True):
                xref = img[0]
                if xref not in seen_on_page:
                    seen_on_page.add(xref)
                    xref_pages[xref] = xref_pages.get(xref, 0) + 1
        repeated_threshold = max(3, int(page_count * 0.25)) if page_count >= 5 else page_count + 1

        for idx, page in enumerate(doc):
            page_num = idx + 1
            page_area = max(page.rect.width * page.rect.height, 1.0)
            text_blocks = [
                block
                for block in page.get_text("blocks")
                if len(block) >= 5 and isinstance(block[4], str) and block[4].strip()
            ]
            page_text = _clean_text(" ".join(block[4] for block in text_blocks))

            page_embedded = 0
            seen_xrefs = set()
            for img in page.get_images(full=True):
                if embedded_count >= max_embedded:
                    break
                xref, smask = img[0], img[1]
                if xref in seen_xrefs or xref_pages.get(xref, 0) >= repeated_threshold:
                    continue
                rects = page.get_image_rects(xref)
                if not rects:
                    continue
                rect = rects[0]
                if rect.width < 90 or rect.height < 90:
                    continue
                aspect = rect.width / max(rect.height, 1.0)
                if aspect > 6.0 or aspect < (1.0 / 6.0):
                    continue
                if (rect.width * rect.height) / page_area >= 0.72:
                    continue
                try:
                    encoded = _encode_pixmap_to_bytes(doc, xref, smask=smask)
                except Exception:
                    continue
                if not encoded:
                    continue
                seen_xrefs.add(xref)
                data, mime_type, width, height = encoded
                label, caption = _find_bbox_caption(rect, text_blocks)
                if not caption and page_num in chunk_pages:
                    caption = chunk_pages[page_num][:320]
                    label = label or format_figure_label(caption)
                figures.append({
                    "page": page_num,
                    "ordinal": page_embedded,
                    "kind": "embedded",
                    "figure_label": label,
                    "caption": caption,
                    "data": data,
                    "mime_type": mime_type,
                    "width": width,
                    "height": height,
                })
                page_embedded += 1
                embedded_count += 1

            if page_embedded == 0 and snapshot_count < max_snapshots:
                chunk_hint = chunk_pages.get(page_num, "")
                has_fig_ref = bool(chunk_hint) or bool(FIGURE_REF_RE.search(page_text))
                if not has_fig_ref:
                    continue
                rendered = _render_page_snapshot(page)
                if not rendered:
                    continue
                data, mime_type, width, height = rendered
                caption = (chunk_hint or page_text)[:320]
                label = format_figure_label(caption)
                figures.append({
                    "page": page_num,
                    "ordinal": 0,
                    "kind": "page_snapshot",
                    "figure_label": label,
                    "caption": caption,
                    "data": data,
                    "mime_type": mime_type,
                    "width": width,
                    "height": height,
                })
                snapshot_count += 1

    return figures


def cosine_similarity(a: list[float] | None, b: list[float] | None) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = 0.0
    norm_a = 0.0
    norm_b = 0.0
    for va, vb in zip(a, b):
        dot += float(va) * float(vb)
        norm_a += float(va) * float(va)
        norm_b += float(vb) * float(vb)
    if norm_a <= 0.0 or norm_b <= 0.0:
        return 0.0
    return dot / (math.sqrt(norm_a) * math.sqrt(norm_b))


def select_document_figures(
    conn,
    question: str,
    selected_chunks: list[dict],
    *,
    query_embedding: list[float] | None = None,
    limit: int = 2,
) -> list[dict]:
    """Select the highest-relevance textbook figures matching the cited pages, figure refs, and query semantics."""
    curriculum = [
        item
        for item in (selected_chunks or ())
        if item.get("document_id") and not item.get("url") and not item.get("question_image")
    ]
    if not curriculum:
        return []

    doc_ids = list(dict.fromkeys(str(item["document_id"]) for item in curriculum))
    page_ranks: dict[tuple[str, int], int] = {}
    for rank, item in enumerate(curriculum):
        page = item.get("page")
        doc_id = str(item["document_id"])
        if isinstance(page, int) and page >= 1:
            key = (doc_id, page)
            if key not in page_ranks:
                page_ranks[key] = rank

    rows = conn.execute(
        """select f.id,f.document_id,d.original_id,f.page+d.page_offset as page,f.ordinal,f.kind,f.figure_label,f.caption,f.embedding,d.name as document_name
        from public.document_figures f
        join app_private.document_index d on d.id=f.document_id
        where f.document_id=any(%s::uuid[]) and d.status='ready' and f.index_version=d.index_version
        order by f.page,f.ordinal""",
        (doc_ids,),
    ).fetchall()
    if not rows:
        return []

    chunk_text = " ".join(str(item.get("content") or "")[:500] for item in curriculum[:4])
    ref_labels = extract_figure_refs(f"{question} {chunk_text}")
    question_tokens = _lexical_tokens(question)

    scored = []
    for row in rows:
        doc_id = str(row["document_id"])
        page = row.get("page")
        fig_norm_label = normalize_figure_label(row.get("figure_label") or "")
        exact_ref = bool(fig_norm_label and fig_norm_label in ref_labels)

        exact_page_rank = page_ranks.get((doc_id, page)) if isinstance(page, int) else None
        adjacent_page = (
            any(abs(page - p) == 1 for d, p in page_ranks if d == doc_id)
            if isinstance(page, int) and exact_page_rank is None
            else False
        )
        if exact_page_rank is None and not adjacent_page and not exact_ref:
            continue

        fig_embedding = row.get("embedding")
        sim = cosine_similarity(query_embedding, fig_embedding)
        cap_tokens = _lexical_tokens(row.get("caption") or "")
        q_overlap = len(question_tokens & cap_tokens)

        # Require real topical relevance so page/type matches alone cannot attach off-topic figures.
        if (cap_tokens or fig_embedding) and not (exact_ref or sim >= 0.45 or q_overlap >= 1):
            continue

        score = 0.0
        if exact_ref:
            score += 10.0
        if exact_page_rank is not None:
            score += max(2.2, 4.0 - exact_page_rank * 0.45)
        elif adjacent_page:
            score += 1.0
        if row.get("kind") == "embedded":
            score += 1.2
        if sim > 0.0:
            score += 5.0 * sim
        if q_overlap:
            score += min(3.0, 0.85 * q_overlap)

        if score < 3.0:
            continue
        scored.append((score, -(exact_page_rank if exact_page_rank is not None else 99), -int(row.get("ordinal") or 0), row))

    scored.sort(key=lambda entry: (entry[0], entry[1], entry[2]), reverse=True)
    results = []
    seen = set()
    for _, _, _, row in scored:
        key = (str(row["document_id"]), row.get("page"), row.get("ordinal"))
        if key in seen:
            continue
        seen.add(key)
        doc_id = str(row.get("original_id") or row["document_id"])
        fig_id = str(row["id"])
        doc_name = str(row.get("document_name") or "Giáo trình").strip()
        short_doc = re.sub(r"\.(pdf|docx)$", "", doc_name, flags=re.IGNORECASE)
        page = row.get("page") or 1
        fig_label = row.get("figure_label")
        kind_label = "Hình giáo trình" if row.get("kind") == "embedded" else "Trang giáo trình"
        title = f"{fig_label} · {short_doc}" if fig_label else f"Minh họa · {short_doc} (Tr.{page})"
        results.append({
            "kind": "image",
            "label": f"I{len(results) + 1}",
            "title": title[:180],
            "url": f"/study/documents/{doc_id}?page={page}",
            "thumbnail": f"/api/documents/{doc_id}/figures/{fig_id}",
            "creator": short_doc[:120],
            "license_name": f"Trang {page} · {kind_label}",
            "provider": "Giáo trình",
        })
        if len(results) >= limit:
            break
    return results
