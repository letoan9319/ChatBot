import pymupdf

from study_worker.figures import (
    extract_figure_refs,
    extract_pdf_figures,
    normalize_figure_label,
    pages_with_figure_refs,
    select_document_figures,
)


def _solid_png_bytes(width: int, height: int, color: tuple[int, int, int]) -> bytes:
    pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, width, height), False)
    pix.clear_with(0)
    # Fill RGB pixels directly so distinct figures produce valid embedded rasters.
    row = bytes(color) * width
    pix.set_origin(0, 0)
    data = row * height
    rgb_pix = pymupdf.Pixmap(pymupdf.csRGB, width, height, data, False)
    return rgb_pix.tobytes("png")


def test_figure_label_normalization_and_chunk_page_detection():
    assert normalize_figure_label("Xem Hình 2-4 bên dưới") == "hinh 2.4"
    assert normalize_figure_label("Theo Fig. 3.1") == "hinh 3.1"
    assert extract_figure_refs("Đối chiếu Hình 1.1 và Hình 1-2.") == {"hinh 1.1", "hinh 1.2"}

    pages = pages_with_figure_refs([
        {"page": 1, "content": "Đoạn lý thuyết không nhắc hình."},
        {"page": 3, "content": "Xem Hình 3.2: Đường cong đáp ứng tần số."},
    ])
    assert list(pages.keys()) == [3]
    assert "Hình 3.2" in pages[3]


def test_extract_pdf_figures_captures_multiple_images_with_bbox_captions_and_scan_snapshots():
    doc = pymupdf.open()

    # Page 1: 2 embedded diagrams + 1 tiny UI icon (should ignore icon and pair each diagram to its caption)
    page1 = doc.new_page(width=595, height=842)
    img_a = _solid_png_bytes(220, 140, (20, 90, 180))
    img_b = _solid_png_bytes(220, 140, (180, 70, 20))
    icon = _solid_png_bytes(24, 24, (100, 100, 100))

    page1.insert_image(pymupdf.Rect(70, 60, 290, 200), stream=img_a)
    page1.insert_textbox(pymupdf.Rect(70, 208, 360, 240), "Hinh 1.1: Do thi ham bac ba")

    page1.insert_image(pymupdf.Rect(70, 380, 290, 520), stream=img_b)
    page1.insert_textbox(pymupdf.Rect(70, 528, 360, 560), "Hinh 1.2: Vecto tiep tuyen va phap tuyen")

    page1.insert_image(pymupdf.Rect(500, 30, 530, 60), stream=icon)

    rgba_data = bytes([10, 120, 220, 180]) * (180 * 120)
    rgba_pix = pymupdf.Pixmap(pymupdf.csRGB, 180, 120, rgba_data, True)
    page1.insert_image(pymupdf.Rect(340, 60, 520, 180), stream=rgba_pix.tobytes("png"))

    # Page 2: full-page scan image (no embedded sub-figure), but OCR chunk on page 2 references Figure 2.1
    page2 = doc.new_page(width=595, height=842)
    full_scan = _solid_png_bytes(595, 842, (240, 240, 235))
    page2.insert_image(pymupdf.Rect(0, 0, 595, 842), stream=full_scan)

    pdf_bytes = doc.tobytes()
    doc.close()

    extracted = extract_pdf_figures(
        pdf_bytes,
        chunk_figure_pages={2: "Hình 2.1: Mạch dao động LC lý tưởng"},
    )
    embedded = [item for item in extracted if item["kind"] == "embedded"]
    snapshots = [item for item in extracted if item["kind"] == "page_snapshot"]

    assert len(embedded) == 3
    assert embedded[0]["figure_label"] == "Hình 1.1"
    assert "Do thi ham bac ba" in embedded[0]["caption"]
    assert embedded[1]["figure_label"] == "Hình 1.2"
    assert "Vecto tiep tuyen" in embedded[1]["caption"]
    assert any(item["mime_type"] == "image/png" for item in embedded)

    assert len(snapshots) == 1
    assert snapshots[0]["page"] == 2
    assert snapshots[0]["figure_label"] == "Hình 2.1"


class _FakeResult:
    def __init__(self, rows):
        self._rows = rows

    def fetchall(self):
        return self._rows


class _FakeConn:
    def __init__(self, rows):
        self.rows = rows

    def execute(self, sql, params=None):
        return _FakeResult(self.rows)


def test_select_document_figures_ranks_exact_label_and_embedding_similarity():
    doc_id = "11111111-1111-4111-8111-111111111111"
    fig1_id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    fig2_id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    fig3_id = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"

    conn = _FakeConn([
        {
            "id": fig1_id,
            "document_id": doc_id,
            "page": 5,
            "ordinal": 0,
            "kind": "embedded",
            "figure_label": "Hình 1.1",
            "caption": "Hình 1.1: Đồ thị đạo hàm cấp một và tiếp tuyến",
            "embedding": [0.6, 0.5, 0.0],
            "document_name": "Giai_tich_1.pdf",
        },
        {
            "id": fig2_id,
            "document_id": doc_id,
            "page": 5,
            "ordinal": 1,
            "kind": "embedded",
            "figure_label": "Hình 1.2",
            "caption": "Hình 1.2: Ý nghĩa hình học của vi phân và tiếp tuyến",
            "embedding": [0.0, 1.0, 0.0],
            "document_name": "Giai_tich_1.pdf",
        },
        {
            "id": fig3_id,
            "document_id": doc_id,
            "page": 25,
            "ordinal": 0,
            "kind": "page_snapshot",
            "figure_label": "Hình 5.9",
            "caption": "Hình 5.9: Chủ đề không liên quan ở trang xa",
            "embedding": [0.0, 0.0, 1.0],
            "document_name": "Giai_tich_1.pdf",
        },
    ])

    selected_chunks = [
        {"document_id": doc_id, "page": 5, "content": "Ta xét tiếp tuyến tại điểm M như Hình 1.2."}
    ]
    picked = select_document_figures(
        conn,
        "Giải thích Hình 1.2 về tiếp tuyến",
        selected_chunks,
        query_embedding=[0.0, 1.0, 0.0],
        limit=2,
    )
    assert len(picked) == 2
    assert picked[0]["thumbnail"] == f"/api/documents/{doc_id}/figures/{fig2_id}"
    assert picked[0]["url"] == f"/study/documents/{doc_id}?page=5"
    assert picked[0]["provider"] == "Giáo trình"
    assert picked[0]["label"] == "I1"
    # Far page (page 25) should be excluded.
    assert all(fig3_id not in item["thumbnail"] for item in picked)


def test_select_document_figures_rejects_off_topic_figures_even_on_same_page():
    doc_id = "22222222-2222-4222-8222-222222222222"
    fig_id = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
    conn = _FakeConn([
        {
            "id": fig_id,
            "document_id": doc_id,
            "page": 6,
            "ordinal": 0,
            "kind": "embedded",
            "figure_label": None,
            "caption": "Độ dốc của tiếp tuyến đường cong y = f(x) tại điểm M",
            "embedding": [1.0, 0.0, 0.0],
            "document_name": "Dao ham - Vi phan (1).pdf",
        },
    ])

    selected_chunks = [
        {"document_id": doc_id, "page": 6, "content": "Độ dốc của tiếp tuyến đường cong y = f(x)."}
    ]
    # Off-topic physics question with orthogonal embedding must NOT receive calculus figures.
    off_topic = select_document_figures(
        conn,
        "Phân tích lực căng dây và lực quán tính trong hệ quy chiếu đứng yên kèm hình minh họa",
        selected_chunks,
        query_embedding=[0.0, 1.0, 0.0],
        limit=2,
    )
    assert off_topic == []

    # Matching calculus question still retrieves the exact figure.
    on_topic = select_document_figures(
        conn,
        "Ý nghĩa hình học của tiếp tuyến đường cong là gì?",
        selected_chunks,
        query_embedding=[0.9, 0.1, 0.0],
        limit=2,
    )
    assert len(on_topic) == 1
    assert on_topic[0]["thumbnail"] == f"/api/documents/{doc_id}/figures/{fig_id}"
