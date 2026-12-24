# Thiết kế: chạy bot Telegram trên AWS

Ngày 23/12/2026. Trạng thái: người dùng đã duyệt, đã code và test offline (PR #163), phát hành lên AWS cùng ngày ([hồ sơ AWS](../../graduation/aws-readiness.md#bot-telegram-trên-aws)).

Đây là PR 2 của hướng đã chọn trong [thiết kế đặt món trong Telegram](2026-12-23-telegram-ordering-design.md). PR 1 (#162) phải vào `main` trước.

## Mục đích

Bot đang chỉ trả lời khi máy của người phụ trách bật và chạy hai tiến trình. Đưa bot lên stack AWS đang có để khách nhắn lúc nào cũng được, và đơn vào cùng bảng bếp với web chat.

**Đạt khi:** máy cá nhân tắt, một người trong danh sách thử vẫn đặt trọn một đơn bằng điện thoại; đơn hiện trên bảng bếp AWS; ba tin báo trạng thái tới điện thoại.

**Không làm:**
- Không tạo tài nguyên AWS mới, không đổi `stack.json`, không chạy Change Set.
- Không mở bot cho mọi người (`TELEGRAM_INBOUND_OPEN` giữ `0`). Cho hội đồng quét QR để thử cần mã mời và bước đồng ý: thiết kế riêng nếu cần.
- Không tăng hạn mức 40 lượt AI mỗi ngày: đổi số này phải sửa stack.
- Không đổi WhatsApp và web chat.

## Rủi ro phải quyết trước: Telegram ở Việt Nam

- Ngày 21/5/2025 Cục Viễn thông ra công văn 2312/CVT-CS yêu cầu nhà mạng ngăn chặn Telegram ([VnExpress](https://e.vnexpress.net/news/tech/tech-news/vietnam-orders-telecom-operators-to-block-telegram-4889832.html), [Dân trí](https://dantri.com.vn/cong-nghe/chan-ung-dung-telegram-tai-viet-nam-do-vi-pham-tren-khong-gian-mang-20250523132114927.htm)).
- OONI đo thấy Telegram bị chặn trên FPT, VNPT, Viettel từ 25/5/2025 và hết chặn từ 10/7/2025 ([OONI](https://explorer.ooni.org/findings/382823169800)).
- Chưa tìm thấy thông báo chính thức nào rút yêu cầu này. Ngày 23/12/2026, từ mạng của người phụ trách, `api.telegram.org`, `web.telegram.org` và `t.me` đều mở được.

**Quyết định của người dùng (23/12):** Telegram hiện dùng bình thường ở Việt Nam, nên dùng làm kênh demo chính; bỏ bước hỏi trước ở mục 1 dưới đây. Các mục còn lại giữ nguyên.

Máy chủ ở Singapore không bị ảnh hưởng; người dùng ở Việt Nam thì có thể, nếu việc chặn quay lại. Vì vậy:

1. Người dùng hỏi giảng viên hướng dẫn xem Telegram có được dùng làm kênh demo chính không, trước khi sửa slide và báo cáo.
2. Web chat trên AWS luôn sẵn làm kênh dự phòng, cùng agent và cùng kịch bản.
3. Trước ngày bảo vệ, thử bot bằng Wi-Fi của trường và 4G. Không dùng VPN trong buổi bảo vệ.
4. Mốc dừng: tới 10/01/2027 mà bot trên AWS chưa nghiệm thu xong thì demo bằng web chat, Telegram trình bày bằng video.

## Cách làm

```text
Điện thoại → Telegram → HTTPS → CloudFront → nginx → /api/channels/telegram/webhook (kiểm mã bí mật)
                                                        → hàng đợi trong tiến trình → worker → giỏ, đơn, bảng bếp (ổ EBS)
Điện thoại ← Telegram ← Bot API ← Outbound Guard ←──────────┘
```

Cổng webhook đã có sẵn trong ứng dụng đang chạy trên AWS; nó trả 503 vì máy chủ chưa có token. Phần cần thêm là cấu hình và bước đăng ký webhook.

### Đưa token vào máy chủ

| Cách | Được | Mất |
|---|---|---|
| **A. Thêm hai trường vào secret `WhatsAppSecret` đang có (đề xuất)** | Máy chủ đã có quyền đọc secret này, nên không đụng hạ tầng; người dùng đã quen cách điền | Tên secret không còn đúng nội dung |
| B. Tạo secret riêng cho Telegram | Tên đúng, tách bạch | Phải cập nhật stack (quyền IAM) ngay trước đợt demo; công cụ phát hành hiện chỉ hỗ trợ tạo stack mới |
| C. Chạy tiến trình hỏi tin (`telegram:poll`) trên máy chủ | Không cần webhook | Thêm một tiến trình phải trông; ảnh container hiện không chứa script này |

Hai trường mới, do người dùng tự điền trong Secrets Manager, không gửi qua chat:

| Trường | Nội dung |
|---|---|
| `telegramBotToken` | Token của bot dùng cho AWS |
| `telegramAllowlist` | Chat id của người được thử, phân tách bằng dấu phẩy, tối đa 10 (thành viên nhóm và 5 người ngoài nhóm của đợt thử đã duyệt, sau khi ký phiếu đồng ý) |

Bản đang chạy bỏ qua trường lạ, nên điền trước khi phát hành là an toàn. Trống token thì Telegram tắt, web và WhatsApp vẫn chạy. Sai định dạng thì dừng trước khi thay container, và lỗi chỉ nêu tên trường.

`TELEGRAM_WEBHOOK_SECRET` không cần điền: `runtime-config.py` tính HMAC-SHA256 từ `SessionSecret` với nhãn riêng. Cùng một secret luôn ra cùng một mã, và mã này không suy ngược được `SessionSecret`.

### Hai bot tách nhau

- **Bot AWS:** bot mới, token chỉ nằm trong Secrets Manager.
- **Bot thử trên máy:** bot cũ, sau khi đổi token vì token cũ từng lộ trong ảnh chụp màn hình.

Lý do: Telegram không cho một bot vừa dùng webhook vừa hỏi tin. Script `telegram:poll` hiện xoá webhook ngay khi chạy, nên chạy nhầm bằng token của bot AWS sẽ làm bot AWS im lặng. PR này sửa script: thấy bot đang đặt webhook thì dừng và báo lý do, không tự xoá; muốn xoá phải thêm `--take-over`.

### Đăng ký webhook

File mới `infra/aws/telegram-webhook.py`, chạy trên máy chủ ở cuối mỗi lần phát hành đầy đủ hoặc làm mới Telegram, sau khi ứng dụng báo khoẻ. Làm mới WhatsApp là lệnh khác, không gọi tới bot và giữ nguyên giá trị Telegram đang chạy (sửa theo review PR #163):

1. Đọc token và mã bí mật từ `/etc/kfc/runtime.env` (chỉ root đọc được). Không nhận token qua tham số dòng lệnh.
2. Gọi `setWebhook` với URL lấy từ Outputs của stack, `allowed_updates` là `message` và `callback_query`, `max_connections` = 1.
3. Gọi `setMyCommands` với đúng danh sách lệnh trong `poller.ts`; test so hai danh sách.
4. Gọi `getWebhookInfo` rồi in số tin đang chờ và lỗi gần nhất.

Script chỉ in mã HTTP và trạng thái; không in token, URL Bot API hay chat id. Đăng ký lỗi thì báo rõ `Telegram: webhook NOT set`, web vẫn chạy bản mới.

`max_connections` = 1 vì Telegram không hứa giao tin đúng thứ tự. Một kết nối giữ được thứ tự, và đủ cho nhóm thử nhỏ vì cổng trả lời ngay sau khi xếp hàng.

### Các chỗ sửa khác

| Chỗ | Sửa | Vì sao |
|---|---|---|
| nginx (`runtime-config.py`) | Riêng đường dẫn webhook Telegram nhận tới 256 KB; các đường khác giữ 32 KB | Một tin 4.096 ký tự tiếng Việt kèm tin được trích có thể tới 49 KB. Bị từ chối thì Telegram gửi lại nhiều lần và các tin sau phải chờ |
| `aws-deploy.cjs`, `release.sh` | Truyền URL công khai; thêm lệnh `telegram-refresh` riêng; kiểm file nginx trước khi dừng ứng dụng đang chạy | Máy chủ không biết tên miền CloudFront; làm mới kênh nào chỉ đổi kênh đó; file nginx sai thì bản đang chạy không bị đụng tới |
| `worker.ts` | Trên Telegram, câu báo lỗi của AI kèm nút *Xem thực đơn*, *Giỏ hàng* | Hết 40 lượt AI trong ngày thì khách vẫn đặt được bằng nút |
| `build-aws-release.py` | Thêm file mới vào gói | Gói chỉ chứa file trong danh sách |

Câu báo lỗi mới, cần duyệt: "Xin lỗi, mình chưa trả lời được câu này. Bạn vẫn chọn món và chốt đơn được bằng nút bên dưới, hoặc nhắn lại sau ít phút."

## An toàn và dữ liệu

- **Ai nhắn được:** chỉ người trong `telegramAllowlist`. Người khác không được lưu, không gọi AI, không được trả lời (C-WA-10).
- **Yêu cầu giả:** thiếu hoặc sai mã bí mật thì trả 401, không đọc nội dung.
- **Dữ liệu:** nằm trên ổ EBS đã mã hoá, nên đạt C-TG-2. Lịch xoá 90 ngày đã bật trên AWS. "xóa dữ liệu" dùng như cũ.
- **Dữ liệu thử trên máy cá nhân** không chuyển lên AWS. Mã khách ở hai nơi khác nhau vì khoá băm khác nhau.
- **Tài liệu phải sửa cùng PR:** `/privacy`, phiếu đồng ý và `docs/compliance.md` đang ghi đợt thử Telegram chạy trên máy tính của thành viên nhóm. Thông báo đầu tiên trong chat ghi "máy chủ của nhóm", vẫn đúng, giữ nguyên.

## Khi có sự cố

| Tình huống | Điều xảy ra |
|---|---|
| Máy chủ đang thay container | Telegram gửi lại sau; tin chưa giao được giữ tối đa 24 giờ |
| Tin đã nhận nhưng chưa xử lý xong lúc container dừng | Mất tin đó, khách phải nhắn lại (giới hạn sẵn có của hàng đợi trong tiến trình). Phát hành lúc không ai đang thử |
| Cùng một tin được gửi lại | Bỏ theo mã tin. Sau khi khởi động lại thì có thể trả lời hai lần, nhưng không tạo đơn trùng |
| Token lộ | Người dùng `/revoke`, điền token mới, nạp lại cấu hình |
| Phải quay lại gói 22/12 | Web chạy bình thường; bot im lặng vì gói đó không có cấu hình Telegram |

## Chi phí

Không thêm tài nguyên AWS. Lượt AI dùng chung hạn mức 40 lượt mỗi ngày với web chat (đặt lại lúc 7:00 giờ Việt Nam). Bấm nút không tốn lượt nào.

## Các bước và phần cần duyệt

| Bước | Ai | Cần duyệt riêng |
|---|---|---|
| 1. Duyệt thiết kế này | Người dùng | — |
| 2. Code và test offline, mở PR 2 | Agent | Không |
| 3. Review và merge #162, rồi PR 2 | Hào hoặc Khánh | — |
| 4. Tạo bot mới, đặt `/privacy` làm chính sách của bot (C-TG-1), điền hai trường vào secret | Người dùng | — |
| 5. Phát hành `main` lên AWS và đăng ký webhook | Agent | **Có**, ghi trên AWS |
| 6. Nghiệm thu không tốn phí bằng điện thoại: đặt đơn chỉ bằng nút, báo trạng thái, "dừng", "gặp nhân viên", "xóa dữ liệu", người ngoài danh sách | Người dùng bấm, agent đọc log | Không |
| 7. Diễn tập với Haiku, tối đa 15 lượt gọi (khoảng 0,1 USD) | Cả hai | **Có** |
| 8. So số thao tác và thời gian đặt cùng một đơn trên Telegram và web, đưa vào báo cáo | Cả hai | Không |

Bước 5 phát hành toàn bộ `main`, gồm cả PR khác đã merge trước đó. Nên quay video sau bước 7, vì kênh chính trong video sẽ là Telegram.

## Kiểm tra trong PR 2

Tất cả chạy offline, với Bot API giả:

- `runtime-config.py`: đủ, thiếu, sai định dạng; lỗi không in giá trị; mã webhook ổn định và đúng định dạng Telegram; thiếu Telegram không làm hỏng WhatsApp và ngược lại.
- `telegram-webhook.py`: đúng tham số; token sai, mất mạng; không in token trong mọi trường hợp.
- `release.sh`: đăng ký webhook sau khi ứng dụng khoẻ; đăng ký lỗi không làm hỏng bản phát hành; phát hành lỗi thì không đăng ký.
- `stack.json` không đổi.
- `telegram:poll` không xoá webhook khi thiếu `--take-over`.
- AI lỗi trên Telegram có nút; trên WhatsApp câu cũ giữ nguyên.
- `npm run check` đủ các bước.
