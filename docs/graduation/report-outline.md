# Khung khóa luận để sinh viên biên tập

**Cần điền:** [Trường], [Khoa], [Sinh viên], [Mã số], [Giảng viên hướng dẫn], [Niên khóa]. Không thay bằng thông tin suy đoán.

## Tóm tắt gợi ý

Đề tài xây dựng hệ thống đặt món tiếng Việt qua ứng dụng nhắn tin (Telegram và WhatsApp), kèm trang quản trị và bảng bếp. Agent dùng nguyên bản model huấn luyện sẵn (Claude Haiku 4.5 trên Amazon Bedrock), không huấn luyện lại; model chỉ đề xuất thay đổi giỏ qua tool, server kiểm 29 luật và chỉ ghi khi khách bấm xác nhận. Trên bộ câu giữ riêng v7, hệ thống đạt 23/24 ca và có 0/29 lượt đổi giỏ khi chưa xác nhận, trong khi cách "User → LLM → Order" đổi giỏ khi chưa xác nhận ở 16/29 lượt; đổi lại hệ thống chậm hơn khoảng 3 lần. Triển khai local phục vụ tái lập; bản trên AWS (một máy EC2 sau CloudFront) đã nghiệm thu đường web ngày 19/12/2026, kênh WhatsApp nhận tin thật và agent trả lời đúng nhưng Meta chặn tin trả lời (lỗi 131031), nên demo dùng bot Telegram trên cùng stack, nơi một đơn đã đi trọn ngày 24/12/2026.

Cập nhật số liệu từ report ở lần chạy cuối. Phân biệt parser offline, test nghiệp vụ và đánh giá LLM (Haiku 4.5, đo ngày 18/12/2026).

## Chương 1 — Giới thiệu

Bản nháp: [chương 1](report-introduction.md). Nêu bài toán đồng bộ hội thoại–giỏ–giá–vận hành; mục tiêu, đối tượng, phạm vi, phương pháp phát triển. Giải thích vì sao thêm hội thoại nhưng không cho model tự ghi dữ liệu. Truy vết tới requirements.md.

Không thêm số liệu thị trường, khảo sát hoặc so sánh đối thủ nếu chưa có nguồn và dữ liệu phù hợp.

## Chương 2 — Cơ sở kỹ thuật và liên quan

Bản nháp: [chương 2](report-background.md). Trình bày App Router/Route Handlers, Client Components, kiến trúc chia lớp, repository/provider, structured output, policy, confirmation, transaction, idempotency, state machine và session.

Dùng nguồn chính thức trong references.md. Nếu cần nghiên cứu liên quan, sinh viên phải chọn và phân tích paper thực sự phù hợp. Tài liệu SDK không thay cho literature review hoặc bằng chứng hiệu quả thuật toán.

## Chương 3 — Phân tích và thiết kế

Bản nháp: [chương 3](report-design.md). Đưa use case, ma trận quyền, component/sequence/ER/state diagrams, data dictionary và các quyết định trong architecture.md. Giải thích một tiến trình, snapshot, giới hạn báo cáo và đường đi khi lỗi.

Với kênh WhatsApp và tool agent, dùng mục [Kênh WhatsApp](architecture.md#kênh-whatsapp-issue-16) (sơ đồ một đơn đi qua hệ thống), [semantic layer, context layer và rule engine](architecture.md#semantic-layer-context-layer-và-rule-engine) và [bảng luật](../business-rules.md) có mã R-….

Mô tả nguồn giá server, UUID/hạn/signature, thu hồi phiên và expectedStatus. Với FR36, minh hoạ commit cả giỏ, revision CAS và header chữ ký nội dung; phân biệt atomicity với idempotency khi mất phản hồi. Phân biệt khoá trong tiến trình với transaction phân tán.

## Chương 4 — Cài đặt

Bản nháp: [chương 4](report-implementation.md). Trình bày phân hệ khách, account, chat, giỏ, checkout, quản trị, báo cáo, persistence. Chọn đoạn mã ngắn minh hoạ ranh giới quyền/commit thay vì chép nguyên file. Ảnh phải từ bản chạy thật và không lộ credential/contact thật.

Với Bedrock, mô tả adapter đã cài. Haiku 4.5 đã chạy thật trong các lượt đo có duyệt (xem chương 5); test và CI vẫn dùng mock. Kênh Telegram trên AWS đã có một đơn đi trọn bằng Telegram thật (24/12). WhatsApp chưa có đơn nào như vậy, nên không ghi "đã triển khai" cho kênh đó.

## Chương 5 — Kiểm thử và đánh giá

Phân loại schema/domain, HTTP, restart, cạnh tranh và trình duyệt. Có thể chọn FR36 làm case study: repro ghi một phần bằng mock, fault injection filesystem thật trên dữ liệu giả, stale UI và mất acknowledgement; đối chiếu before/after SHA256 thay vì chỉ ảnh thành công. Ghi số nhóm test, môi trường, ma trận yêu cầu và log/ảnh rút gọn.

Phần đánh giá agent dùng bản nháp [chương 5](report-evaluation.md): bộ giữ riêng, 7 chỉ số, baseline "User → LLM → Order" và giới hạn.

Trình bày dataset 50 câu, cách gán nhãn, supported/challenge, metric, hash và kết quả evaluation-results.md. Phân tích lỗi số lượng bằng chữ, yêu cầu tương đối và cách nói ngoài mẫu. Không lấy latency parser làm latency toàn hệ thống; không báo coverage hoặc tải lớn nếu chưa đo.

## Chương 6 — Kết luận

Bản nháp: [chương 6](report-conclusion.md). Đối chiếu mục tiêu với bằng chứng. Các đóng góp có thể chứng minh: end-to-end, xác nhận đúng thay đổi, giá server, checkout, trạng thái có audit và kiểm thử tái lập. Không mô tả chúng như thuật toán mới chưa được nghiên cứu đối sánh.

Giới hạn: một tiến trình; chưa email recovery/payment/POS; bộ câu đánh giá nhỏ, tự viết, mỗi ca chạy một lần; chưa có người dùng thật; WhatsApp chiều ra bị Meta chặn do tài khoản doanh nghiệp bị hạn chế.

Hướng tiếp: storage đa tiến trình, account lifecycle/OIDC, distributed versioning/idempotency, cập nhật đa thiết bị, dataset độc lập và thử model thật trong ngân sách được duyệt.

## Phụ lục

- API/request không token thật.
- Dataset và từng kết quả.
- Hướng dẫn chạy, admin setup và backup.
- CI run ID nếu đã chạy.
- Kịch bản demo, cấu hình và phân công thực tế.

Đây là khung có căn cứ kỹ thuật, chưa phải khóa luận nộp chính thức. Sinh viên cần hiểu, kiểm tra, bổ sung yêu cầu đơn vị và tuân thủ quy định trích dẫn.
