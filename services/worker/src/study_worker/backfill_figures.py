import argparse
import logging
from contextlib import suppress
from uuid import uuid4

import httpx
import psycopg
from psycopg.rows import dict_row

from .config import Settings
from .figures import extract_pdf_figures, pages_with_figure_refs
from .models import create_models
from .r2 import R2Client

LOG = logging.getLogger("study_worker.backfill_figures")


def _consume_r2_op(conn, kind: str, count: int = 1) -> None:
    if isinstance(conn, psycopg.Connection):
        with conn.transaction():
            conn.execute("select app_private.consume_storage_op(%s, %s)", (kind, count))


def _open_stream(doc, r2: R2Client | None, storage: httpx.Client, conn=None):
    if doc.get("storage_provider") == "r2":
        if r2 is None:
            raise RuntimeError("Cloudflare R2 is required to read this document.")
        _consume_r2_op(conn, "class_b", 1)
        return r2.stream_get(doc["storage_path"])
    return storage.stream("GET", f"/storage/v1/object/authenticated/documents/{doc['storage_path']}")


def _upload_bytes(storage_path: str, data: bytes, mime_type: str, r2: R2Client | None, storage: httpx.Client, conn=None) -> str:
    if r2 is not None:
        _consume_r2_op(conn, "class_a", 1)
        r2.put_bytes(storage_path, data, mime_type)
        return "r2"
    response = storage.post(
        f"/storage/v1/object/documents/{storage_path}",
        content=data,
        headers={"content-type": mime_type, "x-upsert": "true"},
    )
    response.raise_for_status()
    return "supabase"


def _delete_objects(rows, r2: R2Client | None, storage: httpx.Client) -> None:
    r2_keys = [row["storage_path"] for row in rows if row.get("storage_provider") == "r2" and row.get("storage_path")]
    sb_keys = [row["storage_path"] for row in rows if row.get("storage_provider") != "r2" and row.get("storage_path")]
    if r2_keys and r2 is not None:
        for key in r2_keys:
            with suppress(Exception):
                r2.delete(key)
    if sb_keys:
        for start in range(0, len(sb_keys), 50):
            with suppress(Exception):
                storage.request("DELETE", "/storage/v1/object/documents", json={"prefixes": sb_keys[start : start + 50]})


def main(argv=None):
    parser = argparse.ArgumentParser(description="Backfill PDF embedded figures & page snapshots without re-OCR.")
    parser.add_argument("--document-id", help="Process only a specific document UUID.")
    parser.add_argument("--limit", type=int, default=0, help="Max number of documents to process.")
    parser.add_argument("--force", action="store_true", help="Re-extract figures even if already present.")
    parser.add_argument("--no-embed", action="store_true", help="Skip computing caption embeddings.")
    parser.add_argument("--dry-run", action="store_true", help="Inspect & extract counts without uploading or writing DB.")
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    settings = Settings.load()
    models = None if (args.no_embed or args.dry_run) else create_models(settings)
    r2 = (
        R2Client(
            settings.r2_endpoint,
            settings.r2_bucket,
            settings.r2_access_key_id,
            settings.r2_secret_access_key,
            timeout=60.0,
        )
        if getattr(settings, "r2_configured", False)
        else None
    )
    storage_headers = {"apikey": settings.supabase_key}
    if not settings.supabase_key.startswith("sb_secret_"):
        storage_headers["Authorization"] = f"Bearer {settings.supabase_key}"
    storage = httpx.Client(base_url=settings.supabase_url.rstrip("/"), timeout=60, headers=storage_headers)

    conn = psycopg.connect(settings.database_url, autocommit=True, row_factory=dict_row, connect_timeout=15)
    try:
        where = ["d.status = 'ready'", "d.file_type = 'pdf'"]
        params: list = []
        if args.document_id:
            where.append("d.id = %s")
            params.append(args.document_id)
        if not args.force:
            where.append(
                "not exists (select 1 from public.document_figures f "
                "where f.document_id = d.id and f.index_version = d.index_version)"
            )
        sql = (
            "select d.id, d.user_id, d.name, d.file_type, d.storage_path, d.storage_provider, d.index_version "
            f"from public.documents d where {' and '.join(where)} order by d.created_at asc"
        )
        if args.limit and args.limit > 0:
            sql += f" limit {int(args.limit)}"
        docs = conn.execute(sql, params).fetchall()
        LOG.info("backfill_docs count=%d dry_run=%s", len(docs), args.dry_run)

        total_figures = 0
        total_embedded = 0
        total_snapshots = 0
        failed_docs = 0
        for doc in docs:
            try:
                chunks = conn.execute(
                    "select page, content from public.document_chunks where document_id=%s and index_version=%s order by ordinal",
                    (doc["id"], doc["index_version"]),
                ).fetchall()
                chunk_fig_pages = pages_with_figure_refs(chunks)
                with _open_stream(doc, r2, storage, conn=conn) as resp:
                    resp.raise_for_status()
                    pdf_bytes = resp.read()
                extracted = extract_pdf_figures(pdf_bytes, chunk_figure_pages=chunk_fig_pages)
                emb_cnt = sum(1 for item in extracted if item["kind"] == "embedded")
                snap_cnt = sum(1 for item in extracted if item["kind"] == "page_snapshot")
                LOG.info(
                    "doc=%s name=%r embedded=%d snapshots=%d chunk_fig_pages=%d",
                    doc["id"], doc["name"], emb_cnt, snap_cnt, len(chunk_fig_pages),
                )
                total_figures += len(extracted)
                total_embedded += emb_cnt
                total_snapshots += snap_cnt
                if args.dry_run or not extracted:
                    continue

                embeddings_by_idx: dict[int, list[float]] = {}
                if models is not None:
                    captions_idx = [i for i, item in enumerate(extracted) if item.get("caption")]
                    for start in range(0, len(captions_idx), 8):
                        batch_indices = captions_idx[start : start + 8]
                        vecs = models.embed([extracted[i]["caption"] for i in batch_indices])
                        for idx, vec in zip(batch_indices, vecs):
                            embeddings_by_idx[idx] = [float(v) for v in vec]

                rows = []
                try:
                    for idx, item in enumerate(extracted):
                        fig_id = str(uuid4())
                        ext = "jpg" if item["mime_type"] == "image/jpeg" else "png"
                        storage_path = f"figures/{doc['id']}/{fig_id}.{ext}"
                        provider = _upload_bytes(storage_path, item["data"], item["mime_type"], r2, storage, conn=conn)
                        rows.append((
                            fig_id, doc["id"], doc["user_id"], doc["index_version"],
                            item["page"], item["ordinal"], item["kind"], item["figure_label"],
                            item["caption"], storage_path, provider, item["mime_type"],
                            item["width"], item["height"], embeddings_by_idx.get(idx),
                        ))
                    old_rows = conn.execute(
                        "select storage_path, storage_provider from public.document_figures where document_id=%s",
                        (doc["id"],),
                    ).fetchall()
                    with conn.transaction():
                        conn.execute("delete from public.document_figures where document_id=%s", (doc["id"],))
                        for row in rows:
                            conn.execute(
                                """insert into public.document_figures(
                                    id,document_id,user_id,index_version,page,ordinal,kind,figure_label,
                                    caption,storage_path,storage_provider,mime_type,width,height,embedding
                                ) values(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                                row,
                            )
                    if old_rows:
                        _delete_objects(old_rows, r2, storage)
                except Exception:
                    _delete_objects(
                        [{"storage_path": r[9], "storage_provider": r[10]} for r in rows],
                        r2,
                        storage,
                    )
                    raise
            except Exception as exc:
                failed_docs += 1
                LOG.warning("doc_failed doc=%s name=%r error=%s", doc["id"], doc["name"], exc)
        LOG.info(
            "backfill_done total_figures=%d embedded=%d snapshots=%d failed_docs=%d",
            total_figures, total_embedded, total_snapshots, failed_docs,
        )
    finally:
        with suppress(Exception):
            conn.close()
        with suppress(Exception):
            storage.close()
        if r2 is not None:
            with suppress(Exception):
                r2.close()


if __name__ == "__main__":
    main()
