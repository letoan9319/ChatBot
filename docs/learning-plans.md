# Đối chiếu sơ đồ chức năng LearnStep

| Nhóm | Hiện trạng trong mã |
|---|---|
| 1. Tài khoản | Đăng ký, xác nhận email, đăng nhập, đặt lại mật khẩu và tạo username đã có. |
| 2. Kho tài liệu | Kho riêng/chung, upload, index, retry, đọc và xóa đã có. |
| 3. Hỏi đáp | Chọn nguồn, RAG, trích dẫn, lịch sử và sao chép đã có. |
| 4. Nhóm học | Tìm, tạo, tham gia, rời nhóm và nhắn tin đã có. |
| 5. Hoạt động | Tổng quan, streak, lịch, số tài liệu và số phiên đã có. |
| 6. Thông báo | Đọc, đánh dấu đã đọc và mở nhóm/hội thoại liên quan đã có. |
| 7. Tùy chỉnh | Giao diện, cỡ chữ, phím gửi, tự cuộn và khôi phục mặc định đã có. |
| 8. Vận hành | Quản lý công bố nguồn chung, hàng đợi, phân quyền, dọn dữ liệu và fallback. |
| 9. Học theo tiến trình | Chọn môn, học lần lượt 8 chương theo đề cương chuẩn. Mỗi bài có mục tiêu, bài giảng đã duyệt kèm trích dẫn và bài kiểm tra chấm ở máy chủ; đạt 70% mở bài tiếp theo. Bài chưa có bài giảng cho phép nhờ trợ giảng giảng rồi tự đánh dấu đã học. |
| 10. Tự học | Có kế hoạch theo chủ đề, mục tiêu, nguồn và lịch. Người học tự viết ghi chú, tóm tắt và thẻ, làm câu hỏi mẫu theo môn và ghi tự đánh giá. Trợ giảng dùng tài liệu đã chọn. |

Mở **Kế hoạch** trong góc học tập, chọn phương thức rồi bấm **Tạo kế hoạch** (hoặc chọn một mẫu bắt đầu nhanh). Trình tạo gồm ba bước: môn và chủ đề, mục tiêu và nhịp học, tài liệu nguồn. Sau khi tạo, chỉnh tiếp và bấm **Lưu kế hoạch** để đồng bộ. Danh sách hiện tiến độ và ngày ôn; kế hoạch quá hạn hoặc đến hạn ôn hôm nay được đưa lên đầu. Có thể xóa kế hoạch đã lưu. Có thể dán liên kết chi tiết hoặc đoạn nguồn từ trích dẫn vào ghi chú. Ngày ôn lưu trong kế hoạch. Nội dung ba bài của mỗi môn và câu hỏi là bộ mẫu cố định. Nhắc lịch tự động và tạo đề theo chủ đề tùy ý là phần mở rộng.

Cần áp dụng migration `202611120001_learning_plans.sql` và `202611270001_learning_plans_delete.sql` vào đúng Supabase project trước khi dùng. RLS giới hạn đọc, ghi và xóa theo tài khoản. Revision giúp phát hiện hai tab ghi đè cùng một kế hoạch.

## Thẻ ghi nhớ và ôn tập (Tự học)

Mỗi kế hoạch tự học có tối đa 500 thẻ (5.000 thẻ mỗi tài khoản), lưu trong bảng `study_cards` thay cho mảng `cards` cũ trong kế hoạch; migration `202611300001_study_cards.sql` chuyển thẻ cũ sang bảng mới. Lịch ôn theo hộp Leitner do RPC `app_review_card` tính theo ngày Việt Nam:

- **Quên**: về hộp 1, ôn lại ngay trong phiên và vẫn đến hạn hôm nay.
- **Khó**: giữ hộp, ôn lại sau nửa khoảng cách của hộp (tối thiểu 1 ngày).
- **Nhớ**: lên hộp kế tiếp, khoảng cách 1, 3, 7, 16, 35 ngày.

Thẻ ở hộp 3 trở lên được tính là đã thuộc. Mỗi lần ôn ghi nhận một ngày học cho chuỗi ngày. Tab **Tự học** hiện mục **Ôn hôm nay** gom thẻ đến hạn của mọi kế hoạch; trang **Tổng quan** có nút mở thẳng phiên ôn. Người học chỉ sửa được nội dung thẻ; hộp và ngày đến hạn chỉ đổi qua RPC.

## Tạo thẻ và đề luyện tập bằng AI (Tự học)

Trong kế hoạch tự học đã lưu, **Tạo thẻ bằng AI** và **Luyện tập** gửi yêu cầu qua hội thoại tạm của trợ giảng, nên cần worker đang chạy và dùng chung giới hạn của chat:

- Có tài liệu đã lưu trong kế hoạch: AI đọc đúng các tài liệu đó (không gửi kèm môn để tránh lỗi tài liệu khác môn).
- Chưa chọn tài liệu: AI dùng giáo trình trong kho chung của môn.
- Prompt được viết như yêu cầu giải thích khái niệm để worker không ẩn đáp án (worker ẩn đáp án với cụm như "tính đạo hàm", "giải bài").

Thẻ AI đề xuất được người học chọn và sửa trước khi thêm. Đề luyện tập (5–15 câu) cho phép bỏ câu sai đề trước khi nộp; RPC `app_record_practice` tự chấm từ đáp án lưu kèm, giữ 50 lần gần nhất mỗi kế hoạch và ghi nhận ngày học. Câu sai có thể chuyển thành thẻ ôn. Cần migration `202612010001_practice_attempts.sql`.

## Lộ trình theo chương

Tab **Học theo tiến trình** mở lộ trình môn học: chọn môn, xem 8 chương và các bài, bấm **Học tiếp** để vào bài đang dở. Bài sau chỉ mở khi mọi bài trước đã qua. Đề cương (tên chương, bài và mục tiêu) nằm trong [`course.ts`](../apps/web/src/core/course.ts); mã bài có dạng `calculus.c3.l1` và không nên đổi sau khi đã có tiến độ.

Nội dung bài giảng do người có vai trò `content_manager` hoặc `admin` soạn tại `/admin/course` (menu tài khoản, mục **Soạn lộ trình học**):

1. Chọn bài, bấm **Tạo nháp bằng AI**. Trang gửi yêu cầu qua hội thoại tạm ở chế độ kho chung theo môn, nên cần worker đang chạy và giáo trình đã công bố trong kho chung để có trích dẫn.
2. Bản nháp được tách thành bài giảng Markdown và tối đa 10 câu trắc nghiệm. Người soạn sửa nội dung, đáp án và giải thích.
3. **Công bố** để người học thấy; **Gỡ công bố và lưu nháp** để ẩn lại. Nguồn trích dẫn chỉ được trỏ tới tài liệu đã công bố.

Nội dung soạn sẵn nằm trong [`content/course`](../content/course), mỗi bài một file `<mã bài>.md` cùng định dạng với bản nháp AI (bài giảng, rồi mục `## Câu hỏi kiểm tra`). Kiểm tra bằng `node scripts/publish-course-content.mjs --dry-run`; công bố bằng cùng lệnh không có `--dry-run` (thêm `--draft` để chỉ lưu nháp), cần `SUPABASE_URL` và `SUPABASE_SERVICE_ROLE_KEY` trong biến môi trường. Lệnh ghi đè bài cùng mã, kể cả bản đã sửa trên `/admin/course`.

Người học không đọc được đáp án: RPC `app_course_lesson` bỏ đáp án, còn `app_submit_lesson_quiz` chấm và ghi tiến độ vào `course_progress` (RLS chỉ cho đọc tiến độ của chính mình, không ghi trực tiếp). Cần áp dụng migration `202611280001_course_lessons.sql`.
