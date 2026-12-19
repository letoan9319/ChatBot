export const welcomeGuidePath = "/study?welcome=1";

export function shouldShowWelcomeGuide(welcome: unknown, hasConversation: boolean, hasLibrary: boolean) {
  return welcome === "1" && !hasConversation && !hasLibrary;
}

export const guideTopics = {
  study: {
    title: "Chat với AI",
    intro: "Hỏi về một khái niệm, gửi đề bài và mở nguồn để đối chiếu lời giải.",
    art: "tutor",
    steps: [
      "Vào Chat với AI. Nhập câu hỏi, dán ảnh đề bài hoặc yêu cầu vẽ đồ thị hàm số và sơ đồ lực vào ô chat; chọn môn học hoặc tài liệu qua nút cộng nếu muốn thu hẹp phạm vi.",
      "Trợ giảng tự động ưu tiên tài liệu bạn chọn và kho học liệu chung, đồng thời tự mở rộng sang nguồn mở uy tín, ảnh minh họa và đồ thị tương tác khi cần làm rõ khái niệm.",
      "Bấm Dừng khi muốn ngắt phản hồi. Chọn trích dẫn dưới câu trả lời, mở Nguồn để đối chiếu trang gốc, hoặc bấm vào ảnh minh họa để xem phóng to.",
    ],
    action: "Mở trợ giảng",
  },
  library: {
    title: "Kho tài liệu",
    intro: "Tìm giáo trình trong kho chung hoặc tải tài liệu của riêng bạn lên.",
    art: "library",
    steps: [
      "Vào Kho tài liệu, chọn Tài liệu chung, rồi tìm theo tên, môn học hoặc khoảng trang.",
      "Trong Tài liệu của tôi, chọn môn học và bấm Tải tài liệu lên để thêm PDF hoặc DOCX. Chờ đến khi tài liệu báo Sẵn sàng.",
      "Chọn Mở PDF, Xem ảnh hoặc Tải DOCX để xem bản gốc. Đánh dấu Hỏi đáp để dùng toàn bộ tài liệu làm một nguồn.",
    ],
    action: "Mở kho tài liệu",
  },
  history: {
    title: "Phiên học",
    intro: "Tìm lại, ghim, đổi tên hoặc dọn các phiên học ở thanh bên trái.",
    art: "history",
    steps: [
      "Mở mục Gần đây ở thanh bên trái để tìm theo tên và quay lại các phiên học đã lưu.",
      "Di chuột vào một phiên rồi chọn nút ba chấm dọc để Ghim lên đầu, Đổi tên, Đánh dấu chưa đọc hoặc Xóa phiên đó.",
      "Trong Chat với AI, chọn Chat tạm thời khi muốn đặt câu hỏi mà không lưu vào danh sách phiên ở thanh bên.",
    ],
    action: "Mở lịch sử trò chuyện",
  },
  plans: {
    title: "Kế hoạch",
    intro: "Chia mục tiêu học thành các việc có thể theo dõi.",
    art: "planner",
    steps: [
      "Trong Học theo tiến trình, chọn Bắt đầu hoặc Học tiếp bên cạnh môn học. Bấm vào số chương để xem lộ trình.",
      "Trong Tự học, chọn Tạo kế hoạch hoặc dùng mẫu. Chọn chương, đặt mục tiêu, thêm tài liệu nếu cần rồi bấm Tạo kế hoạch.",
      "Mở kế hoạch đã lưu để xem Tổng quan, Thẻ ghi nhớ, Luyện tập và Ghi chú. Bấm Lưu thay đổi sau khi chỉnh sửa.",
    ],
    action: "Mở kế hoạch",
  },
  groups: {
    title: "Nhóm học",
    intro: "Trao đổi bài tập và chia sẻ cách giải với bạn học.",
    art: "groups",
    steps: [
      "Vào Nhóm học. Chọn Tạo nhóm để mở nhóm mới hoặc chọn một nhóm rồi bấm Tham gia nhóm học.",
      "Dán ảnh vào ô chat hoặc dùng Đính kèm ảnh. Mở Sticker và emoji để gửi sticker hoặc chèn emoji. Dùng Thả cảm xúc bên dưới tin nhắn để phản hồi.",
      "Nếu là chủ nhóm, mở Thành viên để sửa thông tin, loại thành viên hoặc xóa nhóm. Xóa nhóm cũng xóa lịch sử chat của nhóm.",
    ],
    action: "Mở nhóm học",
  },
  overview: {
    title: "Tiến độ và thông báo",
    intro: "Xem nhịp học và theo dõi các cập nhật trong app.",
    art: "progress",
    steps: [
      "Vào Tổng quan để xem chuỗi ngày học, tổng số ngày học, tài liệu sẵn sàng và những phiên đã lưu.",
      "Trong Chat với AI, chọn chuỗi ngày học trên thanh đầu trang để xem các ngày đã được ghi nhận.",
      "Mở Thông báo trên thanh đầu trang để xem cập nhật về tài liệu, câu trả lời và nhóm học. Chọn thông báo để đến nội dung liên quan khi có liên kết.",
    ],
    action: "Mở tổng quan",
  },
  settings: {
    title: "Hồ sơ và cài đặt",
    intro: "Tùy chỉnh ảnh đại diện và cách đọc, gửi câu hỏi.",
    art: "profile",
    steps: [
      "Mở Tài khoản, chọn Hồ sơ và cài đặt, chọn Ảnh đại diện rồi bấm Lưu ảnh đại diện.",
      "Trong Giao diện & đọc, chọn Chế độ hiển thị và Cỡ chữ lời giải.",
      "Trong Hội thoại, chọn có dùng Enter để gửi hay không và bật hoặc tắt Tự cuộn theo câu trả lời.",
    ],
    action: "Mở cài đặt",
  },
} as const;

export type GuideTopic = keyof typeof guideTopics;
export const guideTopicIds = Object.keys(guideTopics) as GuideTopic[];

export const welcomeCards = [
  { topic: "study", title: "Hỏi trợ giảng", tryNext: "Thử hỏi “Gradient là gì?” rồi mở một trích dẫn nếu câu trả lời có nguồn." },
  { topic: "library", title: "Tìm và dùng tài liệu", tryNext: "Thử tìm một giáo trình trong Tài liệu chung, rồi chọn tài liệu đó khi đặt câu hỏi." },
  { topic: "groups", title: "Lập kế hoạch và học cùng nhóm", tryNext: "Thử tạo một kế hoạch ôn bài hoặc tìm một nhóm theo môn bạn đang học." },
] as const satisfies ReadonlyArray<{ topic: GuideTopic; title: string; tryNext: string }>;
