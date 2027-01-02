# Kênh Telegram

Kênh chat thứ hai, thêm ngày 21/12/2026. Từ ngày 23/12 bot chạy trên AWS và là kênh demo chính khi bảo vệ; web chat là kênh dự phòng. Meta đang chặn tin trả lời của số WhatsApp thử nghiệm (lỗi 131031), nên khách có thể đặt món qua một bot Telegram. Code WhatsApp giữ nguyên. Telegram dùng chung agent, nút xác nhận, chốt đơn trong chat, nhân viên tiếp quản và các quy tắc tuân thủ với WhatsApp ([kênh WhatsApp](whatsapp-channel.md), [tuân thủ](compliance.md)).

| Phần | Trạng thái |
|---|---|
| Cấu hình, mã khách `tg_` + HMAC của chat id (không chứa chat id thật) | Đã code, đã test offline |
| Chuẩn hoá `Update` của Bot API thành `InboundMessage` (chữ, nút inline, loại chưa hỗ trợ; bỏ nhóm, kênh, tin sửa) | Đã code, đã test offline |
| Gửi tin qua Bot API (chữ, nút inline), thử lại có giới hạn, không ghi log token | Đã code, đã test với Bot API giả |
| Cổng `/api/channels/telegram/webhook`: kiểm header secret, hàng đợi local, chống trùng `update_id` | Đã code, đã test offline |
| Lệnh `/start`, `/menu`, `/giohang`, `/donhang`, `/trogiup`; xem thực đơn, giỏ, đơn và chọn món bằng nút; sửa tin tại chỗ, "đang nhập…", chia sẻ số điện thoại, đặt lại đơn, lưu thông tin nhận hàng ([thiết kế](superpowers/specs/2026-12-23-telegram-ordering-design.md)) | Đã code, đã test end-to-end local với Bot API giả (`npm run test:telegram-ordering`), chạy trên AWS từ ngày 23/12. Phần đã bấm thử trên Telegram thật: [bảng bên dưới](#đã-thử-với-bot-thật) |
| Bỏ món trong giỏ bằng nút; nút *Đặt lại đơn này* trong tin báo đơn hoàn tất (thêm ngày 24/12) | Đã code, đã test end-to-end local với Bot API giả (`npm run test:telegram-ordering`, test 21–27). Đã thử với bot thật trên AWS ngày 25/12 |
| Chọn quán demo khi chốt đơn: nút gửi vị trí, chọn theo khu vực, đổi quán, nhớ quán của khách quen, hỏi về các quán (thêm ngày 24/12, [thiết kế](superpowers/specs/2026-12-24-telegram-store-picker-design.md)) | Đã code, đã test end-to-end local với Bot API giả (`npm run test:telegram-stores`). **Đã thử với bot thật trên máy phát triển** ngày 24/12, dùng Telegram Web và AI giả lập: gửi vị trí, chọn theo khu vực, quán đang đóng, đổi quán, khách quen và tin báo sẵn sàng đều đúng. Có trên AWS từ ngày 25/12, nhưng **chưa nhập quán nào** ở đó nên bot chưa hỏi quán. Chưa thử riêng trên Android, iPhone và bản máy tính |
| Worker, agent, nút xác nhận, chốt đơn → đơn CONFIRMED trên kitchen board, bấm đúp chỉ tạo một đơn | Đã code, đã test end-to-end local (AI mock, Bot API giả) |
| Báo trạng thái đơn khi admin chuyển trạng thái | Đã thử tay với bot thật: trên máy (đơn nhận tại quán 21/12, đơn giao hàng 23/12) và trên AWS (đơn nhận tại quán 24/12, đơn giao hàng 25/12). `npm run test:smoke` kiểm tra từ API quản trị đến Bot API giả: gửi đúng thứ tự khi có phản hồi chậm và chỉ gửi một lần khi nhân viên gửi lại yêu cầu chuyển trạng thái. |
| Nhân viên tiếp quản (tab "Hội thoại" có cả khách Telegram, ghi kênh và chat id đã che) | Service đã test offline; route admin và giao diện **chưa có test tự động**; đã thử tay với bot thật |
| Poller local (`npm run telegram:poll`), task VS Code "Telegram demo" | Đã code, đã test offline phần chuyển tin theo thứ tự và log lỗi; đã chạy với Bot API giả và bot thật |
| Chạy trên AWS bằng webhook (cấu hình từ Secrets Manager, đăng ký webhook sau mỗi lần phát hành) | Đã code, đã test offline với Bot API giả ([thiết kế](superpowers/specs/2026-12-23-telegram-aws-design.md)). **Đã phát hành ngày 23/12**, bản hiện tại ngày 25/12 ([hồ sơ AWS](graduation/aws-readiness.md#bot-telegram-trên-aws)) |
| AI lỗi hoặc hết lượt trong ngày: câu báo lỗi kèm nút *Xem thực đơn*, *Giỏ hàng*; hai tin lỗi liên tiếp thì mời gặp nhân viên | Đã code, đã test offline qua đúng lớp Bedrock khi hạn mức ngày đã hết (`npm run test:telegram-ordering`, test 19b). Bản AWS có phần sửa [#265](https://github.com/HuynhHao080/kfc-force-agent/issues/265) từ lần phát hành 11 (30/12), chưa thử tay trên bot |
| Thử với bot Telegram thật | Đã thử trên máy (AI mock) và trên AWS (Haiku thật): [bảng bên dưới](#đã-thử-với-bot-thật) |
| Cổng Lambda/SQS | **Không làm**: Telegram chạy trong một tiến trình web, trên máy local cũng như trên EC2 |

## Đã thử với bot thật

Nhóm có hai bot, dữ liệu tách riêng. Tên hiển thị gần giống nhau nên dễ nhắn nhầm:

| Bot | Chạy ở đâu | AI |
|---|---|---|
| **Force Agent** | AWS, nhận tin bằng webhook | Haiku 4.5; câu nhắn tự do tốn tiền |
| **Force Agent Demo** | Máy của thành viên, nhận tin bằng poller | Mock, miễn phí |

| Việc | Bot trên máy (AI mock) | Bot trên AWS |
|---|---|---|
| `/start`, thông báo đầu tiên, chọn món bằng nút | Đạt (23/12) | Đạt (23/12) |
| Đơn nhận tại quán | Đạt trọn đơn (21/12, commit `c2f7539`) | Đạt trọn đơn (24/12): có đơn sau 48 giây kể từ lúc xem giỏ. Ngày 25/12 đặt thêm một đơn, đúng món và giá |
| Nút *Bỏ món*, nút *Đặt lại đơn này* | Chưa thử | Đạt (25/12): giỏ chỉ đổi sau khi bấm xác nhận |
| Đơn giao hàng, có phí giao | Đạt trọn đơn (23/12) | Đạt trọn đơn (25/12): 129.000 ₫ + phí giao 15.000 ₫ |
| Tin báo trạng thái khi bếp chuyển đơn | Đạt: nhận tại quán (21/12), giao hàng (23/12) | Đạt: nhận tại quán (24/12), ba tin, mỗi tin tới sau khoảng 1 giây; giao hàng (25/12), đủ ba tin |
| Lưu thông tin nhận hàng cho lần sau | Lưu được (23/12), chưa thử dùng lại | Chưa thử |
| "gặp nhân viên", nhân viên trả lời, trả lại AI | Đạt (23/12) | Đạt (25/12). Chưa thử khách nhắn trong lúc nhân viên giữ hội thoại |
| Gọi món bằng câu nói | AI mock chỉ hiểu câu mẫu | Đã thử với Haiku (23–24/12): [kết quả từng câu](graduation/aws-readiness.md#thử-bằng-telegram-thật) |
| "dừng", rồi `/start` để nhận tin lại | Chưa thử | Đạt (24/12). Chưa thử chuyển trạng thái đơn trong lúc khách đang dừng |
| "xóa dữ liệu" | Chưa thử | Bot từ chối khi đơn chưa xong, đúng quy tắc (24/12). Đạt khi mọi đơn đã xong (25/12): mất hội thoại, đơn cũ chỉ còn món và tiền |

Thử với bot thật tìm ra năm lỗi mà test offline chưa bắt được. Cả năm đã sửa, có test và đã phát hành:

- bot không trả lời được khi khách hỏi mã giảm giá (#170);
- bot báo "Đã áp mã" cho một mã bị từ chối (#170);
- khách không nhận được gì khi nhân viên tiếp quản rồi im lặng (#171);
- máy chủ chặn nhầm câu gợi ý món đúng (#172);
- câu gợi ý tính sai số tiền còn dư (#173, #174).

## Luồng

Trên AWS, Telegram gọi thẳng webhook qua CloudFront và nginx; trên máy local, poller thay cho bước đó. Từ webhook trở đi hai bên giống nhau.

```text
Telegram ← getUpdates (poller local) → POST /api/channels/telegram/webhook (kiểm secret, chuẩn hoá) → hàng đợi → gộp tin → worker → ChatService → Outbound Guard → Bot API sendMessage
```

1. `npm run telegram:poll` kiểm bot có đang đặt webhook không. Có thì dừng, vì đó là bot trên AWS và gỡ webhook sẽ làm nó im lặng (muốn gỡ thật: `npm run telegram:poll -- --take-over`). Không thì hỏi `getUpdates` (long polling 25 giây, chỉ `message` và `callback_query`). Không cần tunnel hay địa chỉ công khai.
2. Poller chuyển từng update, đúng thứ tự, tới webhook local, kèm header `X-Telegram-Bot-Api-Secret-Token`. Một update chuyển lỗi thì poller dừng ở đó và lấy lại đúng update đó ở vòng sau. Update sau không bao giờ đi trước update lỗi.
3. Webhook so sánh header với `TELEGRAM_WEBHOOK_SECRET` (constant-time):
   - thiếu hoặc sai: trả 401, không đọc nội dung;
   - thiếu cấu hình (token, secret, `CHANNEL_ID_SECRET`): trả 503;
   - body quá 1 MB: trả 413.
4. Update được chuẩn hoá:
   - chỉ tin trong cuộc trò chuyện riêng với bot và lượt bấm nút inline được xử lý;
   - nhóm, siêu nhóm, kênh, tin sửa (`edited_message`) bị bỏ qua: không lưu, không gọi agent, không trả lời;
   - lệnh (`/start`, `/menu`…) thành lượt bấm nút tương ứng, không gọi AI; lệnh lạ trả hướng dẫn;
   - số điện thoại chia sẻ bằng nút chỉ được nhận khi là số của chính người gửi;
   - vị trí chỉ được dùng ở bước chọn quán, một lần, rồi bỏ (C-DP-9);
   - ảnh, sticker, giọng nói… thành `unsupported`, bot trả câu hướng dẫn nhắn bằng chữ.
5. Lượt bấm nút được trả lời `answerCallbackQuery` ngay để Telegram tắt vòng xoay trên nút. Mã chống trùng là `tg:<update_id>`, nên update gửi lại (poller thử lại) chỉ được xử lý một lần.
6. Từ hàng đợi trở đi dùng đúng pipeline của WhatsApp (worker, Compliance Gate, agent với `platform: "telegram"`, Outbound Guard).

## Đặt món bằng nút

Khách nhắn như nói chuyện (AI xử lý) hoặc chỉ bấm nút; hai cách trộn được trong cùng một đơn.

| Khách làm | Bot trả | Gọi AI |
|---|---|---|
| `/start`, `/trogiup` | Lời mời hoặc hướng dẫn, nút *Xem thực đơn*, *Giỏ hàng*; đã có đơn thì thêm *Đơn của tôi*, *Đặt lại đơn gần nhất* | Không |
| "bắt đầu" hoặc "start" khi đang ngừng nhận tin | Nhận tin lại và lời mời như `/start` | Không |
| *Xem thực đơn* → nhóm món → món | Danh sách 8 món mỗi trang, rồi thẻ món với số lượng 1–5 | Không |
| *Xác nhận thao tác* | Máy chủ kiểm lại rồi mới đổi giỏ | Không |
| *Giỏ hàng* hoặc *Bỏ món* → *Bỏ …* | Thẻ bớt món. Món có nhiều phần thì chọn *Bỏ hết* hoặc giữ lại mấy phần | Không |
| `/donhang`, *Đặt lại* | Ba đơn gần nhất; đặt lại là đề xuất mới theo giá hiện tại | Không |
| *Đặt lại đơn này* trong tin báo đơn hoàn tất | Như *Đặt lại*, trong một tin mới | Không |
| Nhắn "cho mình 2 pepsi lon" | "Đang nhập…", rồi đề xuất kèm nút | Có |

- **Chọn hay bỏ món bằng nút cũng chỉ là đề xuất.** Cùng luật với đề xuất của AI: món còn bán, tối đa 100 phần mỗi món, ngân sách khách đã nêu. Bớt món thì luôn được, kể cả món vừa hết hay giỏ đang vượt ngân sách. Đề xuất mới thay đề xuất đang chờ.
- **Tin được bấm đổi nội dung tại chỗ,** nên không còn nút cũ để bấm nhầm. Riêng *Đặt đơn* giữ bản xem lại làm biên nhận và *Đặt lại đơn này* giữ tin báo hoàn tất, chỉ gỡ nút. Telegram không cho sửa tin thì bot gửi tin mới.
- **Hỏi mã giảm giá** ("xem mã", "có mã giảm giá không"): server liệt kê mã đang chạy và cách nhập, không gọi AI. Hỏi giữa lúc chốt đơn thì bot trả lời rồi hỏi lại đúng bước đang dở.
- **Bấm đúp** cùng một nút trên cùng một tin trong 10 giây chỉ tính một lần.
- **So với đặt trên web:** số thao tác cho cùng một đơn ở [chương 5 mục 5.14](graduation/report-evaluation.md#514-đặt-món-trong-telegram-so-với-trên-web).
- **Thông tin nhận hàng** chỉ được giữ cho lần sau khi khách bấm *Lưu cho lần sau*; khách xoá được ở bước chốt đơn hoặc bằng "xóa dữ liệu".

## Chọn quán

Bước này chỉ có khi admin đã bật ít nhất một quán. Khách bấm *Chốt đơn*, chọn cách nhận, rồi:

| Tình huống | Bot làm gì |
|---|---|
| Chưa bật quán nào | Không hỏi quán, đơn vào điểm nhận món chung như trước |
| Chỉ một quán có cách nhận đó | Dùng luôn quán này, ghi tên và địa chỉ ở bản xem lại |
| Nhiều quán | Hỏi quán. *Gửi vị trí của tôi*: ba quán gần nhất. *Chọn theo khu vực*: danh sách khu vực, rồi quán |
| Mọi quán đang đóng | Báo giờ mở của từng quán, giữ giỏ, không xin vị trí |
| Khách quen đã bấm *Lưu cho lần sau* | Dùng lại quán lần trước; quán đó không nhận đơn thì nói lý do và hỏi lại |
| Khách hỏi "quán nào gần đây", "cửa hàng ở quận 1 ở đâu", "quán mở cửa mấy giờ" | Máy chủ liệt kê các quán demo kèm tình trạng và giờ hôm nay, không gọi AI. Câu có tên món vẫn do AI trả lời. Câu viết quá khác mẫu có thể vẫn tới AI, và AI chỉ biết trang nhà hàng KFC thật |

- Quán đang đóng vẫn hiện trong danh sách kèm lý do, nhưng không có nút.
- **Telegram Web trên Chrome** gửi được vị trí (thử ngày 24/12/2026): khách bấm *OK* ở hộp hỏi của Telegram, rồi cho phép khi trình duyệt hỏi quyền vị trí. Có lần nút bị mờ khi trình duyệt chưa cấp quyền, chưa rõ nguyên nhân; khi đó khách chọn theo khu vực.
- Khách gõ "gửi vị trí của tôi" thay vì bấm thì máy chủ chỉ cách bấm, không gọi AI.
- Khoảng cách tính theo đường chim bay. Bot không dùng dịch vụ bản đồ và không lưu vị trí (C-DP-9).
- Mọi quán dùng chung thực đơn, tình trạng hết món, phí giao và mức đơn tối thiểu. Điểm nhận món chung đang tạm ngừng hoặc ngoài giờ thì mọi quán cũng ngừng nhận đơn.
- Bản xem lại có nút *Đổi quán*. Tin báo đơn sẵn sàng ghi tên và địa chỉ quán.

**Nhập quán:** trang admin → tab *Cửa hàng* → phần *Các quán* → *Thêm quán*. Toạ độ dán từ Google Maps theo dạng `10.95, 106.82`. Dùng địa điểm công cộng và tên quán demo; không nhập nhà riêng hay địa chỉ cửa hàng KFC thật, vì bot nói với khách đây là quán demo của khoá luận (C-BR-7).

**Tắt tính năng:** ẩn hết quán. Bước chọn quán biến mất ngay, không cần phát hành lại; đơn đang chốt dở chuyển về điểm nhận món chung.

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
| `CHANNEL_PURGE_AUTO` | `1`: xoá hội thoại quá 90 ngày, lượt đầu 10 phút sau khi dev server chạy rồi mỗi 24 giờ. Mặc định tắt trên máy local; bắt buộc bật khi có người ngoài nhóm thử (C-DP-5). |

## Khác với WhatsApp

| Quy tắc | WhatsApp | Telegram |
|---|---|---|
| Cửa sổ 24 giờ (C-WA-4) | Ngoài 24 giờ chỉ gửi được template | Không có: bot, nhân viên và báo trạng thái đơn gửi được bất cứ lúc nào |
| Template (C-WA-5) | Chặn, trừ khi bật `WHATSAPP_ALLOW_TEMPLATES=1` | Luôn chặn: Telegram không có template |
| Số điện thoại khi chốt đơn | Tự lấy từ số WhatsApp Việt Nam | Luôn hỏi khách: gõ số hoặc bấm *Gửi số điện thoại của tôi*. Chat id có thể trông giống số Việt Nam (`84` + 9 số) nhưng không phải số điện thoại. |
| Loại cuộc trò chuyện | Một khách một số | Chỉ cuộc trò chuyện riêng; nhóm và kênh bị bỏ qua |
| Thông báo đầu tiên | `GREETING_NOTICE` | `TELEGRAM_GREETING_NOTICE` (nói về tên Telegram thay vì số điện thoại; cần duyệt trong PR) |
| Nút | Tối đa 3 nút hoặc danh sách 10 dòng | Nút inline, một hoặc nhiều nút mỗi hàng, tối đa 40. `callback_data` 1–64 byte: id dài hơn thì báo lỗi, không cắt. |
| Lệnh, thực đơn bằng nút, đặt lại, lưu thông tin nhận hàng, chọn quán | Không có | Có |
| Định dạng | Chữ thường | Không đặt `parse_mode`: chữ của khách và agent không bao giờ bị hiểu thành HTML/Markdown |

Các quy tắc còn lại giống WhatsApp:

- "dừng" để ngừng nhận tin, "dung" gõ không dấu thì bot [hỏi lại bằng nút](whatsapp-channel.md#tuân-thủ-compliance-gate-và-outbound-guard-kế-hoạch-v2) (C-WA-3), "gặp nhân viên" (C-WA-6), "xóa dữ liệu" (C-DP-3);
- che dữ liệu nhạy cảm (C-DP-4), giới hạn 5 tin mỗi lượt (C-WA-9), giới hạn lượt gọi agent (C-SEC-8);
- luật không dùng chữ "KFC" ngoài câu miễn trừ (C-BR-7).

"dừng", "gặp nhân viên", che số thẻ và "xóa dữ liệu" đã test end-to-end local với Bot API giả (`npm run test:telegram-checkout`). Với bot thật đã thử "gặp nhân viên" (trên máy 23/12, trên AWS 25/12) "dừng" (trên AWS, 24/12) và "xóa dữ liệu" (trên AWS, 25/12). Bảng đối chiếu từng quy tắc: [tuân thủ, mục 6.1b](compliance.md).

Chỉ `outbound-guard.ts` được import sender Telegram (ESLint, C-WA-9).

## Chạy thử với bot thật

1. Trong Telegram, nhắn `@BotFather` → `/newbot` → chép token.
2. Trong `.env.local`:
   - `TELEGRAM_BOT_TOKEN=<token>`;
   - `TELEGRAM_WEBHOOK_SECRET=<32 ký tự ngẫu nhiên A-Za-z0-9_->`;
   - `CHANNEL_ID_SECRET` đã có (tối thiểu 32 ký tự);
   - `TELEGRAM_ALLOWLIST` để trống, điền ở bước 3.
3. Lấy chat id của bạn **khi poller chưa chạy**. Nếu poller đang chạy, nó đã lấy mất update, và Telegram trả lỗi 409 cho một trong hai bên.
   - Mở bot, bấm *Start* (hoặc nhắn một tin bất kỳ). Tin này chờ ở Telegram; bot trả lời khi task chạy ở bước 4.
   - Mở `https://api.telegram.org/bot<token>/getUpdates` trong cửa sổ ẩn danh. URL chứa token: đừng để nó vào lịch sử trình duyệt hay gửi cho ai.
   - Chép số trong `"chat":{"id":…}` vào `TELEGRAM_ALLOWLIST`.
4. Trong VS Code: *Terminal → Run Task → Telegram demo*. Task này chạy `npm run dev` rồi `npm run telegram:poll`. Hoặc mở lại thư mục và cho phép task tự động.

   Dev server và poller giữ cấu hình đọc lúc khởi động. **Mỗi lần sửa `.env.local`, dừng cả hai rồi chạy lại task**; nếu không, allowlist mới không có tác dụng và secret hai bên lệch nhau.
5. Kiểm tra, theo thứ tự (với `AI_PROVIDER=mock`, agent trả lời theo luật cố định, không dùng model):
   - bot trả lời tin đang chờ ở bước 3: thông báo đầu tiên, rồi câu trả lời của agent. Bấm *Start* là gửi `/start`: bot trả lời mời đặt món kèm nút, không gọi AI;
   - bấm *Xem thực đơn* → một nhóm → một món → số lượng *2* → *Xác nhận thao tác*: tin đổi nội dung tại chỗ, giỏ chỉ có món sau nút cuối;
   - nhắn `Cho mình 2 combo gà cay` → nhận đề xuất kèm nút → bấm *Xác nhận thao tác* → *Chốt đơn*. AI mock chỉ đề xuất khi tên món rõ: `cho 2 gà rán` chỉ ra danh sách món, vì thực đơn có hai món tên "gà rán";
   - chọn cách nhận, tên người nhận, nhập số điện thoại hoặc bấm *Gửi số điện thoại của tôi* (ứng dụng nào không hiện nút này thì gõ số), bấm *Đặt đơn* → đơn hiện trên kitchen board của admin;
   - tab *Hội thoại* của admin có cuộc trò chuyện của bạn, hiện bằng tên Telegram và dòng `Telegram · ID …` (4 số cuối của chat id): tiếp quản, nhắn khách, trả lại AI.

   Nếu `/admin` tự tải lại liên tục và không đăng nhập được, dừng dev server rồi chạy bản build: `npm run build`, `npm run start`, và `npm run telegram:poll` ở cửa sổ khác. Lỗi này gặp ngày 21/12 và 23/12, chỉ ở chế độ dev.
6. Ghi ngày và commit vào bảng trạng thái ở đầu tài liệu này.

## Chạy trên AWS

**Trạng thái 02/01/2027: đang chạy.** Phát hành lần đầu ngày 23/12, bản hiện tại từ `8ea9b23` ([các lần phát hành](graduation/aws-readiness.md#bot-telegram-trên-aws)). Dùng stack EC2 đang có, không thêm tài nguyên. WhatsApp giữ nguyên: hai trường Telegram nằm cạnh các trường WhatsApp trong cùng một secret.

### Người dùng chuẩn bị

1. Trong Telegram, nhắn `@BotFather` → `/newbot` để tạo **bot mới cho AWS**. Tên hiển thị không có chữ KFC (C-BR-1) và khác tên bot trên máy để không nhắn nhầm; bot AWS hiện tên "Force Agent". Không dùng chung bot với máy local.
2. Mở `WhatsAppSecret` trong Secrets Manager → *Retrieve secret value* → *Edit* → *Key/value*. **Giữ nguyên mọi dòng đang có**, thêm hai dòng:

   | Trường | Nội dung |
   |---|---|
   | `telegramBotToken` | Token của bot AWS |
   | `telegramAllowlist` | Chat id của người được thử, phân tách bằng dấu phẩy, tối đa 10. Chat id của một người giống nhau ở mọi bot, nên chép được từ `TELEGRAM_ALLOWLIST` trong `.env.local` |

3. Không gửi token hay chat id qua chat, không đưa vào Git.
4. Trong `@BotFather`, đặt hai câu cho người mới mở bot (bot AWS đã đặt ngày 25/12):
   - `/setdescription`: "Khóa luận tốt nghiệp nghiên cứu tác tử AI đặt món qua chat. Không phải kênh của KFC. Mọi đơn đều là đơn thử: không thu tiền, không giao món."
   - `/setabouttext`: "Khóa luận tốt nghiệp, không phải kênh của KFC. Đơn thử: không thu tiền, không giao món."

Thiếu một trong hai trường thì Telegram tắt; web chat và WhatsApp vẫn chạy. Sai định dạng thì host dừng trước khi thay container và chỉ nêu tên trường.

### Phát hành và nạp lại cấu hình

- Bản đầu tiên có Telegram phải là một lần phát hành đầy đủ (`release`), vì nginx cũng đổi: webhook Telegram nhận tới 256 KB, các đường khác giữ 32 KB.
- Sau đó, đổi token hay danh sách người thử thì chỉ làm mới Telegram, không build lại:

  ```powershell
  node scripts/aws-deploy.cjs telegram-refresh-plan --config .local/aws-target.json --sha256 <SHA256> --version-id <VERSION_ID>
  node scripts/aws-deploy.cjs telegram-refresh --config .local/aws-target.json --sha256 <SHA256> --version-id <VERSION_ID>
  ```

  Lệnh này giữ nguyên giá trị WhatsApp đang chạy. Ngược lại, `whatsapp-refresh` giữ nguyên giá trị Telegram đang chạy và không gọi tới bot.
- `release` và `telegram-refresh` ghi trên AWS **và đổi webhook, danh sách lệnh của bot**, nên cần duyệt; lệnh plan của chúng ghi rõ điều này.
- Host kiểm file nginx mới và build xong rồi mới dừng ứng dụng đang chạy. Khi ứng dụng mới báo khoẻ, host tự chạy `infra/aws/telegram-webhook.py`: đăng ký webhook, đăng ký danh sách lệnh, rồi in kết quả. Mã bí mật của webhook được tính từ `SessionSecret`, không phải điền.

Đọc kết quả trong đầu ra của lệnh SSM:

| Dòng | Nghĩa là |
|---|---|
| `Telegram: configured` | Hai trường đúng định dạng |
| `Telegram: off until the WhatsApp secret has …` | Còn thiếu trường được nêu tên |
| `Telegram: unchanged` | Lượt này chỉ làm mới WhatsApp |
| `Telegram: webhook set, N update(s) waiting` | Telegram đã nhận địa chỉ; N tin đang chờ giao |
| `Telegram: HTTP 401`, rồi `webhook NOT set` | Token sai hoặc đã bị thu hồi. Sửa secret rồi chạy `telegram-refresh`; web chat không bị ảnh hưởng |
| `Telegram: last delivery error: …` | Lỗi giao tin gần nhất Telegram ghi lại, có thể cũ hơn lần phát hành này |

Trong lúc thay container, tin khách gửi được Telegram giữ lại và giao sau. Bot trên AWS dùng chung hạn mức lượt AI mỗi ngày với web chat; hết lượt thì khách vẫn đặt được bằng nút.

### Trước khi mời người ngoài nhóm

Người ngoài nhóm chỉ dùng bot trên AWS: dữ liệu ở đó nằm trên ổ mã hoá (C-TG-2) và lịch xoá 90 ngày luôn bật (C-DP-5). Làm đủ các việc sau rồi mới thêm ai vào `telegramAllowlist`:

1. Đặt đường dẫn `/privacy` của bản AWS làm chính sách quyền riêng tư của bot trong `@BotFather` (C-TG-1). Trang này đã ghi bot Telegram chạy trên AWS (kiểm ngày 24/12).
2. Thử "dừng", "gặp nhân viên" và "xóa dữ liệu" một lần với bot trên AWS bằng tài khoản của nhóm (xong ngày 25/12).
3. Nhận phiếu đồng ý của người thử trước khi lấy chat id của họ ([phiếu đồng ý](graduation/participant-consent.md)).

Xong đợt thử trên máy: dừng poller và dev server, xoá thư mục `LOCAL_DATA_DIR` đã dùng, xoá bot hoặc thu hồi token trong `@BotFather`.

### Khi bot không trả lời

| Log | Nghĩa là | Làm gì |
|---|---|---|
| Poller: `telegram_forward_failed {"status":401}` | Secret của poller khác dev server | Dừng cả hai, chạy lại task |
| Poller: `telegram_forward_failed {"status":503}` | Dev server thiếu `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` hoặc `CHANNEL_ID_SECRET` (32+ ký tự) | Sửa `.env.local`, chạy lại task |
| Poller: `telegram_forward_failed {"status":null}` | Không gọi được webhook local | Kiểm tra dev server đã chạy, đúng cổng 3000 (hoặc đặt `TELEGRAM_FORWARD_URL`) |
| Poller: `telegram_poll_failed {"status":409}` | Một poller khác, hoặc tab trình duyệt đang mở `getUpdates`, đang dùng bot | Chỉ chạy một poller, đóng tab đó |
| Poller dừng ngay: `Bot này đang nhận tin qua webhook` | `.env.local` đang dùng token của bot AWS | Điền token của bot thử trên máy |
| Poller dừng ngay: `Không kiểm tra hoặc không gỡ được webhook của bot: {"status":401}` | Token sai hoặc đã bị thu hồi | Lấy lại token ở `@BotFather` |
| Dev server: `channel_inbound_blocked` | Chat id chưa có trong `TELEGRAM_ALLOWLIST`, hoặc chưa chạy lại task sau khi sửa `.env.local` | Kiểm tra chat id, chạy lại task |
