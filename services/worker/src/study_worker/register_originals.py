"""Register verified source files without rewriting any OCR chunks or Qdrant points.

Run from services/worker with uv run --env-file .env python -m study_worker.register_originals
"<source directory>". Defaults to a read-only inventory. Use --apply after the migration.
"""

import argparse
from collections import defaultdict
from dataclasses import dataclass
import hashlib
import mimetypes
import os
from pathlib import Path
import re
import unicodedata

import psycopg
from psycopg.rows import dict_row
import pymupdf

from .r2 import R2Client


RANGE = re.compile(r"(.+?)\s+\(trang\s+(\d+)\s*[-–]\s*(\d+)\)\.pdf", re.I)
IMAGES = {".jpg", ".jpeg", ".png", ".webp"}


def key(name):
    return unicodedata.normalize("NFC", name).casefold()


@dataclass(frozen=True)
class Original:
    path: Path
    parts: tuple  # (document ID, zero-based page offset)
    pages: int
    sha256: str
    size: int

    @property
    def storage_path(self):
        return f"originals/{self.parts[0][0]}/{self.sha256}{self.path.suffix.lower()}"


def inventory(directory, rows):
    """Only join unambiguous contiguous books with a matching, complete original."""
    files = defaultdict(list)
    for path in directory.rglob("*"):
        if path.is_file() and path.suffix.lower() in IMAGES | {".pdf"}:
            files[key(path.stem)].append(path)
    groups = defaultdict(list)
    for row in rows:
        match = RANGE.fullmatch(row["name"])
        stem = match[1].strip() if match else Path(row["name"]).stem
        start, end = (int(match[2]), int(match[3])) if match else (1, None)
        groups[key(stem)].append((start, end, row))

    for stem, pieces in groups.items():
        pieces.sort(key=lambda item: item[0])
        split = any(end is not None for _, end, _ in pieces)
        if not split and not files[stem]:
            continue  # Existing stand-alone file, e.g. a PDF extracted from a ZIP.
        if len(files[stem]) != 1 or len({(r["user_id"], r["subject"]) for _, _, r in pieces}) != 1:
            raise ValueError(f"Missing or ambiguous original: {stem}")
        path = files[stem][0]
        size = path.stat().st_size
        if not split and len(pieces) == 1 and path.suffix.lower() == ".pdf" and size == pieces[0][2]["size_bytes"]:
            continue
        if split and (len(pieces) < 2 or path.suffix.lower() != ".pdf"):
            raise ValueError(f"Expected a complete PDF: {stem}")
        with pymupdf.open(path) as source:
            pages = source.page_count
            if source.needs_pass or source.is_pdf != (path.suffix.lower() == ".pdf"):
                raise ValueError(f"Unsupported original: {path.name}")
        parts = []
        offset = 0
        for start, end, row in pieces:
            if start != offset + 1 or (end is None and split) or (end is not None and end < start):
                raise ValueError(f"Gap, overlap or duplicate: {row['name']}")
            length = (end or pages) - offset
            if not row["first_page"] or row["first_page"] < 1 or row["last_page"] > length:
                raise ValueError(f"Invalid page references: {row['name']}")
            if not split and row["last_page"] != pages:
                raise ValueError(f"Unexpected page count: {row['name']}")
            parts.append((row["id"], offset))
            offset += length
        if offset != pages:
            raise ValueError(f"Page ranges do not cover {path.name}")
        yield Original(path, tuple(parts), pages, hashlib.sha256(path.read_bytes()).hexdigest(), size)


def register(conn, r2, book):
    root = book.parts[0][0]
    existing = conn.execute("select * from app_private.document_originals where id=%s", (root,)).fetchone()
    if existing:
        linked = conn.execute(
            "select document_id,page_offset from app_private.document_parts where original_id=%s order by page_offset",
            (root,),
        ).fetchall()
        if (existing["storage_path"] != book.storage_path
                or tuple((row["document_id"], row["page_offset"]) for row in linked) != book.parts):
            raise ValueError(f"Conflicting mapping for {book.path.name}")
        return
    conn.execute("select app_private.check_r2_storage_capacity(%s)", (book.size,))
    conn.execute("select app_private.consume_storage_op('class_b',2)")
    if r2.head(book.storage_path) is None:
        data = book.path.read_bytes()
        if hashlib.sha256(data).hexdigest() != book.sha256:
            raise ValueError("Source changed during import")
        conn.execute("select app_private.consume_storage_op('class_a',1)")
        r2.put_bytes(book.storage_path, data, mimetypes.guess_type(book.path.name)[0] or "application/octet-stream")
    with r2.stream_get(book.storage_path) as response:
        response.raise_for_status()
        digest = hashlib.sha256()
        for block in response.iter_bytes():
            digest.update(block)
        if digest.hexdigest() != book.sha256:
            raise ValueError(f"R2 verification failed for {book.path.name}")
    conn.execute(
        """insert into app_private.document_originals(id,name,storage_path,size_bytes,page_count,file_type)
           values(%s,%s,%s,%s,%s,%s)""",
        (root, book.path.name, book.storage_path, book.size, book.pages, book.path.suffix.lower()[1:]),
    )
    with conn.cursor() as cur:
        cur.executemany(
            "insert into app_private.document_parts(document_id,original_id,page_offset) values(%s,%s,%s)",
            [(part, root, offset) for part, offset in book.parts],
        )
    # Keep the chunk ID and its physical parent intact for follow-up retrieval.
    conn.execute(
        """update public.message_sources s set document_name=%s,page=s.page+p.page_offset
           from app_private.document_parts p where s.document_id=p.document_id and p.original_id=%s""",
        (book.path.name, root),
    )


def catalog(conn):
    return conn.execute(
        """select d.id,d.name,d.user_id,d.subject,d.size_bytes,d.index_version,
                  min(c.page) as first_page,max(c.page) as last_page
           from public.documents d join public.knowledge_documents k on k.document_id=d.id
           left join public.document_chunks c on c.document_id=d.id and c.index_version=d.index_version
           where d.status='ready' and d.file_type='pdf' group by d.id order by d.id"""
    ).fetchall()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if not args.directory.is_dir():
        parser.error("Expected an existing directory of original files")
    with psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row, connect_timeout=10) as conn:
        if not args.apply:
            conn.execute("set transaction read only")
        rows = catalog(conn)
        books = list(inventory(args.directory, rows))
        for book in books:
            print(f"{book.path.name} | {book.pages} pages | {len(book.parts)} index files")
        print(f"{len(rows)} PDF entries -> {len(rows)-sum(len(b.parts)-1 for b in books)} originals")
        if not args.apply:
            print("Dry run. No writes to Postgres, R2 or Qdrant.")
            return
        conn.execute("select pg_advisory_xact_lock(hashtextextended('register_originals',0))")
        ids = [part for book in books for part, _ in book.parts]
        conn.execute("select id from public.documents where id=any(%s::uuid[]) order by id for update", (ids,))
        if catalog(conn) != rows:
            raise RuntimeError("Catalog changed. Run the inventory again.")
        endpoint = os.getenv("R2_ENDPOINT") or f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com"
        r2 = R2Client(endpoint, os.environ["R2_BUCKET"], os.environ["R2_ACCESS_KEY_ID"], os.environ["R2_SECRET_ACCESS_KEY"])
        try:
            for book in books:
                register(conn, r2, book)
        finally:
            r2.close()


if __name__ == "__main__":
    main()
