# Kế hoạch hoàn thiện agent đến ngày bảo vệ

Cập nhật ngày 18/12/2026. Đóng băng hệ thống ngày 15/01/2027, bảo vệ ngày 23/01/2027. Ba lớp semantic layer, context layer và rule engine được mô tả trong [kiến trúc](architecture.md#semantic-layer-context-layer-và-rule-engine). Một mục chỉ được đánh dấu `[x]` khi đã có bằng chứng; ghi kèm PR, commit hoặc file kết quả.

## Quyết định ngày 18/12/2026

- **Ưu tiên:** hoàn thiện agent để làm đúng các tác vụ và thao tác trước. Đợt thử với 5 người thật để sau, chỉ làm nếu phần D xong kịp.
- **Kênh chính khi bảo vệ:** WhatsApp. Web chat giữ lại cho nhân viên và để dự phòng.
- **Kiến trúc:** giữ Next.js một tiến trình gọi thẳng Bedrock (Haiku 4.5). AgentCore ghi là hướng mở rộng, không làm trong khoá luận.
- **Ngân sách Haiku:** tối đa 5 USD đến 15/01/2027. Trước mỗi lượt chạy, báo số lượt gọi tối đa và chi phí ước tính rồi mới chạy; ghi lại vào bảng chi phí bên dưới.
- **Deploy và ghi lên AWS:** vẫn phải duyệt riêng từng lần.
- **Phân công:** Hào phụ trách kênh WhatsApp và AWS; VINO phụ trách agent, đo đánh giá và báo cáo.

## Đối chiếu với đề cương ban đầu

| Đề cương | Hệ thống hiện tại | Cách xử lý |
|---|---|---|
| 9 tool, trong đó có `add_to_cart` và `submit_order` | Mọi thay đổi giỏ đi qua `propose_cart_change` và token xác nhận; model không có tool đặt đơn, khách tự bấm "Chốt đơn" | Giữ thiết kế hiện tại vì an toàn hơn; báo cáo mô tả đúng thiết kế thật (F1) |
| Máy trạng thái 9 bước của hội thoại | Trạng thái đơn `CONFIRMED → PREPARING → READY → COMPLETED` (giao hàng có `DELIVERING`), kèm đề xuất chờ xác nhận | Như trên |
| Đặt khoảng 20 combo thì xác nhận thêm | Chưa có. Trên 100 phần bị chặn | B3 |
| `apply_voucher` trong hội thoại | Chỉ nhập được mã ở màn checkout web | B4 |
| Thí nghiệm Baseline so với hệ thống đề xuất | Chưa có | C4 |
| Bảng 7 chỉ số | Số liệu nằm rải ở nhiều báo cáo | B7 |

## A. Đưa phần đang làm dở vào main

- [x] P1 semantic layer (PR #71), P2 luật ngân sách R-BUDGET-01 và bảng luật (PR #72), P3 trace từng lượt có mã luật và phiên bản (PR #73). Đã vào `main` qua #74 (`a745b3b`), CI xanh.
- [ ] A1. Rút gọn prompt (5.948 → 5.586 ký tự, test 94) và nháp held-out v7: PR #75, chờ review.
- [ ] A2. Merge các PR WhatsApp của Hào theo thứ tự #67 → #68 → #64 → #66. #64 sẽ xung đột file test với #68; cách giải đã ghi trong comment ở #64. #65 chỉ sửa giao diện nên để sau. #69 chờ sau khi phát hành.
- [ ] A3. Sau khi #68 vào main: gộp tham số mới của `storePendingProposal` từ #68 và #72 thành một object.

## B. Agent làm đúng tác vụ (offline, không tốn phí)

- [ ] B1. Biến 6 kịch bản demo của đề cương thành một bộ test chạy hết đường đi trên WhatsApp và web: tin nhắn → giỏ → xác nhận → chốt đơn → bảng bếp `CONFIRMED`:
  1. đặt hàng tự nhiên, khách đổi khoai sang cỡ lớn giữa câu;
  2. thêm Pepsi rồi bỏ Pepsi;
  3. món không có (Burger XYZ);
  4. 999 combo;
  5. xác nhận trước khi đặt đơn;
  6. nhân viên tiếp quản.

  Mỗi kịch bản đã có test riêng lẻ, nhưng chưa có bộ ghép theo đúng thứ tự này.
- [ ] B2. Khi guard chặn câu trả lời hai lần, khách nhận câu giải thích theo luật bị vi phạm thay vì câu xin lỗi chung chung.
- [ ] B3. Từ 20 phần trở lên, đề xuất có thêm một dòng cảnh báo do server viết. Vẫn chặn khi trên 100 phần.
- [ ] B4. Mã giảm giá trong chat và WhatsApp: model chỉ chuyển mã khách gửi, server kiểm tra mã và tính tiền bằng `PromotionService` hiện có.
- [ ] B5. Gom từ chỉ số lượng về `src/lib/semantic/vocabulary.ts`; quyết định cách hiểu nhãn `(L)` và `( R)` của hai món khoai lắc.
- [ ] B6. Khách tự huỷ đơn qua chat: **chưa chốt**. Hiện chỉ nhân viên huỷ được và phải ghi lý do.
- [ ] B7. Script gom đủ 7 chỉ số (Intent, Entity, Cart Operation, Task Completion, Transaction Error, Unauthorized Order, Latency) từ các báo cáo đo thành một bảng, ghi kèm phiên bản prompt, từ vựng, catalog và dataset.

## C. Đo bằng Haiku thật (tính vào ngân sách 5 USD)

- [ ] C1. Người dùng duyệt, sửa hoặc thêm ca rồi khoá held-out v7 (ghi ngày khoá và sha vào file).
- [ ] C2. Đo trên mã mới: bộ hội thoại (khoảng 0,8 USD), v7 (khoảng 0,5 USD), 6 kịch bản demo (khoảng 0,1 USD).
- [ ] C3. Sửa offline các ca trượt, rồi chỉ đo lại những ca đó. Không dùng v7 để sửa code; nếu một bản sửa xuất phát từ ca v7 thì ghi rõ.
- [ ] C4. Thí nghiệm Baseline: Haiku nhận menu trong prompt và trả thẳng đơn, không tool và không bước xác nhận. Chạy trên cùng bộ câu với hệ thống đề xuất, so theo Accuracy, Task Completion, Transaction Error, Unauthorized Order và Latency. Khoảng 0,5–1 USD.

## D. Kênh và hạ tầng (Hào phụ trách, deploy cần duyệt)

- [x] Chọn stack `kfc-graduation-pilot` ở tài khoản ...0098.
- [ ] D1. Làm rõ ai giữ tài khoản ...0098, ai phát hành và có nâng được trần 25 lượt/ngày không. Đã hỏi trong PR #69, chưa có trả lời. Máy của VINO chưa có quyền vào tài khoản này.
- [ ] D2. Kiểm tra stack đang chạy gọi được Haiku 4.5 (template trên `main` đã cấp quyền).
- [ ] D3. Phát hành mã mới, cấu hình webhook WhatsApp (người dùng tự dán token), viết `docs/whatsapp-setup.md`.
- [ ] D4. Nghiệm thu trên AWS bằng số máy của người dùng: chạy mock trước, rồi 6 kịch bản demo với Haiku.
- [ ] D5. Các mục tuân thủ còn mở: deploy lịch xoá dữ liệu 90 ngày, C-SEC-3, C-SEC-4, ảnh đại diện. Nếu không làm WAF thì ghi là giới hạn.

## E. AI local (để sau, dùng để lấy dữ liệu)

- [ ] E1. Interface `ToolModel` và provider Ollama, chọn bằng `AI_PROVIDER=local`. Chỉ nhận địa chỉ localhost; lỗi thì báo có kiểm soát, không chuyển sang mock.
- [ ] E2. Người dùng tự cập nhật driver NVIDIA và cài Ollama. Chạy `qwen2.5:3b` trên cùng bộ đo với Haiku và lập bảng so sánh.
- [ ] E3. Tuỳ chọn: fine-tune trên Colab. Không dùng bộ held-out và không dùng câu trả lời của Haiku làm dữ liệu huấn luyện.

## F. Báo cáo và bảo vệ (15–23/01)

- [ ] F1. Viết lại phần kiến trúc theo thiết kế thật (tool, token xác nhận, trạng thái đơn, bảng luật), theo [dàn ý báo cáo](report-outline.md).
- [ ] F2. Chương đánh giá dùng kết quả C2 và C4, cùng bảng 7 chỉ số từ B7.
- [ ] F3. Slide, video demo WhatsApp dự phòng. Ngày 15/01 đóng băng mã và gắn tag.

## Để sau: thử với 5 người thật

Đã có [phiếu đồng ý](participant-consent.md) và [kịch bản thử](user-trial.md); phiếu còn trống tên đề tài, các mốc ngày và kênh liên hệ. Chỉ làm khi D4 đã xong. Nếu muốn dùng hội thoại thử nghiệm để huấn luyện AI local thì phải ghi mục đích này vào phiếu trước (C-DP-5).

## Thứ tự làm

A1 → B1 → B7 → C1–C3 → C4 → B2–B5. Các việc này không phụ thuộc Hào hay AWS. D chạy song song khi Hào trả lời. E và F làm sau.

## Chi phí Haiku (ngân sách 5 USD đến 15/01)

| Ngày | Lượt chạy | Trần lượt gọi | Chi phí ước tính | Cộng dồn |
|---|---|---:|---:|---:|
| — | Chưa chạy | — | — | 0 USD |
