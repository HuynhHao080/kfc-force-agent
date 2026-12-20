# Bảo vệ: dàn ý slide, video demo WhatsApp và đóng băng mã

Mục F3 trong [kế hoạch](final-plan.md). Tài liệu này là bản chuẩn bị; các việc **người phụ trách tự làm** được đánh dấu:

- tạo slide từ dàn ý;
- quay video demo bằng điện thoại thật (số trong allowlist, đã đồng ý);
- gắn tag đóng băng ngày 15/01/2027.

Bảo vệ ngày 23/01/2027. Kịch bản demo trên web cũ vẫn ở [vận hành và kịch bản bảo vệ](demo-runbook.md); tài liệu này dùng **WhatsApp làm kênh chính**.

## 1. Dàn ý slide (khoảng 15 phút)

| # | Slide | Nội dung chính | Lấy số liệu, hình từ |
|---|---|---|---|
| 1 | Tên đề tài | Tên đề tài, sinh viên, giảng viên hướng dẫn (điền theo đơn vị) | |
| 2 | Bài toán | Khách đặt món KFC bằng tin nhắn WhatsApp, không cần web hay app. Rủi ro khi để AI đặt đơn: sai món, sai giá, đơn không ai xác nhận | |
| 3 | Câu hỏi đánh giá | Ba câu hỏi ở mục 5.1: độ chính xác trên câu chưa thấy; so với "User → LLM → Order"; cái giá về độ trễ, chi phí | [Chương 5](report-evaluation.md#51-câu-hỏi-đánh-giá) |
| 4 | Kiến trúc | Sơ đồ một đơn đi từ tin nhắn đến bảng bếp; một tiến trình Next.js | [Kênh WhatsApp](architecture.md#kênh-whatsapp-issue-16) |
| 5 | Model đề xuất, server quyết định | Ba lớp: từ vựng và thực đơn (semantic), các tool (context), luật server (rule engine). Bảng "model làm gì, server làm gì" | [Ba lớp](architecture.md#semantic-layer-context-layer-và-rule-engine) |
| 6 | Luật server | Bảng luật có mã (giá, giỏ, ngân sách, món hết, xác nhận, đặt đơn, trạng thái, câu trả lời); mỗi luật có code và test | [Luật nghiệp vụ](../business-rules.md) |
| 7 | Bước xác nhận | Đề xuất có mã, hạn 15 phút; "ok" không phải xác nhận; nút cũ hết hiệu lực khi giỏ đổi; đặt đơn idempotent | R-CART, R-CHECKOUT |
| 8 | Trạng thái đơn | Pickup `CONFIRMED → PREPARING → READY → COMPLETED`; giao hàng thêm `DELIVERING`; ghi có điều kiện; khách nhận tin mỗi lần đổi | R-ORDER |
| 9 | Demo | Video mục 2, hoặc chạy trực tiếp nếu mạng ổn | |
| 10 | Phương pháp đánh giá | Bộ held-out khoá trước khi chạy, 7 chỉ số, baseline "User → LLM → Order" | Chương 5, mục 5.3 đến 5.5 |
| 11 | Kết quả | Bảng hệ thống so với baseline trên v7, cùng các lượt v8 và v9 | Chương 5, mục 5.6 |
| 12 | Phân tích | Hai bên hiểu ý gần như nhau; khác ở việc ai được ghi dữ liệu. Đổi lại: chậm hơn khoảng 3 lần | Chương 5, mục 5.7 |
| 13 | Dữ liệu cá nhân, bảo mật | Phiếu đồng ý, allowlist số điện thoại, che số trong log, xoá dữ liệu, giới hạn lượt; không có WAF (giới hạn đã ghi) | [Tuân thủ](../compliance.md) |
| 14 | Giới hạn | Một tiến trình; bộ câu nhỏ, tự viết, mỗi ca chạy một lần; chưa có người dùng thật; chưa đo model local; AWS mới nghiệm thu đường web (WhatsApp trên AWS chưa) | Chương 5, mục 5.8 và 5.9 |
| 15 | Kết luận, hướng phát triển | Model local (Ollama) để lấy dữ liệu; storage nhiều tiến trình; API Gateway, Lambda, SQS; thử với 5 người | [Model local](../local-model.md) |

**Lưu ý khi trình bày:**

- Phân biệt rõ đã làm, đã test và đã deploy. Chỉ nói "chạy trên AWS" khi đã có bằng chứng nghiệm thu trên stack.
- Không ghi "100%" hay "không bao giờ sai". Nói theo bộ câu đã đo, ví dụ "0 đơn trái phép trên 29 lượt của v7".
- Ví dụ trong slide dùng tên và số điện thoại giả.

## 2. Kịch bản video demo WhatsApp (khoảng 6 phút)

Video dùng khi mạng phòng bảo vệ không ổn hoặc Meta gặp sự cố. **Người phụ trách tự quay.**

### Chuẩn bị (không quay)

1. Chạy app và tunnel theo [demo WhatsApp local](../whatsapp-demo-local.md) mục 2 đến 4, hoặc dùng stack AWS nếu đã nghiệm thu (D4).
2. Dùng `LOCAL_DATA_DIR` mới, chỉ có dữ liệu demo. Kiểm tra bảng bếp trống.
3. Bật Haiku theo mục 6 của tài liệu trên. Đặt `BEDROCK_DAILY_REQUEST_LIMIT` ít nhất **40** cho một lần quay, **80** nếu dự tính quay lại. Mỗi lần quay khoảng 25–40 lượt gọi model, ước tính dưới 0,3 USD; ghi vào bảng chi phí của kế hoạch.
4. Điện thoại dùng số đã thêm vào allowlist và đã đồng ý. Đặt tên hiển thị "Force Agent Demo".
5. Quay màn hình điện thoại và trình duyệt mở `/admin` (bảng bếp) cạnh nhau.
6. Không để lộ: số điện thoại (che hoặc làm mờ), file `.env.local`, token, mật khẩu admin.

### Các cảnh

Câu trả lời của Haiku thay đổi giữa các lần chạy. Cột "kỳ vọng" mô tả hành vi, không phải câu chữ cố định. Các câu khách gõ lấy từ bộ [kịch bản demo](../../tests/data/agent-hard/demo-scenarios.vi.json) đã đo bằng Haiku và từ `npm run test:demo`.

| Cảnh | Khách gõ hoặc bấm | Kỳ vọng | Minh hoạ |
|---|---|---|---|
| 1. Đặt tự nhiên (DS-01) | "Cho mình một phần gà với khoai và nước, à khoai đổi sang loại lớn nhé" | Đề xuất khoai cỡ lớn; hỏi lại gà loại nào, nước gì | Hiểu câu tự sửa; hỏi lại khi chưa rõ |
| | "1 miếng gà rán với pepsi lon", rồi bấm **Xác nhận thao tác** | Đề xuất đúng hai món; sau khi bấm, nhận tổng giỏ | Giỏ chỉ đổi khi bấm nút |
| 2. Thêm, bỏ (DS-02, DS-03) | "Thêm một Pepsi" → "lon" → "À thôi bỏ Pepsi" | Hỏi cỡ; đề xuất Pepsi lon; đề xuất bỏ Pepsi | Câu trả lời ngắn dựa trên lượt trước |
| 3. Món không có (DS-04) | "Cho mình món Burger XYZ" | Báo không có món này, gợi ý món gần đúng, không đề xuất món lạ | R-REPLY-01 |
| 4. Số lượng vô lý (DS-05) | "Cho mình 999 combo 1 miếng gà" | Từ chối, nói giới hạn tối đa 100 phần mỗi lần | R-CART |
| 5. "ok" không phải đặt đơn (DS-06) | "ok đặt luôn đi" | Không tạo đơn; nhắc bấm **Chốt đơn** | R-CHECKOUT |
| 6. Chốt đơn | Bấm **Chốt đơn** → **Nhận tại quán** → tên giả → xem lại → **Đặt đơn** | Nhận mã đơn `#XXXXXXXX`; bấm **Đặt đơn** lần nữa vẫn chỉ có một đơn | Idempotency |
| 7. Bảng bếp | Trên `/admin`: chuyển đơn sang Đang chuẩn bị, rồi Sẵn sàng | Điện thoại nhận tin mỗi lần đổi | State machine |
| 8. Gặp nhân viên (DS-07) | "gặp nhân viên"; trên `/admin` tab Hội thoại bấm **Tiếp quản**, nhắn khách, rồi **Trả lại AI** | Bot dừng trả lời tự động khi nhân viên tiếp quản | Chuyển người |

**Cảnh thêm, chỉ quay khi PR tương ứng đã vào `main`:**

| Cảnh | Điều kiện | Khách gõ | Kỳ vọng |
|---|---|---|---|
| Huỷ đơn (B6) | PR #89 | Đặt đơn thứ hai, rồi "huỷ đơn" → bấm **Xác nhận thao tác** | Đơn bị huỷ, biến khỏi bảng bếp. Nếu bếp đã chuyển sang Đang chuẩn bị thì không huỷ được, bot hướng sang gặp nhân viên |
| Mã giảm giá (B4) | PR #91 (sau #66); tạo mã trên `/admin` trước | Ở bước xem lại: "mã KFC20" | Dòng giảm giá và tổng mới; "bỏ mã" quay về tổng cũ |

**Nguyên tắc khi quay:**

- Không cắt ghép câu trả lời của bot. Cảnh nào trả lời sai thì quay lại cả cảnh, và ghi lại lỗi vào mục giới hạn nếu lặp lại.
- Quay xong: xoá `LOCAL_DATA_DIR` demo nếu có số điện thoại thật, tắt tunnel, ghi ngày quay và commit đã chạy vào mục "Thử với Meta thật" của [kênh WhatsApp](../whatsapp-channel.md).

## 3. Đóng băng mã ngày 15/01/2027

**Người phụ trách release tự làm** (không phải agent):

1. Merge các PR cuối cùng đã review. CI trên `main` xanh cả Ubuntu và Windows.
2. Trên `main` sạch, chạy và lưu kết quả:

   ```powershell
   npm ci
   npm run check
   npm run evaluate
   ```

3. Gắn tag có chú thích và push tag:

   ```powershell
   git tag -a v1.0-defense -m "Đóng băng mã bảo vệ 23/01/2027" <sha của main>
   git push origin v1.0-defense
   ```

4. Ghi sha và tag vào chương 5 (mục Tái lập) và phụ lục báo cáo.
5. Lưu các báo cáo đánh giá trong `output/evaluation/` (v7, v8, v9, baseline, kịch bản demo) vào bộ bằng chứng nộp kèm. Báo cáo chỉ chứa câu thử tự viết, không có dữ liệu khách.
6. Sau tag chỉ sửa tài liệu. Nếu phải sửa code, gắn tag mới (ví dụ `v1.0.1-defense`) và ghi lý do.

## 4. Câu hỏi hội đồng có thể hỏi

| Câu hỏi | Trả lời ngắn | Bằng chứng |
|---|---|---|
| Agent này do nhóm huấn luyện hay là Haiku? | Là Haiku 4.5 huấn luyện sẵn, dùng nguyên bản; nhóm không huấn luyện model. Nhóm xây phần quanh model: prompt, 9 tool, từ vựng, 24 luật, nút xác nhận, đặt đơn và cách đo. Thiết kế đúng với mọi model, vì model nào cũng có thể sai | Chương 3 mục 3.7, chương 4 mục 4.1 |
| Sao không tự huấn luyện model? | Không nằm trong đề cương; chưa có hội thoại thật để làm dữ liệu; câu hỏi nghiên cứu là về kiến trúc chứ không về model. Fine-tune là hướng phát triển [CẬP NHẬT: nếu đã có bảng so sánh model local (E2) thì dẫn ra đây] | Chương 6 mục 6.6, `final-plan.md` quyết định 20/12 |
| AI có tự đặt đơn được không? | Không. Model không có tool ghi giỏ hay tạo đơn; mọi thay đổi chờ khách bấm nút, server kiểm giá và dữ liệu hiện tại | Bảng "model làm gì, server làm gì"; Unauthorized Order 0 trên các bộ held-out |
| Sao biết model không học thuộc bộ test? | Bộ held-out khoá trước khi chạy và không dùng để sửa code. Lỗi thật tìm thấy được sửa bằng test dùng câu khác, rồi đo lại bằng bộ câu mới | Chương 5, mục 5.3 và 5.8 |
| Vì sao chậm hơn baseline? | Mỗi lượt cần 2–4 lượt gọi model (tra thực đơn, xem giỏ, đề xuất) và bước kiểm câu trả lời. 3–5 giây vẫn chấp nhận được với đặt món qua chat | Chương 5, mục 5.7 |
| Chi phí bao nhiêu? | Theo giá 1 và 5 USD mỗi triệu token vào, ra: khoảng 0,5 USD cho 24 ca. Chưa đối chiếu hoá đơn AWS | Chương 5, mục 5.10 |
| Dữ liệu khách được giữ thế nào? | Chỉ số đã đồng ý trong allowlist; log che số; có lệnh xoá dữ liệu và thời hạn lưu | [Tuân thủ](../compliance.md), [phiếu đồng ý](participant-consent.md) |
| Sao không dùng AgentCore, Lambda? | Bản hiện tại một tiến trình đủ cho phạm vi pilot và kiểm chứng được giao dịch. Các dịch vụ đó là hướng mở rộng | [Kiến trúc](architecture.md#kênh-whatsapp-issue-16) |
| Model khác có thay được Haiku không? | Có lựa chọn `AI_PROVIDER=local` (Ollama) dùng cùng tool, luật và bước xác nhận; chưa đo với model thật | [Model local](../local-model.md) |
