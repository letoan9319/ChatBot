import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./actions", () => ({
  setPublication: vi.fn(),
  updateManagedDocument: vi.fn(),
  deleteManagedDocument: vi.fn(),
}));

import { KnowledgeManager } from "./knowledge-manager";

describe("KnowledgeManager rendering", () => {
  it("renders edit, publish, revoke, delete controls and managed documents section without emojis", () => {
    const html = renderToStaticMarkup(
      <KnowledgeManager
        published={[
          {
            id: "doc-pub-1",
            name: "Giáo trình Giải tích 1",
            subject: "calculus",
            file_type: "pdf",
            description: "Tài liệu chính thức",
            published_at: "2026-12-01T00:00:00.000Z",
            canDelete: true,
          },
        ]}
        documents={[
          {
            id: "doc-own-1",
            name: "Bài tập Đại số tuyến tính",
            subject: "linear-algebra",
            file_type: "docx",
          },
        ]}
        otherDocuments={[
          {
            id: "doc-other-1",
            name: "Tài liệu đang chờ",
            subject: "physics",
            file_type: "pdf",
            status: "queued",
            size_bytes: 1024,
            created_at: "2026-12-10T00:00:00.000Z",
            owner_id: "user-2",
            owner_username: "minh_cm",
          },
        ]}
        canManageAllDocuments
        isAdmin
      />,
    );

    expect(html).toContain("Đang có trong kho chung");
    expect(html).toContain("Tài liệu của bạn có thể công bố");
    expect(html).toContain("Tài liệu khác trong hệ thống");
    expect(html).toContain("Giáo trình Giải tích 1");
    expect(html).toContain("Bài tập Đại số tuyến tính");
    expect(html).toContain("Tài liệu đang chờ");
    expect(html).toContain("minh_cm");
    expect(html).toContain("Đang chờ");
    expect(html).toContain("Công bố");
    expect(html).toContain("Thu hồi");
    expect(html).toContain(">Sửa</summary>");
    expect(html).toContain(">Xóa</summary>");
    expect(html).toContain("Nhập “XÓA” để xác nhận");
    expect(html).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it("hides delete button for published documents when caller cannot delete them and hides section 3", () => {
    const html = renderToStaticMarkup(
      <KnowledgeManager
        published={[
          {
            id: "doc-pub-2",
            name: "Giáo trình Vật lý",
            subject: "physics",
            file_type: "pdf",
            description: "",
            published_at: "2026-12-01T00:00:00.000Z",
            canDelete: false,
          },
        ]}
        documents={[]}
        canManageAllDocuments={false}
      />,
    );

    expect(html).toContain(">Sửa</summary>");
    expect(html).toContain(">Thu hồi</summary>");
    expect(html).not.toContain(">Xóa</summary>");
    expect(html).not.toContain("Tài liệu khác");
    expect(html).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});
