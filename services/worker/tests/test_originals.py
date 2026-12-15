from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

import pymupdf
import pytest

from study_worker.register_originals import inventory, register


def part(start, end, **changes):
    return {
        "id": str(start), "name": f"Tập 1 (trang {start}-{end}).pdf",
        "user_id": "publisher", "subject": "physics", "first_page": 1, "last_page": end-start+1,
        "size_bytes": 100, **changes,
    }


@pytest.fixture
def source_folder():
    with TemporaryDirectory(prefix="learnstep-originals-") as directory:
        yield Path(directory)


@pytest.fixture
def original(source_folder):
    path = source_folder / "Tập 1.pdf"
    with pymupdf.open() as document:
        for _ in range(7):
            document.new_page()
        document.save(path)
    return path


def test_full_pdf_is_used_byte_for_byte_and_pages_are_ordered(original):
    rows = [part(4, 7), part(1, 3)]
    book, = inventory(original.parent, rows)
    assert book.path == original and book.size == original.stat().st_size
    assert book.parts == (("1", 0), ("4", 3))
    assert book.pages == 7
    assert book.storage_path.endswith(".pdf")


@pytest.mark.parametrize("second", [
    part(5, 7), part(3, 7), part(4, 6), part(4, 8), part(4, 7, subject="calculus"),
    part(4, 7, user_id="stranger"), part(4, 7, last_page=5),
])
def test_ambiguous_or_incomplete_books_never_get_registered(original, second):
    with pytest.raises(ValueError):
        list(inventory(original.parent, [part(1, 3), second]))


def test_converted_pdf_uses_the_original_image(source_folder):
    image = source_folder / "exam.jpg"
    pixmap = pymupdf.Pixmap(pymupdf.csRGB, (0, 0, 10, 10), False)
    pixmap.clear_with(255)
    pixmap.save(image)
    book, = inventory(source_folder, [part(1, 1, name="exam.pdf")])
    assert book.path == image and book.storage_path.endswith(".jpg") and book.pages == 1


def test_remote_digest_mismatch_stops_registration(original):
    book, = inventory(original.parent, [part(1, 2), part(3, 7)])
    executed = []

    def execute(sql, args=None):
        executed.append(sql)
        return SimpleNamespace(fetchone=lambda: None)

    @contextmanager
    def get(key):
        yield SimpleNamespace(raise_for_status=lambda: None, iter_bytes=lambda: iter([b"wrong"]))

    r2 = SimpleNamespace(head=lambda key: {"size": book.size}, stream_get=get)
    with pytest.raises(ValueError, match="verification failed"):
        register(SimpleNamespace(execute=execute), r2, book)
    assert not any("insert into" in sql for sql in executed)
