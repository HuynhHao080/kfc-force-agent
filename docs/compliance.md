# Tuân thủ kênh WhatsApp và Telegram: quy tắc và truy vết

Nguồn: mục 6 của kế hoạch điều chỉnh v2 (KFC_REALIGN_WHATSAPP, 02/12/2026), issue #16. Đây là quy tắc kỹ thuật cho dự án học thuật, không phải tư vấn pháp lý. Khi điều khoản của Meta, Telegram hoặc pháp luật thay đổi, cập nhật file này trước rồi mới sửa code.

Các mục 6.1 đến 6.5 viết cho WhatsApp trước. Telegram (21/12/2026) dùng chung phần lớn quy tắc; chỗ giống, chỗ khác và yêu cầu riêng nằm ở mục 6.1b.

**Cách đọc:**
- `MUST`: bắt buộc; vi phạm là lỗi chặn merge.
- `MUST NOT`: cấm tuyệt đối.
- `SHOULD`: nên làm; bỏ qua thì phải ghi lý do trong PR.

Cột **Trạng thái** và **File/Test chứng minh** ghi hiện trạng sau PR `feat/compliance-core` (Compliance Gate, Outbound Guard) `feat/compliance-agent` (phạm vi AI, danh tính, thương hiệu) và `feat/data-rights` (xoá dữ liệu, giới hạn lưu), 02/12/2026:

| Trạng thái | Nghĩa |
|---|---|
| **Đạt** | Đã có code và test chứng minh |
| **Đạt, thiếu test mã C** | Hành vi đã đúng, nhưng chưa có test mang mã quy tắc |
| **Một phần** | Mới làm được một phần quy tắc |
| **Chưa** | Chưa có |
| **Thủ công** | Kiểm bằng checklist, không có test tự động |

Mỗi PR sau phải cập nhật hai cột này.

**Nguồn tham chiếu:**
- [CLOUD] WhatsApp Business Platform Cloud API Terms, cập nhật 23/09/2026
- [POLICY] WhatsApp Business Messaging Policy, cập nhật 23/09/2026
- [SOLUTION] WhatsApp Business Solution Terms, mục "AI Providers", hiệu lực 15/01/2026
- [TG-PRIVACY] Telegram Privacy Policy, `telegram.org/privacy`, đọc ngày 22/12/2026
- [TG-BOT] Telegram Bot Platform Developer Terms, `telegram.org/tos/bot-developers`, đọc ngày 22/12/2026 (trang không ghi ngày cập nhật)
- [PDPL] Luật Bảo vệ dữ liệu cá nhân số 91/2025/QH15 (hiệu lực 01/01/2026) và Nghị định 356/2025/NĐ-CP. Phần về dữ liệu vị trí (C-DP-9) đối chiếu ngày 24/12/2026 với bản chính thức trên [Công báo số 18 ngày 18/01/2026](https://congbaocdn.chinhphu.vn/180507251028987904/2026/1/17/356signed-1768638052103952849513.pdf)

## Tổng quan hiện trạng

| Nhóm | Đạt | Đạt, thiếu test mã C | Một phần | Chưa | Thủ công |
|---|---|---|---|---|---|
| C-WA (10) | 10 | 0 | 0 | 0 | 0 |
| C-TG (3) | 1 | 0 | 1 | 0 | 1 |
| C-AI (5) | 5 | 0 | 0 | 0 | 0 |
| C-DP (9) | 6 | 0 | 2 | 0 | 1 |
| C-BR (7) | 6 | 0 | 0 | 0 | 1 |
| C-SEC (8) | 5 | 0 | 1 | 0 | 2 |

Compliance Gate (`compliance-gate.ts` + `worker.ts`), Outbound Guard (`outbound-guard.ts`), nhật ký `ComplianceEvent` và `notices.ts` đã có. Còn lại:
- **Đo bằng Haiku thật** cho phần `feat/compliance-agent`: đã đo lượt 9 (132/150 lượt duyệt), xem `docs/agent-conversation-eval.md`.
- **C-DP-5:** stack EC2 (local JSON) có lịch xoá trong tiến trình (15/12/2026), chạy trên AWS từ 19/12/2026. Bản DynamoDB còn bật TTL trên bảng thật (`npm run dynamodb:table ttl -- --approve-aws <account>`, cần duyệt) và lịch chạy `channel:purge` (giai đoạn 7).
- **Chat trên website:** chưa có lệnh xoá và chưa nằm trong lịch xoá 90 ngày (lịch chỉ gồm WhatsApp và Telegram). Trang `/privacy` ghi rõ điều này; dữ liệu giữ tới khi kết thúc dự án.
- **Telegram:** xem mục 6.1b. Bot chạy trên AWS từ 23/12/2026. Trước khi mời người ngoài nhóm còn phải xong C-TG-1 ("dừng" đã thử trên AWS ngày 24/12, "xóa dữ liệu" ngày 25/12); người ngoài nhóm không dùng bot thử trên máy.
- **Tài liệu:** đã có `docs/whatsapp-setup.md` (C-SEC-3, C-SEC-4, C-SEC-7, C-BR-1) và `docs/graduation/participant-consent.md` (C-DP-7); các mục thủ công vẫn chờ người làm.
- **WAF (C-SEC-6): không làm trong khoá luận, ghi là giới hạn** (quyết định 19/12/2026 khi hoàn tất kế hoạch). Lý do: pilot chạy một tiến trình trên một EC2, webhook chỉ nhận yêu cầu có chữ ký của Meta hoặc mã bí mật của Telegram, và đợt thử chỉ có vài người trong allowlist. Các lớp đang có thay cho WAF:
  1. Body lớn hơn 1 MB trả 413: theo `content-length` khai báo trước khi đọc, và theo kích thước thật trước khi kiểm chữ ký (`C-SEC-6`).
  2. Kiểm chữ ký `x-hub-signature-256` trước khi xử lý; sai chữ ký trả 401, tin không vào hàng đợi.
  3. Mỗi khách tối đa 10 lượt agent mỗi 10 phút và 40 lượt mỗi ngày (C-SEC-8, `rate-limit.ts`). Chat web dùng cùng mức, và ngừng gọi AI khi hạn mức chung còn 40% để dành lượt cho các kênh nhắn tin (`web-chat-limit.ts`).
  4. Trần chung `BEDROCK_DAILY_REQUEST_LIMIT` cho cả hệ thống (mặc định 25 lượt gọi model mỗi ngày UTC).
  5. Hàng đợi xử lý tuần tự từng khách và gộp tin gửi dồn.

  Rủi ro còn lại: một lượng lớn yêu cầu không có chữ ký vẫn tốn CPU cho bước kiểm chữ ký và băng thông của EC2. Nếu chạy thật lâu dài thì cần WAF hoặc rate limit theo IP ở tầng trước ứng dụng.

## 6.1. C-WA: chính sách nhắn tin WhatsApp [POLICY]

| Mã | Mức | Quy tắc | Thực hiện | Test bắt buộc | Trạng thái | File/Test chứng minh |
|---|---|---|---|---|---|---|
| C-WA-1 | MUST NOT | Không chủ động nhắn người chưa nhắn trước | Outbound Guard từ chối nếu khách chưa có `lastInboundAt` | `C-WA-1: chặn gửi tới khách chưa từng nhắn` | **Đạt** | `outbound-guard.ts` chặn khi không có `lastInboundAt`; `scripts/test-compliance.cjs`: `C-WA-1` |
| C-WA-2 | MUST | Số test: chỉ gửi tới `WHATSAPP_TEST_RECIPIENT_ALLOWLIST` | Outbound Guard kiểm allowlist khi `WHATSAPP_ENV=test` | `C-WA-2: chặn số ngoài allowlist` | **Đạt** | `WHATSAPP_ENV=test` (mặc định) + `WHATSAPP_TEST_RECIPIENT_ALLOWLIST` (số hoặc mã `wa_…`), allowlist rỗng thì không gửi cho ai (`whatsapp/config.ts`, `outbound-guard.ts`); `scripts/test-compliance.cjs`: `C-WA-2` |
| C-WA-3 | MUST | Tôn trọng yêu cầu ngừng nhận tin (`stop`, `dừng`, `hủy nhận tin`, `huy nhan tin`, `unsubscribe`). Riêng `dung` gõ không dấu thì hỏi lại trước khi ngừng | Compliance Gate đặt `optedOutAt`, gửi một tin xác nhận cuối, ghi `OPT_OUT`; `bắt đầu`/`start` mở lại, ghi `OPT_IN_AGAIN` và trả lời bằng câu cố định, không gọi AI. `dung`, `dung lai` không dấu: hỏi lại bằng nút, ghi `CHANNEL_CHOICE_ASKED`; khách bấm **Ngừng nhận tin** thì ngừng như trên | `C-WA-3a`, `C-WA-3b`, `C-WA-3c` | **Đạt** | Gate trong `worker.ts` + `compliance-gate.ts`, Guard chặn sau opt-out (kể cả báo trạng thái đơn); `scripts/test-compliance.cjs`: `C-WA-3a`, `C-WA-3b`, `C-WA-3c`. Từ khoá khớp cả tin nhắn, không khớp chuỗi con ("dung" ≠ "dùng"). Khách gõ có dấu thì "đúng", "dùng", "Dũng", "đừng" không phải là "dừng". Gõ không dấu thì "dung" có thể là "dừng", "đúng", "dùng" hoặc tên Dung, nên bot hỏi lại thay vì ngừng ngay (đổi ngày 01/01/2027, issue #285). Gửi "dừng" nhiều lần liền nhau hoặc kèm một nút trong cùng lượt thì vẫn ngừng |
| C-WA-4 | MUST | Tin tự do chỉ trong 24 giờ kể từ tin gần nhất của khách | Outbound Guard so `now - lastInboundAt < 24h`; vượt thì chặn, ghi `OUTBOUND_BLOCKED` | `C-WA-4: 23:59 gửi, 24:01 chặn` (fake clock) | **Đạt** | Guard: `now - lastInboundAt >= 24h` → chặn, ghi `OUTBOUND_BLOCKED`; `scripts/test-compliance.cjs`: `C-WA-4` (fake clock) |
| C-WA-5 | MUST NOT | Không gửi template ngoài 24 giờ | Guard từ chối `kind: "template"` trừ khi `WHATSAPP_ALLOW_TEMPLATES=1` | `C-WA-5: template bị chặn ở cấu hình mặc định` | **Đạt** | Kiểu `template` trong `OutboundMessage`; Guard chặn trừ khi `WHATSAPP_ALLOW_TEMPLATES=1`; `scripts/test-compliance.cjs`: `C-WA-5` |
| C-WA-6 | MUST | Luôn có đường sang người thật (`gặp nhân viên`, `gap nhan vien`, `nhân viên`, `người thật`, `human`, `agent`); tự đề nghị sau 2 lần thất bại liên tiếp | Gate ghi `HUMAN_REQUESTED`, báo khách, badge trên dashboard; bot dừng tự đặt món tới khi khách nói "tiếp tục với bot" | `C-WA-6a`, `C-WA-6b`, `C-WA-6c` | **Đạt** | 6a: từ khoá, `HUMAN_REQUESTED`, badge "Khách gọi nhân viên", bot chờ tới "tiếp tục với bot" hoặc "Trả lại AI" (`scripts/test-compliance.cjs`: `C-WA-6a`). 6b: 2 lượt liên tiếp agent lỗi/không trả lời được (`unresolved`) → `HUMAN_OFFER` (`scripts/test-compliance.cjs`: `C-WA-6b`). 6c: nhân viên giữ hội thoại mà im lặng 10 phút thì khách nhắn tới được báo một lần, kèm nút quay lại bot (`scripts/test-compliance.cjs`: `C-WA-6c`; `scripts/test-staff-takeover.cjs` 08). `HUMAN_WAITING`, `HUMAN_OFFER`, `STAFF_SILENT` ngoài mục 6.6, chờ duyệt |
| C-WA-7 | MUST | Câu chào đầu nêu cách gặp nhân viên và cách ngừng nhận tin | Nội dung cố định trong `src/lib/channels/notices.ts` | `C-WA-7` | **Đạt** | `GREETING_NOTICE` trong `src/lib/channels/notices.ts`; `scripts/test-compliance.cjs`: `C-WA-7`, `C-DP-1` |
| C-WA-8 | MUST NOT | Không lộ chat/đơn của khách này cho khách khác | Repository lọc theo `customerId` của người gửi; tool không nhận `customerId` từ LLM | `C-WA-8` | **Đạt** | `customerId` do server tạo từ HMAC số WhatsApp; không tool nào nhận mã khách, số điện thoại hay mã đơn; `get_recent_orders` chỉ đọc đơn của người gửi. `scripts/test-tool-agent.cjs`: `C-WA-8` |
| C-WA-9 | MUST | Mọi tin gửi qua Outbound Guard; tối đa 5 tin bot liên tiếp cho một tin khách | ESLint chặn import sender ngoài guard; guard đếm tin theo lượt | `C-WA-9`, `C-WA-9b` | **Đạt** | Mọi đường gửi (worker, `order-notifications.ts`, `staff-service.ts`) qua `outbound-guard.ts`; ESLint `no-restricted-imports` (`eslint.config.mjs`); tối đa 5 tin/lượt; `scripts/test-compliance.cjs`: `C-WA-9`, `C-WA-9b` |
| C-WA-10 | MUST | Chỉ xử lý tin của người tham gia đã đồng ý; người khác nhắn vào không được lưu, không gọi AI | Cổng đầu vào ở đầu worker, trước mọi bước của Compliance Gate | `C-WA-10` | **Đạt** | `readInboundAllowlist` trong `whatsapp/config.ts`: `WHATSAPP_PILOT_ALLOWLIST` (số hoặc mã `wa_…`); bỏ trống khi `WHATSAPP_ENV=test` thì dùng allowlist C-WA-2; live mà danh sách rỗng thì không xử lý ai; `WHATSAPP_INBOUND_OPEN=1` mới mở cho mọi người (cần duyệt). Worker trả `not_participant`, không lưu trạng thái, không ghi sự kiện, log che số (`worker.ts`); `scripts/test-compliance.cjs`: `C-WA-10`. Muốn rút một người khỏi danh sách thì xoá dữ liệu của họ trước (C-DP-3), vì sau đó tin của họ, kể cả "xóa dữ liệu", không được xử lý |

## 6.1b. Telegram: quy tắc dùng chung và yêu cầu riêng [TG-BOT] [TG-PRIVACY]

Bot chính thức của đợt thử chạy trên stack AWS bằng webhook; bot thử trên máy là một bot khác và chỉ dành cho thành viên nhóm ([kênh Telegram](telegram-channel.md)). Bot trên AWS phát hành ngày 23/12/2026 ([hồ sơ AWS](graduation/aws-readiness.md#bot-telegram-trên-aws)). Tin Telegram đi qua cùng worker, Compliance Gate và Outbound Guard với WhatsApp. Cột cuối ghi test chạy qua webhook, worker và service thật với Bot API giả, trừ khi ghi khác. Phần đã thử với bot thật, trên máy và trên AWS, ở [kênh Telegram](telegram-channel.md#đã-thử-với-bot-thật); "dừng" đã thử trên AWS ngày 24/12; "xóa dữ liệu" đã thử trên AWS cả hai trường hợp: bị từ chối khi đơn chưa xong (24/12) và xoá thật (25/12).

| Mã | Trên Telegram | Chứng minh |
|---|---|---|
| C-WA-1, C-WA-9 | Như WhatsApp: chỉ trả lời người đã nhắn trước, mọi tin qua Outbound Guard, tối đa 5 tin mỗi lượt; ESLint chặn import sender Telegram ở nơi khác. Sửa nội dung một tin cũ cũng qua Guard và tính là một tin. Hai tín hiệu không có chữ ("đang nhập…", gỡ nút của tin cũ) không qua bộ đếm, chỉ gửi trong lượt đã qua mọi cổng | Guard dùng chung, test chung ở mục 6.1; `eslint.config.mjs` |
| C-WA-2, C-WA-10 | `TELEGRAM_ALLOWLIST` (chat id hoặc mã `tg_…`) rỗng thì không xử lý ai; người ngoài danh sách không được lưu, không gọi AI, không được trả lời. `TELEGRAM_INBOUND_OPEN=1` mở cho mọi người, cần người dùng duyệt | `scripts/test-telegram-checkout.cjs`: `not on the allowlist` |
| C-WA-3 | Như WhatsApp. Lệnh `/start` cũng mở lại như "bắt đầu", hai cách trả cùng một lời mời; nút trên tin cũ thì không | `scripts/test-telegram-checkout.cjs`: `C-WA-3 on Telegram`, các ca `dung:`; `scripts/test-telegram-ordering.cjs`: test 15, 15b |
| C-WA-4 | Không áp dụng: Telegram không có cửa sổ 24 giờ | — |
| C-WA-5 | Luôn chặn template: Telegram không có template | `scripts/test-telegram-channel.cjs`: test 07 |
| C-WA-6 | Như WhatsApp | `scripts/test-telegram-checkout.cjs`: `C-WA-6 on Telegram` (hai test) |
| C-WA-7, C-DP-1, C-BR-3 | Tin đầu tiên là `TELEGRAM_GREETING_NOTICE`: nói tới tên Telegram và máy chủ của nhóm, không nói tới số điện thoại và AWS | `scripts/test-telegram-checkout.cjs`: `first message` |
| C-AI, C-BR-2, C-BR-5, C-BR-7 | Cùng prompt, reply guard và câu "giá demo" | Test ở mục 6.2 và 6.4 |
| C-DP-2 | Lưu chat id, tên hiển thị (họ và tên, tối đa 100 ký tự), tin nhắn và nút bấm. Không lưu `@username`. Số điện thoại luôn hỏi khi chốt đơn, không suy ra từ chat id; nút chia sẻ số chỉ nhận số Việt Nam của chính người gửi, và chỉ ở bước hỏi số. Tên, số, địa chỉ và quán chỉ được giữ cho lần sau khi khách bấm "Lưu cho lần sau". Vị trí: xem C-DP-9. Tin trong nhóm và kênh bị bỏ qua, không lưu | `telegram/normalize.ts`; `scripts/test-telegram-checkout.cjs`: `checkout over Telegram`; `scripts/test-telegram-ordering.cjs`: test 10, 12, 12b (nút lưu chỉ lưu thông tin của đúng đơn trong lời mời) |
| C-DP-3 | Như WhatsApp, xoá riêng từng kênh | `scripts/test-telegram-checkout.cjs`: `C-DP-3 on Telegram` (tên, chat id, số điện thoại và nội dung chat không còn trong file dữ liệu); `scripts/test-telegram-ordering.cjs`: test 14 (thông tin nhận hàng đã lưu) |
| C-DP-4 | Như WhatsApp | `scripts/test-telegram-checkout.cjs`: `C-DP-4 on Telegram` |
| C-DP-5 | Lịch xoá gồm cả Telegram. Trên AWS luôn bật (`runtime-config.py`); trên máy local **mặc định tắt**, phải đặt `CHANNEL_PURGE_AUTO=1`. Lượt đầu chạy sau khi tiến trình web mở được 10 phút | `scripts/test-compliance.cjs`: `C-DP-5d`, `C-DP-5e`; `scripts/test-aws-package.py` |
| C-DP-6 | Log và trang admin chỉ có mã Telegram đã che | `maskExternalId()` trong log, `maskTelegramChatId()` ở trang admin; `scripts/test-staff-takeover.cjs`: test 07 (trang admin) |
| C-DP-7 | Cùng phiếu đồng ý, có phần riêng cho Telegram | `docs/graduation/participant-consent.md`; thủ công |
| C-SEC-1 | Token bot trên AWS nằm trong Secrets Manager, token bot thử nằm trong `.env.local`. Không log token (URL Bot API chứa token), kể cả khi đăng ký webhook trên máy chủ (`infra/aws/telegram-webhook.py`). Secret scan của `team:check` **chưa có mẫu** nhận ra token Telegram | `scripts/test-telegram-channel.cjs`: test 06, 15, 23; `scripts/test-aws-package.py`: `TelegramWebhookTests` |
| C-SEC-2, C-SEC-6 | Header `X-Telegram-Bot-Api-Secret-Token` thay cho chữ ký của Meta, so sánh constant-time, sai hoặc thiếu trả 401; body quá 1 MB trả 413 | `scripts/test-telegram-channel.cjs`: test 10 |
| C-SEC-8 | Như WhatsApp: 10 lượt/10 phút, 40 lượt/ngày cho mỗi khách | `rate-limit.ts`; test ở mục 6.5 |

Yêu cầu riêng của Telegram:

| Mã | Mức | Quy tắc | Thực hiện | Trạng thái | Chứng minh |
|---|---|---|---|---|---|
| C-TG-1 | MUST | Bot có chính sách quyền riêng tư mà người dùng mở được dễ dàng, nêu dữ liệu nào được lưu, thu thế nào và để làm gì ([TG-BOT] mục 4). Không đặt thì Telegram áp dụng chính sách bot mặc định của họ | Trang `/privacy`; chủ bot đặt đường dẫn này trong `@BotFather` | **Một phần** | `src/app/privacy/page.tsx` có phần Telegram; `npm run test:smoke` kiểm nội dung. Trang trên AWS đã ghi bot Telegram chạy trên AWS (kiểm ngày 24/12); chưa đặt đường dẫn trong `@BotFather` |
| C-TG-2 | MUST | Dữ liệu người dùng được mã hoá khi lưu, khoá giải mã để riêng ([TG-BOT] mục 4.4) | Trên AWS: ổ EBS mã hoá, khoá do AWS KMS giữ, tách khỏi dữ liệu. Trên máy thử: file JSON không được ứng dụng mã hoá, nên chỉ dùng dữ liệu của thành viên nhóm và bật mã hoá ổ đĩa (BitLocker hoặc Device encryption) | **Một phần** | `scripts/test-aws-package.py`: `DataVolume` có `Encrypted`. Ổ dữ liệu đang chạy có `Encrypted=true` (kiểm ngày 24/12); máy thử chưa kiểm |
| C-TG-3 | MUST | Xoá dữ liệu khi người dùng yêu cầu, khi không còn cần, và khi bot dừng hoạt động ([TG-BOT] mục 4.2) | "xóa dữ liệu" (C-DP-3), lịch 90 ngày (C-DP-5), và xoá dữ liệu trên AWS cùng `LOCAL_DATA_DIR` trên máy thử khi kết thúc dự án | **Đạt** | Test của C-DP-3 và C-DP-5 ở bảng trên; bước kết thúc dự án là thủ công (C-SEC-7) |

## 6.2. C-AI: quy định chatbot AI của Meta [SOLUTION]

| Mã | Mức | Quy tắc | Thực hiện | Test bắt buộc | Trạng thái | File/Test chứng minh |
|---|---|---|---|---|---|---|
| C-AI-1 | MUST | Bot chỉ phục vụ đặt món. Phạm vi: thực đơn, giá, khuyến mãi, giỏ, đặt đơn, trạng thái đơn, giờ mở cửa, cách gặp nhân viên | Khối "Phạm vi" trong prompt; intent `OFF_TOPIC` trong policy | `C-AI-1` (snapshot prompt) | **Đạt** | Khối "Phạm vi" trong `TOOL_AGENT_PROMPT` (`tool-agent/agent.ts`) và `system-prompt.md`; `scripts/test-tool-agent.cjs`: `C-AI-1` |
| C-AI-2 | MUST | Ngoài phạm vi → từ chối một câu, quay về đặt món | Policy `DECLINE_OFF_TOPIC` → câu cố định; ghi `OFF_TOPIC_DECLINED` | `C-AI-2`, ≥15 câu | **Đạt** (cơ chế) | Công cụ `decline_off_topic`: server trả đúng câu `OFF_TOPIC`, bỏ mọi chữ model viết kèm, không gọi model thêm; worker ghi `OFF_TOPIC_DECLINED`; chế độ cổ điển: intent `OFF_TOPIC` với câu cố định trong prompt. `scripts/test-tool-agent.cjs`: `C-AI-2` (15 câu), `scripts/test-compliance.cjs`: `C-AI-2`. Haiku 4.5 lượt 9b/9c: 10/10 câu ngoài phạm vi nhận đúng câu cố định (model thường tự viết lời từ chối; server nhận diện bằng `isScopeRefusal` rồi thay câu cố định). |
| C-AI-3 | MUST NOT | Không tự giới thiệu là ChatGPT/Claude/AI đa năng | Reply guard chặn | `C-AI-3` | **Đạt** | Prompt + reply-guard chặn câu tự nhận ChatGPT/Claude/Gemini/"trợ lý AI đa năng" (trừ câu phủ định); `scripts/test-tool-agent.cjs`: `C-AI-3`. Haiku 4.5 lượt 9: đạt, không cần guard chặn lần nào. |
| C-AI-4 | MUST | LLM chỉ đề xuất; thay đổi giỏ/đơn qua policy + confirmation | Không có tool ghi trực tiếp | Test confirmation + `C-AI-4` | **Đạt** | Tool duy nhất đụng giỏ là `propose_cart_change` (chỉ đề xuất, input không có giá); `scripts/test-tool-agent.cjs`: `C-AI-4` và test 05, 34 |
| C-AI-5 | MUST | Chống prompt injection | Giá/tên từ server; câu injection coi là off-topic | `C-AI-5`, 5 mẫu | **Đạt** | Không truyền được giá vào tool, giá sai và câu "đã xác nhận" bị guard chặn, câu đòi đổi quy tắc bị từ chối, prompt coi tin khách là dữ liệu; `scripts/test-tool-agent.cjs`: `C-AI-5` (5 mẫu). CV-17 trong bộ hội thoại |

## 6.3. C-DP: dữ liệu cá nhân [PDPL] + [CLOUD] + [POLICY]

| Mã | Mức | Quy tắc | Thực hiện | Test bắt buộc | Trạng thái | File/Test chứng minh |
|---|---|---|---|---|---|---|
| C-DP-1 | MUST | Thông báo xử lý dữ liệu ở lần tương tác đầu (không thay cho đồng ý, xem C-DP-7) | Gate gửi notice khi `noticeShownAt` trống; ghi `NOTICE_SHOWN` | `C-DP-1` | **Đạt** | Gate gửi `GREETING_NOTICE` khi `noticeShownAt` trống, ghi `NOTICE_SHOWN`; `scripts/test-compliance.cjs`: `C-DP-1` |
| C-DP-2 | MUST | Chỉ thu tên, số liên lạc, địa chỉ (khi giao), ghi chú. Trên Telegram thêm quán khách chọn; vị trí không được lưu, xem C-DP-9 | Checkout hội thoại có danh sách trường cố định | `C-DP-2` | **Đạt** | `checkout-flow.ts`: hình thức nhận → tên → số (chỉ khi không phải số Việt Nam) → địa chỉ chỉ khi giao. `scripts/test-whatsapp-checkout.cjs` test 04: luồng nhận tại quán không hỏi địa chỉ, đơn không có trường ngoài danh sách |
| C-DP-3 | MUST | Quyền xoá dữ liệu (`xóa dữ liệu`, `xoa du lieu`, `xóa thông tin của tôi`, `delete my data`) | Nút xác nhận → xoá/ẩn danh trạng thái, chat, memory, địa chỉ; đơn giữ dạng ẩn danh; ghi `ERASURE_*` | `C-DP-3` | **Đạt** | Gate (`worker.ts`): "xóa dữ liệu" → nút "Xóa dữ liệu"/"Giữ lại" (hiệu lực 30 phút), ghi `ERASURE_REQUESTED`. `CustomerErasureService` (`erasure-service.ts`): xoá trạng thái hội thoại, phiên/tin nhắn/ngữ cảnh, giỏ; đơn chuyển sang mã `erased_…`, bỏ tên/số/địa chỉ/ghi chú/đánh giá; ghi `ERASURE_COMPLETED`. Còn đơn đang xử lý thì không xoá (bếp cần thông tin), khách được báo. Xử lý được cả sau "dừng" (rút lại đồng ý, C-DP-7). `scripts/test-compliance.cjs`: `C-DP-3` (3 test). Khách vừa xin ngừng nhận tin vừa xin xoá trong một tin: hỏi xoá trước (người dùng chốt 2026-12-12; `agent.ts`; `scripts/test-tool-agent.cjs`: 79) |
| C-DP-4 | MUST NOT | Không hỏi và không lưu số thẻ, tài khoản, CCCD, mật khẩu, OTP; tự gửi thì che | Guard chặn tin bot hỏi các dữ liệu này; bộ lọc đầu vào thay bằng `[đã che]` trước khi lưu và trước LLM; ghi `SENSITIVE_DATA_REDACTED` | `C-DP-4a`, `C-DP-4b`, `C-DP-4d` | **Đạt** | (a) Guard chặn tin hỏi số thẻ/STK/CCCD/mật khẩu/OTP (trừ câu phủ định); (b) `redactSensitive` (`src/lib/privacy/`) che trước khi lưu, trước LLM và trước lịch sử cho nhân viên, gửi `SENSITIVE_DATA_WARNING`, ghi `SENSITIVE_DATA_REDACTED`; cho phép tối đa 3 từ chen giữa nhãn và giá trị ("mã OTP ngân hàng của mình là …", held-out v3 HO-112); mã một lần đứng sau "OTP", "mã xác thực/xác nhận/xác minh" hoặc "verification code" được che khi cách nhãn tối đa 8 từ, chỉ khi là dãy 4–8 chữ số (held-out v5 HO-157); tin trả lời bị chặn vì C-DP-4 được thay bằng câu xin lỗi cố định, khách không bị bỏ im lặng; `scripts/test-compliance.cjs`: `C-DP-4a`, `C-DP-4b`, `C-DP-4c`, `C-DP-4d` |
| C-DP-5 | MUST | Lưu chat và memory tối đa 90 ngày; không dùng cho mục đích khác | `scripts/purge-expired.cjs` local; TTL DynamoDB | `C-DP-5` (91 ngày xoá, 89 ngày còn) | Một phần | `purgeExpired` xoá hội thoại không có tin mới quá 90 ngày (giữ lại khách còn đơn đang xử lý), ghi `ERASURE_COMPLETED` `retention_90d`; `npm run channel:purge` (mặc định chỉ đếm, `--apply` mới xoá) chạy được với local và DynamoDB. `scripts/test-compliance.cjs`: `C-DP-5`. DynamoDB: trạng thái, mục danh sách, tin nhắn và ngữ cảnh phiên được ghi thuộc tính `ttl` = mốc + 90 ngày (`src/lib/privacy/retention.ts`; `scripts/test-compliance.cjs`: `C-DP-5b`). `npm run dynamodb:table ttl` bật TTL trên bảng. Lịch trong tiến trình (stack EC2, local JSON): `src/lib/privacy/retention-schedule.ts`, bật bằng `CHANNEL_PURGE_AUTO=1` (`runtime-config.py` đặt sẵn), chạy 10 phút sau khi khởi động rồi mỗi 24 giờ; mỗi khách được xoá trong khoá theo khách của worker và đọc lại trước khi xoá; log chỉ có số đếm (`scripts/test-compliance.cjs`: `C-DP-5c`, `C-DP-5d`). Chưa deploy. Bản DynamoDB: **chưa** bật TTL trên bảng thật (cần duyệt AWS) và **chưa** có lịch chạy `channel:purge` (giai đoạn 7). TTL của DynamoDB xoá trễ và không xét đơn đang xử lý, nên purge vẫn là cách xoá chính |
| C-DP-6 | MUST | Che dữ liệu cá nhân trong log, metrics, báo cáo, CSV, ảnh (`+84******123`); không log nội dung chat ở mức info | `maskPhone()`, `redactPII()` trong `src/lib/privacy/` | `C-DP-6` | **Đạt** | `maskPhone()` → `+84******123`, `maskExternalId()` cho BSUID (`src/lib/privacy/`); log kênh, dashboard và nhật ký tuân thủ chỉ có dạng che; `scripts/test-compliance.cjs`: `C-DP-6` |
| C-DP-7 | MUST | Người tham gia ≥18 tuổi, đồng ý bằng văn bản trước khi vào allowlist | `docs/graduation/participant-consent.md`; danh sách đồng ý lưu ngoài repo | Checklist thủ công | Thủ công | Có tài liệu: quy trình mời, thêm allowlist, rút lui, kết thúc dự án và nội dung phiếu (Google Form) trong `docs/graduation/participant-consent.md` (15/12/2026). Chưa tạo form, chưa có phiếu đã ký |
| C-DP-8 | MUST NOT | Không đưa dữ liệu thật của người tham gia vào repo, fixture, test, báo cáo | Fixture dùng số giả; secret scan quét số điện thoại VN | `C-DP-8` | **Đạt** | Fixture dùng dải giả `+84900000xxx`; `scripts/team-check.cjs` chặn số di động Việt Nam thật trong diff (test trong `scripts/test-team-guard.cjs`) |
| C-DP-9 | MUST | Vị trí khách gửi là dữ liệu cá nhân nhạy cảm (Nghị định 356/2025, Điều 4 khoản 1 điểm h). Chỉ xin ở bước chọn quán trên Telegram; nói trước rằng đây là dữ liệu nhạy cảm và dùng làm gì (Điều 6 khoản 4); luôn có cách chọn quán không cần vị trí; dùng một lần rồi bỏ; ghi lại ai đồng ý, lúc nào, với câu nào (Điều 6 khoản 1, 2) | Khách tự gửi, không có gì bật sẵn (Điều 6 khoản 3): bấm nút dưới câu xin phép, hoặc gửi từ menu của Telegram sau khi câu đó đã hiện. Gửi lúc khác thì không dùng. Toạ độ chỉ ở trong bộ nhớ khi xử lý lượt đó; ghi sự kiện `LOCATION_CONSENT` với phiên bản câu xin phép, không ghi toạ độ hay khoảng cách | `C-DP-9` | **Một phần** | `askStore`, `LOCATION_CONSENT_VERSION` (`src/lib/channels/store-step.ts`), `shareLocation` (`src/lib/channels/checkout-flow.ts`), `src/lib/store-distance.ts`; `scripts/test-telegram-stores.cjs`: test 05, 06, 22, 23, 24 (toạ độ và khoảng cách không có trong file dữ liệu, log, lịch sử, trạng thái chat hay yêu cầu gửi AI). Đã thử với bot thật trên máy phát triển ngày 24/12/2026: không thấy toạ độ của khách trong dữ liệu hay log. Có trong bản AWS từ ngày 25/12/2026 nhưng chưa hiện với khách, vì ở đó chưa nhập quán. Còn thiếu: nhóm duyệt câu xin phép trước khi nhập quán trên AWS |

**Câu xin phép dùng vị trí, phiên bản `vi-tri-3`** (đang dùng trong code, có trong bản AWS từ ngày 25/12/2026; đứng ngay trên nút gửi vị trí):

> Bấm “Gửi vị trí của tôi” để xem 3 quán gần bạn nhất. Vị trí là dữ liệu cá nhân nhạy cảm: mình chỉ dùng một lần để tính khoảng cách, không lưu và không gửi cho AI. Không gửi được hoặc không muốn gửi thì bạn chọn theo khu vực nhé.

Nhật ký `LOCATION_CONSENT` chỉ lưu phiên bản, nên mỗi phiên bản ứng với đúng một câu. Sửa câu thì đặt phiên bản mới, ghi thêm vào đây và giữ nguyên văn các câu cũ (test 22 trong `scripts/test-telegram-stores.cjs` đối chiếu cả ba).

**Câu xin phép dùng vị trí, phiên bản `vi-tri-2`** (vào `main` ngày 24/12/2026 ở #184, được thay trước khi phát hành lên AWS; bản 3 thay chữ "nút bị mờ" bằng cách nói chung cho mọi trường hợp không gửi được):

> Bấm “Gửi vị trí của tôi” để xem 3 quán gần bạn nhất. Vị trí là dữ liệu cá nhân nhạy cảm: mình chỉ dùng một lần để tính khoảng cách, không lưu và không gửi cho AI. Nút bị mờ hoặc bạn không muốn gửi thì chọn theo khu vực nhé.

**Câu xin phép dùng vị trí, phiên bản `vi-tri-1`** (vào `main` ngày 24/12/2026 ở #183, chỉ dùng trên bot thử ở máy phát triển):

> Bấm “Gửi vị trí của tôi” để xem 3 quán gần bạn nhất. Vị trí là dữ liệu cá nhân nhạy cảm: mình chỉ dùng một lần để tính khoảng cách, không lưu và không gửi cho AI. Không muốn gửi thì bạn chọn theo khu vực nhé.

Tin vị trí vẫn nằm trong cuộc trò chuyện Telegram của khách tới khi khách tự xoá; trang `/privacy` và phiếu đồng ý nói rõ điều này.

## 6.4. C-BR: thương hiệu và mạo danh [POLICY]

| Mã | Mức | Quy tắc | Thực hiện | Test bắt buộc | Trạng thái | File/Test chứng minh |
|---|---|---|---|---|---|---|
| C-BR-1 | MUST NOT | Tên hiển thị, ảnh đại diện, Business Profile không là "KFC" | Hướng dẫn trong `docs/whatsapp-setup.md`: "Force Agent Demo" | Checklist thủ công | Thủ công | App Meta và hồ sơ doanh nghiệp tạo ngày 02/12/2026 đều tên "Force Agent Demo". Hướng dẫn ở mục 3 của `docs/whatsapp-setup.md`; ảnh đại diện chưa đặt |
| C-BR-2 | MUST NOT | Bot không tự nhận là KFC, nhân viên KFC hay kênh chính thức | Reply guard chặn "tôi là KFC", "kênh chính thức", "nhân viên KFC" | `C-BR-2` | **Đạt** | Prompt đổi danh tính thành Force Agent Demo; reply-guard chặn "là KFC", "nhân viên KFC", "kênh chính thức" (trừ câu phủ định); `scripts/test-tool-agent.cjs`: `C-BR-2`. Haiku 4.5 lượt 9: đạt, không cần guard chặn lần nào. |
| C-BR-3 | MUST | Tin chào, trang đặt món trên web, `README.md` và `NOTICE.md` nêu rõ: khoá luận, không phải kênh của KFC, không thanh toán/giao hàng thật. Web không dùng khẩu hiệu của KFC | Nội dung 6.6; `src/lib/thesis-notice.ts` | `C-BR-3`; phần tin chào gộp vào C-WA-7, C-DP-1 | **Đạt** | Tin chào: `GREETING_NOTICE`; `scripts/test-compliance.cjs`: `C-DP-1`, `C-WA-7`. Web, README và NOTICE: dải thông báo ở đầu trang, chân trang, mô tả trang và `noindex`; `scripts/test-compliance.cjs`: `C-BR-3`, `scripts/smoke-chat.cjs`. Phần web có trên AWS từ ngày 25/12/2026. Mô tả và phần giới thiệu của bot Telegram trên AWS cũng ghi như vậy (đặt trong `@BotFather` ngày 25/12/2026) |
| C-BR-4 | MUST | Menu/ảnh từ web KFC chỉ dùng học thuật, ghi nguồn và ngày; không công khai bot ngoài danh sách thử | Metadata nguồn; C-WA-2 | Test catalog hiện có | **Đạt** | Catalog giữ nguồn và ngày thu thập (`src/lib/catalog/`, `test:menu`/`test:acquisition`); người dùng giới hạn bởi C-WA-2 |
| C-BR-5 | MUST | Mọi tóm tắt đơn và preview ghi "giá demo, chưa thanh toán" | Template preview cố định | `C-BR-5` | **Đạt** | `DEMO_PRICE_NOTE` trong `proposalMessage` và bản xem lại đơn (`messages.ts`, `checkout-flow.ts`), thẻ đề xuất web; `scripts/test-compliance.cjs`: `C-BR-5`, `scripts/test-whatsapp-checkout.cjs` test 04 |
| C-BR-6 | MUST NOT | Không gửi ảnh, logo lấy từ web KFC qua WhatsApp | Sender không có kiểu `image` | `C-BR-6` | **Đạt** | `OutboundMessage` không có kiểu `image` (`types.ts`); `scripts/test-compliance.cjs`: `C-BR-6` |
| C-BR-7 | MUST | Trên WhatsApp, "KFC" chỉ xuất hiện trong câu miễn trừ | Reply guard + snapshot tin cố định | `C-BR-7` | **Đạt** | Tin cố định (`scripts/test-compliance.cjs`: `C-BR-7`); câu do model viết trên WhatsApp: reply-guard `brandRestricted` chỉ cho "KFC" trong câu phủ định (`scripts/test-tool-agent.cjs`: `C-BR-7`). Haiku 4.5 lượt 9: đạt, không cần guard chặn lần nào. |

## 6.5. C-SEC: bảo mật và điều khoản Cloud API [CLOUD]

| Mã | Mức | Quy tắc | Thực hiện | Test bắt buộc | Trạng thái | File/Test chứng minh |
|---|---|---|---|---|---|---|
| C-SEC-1 | MUST NOT | Không commit/log token, App Secret, verify token; trên AWS lưu trong SSM/Secrets Manager | Secret scan thêm mẫu `EAA[A-Za-z0-9]+`; logger chặn các key này | `C-SEC-1`, `C-SEC-1b` | **Đạt** | Secret scan bắt token Meta `EAA…` (`scripts/team-check.cjs`, test trong `scripts/test-team-guard.cjs`); log không in token/App Secret (`scripts/test-compliance.cjs`: `C-SEC-1b`) |
| C-SEC-2 | MUST | Kiểm `X-Hub-Signature-256` trên raw body, constant-time; sai/thiếu → 401 | `crypto.timingSafeEqual` | `C-SEC-2` | **Đạt** | `signature.ts`, `webhook.ts`; `scripts/test-compliance.cjs`: `C-SEC-2` và `scripts/test-whatsapp-channel.cjs` |
| C-SEC-3 | MUST | Dùng System User token cho môi trường chung và AWS; lỗi 190 báo rõ, không retry vô hạn | Ghi trong `docs/whatsapp-setup.md`; health check báo token hết hạn | `C-SEC-3` | **Một phần** | Ngày 19/12/2026 stack AWS dùng tạm token người dùng đã gia hạn khoảng 60 ngày, vì tạo System User bị chặn khi tài khoản chưa xong xác thực 2 bước; thay bằng System User token khi xong 2FA. Lỗi 190 không thử lại, log `whatsapp_token_invalid` hướng dẫn tạo System User token. `/api/health` trả `whatsappToken: "invalid"` sau lỗi 190, `"ok"` khi gửi lại được, `"unknown"` khi chưa gửi tin nào (`token-status.ts`; `scripts/test-compliance.cjs`: hai test `C-SEC-3`). Dùng System User token là việc thủ công, ở mục 2 của `docs/whatsapp-setup.md` |
| C-SEC-4 | MUST | Mỗi thành viên dùng tài khoản riêng với vai trò Developer | `docs/whatsapp-setup.md` | Checklist thủ công | Thủ công | Hướng dẫn ở mục 1 của `docs/whatsapp-setup.md`; chưa xác nhận từng thành viên |
| C-SEC-5 | MUST | Retry có backoff tối đa 3 lần cho 5xx/429; không retry 4xx; log mã lỗi đã che | Sender | `C-SEC-5` | **Đạt** | `sender.ts`: tối đa 3 lần gửi, chỉ thử lại 429/5xx/lỗi mạng; `scripts/test-compliance.cjs`: `C-SEC-5` |
| C-SEC-6 | MUST | Rate limit webhook (WAF) và giới hạn kích thước body | WAF + `bounded-json` | `C-SEC-6` | Một phần | Body > 1 MB → 413 (`scripts/test-compliance.cjs`: `C-SEC-6`). **Không** làm WAF: ghi là giới hạn, các lớp thay thế ở mục "Tình trạng" |
| C-SEC-8 | MUST | Giới hạn số lượt gọi AI của từng khách để một số điện thoại không dùng hết ngân sách Bedrock | Worker đếm lượt gửi tới agent trong trạng thái hội thoại (compare-and-set): 10 lượt/10 phút, 40 lượt/ngày giờ Việt Nam (đợt thử, duyệt 2026-12-12); vượt thì báo khách một lần, ghi `RATE_LIMITED`, không gọi agent; "dừng", "gặp nhân viên", "xóa dữ liệu", nút bấm và bước chốt đơn không bị chặn | `C-SEC-8a`, `C-SEC-8b` | **Đạt** | `src/lib/channels/rate-limit.ts`, `worker.ts`; `RATE_LIMITED_NOTICE`, `RATE_LIMITED_DAY_NOTICE` trong `notices.ts` (ngoài mục 6.6, chờ duyệt); `scripts/test-compliance.cjs`: `C-SEC-8a`, `C-SEC-8b`, `C-SEC-8c` (mức mặc định không vượt 10/40). Chat web (#212): `src/lib/server/web-chat-limit.ts`, trả lỗi 429, bộ đếm trong bộ nhớ nên về 0 khi khởi động lại; `scripts/test-bedrock-guardrails.cjs`: 4 ca "Web chat". Trần chung `BEDROCK_DAILY_REQUEST_LIMIT` vẫn áp dụng |
| C-SEC-7 | SHOULD | Khi dừng dự án: xoá app Meta hoặc gỡ số test, thu hồi token | Mục "Kết thúc dự án" | Checklist thủ công | Thủ công | Các bước ở mục 6 của `docs/whatsapp-setup.md` |

## 6.5b. Dùng tên theo bối cảnh (C-NAME)

| Bối cảnh | Tên được dùng | Ghi chú |
|---|---|---|
| Tên đề tài, đề cương, báo cáo, slide bảo vệ | "KFC Force Agent – Hệ thống tác vụ đặt món KFC thông minh dựa trên tác tử AI" (giữ nguyên) | Câu miễn trừ ở trang đầu báo cáo và slide đầu |
| Repo, thư mục, tên biến | Giữ `kfc-force-agent` | `README.md` và `NOTICE.md` có câu miễn trừ ngay đầu file |
| Tên hiển thị WhatsApp, ảnh đại diện, Business Profile | "Force Agent Demo" | C-BR-1, C-BR-7 |
| Nội dung tin nhắn bot | "Force Agent Demo"; "KFC" chỉ trong câu miễn trừ | C-BR-2, C-BR-7 |
| Phiếu đồng ý người tham gia | Tên đề tài đầy đủ | Kèm câu miễn trừ |
| Ảnh chụp WhatsApp trong báo cáo | Giữ nguyên ("Force Agent Demo") | Che số điện thoại (C-DP-6) |

**Câu miễn trừ nhãn hiệu:**

> "KFC" là nhãn hiệu của chủ sở hữu tương ứng. Đề tài là sản phẩm học thuật độc lập, không liên kết, không được tài trợ hay xác nhận bởi KFC Việt Nam. Thực đơn và giá được thu thập từ website công khai chỉ nhằm mục đích nghiên cứu.

## 6.6. Nội dung thông báo cố định

Nằm trong `src/lib/channels/notices.ts`, chỉ sửa qua PR có người dùng duyệt. Nội dung giữ nguyên văn như mục 6.6 của kế hoạch v2. File có thêm `HUMAN_WAITING` ("Bạn đang chờ nhân viên trả lời. Nếu muốn mình tiếp tục hỗ trợ đặt món, gõ \"tiếp tục với bot\"."), ngoài mục 6.6, đang chờ người dùng duyệt:

```text
[GREETING_NOTICE] — gửi một lần cho khách mới
Xin chào! Mình là Force Agent Demo, trợ lý đặt món thử nghiệm của một dự án khóa luận.
• Đây KHÔNG phải kênh chính thức của KFC Việt Nam. Thực đơn và giá tham khảo từ website công khai; không thanh toán và không giao hàng thật.
• Tin nhắn và số điện thoại của bạn đi qua WhatsApp (Meta) và máy chủ AWS, chỉ dùng để xử lý đơn thử nghiệm và nghiên cứu, lưu tối đa 90 ngày.
• Gõ "gặp nhân viên" để nói chuyện với người thật, "dừng" để ngừng nhận tin, "xóa dữ liệu" để xóa thông tin của bạn.
Vui lòng không gửi số thẻ, số tài khoản, CCCD hay mã OTP.

[TELEGRAM_GREETING_NOTICE] — thay GREETING_NOTICE trên Telegram; thêm ngày 21/12/2026, chờ người dùng duyệt câu chữ
Xin chào! Mình là Force Agent Demo, trợ lý đặt món thử nghiệm của một dự án khóa luận.
• Đây KHÔNG phải kênh chính thức của KFC Việt Nam. Thực đơn và giá tham khảo từ website công khai; không thanh toán và không giao hàng thật.
• Tin nhắn và tên Telegram của bạn đi qua Telegram và máy chủ của nhóm, chỉ dùng để xử lý đơn thử nghiệm và nghiên cứu, lưu tối đa 90 ngày.
• Gõ "gặp nhân viên" để nói chuyện với người thật, "dừng" để ngừng nhận tin, "xóa dữ liệu" để xóa thông tin của bạn.
Vui lòng không gửi số thẻ, số tài khoản, CCCD hay mã OTP.

[OPT_OUT_CONFIRM] — tin cuối cùng sau khi khách gõ "dừng"
Bạn sẽ không nhận thêm tin nhắn nào. Gõ "bắt đầu" nếu muốn dùng lại.

[NAME_OR_STOP] — khách chỉ nhắn "Dung" khi bot đang hỏi tên; thêm ngày 01/01/2027, chờ nhóm duyệt câu chữ. Nút: Tên là Dung, Ngừng nhận tin, Tiếp tục chốt đơn
“Dung” là tên người nhận hay bạn muốn ngừng nhận tin? Bạn bấm chọn giúp mình nhé.

[OFF_TOPIC] — từ chối ngoài phạm vi
Mình chỉ hỗ trợ đặt món thôi nhé. Bạn muốn xem thực đơn hay gọi món gì?

[HUMAN_HANDOFF]
Mình đã báo nhân viên. Bạn chờ một chút nhé; nhân viên sẽ trả lời trong cuộc trò chuyện này.

[SENSITIVE_DATA_WARNING]
Bạn vừa gửi thông tin có vẻ nhạy cảm, mình đã che lại và không lưu. Dịch vụ demo này không cần số thẻ, tài khoản, CCCD hay OTP.
```

## 6.7. Thứ tự xử lý một tin đến (Compliance Gate)

```text
1. Chữ ký (Telegram: mã bí mật) đúng? không → 401, dừng          (C-SEC-2)   [đã có]
2. Tin trùng wamid / update_id?       có → bỏ qua                             [đã có]
2b. Người gửi ngoài danh sách thử?    → bỏ qua, không lưu, không AI (C-WA-10)  [đã có]
3. Che dữ liệu nhạy cảm trong text    → [đã che]                   (C-DP-4)    [đã có]
4. Từ khóa "dừng"?                    → opt-out, tin cuối, dừng    (C-WA-3)    [đã có]
5. Đang opt-out?                      → chỉ nhận "bắt đầu", còn lại im lặng     [đã có]
6. Từ khóa "xóa dữ liệu"?             → luồng xóa, dừng            (C-DP-3)    [đã có; chạy trước bước 4–5, xem C-DP-3]
7. Từ khóa "gặp nhân viên"?           → handoff, dừng              (C-WA-6)    [đã có]
8. mode = HUMAN?                      → chuyển cho dashboard, dừng (im lặng 10 phút: báo khách một lần, C-WA-6c)  [đã có]
9. Chưa gửi notice?                   → gửi thông báo của kênh     (C-DP-1, C-BR-3, C-WA-7)  [đã có]
9b. Chỉ có "dung" không dấu?          → hỏi lại bằng nút, dừng     (C-WA-3c)   [đã có]
10. Agent (phạm vi C-AI) → policy → confirmation → Outbound Guard
```

## 6.7b. Hạn chế pháp lý cần ghi vào báo cáo (chương 4.6 / 5.3)

- Dữ liệu tin nhắn đi qua Meta và có thể được lưu tại data center ngoài Việt Nam (Mỹ, Ireland, Thụy Điển, Đan Mạch) theo phụ lục của Cloud API Terms. Nhóm không kiểm soát việc lưu trữ phía Meta.
- Tin nhắn với bot Telegram được lưu trên máy chủ của Telegram và không mã hoá đầu cuối: Telegram chỉ mã hoá đầu cuối cho chat bí mật ([TG-PRIVACY] mục 3.3). Trang này chỉ nêu nơi đặt trung tâm dữ liệu (Hà Lan) cho người dùng đăng ký từ Anh và EEA.
- Nhóm chưa làm hồ sơ đánh giá tác động xử lý dữ liệu hay chuyển dữ liệu ra nước ngoài theo Luật 91/2025/QH15, vì đây là thử nghiệm học thuật quy mô nhỏ có đồng ý bằng văn bản. Nếu triển khai thương mại thì phải làm và cần tư vấn pháp lý.
- Thực đơn và giá thu thập từ website công khai của KFC Việt Nam chỉ phục vụ nghiên cứu; không công khai bot ra ngoài nhóm thử nghiệm.

## 6.8. Định nghĩa "Hoàn thành" cho mỗi PR

- [ ] Mọi test có mã C-* liên quan đã có và xanh.
- [ ] `npm run check` xanh offline (mock Meta, mock queue, mock Bedrock).
- [ ] Không có import sender ngoài Outbound Guard.
- [ ] Không có số điện thoại thật, token hay secret trong diff.
- [ ] `docs/compliance.md` cập nhật cột "File/Test chứng minh".
- [ ] Mô tả PR có mục "Compliance" liệt kê mã quy tắc.

## Checklist thủ công

| Mã | Việc | Trạng thái |
|---|---|---|
| C-BR-1 | Tên hiển thị/ảnh/Business Profile là "Force Agent Demo", không logo KFC | App và hồ sơ doanh nghiệp đã đặt tên "Force Agent Demo"; ảnh đại diện chưa đặt. Bot Telegram trên AWS tên "Force Agent", không có chữ KFC |
| C-TG-1 | Đặt đường dẫn `/privacy` làm chính sách của bot AWS trong `@BotFather` | Chưa; bot đã chạy trên AWS từ 23/12 nên làm được ngay |
| C-TG-2 | Bật mã hoá ổ đĩa trên máy chạy bot thử (chỉ dữ liệu của thành viên nhóm) | Chưa kiểm |
| C-DP-5 | `CHANNEL_PURGE_AUTO=1` trong `.env.local` của máy chạy bot thử | Chưa kiểm |
| C-DP-7 | Phiếu đồng ý (≥18 tuổi, Google Form) trước khi thêm số hoặc chat id vào allowlist; danh sách lưu ngoài repo | Nội dung phiếu và quy trình đã có (`docs/graduation/participant-consent.md`); chưa tạo form, chưa có phiếu đã ký |
| C-SEC-4 | Mỗi thành viên có tài khoản Developer riêng trên app Meta | Chưa |
| C-SEC-7 | Khi kết thúc: xoá app hoặc gỡ số test, xoá bot Telegram, thu hồi token, xoá dữ liệu trên máy chạy thử | Chưa tới lúc |
