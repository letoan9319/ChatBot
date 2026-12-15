import { describe, expect, it } from "vitest";
import { catalogSearch, documentReaderHref } from "./document-catalog";
import type { StudyDocument } from "./types";

const pdf = (id: string, name: string, subject = "physics"): StudyDocument => ({
  id, name, subject, file_type: "pdf", size_bytes: 1, status: "ready", error: null, created_at: "2026-01-01",
});

describe("document catalog", () => {
  const book = { ...pdf("book", "Tap1.pdf"), page_count: 515 };
  it("opens absolute pages on one original file and keeps volume numbers distinct", () => {
    const search = catalogSearch("trang 340 vật lý Tập 1");
    expect(search.matches(book, "Vật lý")).toBe(true);
    expect(search.matches(pdf("other", "Tap2.pdf"), "Vật lý")).toBe(false);
    expect(documentReaderHref(book.id, search.page)).toBe("/study/documents/book?page=340");
    expect(catalogSearch("tap1 trang 335–341").matches(book, "Vật lý")).toBe(true);
  });

  it("rejects out-of-range pages, reversed ranges and non-PDF files", () => {
    for (const query of ["trang 0", "trang 516", "trang 50-20"]) {
      expect(catalogSearch(query).matches(book, "Vật lý")).toBe(false);
    }
    expect(catalogSearch("trang 2").matches({ ...book, file_type: "docx" }, "Vật lý")).toBe(false);
    expect(catalogSearch("tap 1").matches(pdf("b", "Tap12.pdf"), "Vật lý")).toBe(false);
  });
});
