# Kênh WhatsApp

Issue #16. Giai đoạn 2 làm webhook, chuẩn hoá tin và gửi tin. Giai đoạn 3 làm hàng đợi, worker và định danh khách. Giai đoạn 4 làm nút xác nhận, chốt đơn trong chat và báo trạng thái đơn. Giai đoạn 6 làm phần nhân viên tiếp quản hội thoại.

| Phần | Trạng thái |
|---|---|
| Kiểm chữ ký `X-Hub-Signature-256`, xác minh webhook (GET) | Đã code, đã test offline |
| Chuẩn hoá payload Meta thành `InboundMessage` (chữ, nút, danh sách, loại chưa hỗ trợ; bỏ status callback) | Đã code, đã test offline |
| Gửi tin qua Graph API (chữ, nút, danh sách), thử lại có giới hạn | Đã code, đã test với Graph API giả. Gọi Graph API thật ngày 20/12/2026 thành công, nhưng Meta không giao tin (dòng cuối bảng) |
| Định danh khách: `wa_` + HMAC của số WhatsApp; trạng thái hội thoại (local, mock, DynamoDB) ghi compare-and-set | Đã code, đã test offline (mock + local); **DynamoDB chưa chạy thật** |
| Hàng đợi local: tuần tự theo khách, song song giữa khách, chống trùng `wamid` | Đã code, đã test offline |
| Gộp tin liên tiếp của một khách thành một lượt | Đã code, đã test offline |
| Worker: ghi trạng thái → gọi agent (cùng pipeline với web) → gửi trả lời; nhân viên tiếp quản thì AI im lặng | Đã code, đã test end-to-end local với AI mock và Graph API giả |
| Driver SQS FIFO, Lambda worker (partial batch), cổng gọi AgentCore | Đã code, đã test với SQS/AgentCore giả; **chưa deploy, chưa nối SDK thật** |
| Cổng Next.js `/api/channels/whatsapp/webhook`, adapter Lambda cho API Gateway | Đã code, đã test offline. Cổng Next.js chạy trên AWS (EC2) và đã nhận tin thật ngày 20/12/2026; Lambda **chưa deploy** |
| Nút "Xác nhận thao tác"/"Bỏ qua" cho đề xuất giỏ, đi qua luồng xác nhận hiện có | Đã code, đã test end-to-end local (AI mock, thực đơn demo) |
| Chốt đơn trong chat → đơn CONFIRMED trên kitchen board, idempotent | Đã code, đã test end-to-end local |
| Báo trạng thái đơn khi admin chuyển trạng thái (trong 24 giờ) | Đã code, đã test local. Bản AWS (EC2) chạy cùng mã nhưng **chưa nghiệm thu bằng điện thoại thật**, vì Meta chặn tin gửi ra |
| Nhân viên tiếp quản / trả lại AI, nhắn khách, tab "Hội thoại" trong admin | Service đã test end-to-end local; route admin và giao diện **chưa có test tự động** (cần phiên đăng nhập admin); danh sách trên DynamoDB **chưa chạy thật** |
| Thử với Meta thật và điện thoại thật | Đã thử ngày 20/12/2026 trên AWS với Haiku 4.5. **Chiều vào đạt:** tin "cho mình 1 burger tôm" tới AWS, agent đề xuất đúng 1 Burger Tôm 45.000 ₫. **Chiều ra bị Meta chặn** (lỗi 131031 "Business Account locked"), nên khách không nhận được trả lời và chưa có đơn nào đặt trọn vẹn bằng điện thoại. Nhóm không kháng nghị; demo dùng web chat. Chi tiết ở [hồ sơ AWS](graduation/aws-readiness.md); cách chạy local qua tunnel ở [demo WhatsApp local](whatsapp-demo-local.md) |

## Luồng

```text
Meta → webhook (kiểm chữ ký, chuẩn hoá) → hàng đợi → gộp tin theo khách → worker → ChatService/AgentCore → gửi trả lời
```

1. Meta gửi `POST` tới webhook. Cổng đọc **raw body**, kiểm HMAC-SHA256 bằng `WHATSAPP_APP_SECRET`, so sánh constant-time.
2. Sai hoặc thiếu chữ ký thì trả 401 và không đọc nội dung. Thiếu cấu hình (App Secret, cấu hình gửi tin, `CHANNEL_ID_SECRET`) thì trả 503 (fail closed), không nhận tin rồi im lặng. Body quá 1 MB thì trả 413.
3. Payload được chuẩn hoá. Một webhook có thể có nhiều tin. Tin sai cấu trúc bị bỏ qua; ảnh, sticker và các loại khác thành `unsupported`.
4. Tin được đưa vào hàng đợi, cổng trả 200 ngay. Hàng đợi lỗi thì trả 500 để Meta gửi lại; tin trùng `wamid` bị bỏ.
5. Tin chữ liên tiếp của một khách được gộp thành một lượt (xuống dòng giữa các tin), ví dụ "cho 2 gà" / "à 3 đi" / "thêm pepsi" thành một lượt agent. Nút bấm và loại khác được gửi đi ngay.
6. Worker ghi nhận trạng thái hội thoại (tạo ở tin đầu, cập nhật thời điểm tin gần nhất cho cửa sổ 24 giờ, tên hiển thị) rồi:
   - mode `HUMAN` (nhân viên tiếp quản): không gọi agent, không trả lời, trừ một tin báo khi nhân viên im lặng quá 10 phút;
   - có tin chữ: gọi agent với `platform: "whatsapp"`, phiên `chat_<userId>`, và gửi câu trả lời. Agent lỗi thì gửi câu xin lỗi, không để khách chờ;
   - chỉ có loại chưa hỗ trợ: gửi câu hướng dẫn nhắn bằng chữ.

## Xác nhận và chốt đơn (giai đoạn 4)

**Đề xuất thay đổi giỏ.** Khi agent tạo đề xuất, khách nhận tin có tóm tắt của server (món, số lượng, giá) và hai nút:

- "Xác nhận thao tác" (`confirm:<id>`): gọi đúng luồng xác nhận của web (`confirm: true` + `confirmationId`). Luồng này kiểm id, hạn 15 phút, chữ ký giỏ và giá rồi mới thực thi qua policy.
  - Nút của đề xuất cũ thì server gửi lại đề xuất mới nhất kèm nút của nó.
  - Giỏ đổi ở nơi khác thì từ chối.
  - Bấm lại sau khi đã thực thi thì không lặp.
- "Bỏ qua" (`skip:<id>`): như `DELETE /api/chat`, chỉ bỏ đúng đề xuất khách đang thấy.

Gõ chữ "xác nhận" hay "ok" **không thực thi**: tin chữ không bao giờ thành `confirm`.

**Chốt đơn.** Đây là luồng cố định, không qua LLM, vì liên quan tiền và đơn hàng. Khi giỏ có món và không có đề xuất chờ, câu trả lời kèm nút "Chốt đơn". Các bước:

1. Hình thức nhận: nhận tại quán hoặc giao hàng. Server kiểm điều kiện cửa hàng (đang mở, hình thức đang bật, tiền tối thiểu).
2. Tên người nhận: dùng tên hiển thị WhatsApp hoặc khách nhắn tên khác.
3. Số điện thoại: tự lấy từ số WhatsApp Việt Nam; số nước ngoài thì hỏi.
4. Địa chỉ (chỉ khi giao hàng).
5. Xem lại: món, tạm tính, phí giao, tổng, người nhận, kèm nút "Đặt đơn" có khoá idempotency riêng của lần xem lại này.

Ở bản xem lại, khách nhắn **"mã" kèm mã giảm giá** (ví dụ "mã KFC20") để áp mã: server kiểm mã, gửi lại bản xem lại có dòng giảm giá và tổng mới; mã không dùng được thì nói lý do. Nhắn "bỏ mã" để bỏ. Khi bấm "Đặt đơn", checkout kiểm lại mã lần nữa.

Khách hỏi có mã nào ("xem mã", "có mã giảm giá không") ở bất kỳ lúc nào thì server liệt kê mã đang chạy, điều kiện và cách nhập, không gọi AI. Vì vậy mọi mã đang bật đều hiện với khách; mã không muốn công khai thì tắt trong admin.

Ở bản xem lại, bấm **Sửa thông tin** để đổi tên, số liên hệ, cách nhận hoặc địa chỉ giao. Khách nhập riêng mục cần sửa và xem lại tổng tiền theo cách nhận mới. Bước sửa giữ giỏ hàng, các mục còn lại và thời hạn của bản nháp. Sau khi chọn một mục để sửa, nút "Đặt đơn" của bản xem lại cũ không dùng được nữa.

Khi bấm "Đặt đơn", server gọi `checkoutService.checkout` với cùng schema như `POST /api/orders`, dùng khoá đó làm idempotency key, nên đơn lên kitchen board ở trạng thái CONFIRMED.

- **Bấm hai lần** (kể cả hai lần tới cùng lúc) chỉ có một đơn; lần sau nhận lại mã đơn đã đặt.
- **Còn đề xuất đổi giỏ đang chờ:** nút “Chốt đơn” và “Đặt đơn” gửi lại đề xuất đó để khách xác nhận hoặc bỏ qua. Sau khi giỏ đổi, khách cần xem lại đơn và bấm nút “Đặt đơn” mới. Thông tin nhận món trong bản nháp vẫn được giữ.
- **Giỏ, giá hoặc điều kiện cửa hàng đổi sau khi xem lại:** đơn bị từ chối, khách nhận bản xem lại mới với khoá mới. Nút "Đặt đơn" cũ không đặt được.
- **Tin chữ trong lúc chốt đơn:** chỉ bước tên, số điện thoại, địa chỉ nhận tin chữ. Ở các bước khác, tin chữ vẫn đi tới agent.
- "Huỷ chốt đơn" giữ nguyên giỏ. Bản nháp chốt đơn hết hạn sau 30 phút.
- Chế độ `KFC_PURCHASE_ASSISTANT=1` (chuyển sang website KFC) không nhận đặt đơn qua WhatsApp.

**Món hết giữa chừng.** Bếp báo "Hết món" hoặc "Có lại" bằng một lần bấm ở mục "Món tạm hết" trên bảng bếp (`PATCH /api/admin/menu/availability`). Lệnh này chỉ đổi cờ còn món (`isAvailable`), ghi lịch sử thay đổi thực đơn và chạy dưới cùng khoá `SHOP_ORDER_GATE` với bước đặt đơn. Dữ liệu menu chỉ có một nguồn là kho của server, không có cache riêng.

- **Agent:** mỗi công cụ (tìm món, đơn cũ, tạo đề xuất) và bước kiểm tra câu trả lời đều đọc lại menu, không dùng bản đọc lúc đầu lượt. Món vừa hết bị giữ lại khỏi đề xuất; model nhận tên món và các món gần giống đang bán.
- **Đề xuất đang chờ nút:** nếu món trong đề xuất vừa hết, bấm "Xác nhận thao tác" không thực thi gì. Khách nhận câu nêu đúng món hết và món gần giống, thay vì câu chung "đã thay đổi".
- **Món đã nằm trong giỏ:** bấm "Chốt đơn" thì được báo ngay món nào hết, trước khi hỏi hình thức nhận. Nếu món hết sau bước xem lại, nút "Đặt đơn" bị từ chối kèm tên món và bản nháp chốt đơn bị huỷ. Khách không nhận lại đúng bản xem lại đó nữa (trước đây có thể lặp). Khách nhắn để bỏ hoặc đổi món rồi chốt lại.

**Báo trạng thái đơn.** Khi admin chuyển đơn sang PREPARING, READY, DELIVERING, COMPLETED hoặc CANCELLED (kèm lý do), khách WhatsApp được nhắn nếu còn trong 24 giờ kể từ tin gần nhất. Ngoài 24 giờ, WhatsApp chỉ cho gửi template đã duyệt, nên hệ thống không gửi. Việc báo chạy nền sau khi chuyển trạng thái thành công và không bao giờ làm hỏng việc chuyển trạng thái. Việc này nối ở route admin của ứng dụng Next.js, nên bản local và bản EC2 dùng chung. Phương án Lambda dự kiến dùng Step Functions, chưa làm.

| | Next.js một tiến trình (local và bản EC2 đang chạy) | Phương án Lambda/SQS (chưa deploy) |
|---|---|---|
| Cổng | `src/app/api/channels/whatsapp/webhook/route.ts` | `src/channels/lambda/whatsapp-webhook.ts` sau API Gateway |
| Hàng đợi | Trong tiến trình (`queue.ts`) | SQS FIFO (`sqs-queue.ts`): group = mã khách, dedup = SHA-256 của `wamid` |
| Gộp tin | Hẹn giờ `CHANNEL_DEBOUNCE_MS` (mặc định 2,5 s, tối đa chờ 8 s) | Tin cùng khách trong một lô SQS; độ trễ gom tin đặt ở cấu hình queue khi deploy |
| Khoá theo khách | `withUserLock`, như route web | SQS FIFO tuần tự theo group |
| Agent | `ChatService.processChat` | AgentCore Runtime (`agentCoreChatPort`) |
| Worker | `local-runtime.ts` | `src/channels/lambda/channel-worker.ts`: lỗi của một khách chỉ trả lại tin của khách đó (partial batch) |

SQS và AgentCore được truyền vào dưới dạng cổng (`SqsSendPort`, `AgentCoreInvoke`). Repo chưa thêm dependency `@aws-sdk/client-sqs` hay `@aws-sdk/client-bedrock-agentcore`. Việc thêm hai dependency này và nối SDK thật cần nhóm thống nhất khi làm phần deploy (giai đoạn 7).

## Nhân viên tiếp quản (giai đoạn 6)

Admin → tab **09 Hội thoại**: 50 hội thoại có tin gần nhất, lịch sử từng hội thoại, nút "Tiếp quản" / "Trả lại AI", ô nhắn khách. Màn hình đồng bộ 10 giây. API: `GET/PATCH/POST /api/admin/conversations`, đăng nhập admin, cùng kiểm tra origin như các API admin khác.

**Tiếp quản** (`mode: HUMAN`):
- AI không trả lời khách; nút bấm của khách (xác nhận, chốt đơn) không có tác dụng.
- Đề xuất giỏ AI đang chờ bị vô hiệu (`invalidateProposal`), bước chốt đơn dở dang bị huỷ.
- Tin của khách vẫn được lưu vào cùng phiên chat để nhân viên đọc. Nút khách bấm được ghi thành dòng mô tả.

**Nhắn khách:** chỉ nhân viên đang giữ hội thoại, chỉ trong 24 giờ kể từ tin gần nhất của khách (quy định của WhatsApp với tin thường). Tin chỉ được lưu sau khi Meta nhận. Tin đã gửi cũng vào ngữ cảnh hội thoại, nên khi trả lại, AI biết nhân viên đã nói gì.

**Trả lại AI** (`mode: AI`): nhân viên đang giữ hội thoại bấm trả lại, hoặc khách tự quay lại với bot khi nhân viên im lặng (mục dưới).

**Nhân viên im lặng (C-WA-6c):** tính từ lúc tiếp quản hoặc từ tin gần nhất của nhân viên. Sau 10 phút, khách nhắn tới thì nhận **một** tin báo (`STAFF_SILENT`) kèm nút **Tiếp tục với bot**; các tin sau vẫn được lưu nhưng không báo lại. Khách bấm nút hoặc gõ "tiếp tục với bot" thì hội thoại về AI, nhật ký ghi `RELEASE` với `by: "customer"`. Nhân viên nhắn lại trước đó thì nút hết tác dụng và AI vẫn đứng ngoài. Bot chỉ báo khi khách nhắn, không tự nhắn trước theo giờ: khách nhắn một tin rồi chờ thì chưa được báo.

**Cạnh tranh:**
- Mọi thao tác gửi kèm `revision` màn hình đang thấy, và repository ghi compare-and-set. Hai nhân viên bấm "Tiếp quản" cùng lúc thì một người thắng, người kia nhận lỗi 409 và màn hình tải lại.
- Route khoá theo khách như worker, nên tiếp quản không chen giữa một lượt AI đang xử lý.
- Mỗi lần tiếp quản hoặc trả lại được ghi vào `handoffEvents` (ai, lúc nào; giữ 20 sự kiện gần nhất).

**Mã nhân viên:** repo có một tài khoản quản trị, nên mã nhân viên là `admin`. Service đã nhận mã nhân viên bất kỳ và có test hai nhân viên, nên khi có tài khoản nhân viên riêng chỉ cần truyền mã thật.

**DynamoDB:** mỗi lần ghi trạng thái, một bản sao `PK = CHANNEL_INDEX#<kênh>`, `SK = <mã khách>` được ghi trong cùng giao dịch, để liệt kê không cần quét bảng. Danh sách đọc tối đa 1.000 hội thoại rồi sắp theo tin gần nhất. Phần này chưa chạy với DynamoDB thật.

## Dữ liệu cá nhân

- Số WhatsApp là dữ liệu liên hệ. `userId` nội bộ là `wa_` + HMAC-SHA256 (khoá `CHANNEL_ID_SECRET`, tối thiểu 32 ký tự) nên không chứa số. Khoá này bắt buộc, vì không có khoá thì từ mã băm dò ngược ra số điện thoại được.
- Số chỉ được lưu trong trạng thái hội thoại (`externalUserId`, cần để trả lời) và trong body tin SQS. Khi deploy, SQS và DynamoDB phải bật mã hoá. Khoá DynamoDB (`CHANNEL#whatsapp#<mã khách>`) và `MessageGroupId` SQS chỉ dùng mã băm.
- Màn Hội thoại và API admin chỉ hiện số đã che; tên hiển thị WhatsApp và nội dung chat chỉ dành cho nhân viên đã đăng nhập (`private, no-store`).
- Log chỉ ghi loại tin, kết quả, mã lỗi số và số đã che (`+84******001`, `src/lib/privacy`). Log không ghi token, App Secret, nội dung tin hay body phản hồi của Meta.
- Số Việt Nam (`84` + 9 số) được đổi sang `0…` để đặt đơn. Với số nước ngoài, checkout trong chat sẽ hỏi số (giai đoạn 4).
- Khách ẩn số (chỉ có BSUID, ví dụ `VN.1349…`) được định danh bằng BSUID: mã khách là HMAC của BSUID với tiền tố riêng, và tin trả lời gửi bằng trường `recipient`. Khi chốt đơn, khách này phải nhập số điện thoại.

## Tuân thủ: Compliance Gate và Outbound Guard (kế hoạch v2)

Quy tắc đầy đủ và hiện trạng từng mã ở [tuân thủ](compliance.md). Hai điểm chặn bắt buộc:

**Compliance Gate** (`compliance-gate.ts`, gọi trong `worker.ts`). Chạy cho mỗi lượt tin, trước agent, theo thứ tự:
1. Che dữ liệu nhạy cảm (số thẻ/CCCD 12–19 chữ số; giá trị sau "STK", "OTP", "mật khẩu", "CCCD"…) thành `[đã che]`, trước khi lưu, ghi lịch sử hay gửi cho LLM. Khách nhận lời nhắc; ghi `SENSITIVE_DATA_REDACTED` (C-DP-4).
2. "dừng"/"stop"/"hủy nhận tin"/"unsubscribe": ghi `optedOutAt`, gửi đúng một tin xác nhận cuối, ghi `OPT_OUT` (C-WA-3). Riêng "dung" gõ không dấu thì bot hỏi lại trước, xem dưới.
3. Đang opt-out: chỉ nhận "bắt đầu"/"start" (ghi `OPT_IN_AGAIN`, trả lời bằng câu cố định, không gọi agent); tin khác bị bỏ qua, không lưu.
4. "gặp nhân viên"/"nhân viên"/"người thật"/"human"/"agent": ghi `humanRequestedAt` và `HUMAN_REQUESTED`, báo khách, hiện badge trên tab Hội thoại. Bot không tự đặt món cho tới khi khách gõ "tiếp tục với bot" hoặc nhân viên bấm "Trả lại AI". Trong lúc chờ, khách được nhắc cách quay lại bot (C-WA-6).
5. Mode HUMAN: như giai đoạn 6, gồm tin báo khi nhân viên im lặng quá 10 phút (C-WA-6c).
6. Khách mới: gửi `GREETING_NOTICE` (danh tính "Force Agent Demo", không phải kênh chính thức của KFC Việt Nam, dữ liệu đi qua Meta và AWS, lưu 90 ngày, cách gặp nhân viên, cách dừng, cách xoá dữ liệu) trước phản hồi đầu tiên; ghi `NOTICE_SHOWN` (C-DP-1, C-BR-3, C-WA-7).

Từ khoá chỉ khớp khi cả tin nhắn là từ khoá (cho phép vài từ đệm như "cho mình … nhé"). Không khớp chuỗi con, vì "dung" (dừng, gõ không dấu) trùng với "dùng", và "nhân viên ơi cho 2 gà" vẫn là gọi món.

**Tin chỉ có "dung" hoặc "dung lai" không dấu (C-WA-3c).** Chữ này có thể là "dừng", "đúng", "dùng" hoặc tên Dung, nên bot không ngừng ngay mà hỏi lại bằng nút, không gọi AI:
- Ở bước nhập tên: **Tên là Dung**, **Ngừng nhận tin**, **Tiếp tục chốt đơn**. Nút tên chỉ dùng được cho đúng câu hỏi tên đang chờ.
- Ở chỗ khác: **Ngừng nhận tin**, **Gặp nhân viên** và **Tiếp tục đặt món**; đang chốt đơn thì nút cuối là **Tiếp tục chốt đơn**, đưa khách về bước đang dở.
- Nhân viên đang tiếp quản thì tin được chuyển cho nhân viên đọc, bot không hỏi. Khách đã ngừng nhận tin thì bot vẫn im lặng.

"dừng" có dấu, kể cả gõ nhầm thành "dưng" hay "dứng", và "stop" vẫn ngừng ngay.

Các tin gửi sát nhau được đọc như một lượt. Gửi "dừng" hai lần vẫn ngừng. "dừng" đến cùng lượt với một nút thì vẫn ngừng, còn "dung" không dấu thì bot làm theo nút khách vừa bấm.

**Xoá dữ liệu (C-DP-3).** Khách gõ "xóa dữ liệu" / "xóa thông tin của tôi" / "delete my data" thì nhận nút **Xóa dữ liệu** / **Giữ lại** (nút có hiệu lực 30 phút; ghi `ERASURE_REQUESTED`). Bấm Xóa:
- Khách còn đơn chưa hoàn tất hoặc chưa huỷ: không xoá, báo khách gõ lại sau khi đơn xong, vì bếp còn cần tên, số điện thoại, địa chỉ.
- Không còn đơn đang xử lý: gửi câu "Đã xóa dữ liệu…" trước, rồi `CustomerErasureService` (`erasure-service.ts`):
  - xoá trạng thái hội thoại (có số WhatsApp), mọi phiên/tin nhắn/ngữ cảnh chat và món trong giỏ;
  - chuyển các đơn đã đặt sang mã `erased_…`, bỏ tên, số điện thoại, địa chỉ, ghi chú, đánh giá (chỉ còn món, tiền, trạng thái), nên "đặt lại như lần trước" không còn thấy đơn cũ;
  - ghi `ERASURE_COMPLETED`. Nhật ký tuân thủ được giữ vì chỉ có mã băm.

Yêu cầu xoá được xử lý trước bước opt-out, để khách đã "dừng" rồi "xóa dữ liệu" (rút lại đồng ý, C-DP-7) vẫn nhận được nút và kết quả. Các tin khác của khách đã opt-out vẫn bị im lặng.

**Giới hạn lưu 90 ngày (C-DP-5).** `npm run channel:purge` liệt kê hội thoại không có tin mới quá 90 ngày; thêm `-- --apply` mới xoá (cùng cách xoá như trên, `ERASURE_COMPLETED` với `retention_90d`). Khách còn đơn đang xử lý được giữ tới lần chạy sau. Script dùng driver theo `PERSISTENCE_DRIVER`; chạy `--apply` với DynamoDB là ghi lên AWS, cần duyệt. Bản AWS (EC2) tự xoá theo lịch nhờ `CHANNEL_PURGE_AUTO=1` ([chạy trên AWS](#chạy-trên-aws-stack-ec2-một-tiến-trình)); TTL DynamoDB chưa làm.

**Outbound Guard** (`outbound-guard.ts`). Là điểm duy nhất gọi Graph API. Worker, báo trạng thái đơn và tin của nhân viên đều đi qua guard. ESLint chặn import sender ở nơi khác (C-WA-9). Guard chặn tin khi:

| Mã | Điều kiện chặn |
|---|---|
| C-WA-1 | Khách chưa từng nhắn |
| C-WA-2 | Ngoài allowlist khi `WHATSAPP_ENV=test` (mặc định); allowlist rỗng thì không gửi cho ai |
| C-WA-3 | Khách đã opt-out (trừ tin xác nhận cuối) |
| C-WA-4 | Đã đủ 24 giờ kể từ tin gần nhất của khách |
| C-WA-5 | Template, trừ khi `WHATSAPP_ALLOW_TEMPLATES=1` |
| C-WA-9 | Tin thứ 6 trong một lượt |
| C-DP-4 | Tin hỏi số thẻ, tài khoản, CCCD, mật khẩu hay OTP mà không phải câu phủ định |

Tin bị chặn được ghi `OUTBOUND_BLOCKED` kèm mã quy tắc. Nhật ký tuân thủ (`ComplianceEvent`) lưu riêng: local và mock dùng map `complianceEvents`; DynamoDB dùng `PK = COMPLIANCE#<kênh>#<mã khách>`, `SK = EVENT#<thời điểm>#<id>`. Nhật ký không chứa số điện thoại hay nội dung chat.

**Biến môi trường mới:**
- `WHATSAPP_ENV`: `test` (mặc định) hoặc `live` (cần người dùng duyệt).
- `WHATSAPP_TEST_RECIPIENT_ALLOWLIST`: số WhatsApp hoặc mã `wa_…`, phân tách bằng dấu phẩy; chỉ thêm sau khi người tham gia đồng ý bằng văn bản (C-DP-7).
- `WHATSAPP_ALLOW_TEMPLATES`: mặc định `0`.
- `WHATSAPP_PILOT_ALLOWLIST`: cổng đầu vào (C-WA-10), số hoặc mã `wa_…` của người tham gia. Chỉ tin của họ được lưu và gửi tới agent; người khác nhắn vào bị bỏ qua, không tốn lượt Bedrock. Bỏ trống khi `WHATSAPP_ENV=test` thì dùng `WHATSAPP_TEST_RECIPIENT_ALLOWLIST`; khi `live` phải điền, rỗng thì không xử lý ai.
- `WHATSAPP_INBOUND_OPEN`: `1` thì bỏ cổng đầu vào, ai nhắn cũng được xử lý. Chỉ dùng khi người dùng duyệt.

**Giới hạn chi phí cho đợt thử 5 người** (người dùng duyệt 2026-12-12; đợt thử chưa làm):
- Mỗi khách: 10 lượt/10 phút, 40 lượt/ngày (`AGENT_RATE_LIMIT`, C-SEC-8). Mỗi lượt gọi model 1–4 lần.
- Cả hệ thống: cấu hình cho đợt thử 5 người dự kiến tối đa 200 lượt gọi/ngày. Stack đang chạy từ ngày 19/12/2026 đặt 40 lượt/ngày UTC; stack cũ ngày 17/12 là 25. File mẫu và tham số `DailyRequestLimit` cho phép đến 200. Khi phát hành vào stack hiện có, CLI so khớp hạn mức thực tế với file đích. Thay hạn mức cần chốt phạm vi riêng.

Lỗi 190 của Graph API (token hết hạn hoặc bị thu hồi) không được thử lại và log báo cần tạo System User token mới (C-SEC-3). Secret scan của `npm run team:check` bắt thêm token Meta (`EAA…`) và số di động Việt Nam thật; số giả cho test dùng dải `+84900000xxx` (C-SEC-1, C-DP-8).

## Chạy trên AWS (stack EC2 một tiến trình)

Từ ngày 19/12/2026 ứng dụng chạy trên stack mới của nhóm và đã có cấu hình Meta. Webhook trả 403 khi sai verify token, 401 khi thiếu chữ ký. Ngày 20/12 tin từ điện thoại thật tới AWS và agent xử lý đúng, nhưng Meta chặn tin trả lời. Lượt đặt đơn trọn vẹn bằng điện thoại chưa thực hiện được. Các lần phát hành và kiểm tra: [hồ sơ AWS](graduation/aws-readiness.md). Stack cũ ngày 17/12 không còn dùng; kết quả khi đó ở [#16](https://github.com/HuynhHao080/kfc-force-agent/issues/16#issuecomment-7780913374).

Trên stack `infra/aws`, webhook chạy ngay trong ứng dụng Next.js với hàng đợi trong tiến trình (`CHANNEL_QUEUE_DRIVER=local`). Tin WhatsApp, agent, giỏ, đơn và bảng bếp dùng chung dữ liệu JSON trên ổ EBS. `infra/aws/runtime-config.py` đặt sẵn:
- `KFC_AGENT_MODE=tools`, `KFC_CATALOG=kfc`, `KFC_PURCHASE_ASSISTANT=0`;
- `WHATSAPP_ENV=test`, `WHATSAPP_ALLOW_TEMPLATES=0`, `WHATSAPP_INBOUND_OPEN=0`. Muốn đổi các giá trị này cần duyệt mới.
- `CHANNEL_PURGE_AUTO=1`: tiến trình Next tự xoá hội thoại WhatsApp quá 90 ngày, 10 phút sau khi khởi động rồi mỗi 24 giờ (C-DP-5). Không chạy `npm run channel:purge -- --apply` trên host khi ứng dụng đang chạy: đó là tiến trình thứ hai ghi vào cùng dữ liệu JSON.

**Chính sách quyền riêng tư.** Meta cần một URL công khai để publish app. Trang `/privacy` (`src/app/privacy/page.tsx`) mở được không cần đăng nhập, nên URL là `https://<tên miền CloudFront>/privacy`. Nội dung trang phải khớp với hành vi thật: dữ liệu thu (C-DP-2), che dữ liệu nhạy cảm (C-DP-4), lưu tối đa 90 ngày (C-DP-5, lấy từ `RETENTION_DAYS`) và lệnh "xóa dữ liệu", "dừng", "gặp nhân viên". Đổi một trong các hành vi này thì phải sửa trang trong cùng PR.

Stack tạo ba secret trong Secrets Manager, đều giữ lại khi xoá stack:

| Secret | Giá trị | Ai đặt |
|---|---|---|
| `ChannelIdSecret` | 64 ký tự, dùng làm khoá băm mã khách `wa_…`. Phải giữ nguyên suốt đợt thử, nếu không khách thành người mới | AWS tự sinh |
| `WhatsAppVerifySecret` | 64 ký tự, là `WHATSAPP_VERIFY_TOKEN` | AWS tự sinh; chủ dự án mở trong Secrets Manager để dán vào trang webhook của Meta |
| `WhatsAppSecret` | JSON `accessToken`, `appSecret`, `phoneNumberId`, `graphVersion`, `testRecipientAllowlist`; thêm `telegramBotToken`, `telegramAllowlist` nếu dùng [Telegram](telegram-channel.md#chạy-trên-aws) | Chủ dự án tự điền sau khi deploy, trong Secrets Manager. Không gửi qua chat, không đưa vào Git |

Trường JSON còn trống thì WhatsApp tạm tắt: webhook trả 503, còn web vẫn chạy. Khi chạy release, `runtime-config.py` in ra `WhatsApp: configured`, hoặc liệt kê các trường còn thiếu. Lỗi định dạng chỉ nêu tên trường, không in giá trị.

Ràng buộc định dạng:
- `accessToken`: chữ và số. Dùng System User token, vì token tạm của Meta hết hạn sau khoảng 24 giờ.
- `appSecret`: 32 ký tự hex.
- `graphVersion`: dạng `v25.0`.
- `testRecipientAllowlist`: tối đa 5 số hoặc mã `wa_…`, phân tách bằng dấu phẩy. Chỉ thêm số của người đã ký phiếu đồng ý (C-DP-7).

### Nạp lại cấu hình WhatsApp

Docker áp dụng giá trị mới khi tạo lại container. Với bản đã có chức năng nạp lại cấu hình, lấy đúng SHA256 và S3 VersionId từ lần phát hành đang chạy.

```powershell
node scripts/aws-deploy.cjs whatsapp-refresh-plan --config .local/aws-target.json --sha256 <SHA256> --version-id <VERSION_ID>
node scripts/aws-deploy.cjs whatsapp-refresh --config .local/aws-target.json --sha256 <SHA256> --version-id <VERSION_ID>
```

Lệnh plan đọc stack và checksum của phiên bản S3. Lệnh refresh cần duyệt trước khi chạy. Host kiểm tra lại gói đã cài, image đang chạy và các trường bắt buộc của secret trước khi dừng container. Nếu hợp lệ, host tạo lại container bằng cùng image và dữ liệu EBS. Nếu health check thất bại, script khởi động lại container trước đó. Refresh giữ proxy đang chạy và dùng gói hiện có trên S3. Chọn lúc lượt thử đã kết thúc vì hàng đợi trong tiến trình mất tin còn chờ khi khởi động lại.

Với bản phát hành cũ, người phụ trách chạy lại `bash /opt/kfc/releases/<sha>/infra/aws/release.sh` qua SSM theo phạm vi đã duyệt. Bản cũ build lại image. Sau khi SSM hoàn tất, thử callback trên Meta và dùng số test đặt một đơn để nghiệm thu. Kết quả kiểm tra cấu hình hoặc health riêng chưa đủ để xác nhận đơn trên bảng bếp.

## Giới hạn đã biết

- Hàng đợi và bộ gộp tin local chỉ chạy trong một tiến trình, giống local JSON và budget Bedrock. Tắt tiến trình khi còn tin chờ gộp thì mất các tin đó; Meta không gửi lại vì đã nhận 200. Chạy thật dùng SQS.
- Giống SQS FIFO, một tin bị lỗi khi xử lý thì lần Meta gửi lại cũng bị coi là trùng. Vì vậy worker luôn trả lời khách (xin lỗi) khi agent lỗi.
- Gộp tin giữ các tin mới nhất trong giới hạn 1000 ký tự của chat; tin cũ hơn trong cùng cụm bị bỏ.
- Thử lại sau lỗi mạng có thể làm khách nhận trùng một tin, nếu thực ra Meta đã nhận tin trước đó.
- Nút có tiêu đề tối đa 20 ký tự; nhãn "Xác nhận thao tác" có 17 ký tự nên vừa.
- Ở bước nhập tên, số điện thoại hoặc địa chỉ, tin chữ được hiểu là dữ liệu của bước đó. Câu hỏi và lời nhắn nhận ra được thì không lưu, bot hỏi lại mục đang chờ; câu lạ vẫn có thể lọt nên khách cần xem lại thông tin trước khi đặt. Khách muốn sửa giỏ giữa chừng thì bấm "Huỷ chốt đơn" trước. Trước khi đặt, khách luôn thấy bản xem lại.
- Prompt của agent vẫn ghi "Thanh toán, giao hàng: hướng dẫn khách dùng giao diện"; trên WhatsApp, giao diện đó là nút "Chốt đơn". Chưa đổi prompt vì đổi prompt cần đo lại bằng Bedrock thật (tốn phí).
- Chưa hỗ trợ ghi chú đơn trong chat.

## Kiểm tra

Để kiểm tra riêng luồng từ WhatsApp đến bảng bếp, chạy `npm run build` rồi `npm run test:smoke -- --whatsapp-kitchen` trên cổng 3197. Bài test gửi webhook ký bằng khóa giả lập, thay Pepsi bằng khoai tây chiên qua hai đề xuất thêm/bỏ, kiểm tra nút cũ không tạo đơn, xác nhận đúng một đơn hiện trên bảng bếp và kiểm tra tin báo khi bếp bắt đầu chuẩn bị. Bài test dùng Graph giả lập và cũng chạy trong bộ smoke mặc định.

`npm run test:whatsapp-channel`, `npm run test:channel-queue`, `npm run test:whatsapp-checkout`, `npm run test:staff-takeover` và `npm run test:compliance` (test mang mã C-*), đều đã có trong `npm run check`. Test dùng payload mẫu (số và mã giả), AI mock, thực đơn demo, Graph API giả, SQS giả và AgentCore giả; không gọi mạng.
