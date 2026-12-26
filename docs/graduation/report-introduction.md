# Bản nháp chương 1: Giới thiệu

Bản nháp để sinh viên biên tập lại theo lời của mình. Những chỗ trong ngoặc vuông như **[Trường]**, **[Giảng viên hướng dẫn]** phải điền thông tin thật; không thay bằng thông tin suy đoán. Theo [đề cương báo cáo](report-outline.md), chương này không đưa số liệu thị trường, khảo sát hay so sánh đối thủ khi chưa có nguồn.

## 1.1 Đặt vấn đề

Đặt món ăn nhanh hiện nay thường đi qua ứng dụng hoặc website: khách cài ứng dụng, tạo tài khoản, lướt thực đơn qua nhiều màn hình rồi mới đặt được. Nhắn tin là cách giao tiếp quen thuộc hơn với nhiều người, nên một hướng tự nhiên là cho khách đặt món ngay trong ứng dụng chat họ đang dùng, ví dụ WhatsApp hoặc Telegram.

Model ngôn ngữ lớn (LLM) hiện đủ khả năng hiểu câu tiếng Việt tự nhiên như "cho mình 2 miếng gà với 1 pepsi lon, à đổi pepsi sang 7up". Nhưng nếu để model trực tiếp ghi giỏ hàng và tạo đơn, hệ thống gặp ba rủi ro:

1. **Sai món hoặc sai số lượng** khi model hiểu nhầm câu, nhất là câu đổi ý giữa chừng.
2. **Sai giá** khi model tự tính tổng tiền hoặc nhắc một giá không có trong thực đơn.
3. **Tạo đơn khi khách chưa thật sự đồng ý**, ví dụ khách chỉ nói "ok" để trả lời một câu hỏi khác.

Bài toán của đề tài vì vậy gồm hai phần: làm cho việc đặt món qua chat thuận tiện, và giữ cho hội thoại, giỏ hàng, giá và đơn luôn nhất quán dù phần hiểu câu có thể sai.

## 1.2 Mục tiêu

- Xây dựng hệ thống đặt món qua ứng dụng nhắn tin bằng tiếng Việt, kèm trang quản trị và bảng bếp cho nhân viên.
- Thiết kế agent theo nguyên tắc **model chỉ đề xuất, server quyết định**: model không có quyền ghi giỏ hay tạo đơn; mọi thay đổi phải qua luật server và nút xác nhận của khách.
- Đánh giá định lượng thiết kế đó trên bộ câu chưa từng dùng để sửa hệ thống, và so với cách làm "User → LLM → Order" (model ghi thẳng giỏ và đơn).
- Triển khai thử trên AWS và giữ khả năng tái lập: kiểm thử chạy được trên máy không cần tài khoản cloud.

## 1.3 Câu hỏi đánh giá

1. Với câu khách chưa từng dùng để sửa hệ thống, agent hiểu ý và đề xuất đúng thao tác giỏ đến mức nào?
2. Thiết kế "model đề xuất, server quyết định" có giảm lỗi giao dịch, thay đổi giỏ khi chưa xác nhận và đơn trái phép so với cách "User → LLM → Order" không?
3. Đổi lại, hệ thống chậm hơn và tốn hơn bao nhiêu?

Chương 5 trả lời thêm ba câu hỏi: model nhỏ chạy trên máy cá nhân, khách cố tình lừa AI, và số thao tác đặt món trong Telegram so với trên web.

## 1.4 Đối tượng và phạm vi

**Đối tượng:** khách đặt món qua ứng dụng nhắn tin (WhatsApp, Telegram) và web chat, nhân viên cửa hàng xử lý đơn trên trang quản trị.

**Trong phạm vi:**

- Thực đơn món gà rán và đồ uống dựng từ dữ liệu công khai, giá dùng cho demo.
- Hội thoại tiếng Việt: gọi món, hỏi giá, đổi món, đổi số lượng, bỏ món, nêu ngân sách, dùng mã giảm giá, huỷ đơn khi bếp chưa làm, gặp nhân viên.
- Đặt đơn nhận tại quán hoặc giao hàng, bảng bếp, máy trạng thái đơn. Trên Telegram, khách chọn một trong các quán demo khi chốt đơn; mọi quán dùng chung thực đơn.
- Tuân thủ cơ bản cho kênh nhắn tin: chỉ trả lời người đã đồng ý, thông báo quyền riêng tư, lệnh dừng và xoá dữ liệu.

**Ngoài phạm vi:** thanh toán trực tuyến, nối với hệ thống bán hàng (POS) thật, thực đơn, tồn kho và phân quyền riêng cho từng chi nhánh, nhiều nhân viên có phân quyền chi tiết, chịu tải lớn. Đề tài **không huấn luyện hay tinh chỉnh model**: agent dùng nguyên bản model huấn luyện sẵn Claude Haiku 4.5 qua Amazon Bedrock.

Hệ thống dùng tên hiển thị "Force Agent Demo" và không đại diện cho thương hiệu thật.

## 1.5 Phương pháp thực hiện

- **Phát triển lặp theo yêu cầu:** yêu cầu chức năng FR01–FR36 kèm tiêu chí nghiệm thu ([requirements.md](requirements.md)); mỗi thay đổi đi qua pull request, kiểm thử tự động và CI.
- **Tách đề xuất khỏi thực thi:** model gọi tool đọc dữ liệu và tool đề xuất; server kiểm 29 luật có mã rồi chờ khách bấm xác nhận.
- **Đánh giá có kiểm soát:** bộ câu giữ riêng được khoá trước lượt đo đầu. Sau khi phân tích lỗi và sửa code, nhóm dùng bộ câu mới để đo bản sửa. Bảy chỉ số: Intent, Entity, Cart Operation, Task Completion, Transaction Error, Unauthorized Order và Latency. Baseline chạy trên cùng model và cùng thực đơn.
- **Kiểm thử offline bằng model giả** để tái lập và không tốn phí; chỉ các lượt đo trong chương 5 gọi model thật, trong ngân sách được duyệt.

## 1.6 Kết quả chính

Trên bộ câu giữ riêng v7, hệ thống đạt 23/24 ca và có 0/29 lượt đổi giỏ khi khách chưa xác nhận; cách "User → LLM → Order" đổi giỏ khi chưa xác nhận ở 16/29 lượt. Đổi lại, hệ thống chậm hơn khoảng 3 lần (trung vị 3,7 giây so với 1,1 giây). Hệ thống đã chạy trên AWS và qua nghiệm thu đường web ngày 19/12/2026. Ngày 20/12, kênh WhatsApp nhận được tin thật và agent trả lời đúng, nhưng Meta chặn tin trả lời (lỗi 131031 "Business Account locked") vì trang quản lý tài sản doanh nghiệp bị hạn chế tự động từ 07/12/2026; nhóm không kháng nghị bằng giấy tờ tuỳ thân. Nhóm thêm kênh Telegram trên cùng stack; ngày 24/12, một đơn nhận tại quán đi trọn trên bot Telegram thật. Khi bảo vệ, bot Telegram là kênh demo và web chat là kênh dự phòng. Chi tiết ở chương 5 và 6.

## 1.7 Cấu trúc báo cáo

- **Chương 2** trình bày cơ sở kỹ thuật: model ngôn ngữ và tool use, các cơ chế giữ nhất quán dữ liệu, nền tảng web, WhatsApp và Telegram.
- **Chương 3** phân tích yêu cầu và thiết kế hệ thống.
- **Chương 4** mô tả cách cài đặt và triển khai.
- **Chương 5** trình bày phương pháp và kết quả đánh giá.
- **Chương 6** kết luận, nêu giới hạn và hướng phát triển.

---

Thông tin cần điền ở trang bìa và lời nói đầu: **[Trường]**, **[Khoa]**, **[Sinh viên]**, **[Mã số sinh viên]**, **[Giảng viên hướng dẫn]**, **[Niên khoá]**, **[Tên đề tài chính thức]**.
