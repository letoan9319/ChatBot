"""Author the functional tree from the maintained use cases and worker scope."""
from pathlib import Path
import json
import re

ROOT = Path(__file__).resolve().parent


def use_cases(filename):
    source = (ROOT / filename).read_text(encoding='utf-8')
    result = []
    for code, label in re.findall(r' usecase "([A-Z]+-\d+)\\n(.*?)" as ', source):
        result.append({'label': label.split('\\n--')[0].replace('\\n', ' '), 'use_case': code})
    return result


def node(label, children, evidence):
    return {'label': label, 'children': children, 'evidence': evidence}


def leaves(*labels):
    return [{'label': label} for label in labels]


def designed(label, children):
    item = node(label, children, 'docs/diagrams/learning-modes-proposal.md')

    def mark(branch):
        branch['status'] = 'designed'
        for child in branch.get('children', []):
            mark(child)

    mark(item)
    return item


def build_tree():
    return node('LearnStep — Hỗ trợ tự học theo tài liệu', [
        node('Quản lý tài khoản và hồ sơ', use_cases('02a-account-use-cases.puml'),
             'apps/web/src/components/auth-form.tsx; apps/web/src/components/username-setup.tsx'),
        node('Quản lý kho tài liệu', [
            node('Quản lý tài liệu cá nhân', use_cases('02b-personal-document-use-cases.puml'),
                 'apps/web/src/components/document-repository.tsx'),
            node('Tra cứu và sử dụng tài liệu chung', use_cases('02c-shared-document-use-cases.puml'),
                 'supabase/migrations/202610300001_document_repository.sql'),
            node('Xử lý và lập chỉ mục tài liệu', leaves(
                'Trích xuất văn bản PDF / DOCX và ảnh (OCR)',
                'Chuyển PDF scan và công thức qua MinerU',
                'Trích xuất hình minh họa SGK (embedded và page_snapshot)',
                'Chia đoạn theo trang, mục, đoạn văn và giữ vị trí nguồn',
                'Tạo embedding BGE-M3 / OpenRouter và ghi chỉ mục vector',
                'Lưu chunks, figures và kết quả xử lý vào PostgreSQL'),
                 'services/worker/src/study_worker/documents.py; mineru_runner.py; figures.py; question_image.py; main.py'),
        ], 'docs/document-repository.md'),
        node('Hỗ trợ hỏi đáp và hội thoại', [
            node('Hỏi đáp và đối chiếu trích dẫn', use_cases('02d-rag-use-cases.puml'),
                 'apps/web/src/components/study-workspace.tsx'),
            node('Tra cứu và tiếp tục hội thoại đã lưu', use_cases('02e-history-use-cases.puml'),
                 'apps/web/src/components/study-workspace.tsx'),
            node('Xử lý câu hỏi theo nguồn và chế độ học', leaves(
                'Truy xuất lai Qdrant dense + PostgreSQL FTS và mở rộng stub',
                'Sắp xếp lại nguồn bằng Rerank / chuẩn hóa ngữ cảnh giáo trình',
                'Tìm kiếm SearXNG / Wikipedia / Crossref / OpenAlex / Wikimedia Commons',
                'Đọc ảnh câu hỏi trực tiếp (Qwen Vision) hoặc OCR fallback',
                'Sinh suy luận (thinking stream), câu trả lời và biểu đồ STEM',
                'Kiểm tra nhãn trích dẫn, khôi phục thiếu nguồn và chèn hình minh họa'),
                 'services/worker/src/study_worker/main.py; retrieval.py; rag.py; web_search.py; question_image.py; deploy_chat.py'),
        ], 'docs/architecture.md'),
        node('Hỗ trợ nhóm học tập', [
            *use_cases('02f-study-group-use-cases.puml'),
            *leaves(
                'Gửi ảnh câu hỏi (tối đa 512 KB) và bộ sticker trong nhóm',
                'Thả biểu cảm tin nhắn theo thành viên nhóm',
                'Kiểm duyệt và xóa nhóm học bởi quản trị viên'),
        ], 'apps/web/src/components/study-groups.tsx; supabase/migrations/202610290001_community.sql; 20261119155925_group_message_reactions.sql; 202611250001_group_moderation.sql'),
        node('Theo dõi hoạt động học', [
            node('Cung cấp thông tin hoạt động học', use_cases('02h-learning-activity-use-cases.puml'),
                 'apps/web/src/components/study-overview.tsx; apps/web/src/components/study-streak.tsx'),
            node('Ghi nhận ngày học hợp lệ', leaves(
                'Ghi nhận ngay khi người học gửi câu hỏi trong hội thoại',
                'Ghi nhận khi ôn thẻ ghi nhớ Leitner hoặc nộp bài tự luyện',
                'Tính chuỗi ngày liên tiếp, kỷ lục và lịch hoạt động'),
                 'supabase/migrations/202611250004_streak_on_question.sql; 202611300001_study_cards.sql; 202612010001_practice_attempts.sql'),
        ], 'docs/streaks.md'),
        node('Cung cấp thông báo trong ứng dụng', [
            node('Tra cứu và xử lý thông báo', use_cases('02g-notification-use-cases.puml'),
                 'apps/web/src/components/notification-center.tsx'),
            node('Tạo thông báo theo sự kiện', leaves(
                'Thông báo kết quả xử lý tài liệu', 'Thông báo kết quả / gián đoạn câu trả lời',
                'Thông báo tin nhắn nhóm mới'),
                 'supabase/migrations/202610290001_community.sql'),
        ], 'docs/community.md'),
        node('Tùy chỉnh trải nghiệm học', use_cases('02i-settings-use-cases.puml'),
             'apps/web/src/components/study-settings.tsx; apps/web/src/components/use-study-preferences.ts'),
        node('Vận hành, quản trị và tối ưu mô hình', [
            node('Quản lý tài liệu chung', use_cases('02j-publication-use-cases.puml'),
                 'docs/document-repository.md; supabase/migrations/20261112150505_content_management.sql'),
            node('Quản trị RBAC và nội dung khóa học', leaves(
                'Phân quyền content_manager và kiểm duyệt nhóm trong Admin Console',
                'Soạn thảo bằng AI, lưu nháp và công bố bài giảng tại /admin/course',
                'Ghi nhật ký kiểm toán quản trị và công bố nguồn'),
                 'apps/web/src/app/admin/actions.ts; apps/web/src/app/admin/course/page.tsx; supabase/migrations/202611260002_admin_rbac.sql; 202611280001_course_lessons.sql'),
            node('Điều phối công việc nền và provider AI', leaves(
                'Tiếp nhận và nhận xử lý công việc từ hàng đợi PGMQ',
                'Giữ lease và cập nhật heartbeat chung cùng worker OCR MinerU',
                'Thử lại khi lỗi / lưu trạng thái kết thúc hoặc dừng theo yêu cầu',
                'Chọn provider Ollama / OpenRouter / Deploy.com và fallback đa tầng'),
                 'services/worker/src/study_worker/main.py; config.py; fallback.py; deploy_chat.py; mineru_runner.py'),
            node('Kiểm soát truy cập và hạn mức lưu trữ', leaves(
                'Kiểm tra chủ sở hữu, thành viên nhóm và nguồn công bố qua RLS/RPC',
                'Áp dụng quota R2 90% free-tier (9 GB, 900k Class A, 9M Class B) và idempotency',
                'Kiểm tra phiên bản nguồn và nhật ký chat trước khi lưu kết quả',
                'Cấp URL SigV4 R2 hoặc Supabase signed URL có thời hạn'),
                 'apps/web/src/app/api/[[...path]]/route.ts; apps/web/src/core/r2-storage.ts; supabase/migrations/202611280003_r2_storage_quota.sql'),
            node('Dọn dữ liệu tài liệu bị xóa', leaves(
                'Xóa tệp R2/Supabase, hình minh họa, vector Qdrant và chunks',
                'Dọn upload bỏ dở / quét lại tệp phát sinh trễ'),
                 'services/worker/src/study_worker/main.py; services/worker/src/study_worker/r2.py'),
            node('Chưng cất tri thức và tinh chỉnh mô hình cục bộ', leaves(
                'Thu thập prompt bank và chưng cất CoT từ DeepSeek-V4.1-Flash',
                'Lọc 4 tầng chất lượng dữ liệu SFT và chống rò rỉ tài liệu',
                'Huấn luyện QLoRA trên Qwen3.5-4B và đóng gói GGUF Q4_K_M'),
                 'notebooks/scripts/train_reasoning_sft.py; notebooks/scripts/clean_reasoning_sft_v2.py; docs/evaluation.md'),
        ], 'docs/deployment.md'),
        node('Học theo tiến trình', [
            node('Thiết lập lộ trình học theo môn', leaves(
                'Chọn môn Giải tích, Đại số tuyến tính hoặc Vật lý đại cương',
                'Đặt mục tiêu đầu ra và nhịp học theo tuần',
                'Gắn nguồn tài liệu ưu tiên cho lộ trình'),
                 'apps/web/src/components/learning-plans.tsx; apps/web/src/core/learning-plan.ts'),
            node('Học lần lượt theo 8 chương và 24 bài học', leaves(
                'Nhận thứ tự mở khóa bài học và điều kiện tiên quyết',
                'Đọc bài giảng biên soạn hoặc hỏi AI trực tiếp theo mục tiêu bài',
                'Làm bài kiểm tra trắc nghiệm cuối bài (đạt từ 70% trở lên)',
                'Mở khóa bài tiếp theo trong giáo trình 72 bài toàn hệ thống'),
                 'apps/web/src/components/course-path.tsx; apps/web/src/core/course.ts; supabase/migrations/202611280001_course_lessons.sql'),
            node('Đánh giá và theo dõi tiến độ lộ trình', leaves(
                'Xem tỷ lệ hoàn thành theo từng bài và từng chương',
                'Lưu điểm cao nhất và số lượt làm bài trong course_progress',
                'Ôn lại bài giảng đã mở hoặc học bổ sung qua trợ giảng'),
                 'apps/web/src/components/course-path.tsx; supabase/migrations/202611280001_course_lessons.sql'),
        ], 'docs/learning-plans.md'),
        node('Tự học', [
            node('Xác định chủ đề, tài liệu và ghi chú tự học', leaves(
                'Lựa chọn môn học, chủ đề và gắn nguồn tài liệu riêng',
                'Đặt mục tiêu và kế hoạch thời gian tự học',
                'Viết và chỉnh sửa ghi chú học tập theo kế hoạch'),
                 'apps/web/src/components/learning-plans.tsx; apps/web/src/core/learning-plan.ts'),
            node('Quản lý và ôn tập thẻ ghi nhớ Leitner', leaves(
                'Tạo thẻ thủ công hoặc sinh bộ thẻ bằng AI theo tài liệu',
                'Ôn tập giãn cách 5 hộp Leitner theo chu kỳ 1, 3, 7, 16, 35 ngày',
                'Theo dõi giới hạn 500 thẻ mỗi kế hoạch và 5000 thẻ mỗi tài khoản'),
                 'apps/web/src/components/flashcard-board.tsx; apps/web/src/core/study-cards.ts; supabase/migrations/202611300001_study_cards.sql'),
            node('Tự kiểm tra kiến thức và theo dõi kết quả', leaves(
                'Sinh đề tự luyện trắc nghiệm 5–15 câu bằng AI theo phạm vi',
                'Chấm điểm, xem giải thích chi tiết từng câu sai và hỏi lại AI',
                'Lưu lịch sử tối đa 50 lượt kiểm tra mỗi kế hoạch'),
                 'apps/web/src/components/plan-practice.tsx; apps/web/src/core/self-study-ai.ts; supabase/migrations/202612010001_practice_attempts.sql'),
        ], 'docs/learning-plans.md'),
    ], 'docs/diagrams/use-cases.md')


STYLE = '''@startwbs
skinparam backgroundColor white
skinparam defaultFontName Arial
skinparam defaultFontSize 16
skinparam shadowing false
<style>
wbsDiagram {
 node {
  BackgroundColor #f5faf7
  LineColor #218660
  FontColor #273340
  Padding 12
  Margin 4
  MaximumWidth 290
  RoundCorner 4
 }
 :depth(0) {
  BackgroundColor #e2efe8
  FontSize 24
  FontStyle bold
  MaximumWidth 450
 }
 :depth(1) {
  BackgroundColor #eaf3ee
  FontStyle bold
 }
 arrow {
  LineColor #526477
  LineThickness 1.5
 }
}
</style>
'''


def walk(item, code='0', depth=0):
    yield item, code, depth
    for i, child in enumerate(item.get('children', []), 1):
        yield from walk(child, str(i) if depth == 0 else f'{code}.{i}', depth + 1)


def main():
    tree = build_tree()
    rows = list(walk(tree))
    codes = [n['use_case'] for n, _, _ in rows if 'use_case' in n]
    assert len(codes) == len(set(codes)) == 64
    (ROOT / 'functional-decomposition.json').write_text(
        json.dumps(tree, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    for filename, max_depth in [('13-functional-decomposition', 2), ('13a-functional-decomposition-detail', 3),
                                ('13b-learning-modes-proposal', 3)]:
        lines = [STYLE]
        for item, code, depth in rows:
            if filename == '13b-learning-modes-proposal':
                if depth == 0:
                    lines.append('* Phương thức học tập đã triển khai')
                    continue
                if code.split('.')[0] not in ('9', '10'):
                    continue
            if depth > max_depth:
                continue
            prefix = '*' * (depth + 1) + ('<' if depth >= 2 else '')
            lines.append(f"{prefix} {code}. {item['label']}")
        lines.append('@endwbs')
        (ROOT / f'{filename}.puml').write_text('\n'.join(lines) + '\n', encoding='utf-8')
    print(f'Functional tree: {len(tree["children"])} branches, {len(rows)} nodes, '
          'covers all 64 maintained use cases and the two learning modes.')


if __name__ == '__main__':
    main()
