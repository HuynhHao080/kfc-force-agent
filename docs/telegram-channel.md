# Kênh Telegram

Kênh chat thứ hai, thêm ngày 21/12/2026. Meta đang chặn tin trả lời của số WhatsApp thử nghiệm (lỗi 131031), nên khách có thể đặt món qua một bot Telegram. Code WhatsApp giữ nguyên. Telegram dùng chung agent, nút xác nhận, chốt đơn trong chat, nhân viên tiếp quản và các quy tắc tuân thủ với WhatsApp ([kênh WhatsApp](whatsapp-channel.md), [tuân thủ](compliance.md)).

| Phần | Trạng thái |
|---|---|
| Cấu hình, mã khách `tg_` + HMAC của chat id (không chứa chat id thật) | Đã code, đã test offline |
| Chuẩn hoá `Update` của Bot API thành `InboundMessage` (chữ, nút inline, loại chưa hỗ trợ; bỏ nhóm, kênh, tin sửa) | Đã code, đã test offline |
| Gửi tin qua Bot API (chữ, nút inline), thử lại có giới hạn, không ghi log token | Đã code, đã test với Bot API giả |
| Cổng `/api/channels/telegram/webhook`: kiểm header secret, hàng đợi local, chống trùng `update_id` | Đã code, đã test offline |
| Worker, agent, nút xác nhận, chốt đơn → đơn CONFIRMED trên kitchen board, bấm đúp chỉ tạo một đơn | Đã code, đã test end-to-end local (AI mock, Bot API giả) |
| Báo trạng thái đơn khi admin chuyển trạng thái | Đã code, đã test offline phần chọn kênh; route admin **chưa có test tự động** |
| Nhân viên tiếp quản (tab "Hội thoại" có cả khách Telegram) | Service đã test offline; route admin và giao diện **chưa có test tự động** |
| Poller local (`npm run telegram:poll`), task VS Code "Telegram demo" | Đã code, đã test offline phần chuyển tin theo thứ tự |
| Thử với bot Telegram thật | **Chưa làm** (bước 4 bên dưới) |
| Deploy AWS (Lambda/SQS) | **Không làm**: Telegram chỉ chạy local, một tiến trình |

## Luồng

```text
Telegram ← getUpdates (poller local) → POST /api/channels/telegram/webhook (kiểm secret, chuẩn hoá) → hàng đợi → gộp tin → worker → ChatService → Outbound Guard → Bot API sendMessage
```

1. `npm run telegram:poll` xoá webhook của bot một lần, rồi hỏi `getUpdates` (long polling 25 giây, chỉ `message` và `callback_query`). Không cần tunnel hay địa chỉ công khai.
2. Poller chuyển từng update, đúng thứ tự, tới webhook local, kèm header `X-Telegram-Bot-Api-Secret-Token`. Một update chuyển lỗi thì poller dừng ở đó và lấy lại đúng update đó ở vòng sau. Update sau không bao giờ đi trước update lỗi.
3. Webhook so sánh header với `TELEGRAM_WEBHOOK_SECRET` (constant-time):
   - thiếu hoặc sai: trả 401, không đọc nội dung;
   - thiếu cấu hình (token, secret, `CHANNEL_ID_SECRET`): trả 503;
   - body quá 1 MB: trả 413.
4. Update được chuẩn hoá:
   - chỉ tin trong cuộc trò chuyện riêng với bot và lượt bấm nút inline được xử lý;
   - nhóm, siêu nhóm, kênh, tin sửa (`edited_message`) bị bỏ qua: không lưu, không gọi agent, không trả lời;
   - ảnh, sticker, giọng nói… thành `unsupported`, bot trả câu hướng dẫn nhắn bằng chữ.
5. Lượt bấm nút được trả lời `answerCallbackQuery` ngay để Telegram tắt vòng xoay trên nút. Mã chống trùng là `tg:<update_id>`, nên update gửi lại (poller thử lại) chỉ được xử lý một lần.
6. Từ hàng đợi trở đi dùng đúng pipeline của WhatsApp (worker, Compliance Gate, agent với `platform: "telegram"`, Outbound Guard).

## Biến môi trường

| Biến | Ý nghĩa |
|---|---|
| `TELEGRAM_BOT_TOKEN` | Token của bot, lấy từ `@BotFather`. Không ghi log: URL Bot API chứa token. |
| `TELEGRAM_WEBHOOK_SECRET` | 1–256 ký tự `A-Za-z0-9_-`. Poller gửi kèm mỗi update, webhook kiểm. |
| `TELEGRAM_API_BASE` | Mặc định `https://api.telegram.org`. |
| `TELEGRAM_ALLOWLIST` | Chat id hoặc mã `tg_…`, phân tách bằng dấu phẩy. Rỗng: không xử lý tin của ai (fail closed). Chỉ thêm người tham gia đã đồng ý. |
| `TELEGRAM_INBOUND_OPEN` | `1`: bỏ cổng đầu vào, ai nhắn bot cũng được xử lý (cần người dùng duyệt). |
| `TELEGRAM_FORWARD_URL` | Chỉ poller dùng. Mặc định `http://localhost:3000/api/channels/telegram/webhook`. |
| `CHANNEL_ID_SECRET` | Dùng chung với WhatsApp, tối thiểu 32 ký tự. Tiền tố nguồn khác nhau nên mã khách hai kênh không trùng. |

## Khác với WhatsApp

| Quy tắc | WhatsApp | Telegram |
|---|---|---|
| Cửa sổ 24 giờ (C-WA-4) | Ngoài 24 giờ chỉ gửi được template | Không có: bot, nhân viên và báo trạng thái đơn gửi được bất cứ lúc nào |
| Template (C-WA-5) | Chặn, trừ khi bật `WHATSAPP_ALLOW_TEMPLATES=1` | Luôn chặn: Telegram không có template |
| Số điện thoại khi chốt đơn | Tự lấy từ số WhatsApp Việt Nam | Luôn hỏi khách. Chat id có thể trông giống số Việt Nam (`84` + 9 số) nhưng không phải số điện thoại. |
| Loại cuộc trò chuyện | Một khách một số | Chỉ cuộc trò chuyện riêng; nhóm và kênh bị bỏ qua |
| Thông báo đầu tiên | `GREETING_NOTICE` | `TELEGRAM_GREETING_NOTICE` (nói về tên Telegram thay vì số điện thoại; cần duyệt trong PR) |
| Nút | Tối đa 3 nút hoặc danh sách 10 dòng | Nút inline, một nút mỗi hàng, tối đa 10. `callback_data` 1–64 byte: id dài hơn thì báo lỗi, không cắt. |
| Định dạng | Chữ thường | Không đặt `parse_mode`: chữ của khách và agent không bao giờ bị hiểu thành HTML/Markdown |

Các quy tắc còn lại giống WhatsApp:

- "dừng" để ngừng nhận tin (C-WA-3), "gặp nhân viên" (C-WA-6), "xóa dữ liệu" (C-DP-3);
- che dữ liệu nhạy cảm (C-DP-4), giới hạn 5 tin mỗi lượt (C-WA-9), giới hạn lượt gọi agent (C-SEC-8);
- luật không dùng chữ "KFC" ngoài câu miễn trừ (C-BR-7).

Chỉ `outbound-guard.ts` được import sender Telegram (ESLint, C-WA-9).

## Chạy thử với bot thật

1. Trong Telegram, nhắn `@BotFather` → `/newbot` → chép token.
2. Trong `.env.local`:
   - `TELEGRAM_BOT_TOKEN=<token>`;
   - `TELEGRAM_WEBHOOK_SECRET=<32 ký tự ngẫu nhiên A-Za-z0-9_->`;
   - `TELEGRAM_ALLOWLIST=<chat id của bạn>`;
   - `CHANNEL_ID_SECRET` đã có.

   Để lấy chat id: chạy lần đầu với allowlist rỗng. Log `channel_inbound_blocked` cho thấy tin bị chặn đúng như mong đợi. Sau đó lấy chat id ở `https://api.telegram.org/bot<token>/getUpdates` hoặc qua `@userinfobot`.
3. Trong VS Code: *Terminal → Run Task → Telegram demo*. Task này chạy `npm run dev` rồi `npm run telegram:poll`. Hoặc mở lại thư mục và cho phép task tự động.
4. Nhắn bot, theo thứ tự:
   - nhận thông báo đầu tiên;
   - nhắn `cho 2 gà rán` → nhận đề xuất kèm nút → bấm *Xác nhận thao tác* → *Chốt đơn*;
   - nhập số điện thoại và hoàn tất chốt đơn → đơn hiện trên kitchen board của admin;
   - tab *Hội thoại* của admin có "Khách Telegram": tiếp quản, nhắn khách, trả lại AI.
5. Ghi ngày và commit vào bảng trạng thái ở đầu tài liệu này.
