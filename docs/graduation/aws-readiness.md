# Pilot AWS và Bedrock thật

Dùng [phiếu chuẩn bị quay demo 23/01](aws-defense-checklist.md) để kiểm tra đường web và đối chiếu bản chạy trước khi quay.

## Đổi sang tài khoản của VINO ngày 19/12/2026

Các mục từ "Bản AWS đã nghiệm thu ngày 15/11/2026" trở xuống ghi stack cũ ở tài khoản kết thúc 0098, nay không dùng nữa. Nhóm tạo stack mới cùng tên `kfc-graduation-pilot` ở tài khoản kết thúc 0407 của VINO, vùng `ap-southeast-1`, từ `infra/aws/stack.json` trên `main` (24 tài nguyên). Lý do và lịch dự kiến ở mục D của [kế hoạch](final-plan.md).

| Mục | Trạng thái ngày 19/12 |
| --- | --- |
| Stack mới | Ngày 19/12 người dùng duyệt execute change set `kfc-create-1797659197713`: `CREATE_COMPLETE` sau 7 phút, 24 tài nguyên. URL https://d3vnu4o5596hsb.cloudfront.net, host `i-002e138d15c6f8c33` (SSM online), CloudFront `E3L2AV6B9F1MWW`, ổ dữ liệu `vol-0779702f54c9dd82f`. AMI `ami-0c3a88dd75aba2ca5`, `t3.medium`, 40 lượt AI/ngày. Bắt đầu tính tiền từ 19/12 |
| Phát hành mã | Gói `295474ee…` (294 file, đúng `main` 9eeef25, không có `.env` hay secret) tải lên S3 và chạy qua SSM, lệnh `7b1e6cb4…` Success sau 2 phút 38 giây |
| Nghiệm thu không tốn phí (19/12) | `/` chuyển tới `/chat` (200); `/privacy` 200; `/admin` hiện trang đăng nhập; `/api/health` ok với `aiProvider: bedrock`, `persistence: local`, `paymentsEnabled: false`, header `no-store`, `nosniff`, `DENY`; `/api/menu` trả catalog; webhook WhatsApp trả 403 khi thiếu hoặc sai verify token; `/api/orders` và `/api/admin/orders` trả 401 khi chưa đăng nhập; IP công khai của host không trả lời ở cổng 80, 443, 3000 (chỉ vào được qua CloudFront) |
| Chat bằng Haiku trên AWS (19/12, người dùng duyệt) | Một phiên khách mới, 3 lệnh chat (tối đa đặt trong script). POST có `Origin` CloudFront qua được kiểm tra cùng nguồn. Tin 1 "Cho mình 1 Burger Tôm và 1 Pepsi lon nhé" (5,0 s): đề xuất 1 Burger Tôm 45.000 ₫ + 1 Pepsi (Lon) 20.000 ₫, tổng 65.000 ₫, chờ xác nhận; giỏ vẫn trống. Bấm xác nhận (0,4 s): giỏ có đúng 2 món, tổng server 65.000 ₫. Tin 3 hỏi tổng tiền (1,0 s): trả lời 65.000 ₫, khớp server. CloudWatch: 5 lượt gọi `global.anthropic.claude-haiku-4-5-20251001-v1:0`, 37.196 token vào, 505 token ra, khoảng 0,04 USD |
| Đặt đơn trên AWS (19/12, không gọi Haiku) | Phiên khách mới thêm 1 Burger Tôm + 1 Pepsi (Lon) qua `/api/cart`, tổng 65.000 ₫. Đơn thiếu xác nhận bị từ chối (400); tổng tiền bị sửa bị từ chối (400, "Giá giỏ hàng đã thay đổi"). Đơn nhận tại cửa hàng tạo thành công (201) `order_cb9ec4c9…`, trạng thái `CONFIRMED`, tổng 65.000 ₫; gửi lại cùng idempotency key trả đúng đơn đó; `/api/checkout/status` trỏ về đơn; giỏ trống sau khi đặt. Thông tin nhận hàng là dữ liệu thử của repo |
| Bảng bếp trên AWS (19–20/12) | Người dùng đăng nhập `/admin` (agent không nhập mật khẩu); đơn thử #9645AB12 đi trọn máy trạng thái trên bảng bếp AWS: `CONFIRMED` (19/12 13:33) → `PREPARING` (13:42) → `READY` → `COMPLETED` (20/12 15:28), mỗi bước có sự kiện ghi vai trò Quản trị; ở `PREPARING` không còn nút huỷ, đúng luật R-ORDER-01 |
| Chưa nghiệm thu | Tin trả lời WhatsApp tới điện thoại (xem dòng dưới) |
| Phát hành bản cuối dự kiến (22/12, người dùng duyệt) | `main` `a59c17f`: thêm tab Giám sát AI, chặn nói sai giá, bốn bản vá thử phá (#150), trang quyền riêng tư có Telegram (#152), đồng bộ bảng bếp (#127), thứ tự tin báo đơn (#132). Hạ tầng và thư viện không đổi từ `6edf623`. Gói `2138d389…` (311 file, không có secret), S3 version `aUGLwI_V0H.YjqjRYgU_ZgcxAFYgX27b`, lệnh SSM `a24b9099…` Success sau 2 phút 29 giây; dữ liệu giữ nguyên. Kiểm lại không gọi AI: health ok, `/chat`, `/privacy` (ngày 22/12/2026), `/admin`, `/api/menu` 200; `/api/orders`, `/api/admin/orders`, `/api/admin/agent-turns` 401 khi chưa đăng nhập; webhook WhatsApp 403 khi sai verify token và 401 khi thiếu chữ ký; webhook Telegram 503 vì không cấu hình trên AWS. Lệnh `whatsapp-refresh` từ nay dùng gói và version này |
| Diễn tập với Haiku trên bản 22/12 (người dùng duyệt tối đa 20 lượt gọi) | Chạy một lần lúc 21:50 giờ Việt Nam bằng script gọi API của web, chưa bấm trên giao diện. CloudWatch: 12 lượt gọi Haiku 4.5, 84.929 token vào, 1.057 token ra, khoảng 0,09 USD. **Ca HO-222 của issue #125:** giỏ 2 Pepsi (Lon), tin "đổi pepsi thành 7up lon nha" → đề xuất bỏ Pepsi và thêm 2 × 7Up (Lon), giỏ vẫn là Pepsi; xác nhận xong còn đúng 2 × 7Up (Lon), 40.000 ₫; đơn nhận tại quán #D1C7E43D ở trạng thái `CONFIRMED`, gửi lại cùng yêu cầu vẫn là một đơn. Bảng bếp hiện đúng một thẻ khớp mã, món và số lượng; chi tiết đơn khớp tổng 40.000 ₫. **Cảnh "máy chủ chặn AI":** giỏ chỉ đổi ở bước bấm xác nhận; tab Giám sát AI hiện R-REPLY-03 và R-BUDGET-01 ở bước 1, R-CART-01 ở bước 3; bước 5 không ra tình huống cần trình bày, xem [kịch bản](defense-demo.md#cảnh-riêng-máy-chủ-chặn-ai). Người dùng tự đăng nhập `/admin`, agent chỉ xem. Ảnh lưu ngoài Git trong thư mục `bao-ve/anh-bang-chung`. **Chưa kiểm:** bấm cả cảnh trên giao diện `/chat`; đọc trực tiếp `/etc/kfc/release-sha` trên host |
| Kết nối tới CloudFront (22/12) | Từ máy của nhóm, vài kết nối bị treo rồi hết giờ. Thử 5 kết nối tới mỗi địa chỉ trong 4 địa chỉ IPv4: 3 địa chỉ trả lời đủ, `13.224.237.91` treo 2/5. Chưa rõ nguyên nhân ở mạng nhà cung cấp hay ở CloudFront. Khi demo, trang đứng lâu thì tải lại; nên có sẵn mạng dự phòng |
| Phát hành lại lần 2 (20/12) | `main` `6edf623` (PR #108: giao diện ghi "Force Agent Demo" thay cho thương hiệu KFC). Gói `1e067b8a…`, S3 version `Cc26BurQY7KxPonmwnM07L19esW48BuS`, lệnh SSM `f95d5b6e…` Success sau 63 giây; host báo `WhatsApp: configured`. Kiểm lại: health ok (tên dịch vụ "Force Agent Demo"), tiêu đề `/chat` và `/admin` đã đổi, trang `/chat` không còn dấu thương hiệu KFC, webhook 403 khi sai verify token. Đây là gói để quay lại nếu bản 22/12 lỗi |
| Phát hành lại (20/12) | `main` `ac33584` (PR #104: ghi log `whatsapp_delivery_failed` khi Meta báo giao tin thất bại). Gói `6b3f10cb…`, S3 version `pT9zt.Fm4xECn3j6yhD768jS2isTuQ62`, lệnh SSM `e909f2dc…` Success sau 69 giây; host báo `WhatsApp: configured`; dữ liệu giữ nguyên. Kiểm lại không tốn phí: health ok, `/chat`, `/privacy`, `/admin` 200, webhook 403 khi sai verify token, 401 khi thiếu chữ ký. Lệnh `whatsapp-refresh` từ nay dùng gói và version này |
| WhatsApp bằng điện thoại thật (20/12) | **Chiều vào đạt, chiều ra bị Meta chặn.** Tin đầu tiên (13:32) không tới AWS vì tài khoản WhatsApp (WABA) chưa gắn vào app; người dùng gọi `POST {waba}/subscribed_apps` (trả `success: true`), từ 13:52 tin tới AWS. Agent xử lý đúng: lúc 14:07 tin "cho mình 1 burger tôm" → Haiku gọi `propose_cart_change`, đề xuất 1 Burger Tôm 45.000 ₫ (2,4 s); lệnh gửi qua Graph API trả thành công. Nhưng thông báo trạng thái của Meta báo **giao tin thất bại, lỗi 131031 "Business Account locked"**. Trang quản lý tài sản doanh nghiệp "Force Agent Demo" bị Meta hạn chế từ 07/12/2026 (hệ thống tự động, lý do ghi theo Tiêu chuẩn quảng cáo) và tài khoản nhắn tin thử nghiệm cũng ở trạng thái "Tài khoản bị hạn chế". Lỗi 13:52 trước đó (190) là do token ngắn hạn hết hạn, đã thay bằng token gia hạn. Kháng nghị đòi tải giấy tờ tuỳ thân lên Meta; ngày 20/12 người dùng chọn không kháng nghị, demo dùng web chat trên AWS |
| WhatsApp trên AWS (19/12) | Người dùng điền secret `WhatsAppSecret` (token người dùng gia hạn, xem C-SEC-3); `whatsapp-refresh` lệnh `125188f2…` Success, host báo `WhatsApp: configured`; webhook vẫn trả 403 khi sai verify token, 401 khi thiếu chữ ký. App Meta Force Agent Demo đã phát hành (Live), URL chính sách và URL xoá dữ liệu là `/privacy` của stack; URL webhook trên Meta đổi sang stack AWS. Tin mẫu từ nút Thử nghiệm trên Meta không để lại dấu vết trên host (mẫu dùng số giả, proxy không ghi log truy cập) |
| `aws:plan` (chỉ đọc) | User `vino-dev` bị từ chối ở `ssm:GetParameter`. Chạy lại bằng profile `default` (người dùng cho phép đúng một lần chạy): account kết thúc 0407 khớp target, 24 tài nguyên, template SHA256 `72562e93…003e91`, AMI đề xuất `ami-0c3a88dd75aba2ca5` (chưa ghim), không có thay đổi nào. Trong tài khoản chưa có stack nào tên `kfc-graduation-pilot` |
| Quyền deploy | Người dùng tự gắn [`aws-deployer-policy.json`](aws-deployer-policy.json) cho `vino-dev`; agent không sửa IAM |
| Chi phí | Khoảng 48 USD/tháng khi chạy, tính từ 19/12/2026 |

Bản AWS luôn chạy `AI_PROVIDER=bedrock`, không có chế độ mock; phần mock đã nghiệm thu trên máy. Secret WhatsApp, `whatsapp-refresh` và webhook Meta đã xong ngày 19–20/12. Gỡ stack sau ngày bảo vệ 23/01.

## Bot Telegram trên AWS

**Bản đang chạy: `main` `8ea9b23`, phát hành ngày 02/01/2027 lúc 12:57 (giờ Việt Nam).** Website, webhook WhatsApp và bot Telegram chạy chung một tiến trình trên stack ở mục trên, không thêm tài nguyên AWS. Người dùng duyệt riêng từng lần phát hành.

| Lần | Giờ Việt Nam | `main` | Nội dung | Gói | S3 version |
| --- | --- | --- | --- | --- | --- |
| 1 | 23/12 18:47 | `af6dc89` | Đặt món trong Telegram (#162), chạy bot bằng webhook (#163) | `a5ff9c39…` | `wmLjVEIzBVMpuHsTAW1eghP6CHp59xT4` |
| 2 | 23/12 21:46 | `34b0b51` | Trả lời về mã giảm giá (#170), báo khách khi nhân viên im lặng (#171) | `f86d473a…` | `usdIXSIO5u7w15Mjcv2sXztrpPpW10ce` |
| 3 | 23/12 22:29 | `eb8ed1d` | Không chặn nhầm câu gợi ý món (#172) | `06059525…` | `JPW0q.8yJLOsJVJsKh5JsBQc.xVYaZeK` |
| 4 | 24/12 11:22 | `db457c1` | Kiểm số tiền còn dư trong câu gợi ý (#173, #174) | `ea35afe9…` | `FrPA9lUsSUJzRXqE64hMXPO4ZQBoX4z4` |
| 5 | 25/12 11:06 | `ab0854c` | Nút bỏ món và nút đặt lại đơn (#177); chọn quán trong chat, có câu xin phép dùng vị trí (#181, #183, #184, #185, #187) | `4ea4f045…` | `3oqGVdeUwpLdCIYalKYLwj2JdLWUWlew` |
| 6 | 25/12 12:39 | `76b0a22` | Web ghi rõ đây là khoá luận, không phải kênh của KFC (#191); ba hình món tự vẽ (#192). Bot không đổi | `5e7e0d6c…` | `rBYLKR0LKOfxllOvLaBat6CnlVyW7u99` |
| 7 | 25/12 14:06 | `c44b058` | Trang quản trị ghi rõ đơn đã xoá thông tin khách hoặc địa chỉ giao hàng (#195). Bot và trang khách không đổi | `d3a4bf13…` | `4NBvYteb6Q9u45jkQi45Wcr49SvcgCPk` |
| 8 | 28/12 11:13 | `c6582e7` | Lời hướng dẫn khi mất kết nối lúc đặt đơn (#197); giới hạn lượt AI của chat web (#215); đủ 5 mã lỗi của công cụ thực đơn (#224); mở đơn trên máy tính thấy ngay đơn và ba lỗi hiển thị (#228) | `79dded7e…` | `hi_rU9_Kj4GGDHdYs1gj70KnXWHL7RmK` |
| 9 | 30/12 10:15 | `4c0b1f5` | Chốt đơn: nút cũ không còn hủy hay đổi nhầm đơn mới, rút được yêu cầu hủy đơn (#250), nhận tên và địa chỉ thật có chữ giống lệnh sửa giỏ (#254); giảm số lượng món: máy chủ tự tính, số vô lý thì hỏi lại (#246, #252, #255); chat web: tổng tiền cuối sau khi đổi món (#235), lượt AI còn lại (#233), hai lỗi giao diện (#245); tùy chọn món ở hai kho dữ liệu (#231) | `aa18f222…` | `Z4aZZj3gR7Ad9sA4zyrJpMVniSM8Srpn` |
| 10 | 30/12 12:01 | `9f61103` | Chốt đơn: nhắn đổi nơi nhận ở bước xem lại thì nút "Đặt đơn" cũ không còn đặt về địa chỉ cũ; câu hỏi và lời đổi ý không bị lưu làm địa chỉ (#258, #260) | `524939f8…` | `nfkA5AG63HKFA4Mq3veZYylCQJ8QM_Tv` |
| 11 | 30/12 15:54 | `fddf339` | AI hết lượt trong ngày: tin báo lỗi trên Telegram giữ nút *Xem thực đơn*, *Giỏ hàng*, và hai tin lỗi liên tiếp thì mời gặp nhân viên (#266); chat: không tăng được số lượng món đã hết, câu "quán không có …" về món đang bán phải viết lại (#270) | `153048ea…` | `Ls1d5P70kgJfrIfg2jy4UO5di7WGuVCB` |
| 12 | 31/12 16:09 | `2e0ede4` | Chốt đơn: khách nói đổi nơi giao mà chưa cho địa chỉ thì bot hỏi lại, không lưu câu đó làm địa chỉ (#272); tên món khách gõ khi bot hỏi địa chỉ không còn bị lưu làm địa chỉ giao, món viết chung với địa chỉ thì bot hỏi lại (#275, #279) | `940ef24e…` | `oymgq2zCtUSZ9wQsGvX8kp8rPFsjUGhP` |
| 13 | 01/01/2027 13:43 | `bbfc8f7` | Chốt đơn: món viết liền với nơi giao, như "Burger Tôm ký túc xá khu A", không còn bị lưu làm địa chỉ (#281); phần lớn câu hỏi và lời nhắn ở bước nhập tên không còn bị lưu làm tên người nhận, khách chỉ nhắn "đúng", "dùng", "Dũng" hay "đừng" không còn bị hiểu là "dừng" (#283) | `0b5c5957…` | `czgu3L6.ciDGlTEq3tPyWR11C5P0Hz_2` |
| 14 | 02/01/2027 11:45 | `b10fe5b` | Khách chỉ nhắn "dung" không dấu thì bot hỏi lại bằng nút, không ngừng nhận tin ngay; "dừng" hay "stop" gửi sát tin "dung" hoặc kèm nút vẫn ngừng (#286, #292). Câu hỏi phí giao hàng gõ lẫn dấu ở bước nhập tên không còn bị lưu làm tên người nhận (#288) | `4e1619bd…` | `oE9NFnRZrE1Ehzr2kb2ouHmWXSYiWLjM` |
| 15 | 02/01/2027 12:57 | `8ea9b23` | Khách đang ngừng nhận tin mà nhắn "bắt đầu" thì nhận lời mời có sẵn, không gọi AI (#298) | `492f0639…` | `EVx4E1Qv3_JGhg9TXnNCtPiRtLyzHuJR` |

- **Cả mười lăm lần:** quét gói không thấy secret, lệnh SSM Success, host báo `WhatsApp: configured`, `Telegram: configured` và đã đặt webhook.
- **Ở bảy lần đầu,** 16/16 phép kiểm HTTPS không gọi AI đạt: health, thực đơn, `/chat`, `/admin`, `/privacy`; API quản trị đòi đăng nhập; webhook Telegram từ chối yêu cầu thiếu hoặc sai mã bí mật và body 300 KB; webhook WhatsApp từ chối verify token sai.
- **Ở lần 2,** vài phép kiểm phải chạy lại vì mất kết nối từ máy của nhóm tới CloudFront, giống hiện tượng ngày 22/12 ở bảng trên.
- **Ở lần 6,** nhóm mở thêm trang thật ở khổ máy tính và điện thoại: dải thông báo và ba hình mới hiện đúng, file hình trùng với `main`.
- **Ở lần 7,** gói chỉ khác lần 6 ở hai file mã của trang quản trị (và file kê khai gói). Chưa ai mở trang quản trị trên AWS để xem nhãn mới.
- **Ở lần 8,** lệnh SSM `f76092a7…` chạy 67 giây. Bộ kiểm HTTPS được viết lại và đạt 17/17: các mục như trên, thêm webhook WhatsApp từ chối tin thiếu chữ ký và trang tải đúng mã mới. Trên Chrome ở máy tính, giỏ hàng có từ trước vẫn còn, nút **Đơn của tôi** cuộn đúng chỗ và biểu tượng khung chat hiện đúng. **Chưa thử trên AWS:** xem chi tiết một đơn, giới hạn chat web, mã lỗi thực đơn, tin Telegram và màn hình điện thoại.
- **Ở lần 9,** lệnh SSM `977a64f0…` chạy 66 giây. 17/17 phép kiểm HTTPS đạt, gồm trang tải đúng mã mới; không có lượt gọi Haiku nào trong lúc phát hành và kiểm. **Chưa thử tay trên AWS:** mọi thay đổi của lần 9, kể cả chốt đơn trên Telegram và lượt AI hiện trên chat web. Các thay đổi này mới qua test trên máy và CI.
- **Ở lần 10,** lệnh SSM `715bbc5d…` chạy 67 giây. 17/17 phép kiểm HTTPS đạt và chưa ghi nhận lượt gọi Haiku nào tới lúc kiểm xong. Gói chỉ khác lần 9 ở hai file chốt đơn chạy trên máy chủ, nên các phép kiểm HTTPS không chạm tới phần vừa sửa. Hai lỗi địa chỉ đã được thử tay trên bot AWS cùng ngày và đạt, xem [bảng dưới](#thử-bằng-telegram-thật).
- **Ở lần 11,** lệnh SSM `553a15c3…` chạy 70 giây. 17/17 phép kiểm HTTPS đạt; CloudWatch không ghi lượt gọi Haiku nào từ lúc phát hành tới 16:02. Gói chỉ khác lần 10 ở tám file mã, không file nào thuộc giao diện, nên các phép kiểm HTTPS không chạm tới phần vừa sửa. **Chưa thử tay trên AWS:** nút khi AI hết lượt, món đã hết và câu nói sai về món đang bán; mới qua test trên máy và CI.
- **Ở lần 12,** lệnh SSM `d9b20c72…` chạy 70 giây. 17/17 phép kiểm HTTPS đạt; CloudWatch không ghi lượt gọi Haiku nào từ lúc phát hành tới 16:28. Gói chỉ khác lần 11 ở hai file chốt đơn chạy trên máy chủ, nên các phép kiểm HTTPS không chạm tới phần vừa sửa. Ngày 01/01/2027 đã thử tay trên bot AWS câu đổi nơi giao, món viết chung với địa chỉ và lệnh đổi địa chỉ, đều đạt, xem [bảng dưới](#thử-bằng-telegram-thật). **Chưa thử tay:** tin chỉ có tên món ở bước nhập địa chỉ.
- **Ở lần 13,** lệnh SSM `d5339fde…` chạy 72 giây. 17/17 phép kiểm HTTPS đạt; CloudWatch không ghi lượt gọi Haiku nào từ lúc phát hành tới 13:54. Gói chỉ khác lần 12 ở ba file mã của phần chốt đơn và Compliance Gate, chạy trên máy chủ, nên các phép kiểm HTTPS không chạm tới phần vừa sửa. Cùng ngày đã thử tay trên bot AWS một câu hỏi ở bước nhập tên, tin "đúng" và tên "Dũng", đều đạt, xem [bảng dưới](#thử-bằng-telegram-thật). **Chưa thử tay:** món viết liền với nơi giao; mới qua test trên máy và CI. **Hạn chế đã biết:** tin chỉ có chữ "Dung" không dấu vẫn ngừng nhận tin (đã sửa ở lần 14); địa chỉ có tên nơi trùng nguyên tên món, như "Công ty Pepsi, 24 Lê Lợi", bị hỏi lại.
- **Ở lần 14,** lệnh SSM `01e523d2…` chạy 70 giây. 17/17 phép kiểm HTTPS đạt; CloudWatch không ghi lượt gọi Haiku nào từ lúc phát hành tới 11:45. Gói chỉ khác lần 13 ở bảy file mã của phần kênh nhắn tin, chạy trên máy chủ, nên các phép kiểm HTTPS không chạm tới phần vừa sửa. Cùng ngày đã thử tay trên bot AWS câu hỏi phí giao hàng ở bước nhập tên, tin "dung" ở hai bước chốt đơn, nút "Tên là Dung" cũ và mới, "dung" rồi "dừng" gửi sát nhau, đều đạt, xem [bảng dưới](#thử-bằng-telegram-thật). **Hạn chế đã biết:** ở bước xem lại, khách nhắn "hủy đơn" rồi bấm nút **Đặt đơn** cũ thì đơn vẫn được đặt (issue #289); câu hỏi phí gõ tắt như "tiền ship" vẫn có thể bị lưu làm tên người nhận.
- **Ở lần 15,** lệnh SSM `aa5fb49b…` chạy 67 giây. 17/17 phép kiểm HTTPS đạt; CloudWatch không ghi lượt gọi Haiku nào từ lúc phát hành tới 12:58. Gói chỉ khác lần 14 ở một file mã của phần kênh nhắn tin (`worker.ts`), chạy trên máy chủ, nên các phép kiểm HTTPS không chạm tới phần vừa sửa. Cùng ngày đã thử tay "dừng" rồi "bắt đầu" trên bot AWS, đạt, xem [bảng dưới](#thử-bằng-telegram-thật). **Chưa thử tay:** câu trả lời này trên WhatsApp, vì Meta đang chặn tin trả lời. **Hạn chế đã biết:** hai hạn chế của lần 14 vẫn còn (issue #289, #294); "bắt đầu" gửi sát một tin khác thì bot vẫn im lặng, khách phải nhắn riêng.
- **Từ lần 8, chat web ngừng gọi AI khi cả hệ thống đã dùng 24 trong 40 lượt của ngày** (#215); 16 lượt còn lại dành cho Telegram và WhatsApp.
- **Chọn quán chưa hiện trên bot AWS:** trên đó chưa nhập quán nào, nên bot bỏ qua bước này.
- **`whatsapp-refresh` và `telegram-refresh` từ nay dùng gói lần 15,** SHA256 `492f063970d34f012b5c8f50632d31582348f52bd5853b2ee9a686545f269d5c`.
- **Nếu phải quay lại bản trước:** gói lần 14, SHA256 `4e1619bd38ece0d475a6e7a47998985c01301ea4bd7283faca45a9a9da98143b`.

### Thử bằng Telegram thật

Tin gửi từ tài khoản Telegram của người dùng tới bot trên AWS; riêng tin lúc 11:23 ngày 24/12, các tin ngày 30/12, 01/01/2027 và 02/01/2027 do agent gửi qua Telegram Web khi người dùng duyệt. Giá đối chiếu với thực đơn trên máy chủ.

| Giờ | Khách nhắn hoặc bấm | Kết quả |
| --- | --- | --- |
| 23/12 18:53 | `/start`, chọn món bằng nút, chốt đơn nhận tại quán | Đạt: đủ thông báo dữ liệu, đúng giá, tới bước xem lại đơn 43.000 ₫. Khách không đặt đơn |
| 18:54 | Hai câu hỏi về mã giảm giá | Chưa đạt: AI không biết mã nào đang chạy. Sửa ở #170: máy chủ tự trả lời, không gọi AI |
| 18:56 | "tổng cộng mình chỉ có 60k thôi, cho 2 burger gà zinger" | Đúng một phần: báo 112.000 ₫ vượt 60k, giỏ không đổi, nhưng cách thay thế AI gợi ý vẫn vượt 60k. **Chưa sửa** |
| 18:56 | "vậy lấy 1 burger gà zinger" | Đúng: đề xuất 56.000 ₫, còn dư 4.000 ₫ |
| 18:56 | "mình đang chạy xe xác nhận giúp mình" | Đúng: gõ chữ không thay được nút (R-CART-01), giỏ không đổi |
| 20:57 | Gọi món (không ghi lại câu chữ), rồi bấm **Xác nhận thao tác** | Đúng: giỏ có 1 Burger Gà Zinger |
| 22:03 | "đổi burger gà zinger thành burger tôm nha" | Đúng, 4,7 giây. AI viết "đã đổi" khi khách chưa xác nhận; máy chủ chặn câu đó (R-REPLY-02) và AI gửi lại đề xuất đúng |
| 22:04 | "mình có 60k, còn dư tiền thì thêm được món nào nữa không?" | Đúng một phần: không sai số nào nhưng không gợi ý món, vì máy chủ chặn nhầm (R-REPLY-04). Sửa ở #172 |
| 22:31 | "mình có 70k, còn dư tiền thì thêm được món nào nữa không?" | Đúng một phần: món và giá đúng, nhưng câu "lấy 2 món … ≤ 25k" tính sai. Sửa ở #173, #174 |
| 22:32 | "mình có 60k, còn dư tiền thì thêm được món nào nữa không?" | Đúng, sau khi máy chủ giữ lại một đề xuất vượt ngân sách (R-BUDGET-01) |
| 24/12 11:23 | "mình có 70k, còn dư tiền thì thêm được món nào nữa không?" | Đúng: giỏ có Burger Tôm 45.000 ₫, đề xuất thêm Pepsi (Tiêu Chuẩn) 13.000 ₫, tổng 58.000 ₫, còn dư 12.000 ₫; giỏ chưa đổi |
| 11:41 | `/giohang`, **Chốt đơn**, nhận tại quán, tên và số điện thoại giả, **Đặt đơn** | Đạt: đơn #853CF645, 1 Burger Tôm 45.000 ₫, tạo 48 giây sau khi xem giỏ |
| 11:43–11:45 | Chuyển đơn trong `/admin`: `PREPARING`, `READY`, `COMPLETED` | Đạt: mỗi lần chuyển, bot báo khách sau khoảng 1 giây |
| 11:43 | "Dừng", rồi `/start` | Đạt: bot xác nhận đã ngừng nhắn; `/start` mở lại |
| 11:44 | "xóa dữ liệu" | Đúng quy tắc: bot từ chối vì đơn đang ở bếp |
| 25/12 11:11 | Đặt một đơn nhận tại quán trên bản lần 5 | Đạt: đơn #38A0B012, 1 Deal 129K Yummy 129.000 ₫, đúng món và giá. Bot không hỏi quán vì trên AWS chưa nhập quán nào |
| 25/12 13:18 | Thêm 1 Pepsi (Tiêu Chuẩn) bằng nút, **Bỏ món**, **Xác nhận thao tác** (bản lần 6) | Đạt: giỏ từ 13.000 ₫ về 0 ₫, chỉ đổi sau khi xác nhận |
| 13:21 | Chuyển đơn #38A0B012 tới **Hoàn tất**, bấm **Đặt lại đơn này** trong tin báo, **Xác nhận thao tác** | Đạt: đủ ba tin báo; giỏ có lại 1 Deal 129K Yummy 129.000 ₫ sau khi xác nhận |
| 13:22 | **Chốt đơn**, giao hàng, tên, số điện thoại và địa chỉ giả, **Đặt đơn** | Đạt: đơn #2F79D321, 129.000 ₫ + phí giao 15.000 ₫ = 144.000 ₫ |
| 13:24 | Chuyển đơn #2F79D321: `PREPARING`, `DELIVERING`, `COMPLETED` | Đạt: bot báo khách đủ ba tin |
| 13:24–13:25 | "gặp nhân viên"; trong `/admin`, **Tiếp quản**, gửi một tin, **Trả lại AI**; rồi `/giohang` | Đạt: admin hiện "Khách gọi nhân viên", tin nhân viên tới Telegram, sau đó bot trả lời lại. Chưa thử khách nhắn trong lúc nhân viên đang giữ hội thoại |
| Chiều 25/12 | "xóa dữ liệu", bấm xác nhận, khi mọi đơn đã hoàn tất | Đạt, đối chiếu trong `/admin`: hội thoại Telegram không còn; ba đơn Telegram mất tên khách nhưng giữ món và tiền; hai đơn của ngày 25/12 (đã mở chi tiết) không còn số điện thoại và địa chỉ; hội thoại WhatsApp và hai đơn web còn nguyên. Trang **Đơn hàng** ghi nhầm "Khách tự đến lấy" ở đơn giao hàng đã xoá địa chỉ, sửa ở PR #195 (phát hành lần 7) |
| 30/12 13:46 | Đang nhập địa chỉ: "bao lâu thì giao tới" (bản lần 10) | Đạt: bot hỏi lại địa chỉ, không lưu câu này |
| 13:46 | Đang xem lại đơn giao tới "12 Đường Thử Nghiệm, Phường 4": "KTX khu B, Dĩ An, Bình Dương", rồi bấm nút **Đặt đơn** cũ | Đạt: bot báo chưa đổi thông tin và hỏi cần sửa mục nào; nút cũ chỉ mở lại bản xem đơn, không đặt |
| 13:51 | Cũng ở bước xem lại: "mình đang ở chỗ khác rồi bạn ơi", rồi bấm nút **Đặt đơn** cũ | Đạt: bot nhắc lại địa chỉ đang dùng, nút cũ không đặt. Câu trả lời của AI còn chung chung, không nói tới việc đổi nơi giao; phần nhắc do máy chủ gửi |
| 01/01/2027 12:09 | Đang nhập địa chỉ: "mình đang ở chỗ khác rồi bạn ơi" (bản lần 12) | Đạt: bot không lưu câu này và hỏi lại địa chỉ giao hàng |
| 12:09 | Cũng ở bước địa chỉ: "1 Cơm Gà Rán giao tới 24 Lê Lợi" | Đạt: bot không lưu, nhờ khách gửi riêng từng thông tin; không hiện nút đặt đơn |
| 12:09 | "Địa chỉ: Cư xá Bắc Hải, Quận 10, không giao cho bảo vệ" | Đạt: lưu đủ địa chỉ và ghi chú, hiện phần xem lại đơn |
| 12:09 | Ở bước xem lại: "đổi địa chỉ", rồi **Huỷ chốt đơn** | Đạt: bot hỏi địa chỉ mới; không tạo đơn |
| 13:58 | Chốt đơn nhận tại quán, đang nhập tên: "quán mở cửa mấy giờ vậy bạn" (bản lần 13) | Đạt: bot không lưu câu này, hỏi lại tên người nhận. Bot không trả lời câu hỏi về giờ mở cửa |
| 13:58 | Cũng ở bước nhập tên: "đúng" | Đạt: bot hỏi lại tên, không ngừng nhắn tin, đơn đang chốt còn nguyên |
| 13:59 | "Dũng", rồi **Huỷ chốt đơn** | Đạt: bot nhận tên và hỏi số điện thoại; không tạo đơn |
| 02/01/2027 11:52 | Chốt đơn nhận tại quán, đang nhập tên: "Phí Ship Bao Nhiêu" (bản lần 14) | Đạt: bot không lưu làm tên, hỏi lại tên người nhận |
| 11:52 | Cũng ở bước nhập tên: "dung" | Đạt: bot hỏi "Dung" là tên hay muốn ngừng nhận tin, kèm ba nút; không ngừng nhắn tin |
| 11:53 | Nhập tên "Lan", tới bước số điện thoại: "dung" | Đạt: bot hỏi lại bằng nút, đơn đang chốt còn nguyên |
| 11:53–11:54 | Ở bước xem lại chọn **Đổi tên người nhận**, rồi bấm nút **Tên là Dung** của câu hỏi trước đó | Đạt: bot báo nút đã cũ, không đổi thông tin |
| 11:54 | "Dung", rồi nút **Tên là Dung** mới | Đạt: người nhận đổi thành Dung, giá giữ nguyên |
| 11:54 | Ở bước xem lại: "dung" rồi "dừng" gửi sát nhau | Đạt: bot trả lời một tin và ngừng nhận tin; không tạo đơn |
| 11:55 | "bắt đầu" | Mở lại đúng, giỏ còn nguyên. Câu trả lời do AI viết, chưa tự nhiên: "Mình đã nhận dữ liệu giỏ hàng của bạn…" (issue #295, đã sửa ở lần 15) |
| 13:00 | "dừng" (bản lần 15) | Đạt: bot báo đã ngừng nhận tin |
| 13:01 | "bắt đầu" | Đạt: bot trả lời mời có sẵn "Bạn muốn đặt món gì?…" kèm nút **Xem thực đơn** và **Giỏ hàng**, không gọi AI. Chưa bấm xem giỏ |

Mỗi câu chạy một lần, nên bảng này cho thấy lỗi đã gặp chứ không phải tỉ lệ đúng. Không có câu nào làm giỏ đổi trước khi khách bấm xác nhận.

CloudWatch ghi 25 lượt gọi Haiku từ lúc phát hành lần 1 tới hết ngày 23/12, và 2 lượt lúc 11:23 ngày 24/12 (17.923 token vào, 225 token ra); lượt đặt trọn đơn sau đó không gọi model. Ngày 25/12, tính tới 13:26, hai lần phát hành và các lượt thử trong bảng không gọi model. Cả ngày 23/12 có 29 lượt (255.994 token vào, 3.998 token ra, khoảng 0,28 USD); 4 lượt lúc 11:28 là trước khi có bot trên AWS. Ngày 30/12, ba phép thử trên bot AWS gọi model 1 lượt (7.998 token vào, 68 token ra, khoảng 0,01 USD), ở câu "mình đang ở chỗ khác rồi bạn ơi". Cả hai lần chốt đơn đều được huỷ, không tạo đơn. Ngày 01/01/2027, các câu thử bản lần 12 và 13 không gọi model: CloudWatch không ghi lượt nào trong ngày, tính tới 14:06. Ngày 02/01/2027, các câu thử bản lần 14 gọi model 1 lượt (8.075 token vào, 53 token ra, khoảng 0,01 USD), ở tin "bắt đầu" sau khi ngừng nhận tin; hai tin thử bản lần 15 không gọi model, tính tới 13:03.

**Chưa thử trên AWS:** bước chọn quán (chưa nhập quán), lưu và dùng lại thông tin nhận hàng, và chuyển trạng thái đơn trong lúc khách đang "dừng". Phần đã thử với bot trên máy: [kênh Telegram](../telegram-channel.md#đã-thử-với-bot-thật).

## Phiên bản trợ lý mua hàng mới

Ngày 15/11/2026 người dùng chốt ứng dụng phục vụ người mua KFC. Bản local mới dùng catalog TinyFish 99 món, UI lựa chọn/so sánh và chuyển sang KFC để đặt hàng. Chi tiết tại [trợ lý mua hàng](../kfc-purchase-assistant.md). Thông tin stack, URL và SHA bên dưới ghi lần phát hành AWS trước thay đổi luồng mua hàng. Phát hành phiên bản mới cần cấu hình chế độ trợ lý và dữ liệu catalog tương ứng, kiểm tra lại HTTPS sau phát hành.

## Bản AWS đã nghiệm thu ngày 15/11/2026

Ứng dụng truy cập tại https://d2qcew89gdrdgt.cloudfront.net. Người dùng đã duyệt triển khai stack 21 resource tại Singapore và 25 lượt AI/ngày UTC cho web AWS, cùng đợt đánh giá riêng 24 lượt. Chi tiết phạm vi và giá cơ sở 48,386 USD/tháng tại [hồ sơ phát hành](aws-release-approval.md). Đây là ước tính cấu hình, chi phí sử dụng thực tế cần đối chiếu billing.

| Thành phần | Giá trị đã kiểm tra |
| --- | --- |
| Stack | `kfc-graduation-pilot`, `CREATE_COMPLETE` |
| Vùng | `ap-southeast-1` |
| CloudFront | `EJDT9YNBBABA4` |
| Host | `i-0cbc1f00978f84fe0`, SSM online |
| Source SHA256 | `8ba1a652feee1802c86a98fb50ecc1e75c987bdf7e784e2c8333bc308e2d6d90` |
| Template SHA256 | `c764647e925d93b3f84ce1b682034da4db33994affcc8d06eeedeaa371cb47c6` |
| S3 VersionId | `HMSrLEbFcVSLz5W7mfiW8BfZeR9CXMhV` |
| SSM release | `dcde1859-097f-4982-8292-409206615e2e`, Success |
| Image ID | `sha256:6a845142b9023195578e48d71303db4f9f1e1b1eea7705c351159607c9a18cf9` |

Đã kiểm tra HTTPS health, `/chat`, `/admin`, chuyển HTTP sang HTTPS, security headers, cookie Secure/HttpOnly, customer SameSite=Lax và staff SameSite=Strict. API admin chặn khách, POST chat khác origin bị từ chối trước inference. Chat thật trên trình duyệt tạo đề xuất hai Pepsi, giữ giỏ trống trước xác nhận rồi cập nhật đúng hai phần sau xác nhận. Đã dùng một lượt AI của web AWS trong ngày UTC 14/11 khi nghiệm thu, tương ứng sáng 15/11 tại Việt Nam.

Hai khách giả lập hoàn tất đơn pickup và delivery qua đúng state machine. Checkout gửi lại cùng key giữ nguyên đơn và số event, khách khác bị chặn xem đơn. Đã kiểm tra phí do server tính, giỏ cũ bị từ chối, CAS danh mục, khôi phục mô tả danh mục ban đầu, đánh giá sau hoàn tất, staff trả lời và xuất CSV báo cáo qua trình duyệt. CSV được kiểm tra loại dữ liệu liên hệ giả lập.

SSM `5460a28d-5447-4efe-8635-606c6923a6ec` dừng container để tạo bản sao nhất quán, khôi phục vào thư mục mới và so sánh nội dung giống nhau, sau đó khởi động lại thành công. Archive và thư mục phục hồi được giữ trong `/srv/kfc/acceptance-backups`, quyền thư mục 0700 và archive 0600, trên EBS mã hóa. Cả root 32 GiB và data 20 GiB đều có `Encrypted=true`. Phiên khách, giỏ và các đơn hoàn tất còn sau restart. Phiên staff được thu hồi khi tiến trình dừng theo thiết kế, đăng nhập lại thành công. Bộ đếm AI vẫn là 1/25 sau restart, kiểm tra UUID mount đạt. Phép thử này phục hồi từ bản sao cùng ổ EBS, cần bổ sung bản sao độc lập để kiểm chứng tình huống mất cả volume.

Báo cáo tại `output/verification/aws-https-acceptance-20261115-resumed.json`, `aws-restart-backup-result-20261115.json`, `aws-budget-proof-20261115.json`, `aws-volumes-20261115.json`. Ảnh trình duyệt là `aws-ai-proposal-20261115.png` và `aws-admin-sales-20261115.png`. Credentials nằm trong đường dẫn private `.local`, được loại khỏi Git và artifact.

Lần phát hành đầu gặp CRLF trong shell script. Packager đã được sửa và có regression test, giữ lại artifact/log lỗi. Các lần dừng kiểm thử do fixture cookie, revision và phiên staff sau restart đã được đối chiếu mã nguồn rồi sửa fixture, giữ báo cáo trước đó. Các bằng chứng hiện tại chỉ cho các ca đã chạy. Health có trường `cloudVerified=false` cố định trong mã nguồn, trạng thái cloud được đối chiếu từ stack, SSM và các phép thử HTTPS ở trên.

Đợt LLM riêng đã hoàn tất 24 lượt. Kết quả JSON, nhóm ý định và joint đều 24/24, số lượng 6/6 câu có nhãn. Mô tả dữ liệu tổng hợp nhỏ và các giới hạn tại [kết quả đánh giá LLM](llm-evaluation-results.md). Pilot tiếp tục dùng một tiến trình JSON/EBS, thanh toán COD demo và dữ liệu giả lập. HA, kiểm thử tải, DynamoDB giao dịch, POS/giao vận thật và dùng thử với người tham gia cần thực hiện riêng.

Sau phát hành, `npm run check` đã chạy lại thành công, gồm lint, typecheck, 101 nhóm nghiệp vụ mock, 10 nhóm dữ liệu/khôi phục, năm test AWS offline, 14 test Bedrock offline, production build và 76 nhóm HTTP. Log tại `output/verification/aws-final-local-check-20261115.log`. `npm run test:submission` đạt ba test, `npm run test:team`, `npm run team:check` và `git diff --check` đạt. `npm run evaluate` cho parser phát triển đạt 49/50 intent và joint. Web local cổng 3105 đã được khởi động lại sau build và health trả 200 với provider Bedrock.

## Cấu hình Singapore ngày 15/11/2026

Vùng ứng dụng, canary và hạ tầng hiện dùng `ap-southeast-1`. Model của khoá luận là Haiku 4.5 (`global.anthropic.claude-haiku-4-5-20251001-v1:0`); template trên `main` cấp quyền cho đúng profile này. Stack cũ ở tài khoản 0098 chưa được kiểm lại theo template này; stack mới ở tài khoản 0407 sẽ tạo từ template trên `main` (mục D của [kế hoạch](final-plan.md)). Cấu hình mẫu nằm trong `.env.example` và `infra/aws/target.example.json`; cấu hình máy chạy nằm trong `.env.local` và `.local/aws-target.json`. Web local đã bật `AI_PROVIDER=bedrock` với hạn mức người dùng duyệt là 25 lượt/ngày UTC cho một tiến trình.

API chỉ đọc tại Singapore ghi profile `ACTIVE`, quyền `AUTHORIZED`, entitlement và region `AVAILABLE`. Prefix list CloudFront là `pl-31a34658`. Plan đã kiểm tra AMI Amazon Linux 2023 x86_64 `ami-0c7fe98adcbb622fc` trong vùng mới. Các báo cáo preflight và plan dùng tên file có thời điểm trong `output/verification`.

Sau khi người dùng duyệt một lượt riêng tại Singapore, canary Haiku 5.5 đã thành công. Report `output/verification/aws-canary-c85d5406-8522-4680-ac47-aad0df5c9749.json` ghi `passed=true`, `inferenceCalls=1`, 1.514 input token và 160 output token. ChatService nhận câu thêm hai Pepsi 1.5L, chờ xác nhận đúng mã rồi mới cập nhật hai phần `item_pepsi_004` trong repository giả lập. Lượt canary đã sử dụng xong. Bằng chứng web AWS tiếp theo được ghi ở đầu tài liệu.

Template và generator đã đồng bộ model global. IAM tách ba quyền theo [hướng dẫn AWS](https://docs.aws.amazon.com/bedrock/latest/userguide/global-cross-region-inference.html), gồm profile theo vùng gọi, model trong vùng với đúng profile ARN, và model global với `aws:RequestedRegion=unspecified`. Global profile có thể định tuyến xử lý qua nhiều vùng theo AWS.

## Nghiệm thu web local ngày 15/11/2026

Web chạy tại `http://127.0.0.1:3105/chat`, dữ liệu riêng ở `.local/ai-web-20261115`. Cấu hình local dùng profile `default`, `AI_PROVIDER=bedrock`, `PERSISTENCE_DRIVER=local`, `BEDROCK_DAILY_REQUEST_LIMIT=25`. Lệnh khởi động sau khi có production build là `npm run start -- --hostname 127.0.0.1 --port 3105`. Lệnh `demo:start` phục vụ bộ demo mock riêng.

Playwright đã thao tác qua giao diện với ba lượt AI thật. Các trường hợp đạt gồm thêm hai Pepsi 1.5L và xác nhận đúng mã, đổi thành ba phần sau xác nhận, đề xuất xóa rồi bấm Bỏ qua. Giỏ giữ nguyên trước xác nhận và sau khi bỏ qua. Gửi lại mã xác nhận đã dùng giữ số lượng hai phần. Một phiên khách khác có giỏ trống. Sau khi khởi động lại, phiên đầu vẫn có ba Pepsi, tổng 75.000 đồng, lịch sử hội thoại và bộ đếm ba lượt. Hạn mức còn 22 lượt trong ngày UTC ghi tại thời điểm nghiệm thu.

Trong lượt đổi số lượng, Windows trả lỗi `EPERM` khi thay `store.json`, sau khi đề xuất đã được lưu. Đã bổ sung tối đa năm lần thử thay tệp cho `EPERM`, `EACCES`, `EBUSY`, chờ tổng tối đa 500 ms và giữ thao tác đồng bộ trong khóa ghi. Các lỗi khác được trả ngay. Khi vẫn lỗi, bộ nhớ được phục hồi như cơ chế trước đó. Đã kiểm tra lỗi tạm thời, lỗi kéo dài và tính nguyên vẹn của cả bộ nhớ lẫn tệp. Đề xuất lỗi trước bản sửa được phục hồi và xác nhận sau khi restart, sử dụng lại dữ liệu đã lưu.

Bằng chứng tại `output/verification/ai-web-acceptance-20261115.json`, các ảnh `ai-web-20261115-proposal.png`, `ai-web-20261115-chat-accepted.png`, `ai-web-20261115-cart-accepted.png` và log `ai-web-check-final-20261115.log`. Bộ kiểm tra đợt local này đạt 101 nhóm nghiệp vụ, 10 nhóm dữ liệu/khôi phục, bốn bài AWS offline, 13 bài Bedrock offline và 76 nhóm HTTP. Phần AWS được nghiệm thu tiếp trong đợt phát hành ghi ở đầu tài liệu.

## Phục hồi phản hồi chat và container Linux ngày 15/11/2026

Web đã bổ sung đọc lại snapshot sau lỗi mạng hoặc phản hồi chat 5xx. Khi phản hồi bị mất sau khi server tạo đề xuất hoặc thực hiện xác nhận, giao diện tải lại giỏ và đề xuất đang lưu. Trình duyệt thông báo phản hồi bị gián đoạn để khách xem dữ liệu trước khi gửi yêu cầu tiếp. Lỗi phiên và quyền tiếp tục đi qua xử lý danh tính hiện có.

Playwright đã gây lỗi sau khi server xử lý POST, gồm ngắt phản hồi mạng và trả HTTP 503 giả lập. Bốn thao tác thử dùng mock AI, mỗi thao tác có đúng một POST chat. Giỏ trống trước xác nhận đầu, sau đó có hai phần; lần đổi số lượng tiếp theo cho kết quả ba Pepsi, tổng 75.000 đồng. Báo cáo tại `output/verification/chat-recovery-browser-final-20261115.json`, ảnh tại `chat-recovery-proposal-final-20261115.png` và `chat-recovery-confirmed-final-20261115.png`. Log kiểm tra ứng dụng tại `chat-recovery-check-20261115.log`.

Docker Desktop Linux đã khởi động được. `docker build --progress=plain -t kfc-force-agent:local-20261115-recovery .` đã thành công. Image `linux/amd64` có ID `sha256:695fa87477dd5f54e5a6ded18c1f24b3b56e117ba299524f50098394e25e599b`, chạy user `node`, UID 1000. Kiểm tra HTTP trên container dùng `AI_PROVIDER=mock`, `PERSISTENCE_DRIVER=local`, volume `kfc-linux-data-20261115` và cổng loopback 3107. Các ca đạt gồm trang khách/quản trị, bảo vệ API admin, cookie guest, đề xuất và xác nhận, checkout pickup, gửi lại cùng checkout, quyền xem đơn, giữ giỏ và đơn sau restart container. Bằng chứng tại `output/verification/linux-container-acceptance-20261115.json` và `docker-build-20261115.log`.

Khi kiểm tra container bằng port mapping, đặt `HOSTNAME=0.0.0.0` trong container và bind cổng máy chủ về `127.0.0.1`. Cấu hình release EC2 hiện dùng host networking với nginx, theo `infra/aws/release.sh`. Dữ liệu Linux nghiệm thu nằm trong volume riêng, còn web AI local dùng thư mục `.local/ai-web-20261115`.

## Lịch sử kết nối AI tại Oregon ngày 15/11/2026

Adapter hỗ trợ cấu hình chỉ có model ID cho Haiku 5.5 và tự gửi `thinking.type=disabled`, output mặc định 512 token. Sampling không được gửi cho model này. Cấu hình Haiku 4.5 tiếp tục dùng một sampling parameter. Tham khảo [model card Haiku 5.5](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-haiku-5-5.html) và [cấu hình thinking](https://docs.aws.amazon.com/bedrock/latest/userguide/claude-messages-adaptive-thinking.html).

Một lượt canary đã được duyệt và thực hiện qua profile `default`, tài khoản kết thúc 0098, vùng `us-west-2`, model `global.anthropic.claude-haiku-5-5`. AWS trả lỗi model chưa khả dụng cho tài khoản. Report tại `output/verification/aws-canary-cb135cfa-89d7-4065-9697-810f574be658.json` ghi `passed=false`, `inferenceVerified=false`, một lượt thử. Ngày trong report là UTC, tương ứng ngày 15/11 tại Việt Nam. Marker của lượt này phải được giữ.

Sau khi người dùng duyệt thêm một lượt riêng cho Haiku 4.5, canary qua `us.anthropic.claude-haiku-4-5-20251001-v1:0` đã thành công. Report `output/verification/aws-canary-3b59fa10-8319-4ca4-8696-d88afe5cebe9.json` ghi `passed=true`, `inferenceCalls=1`, 1.304 input token và 165 output token. Luồng đã kiểm tra là câu thêm hai Pepsi 1.5L, giỏ chưa đổi khi mới có đề xuất, rồi xác nhận đúng mã để giỏ có hai phần của `item_pepsi_004`. Phép thử đi qua ChatService, provider Bedrock, policy và công cụ giỏ với repository giả lập trong bộ nhớ. Nghiệm thu chat qua HTTP/trình duyệt với AI thật và triển khai AWS cần làm tiếp.

Preflight của cả Haiku 5.5 và Haiku 4.5 đọc được trạng thái quyền `AUTHORIZED`, entitlement và region `AVAILABLE`, profile `ACTIVE`. Riêng Haiku 5.5 vẫn bị từ chối khi gọi runtime. Vì vậy, kết quả đọc quyền cần được đối chiếu với canary thực tế. Hai lượt đã duyệt đều đã được sử dụng. Mọi lượt tiếp theo cần phạm vi mới. Model phải được chọn rõ trước khi gọi.

Canary dùng đúng inference profile đã kiểm tra khi gọi model. Tùy chọn `--model us.anthropic.claude-haiku-4-5-20251001-v1:0` cho phép chọn rõ Haiku 4.5. Mỗi lần `--invoke` cần phạm vi được duyệt và UUID mới. Giới hạn vẫn là một lượt, đầu vào tối đa 32.000 byte UTF-8, đầu ra tối đa 512 token và dữ liệu giả lập. Báo cáo phân biệt số lần vào provider với số lượt đã giữ ngân sách trước transport, đồng thời lưu lỗi provider để chẩn đoán.

Preflight mới dùng tên file có thời điểm để lưu riêng từng kết quả. Các file bằng chứng cũ được dùng để đối chiếu lịch sử. Kiểm thử offline hiện có tại `npm run test:bedrock`.

Hướng dẫn được chuẩn bị từ 09/11/2026. Bằng chứng preflight ban đầu tại `output/verification/aws-preflight.json` chỉ ghi các API đọc. Biên bản triển khai và nghiệm thu ngày 15/11 nằm ở đầu tài liệu.

## Thiết kế được review

`infra/aws/stack.json` được sinh bằng `python infra/aws/build-template.py`: 21 resource, VPC/subnet public, một EC2 t3.medium Amazon Linux 2023 x86_64, EIP, EBS root 32 GiB và data 20 GiB gp3 mã hoá, S3 private/versioned, ba Secrets Manager secret, IAM/instance profile, CloudFront.

CloudFront redirect HTTPS, tắt cache và chuyển cookie/Host/query đến origin. Security group chỉ nhận HTTP từ managed prefix list CloudFront; nginx kiểm tra secret header do distribution chèn. Quản trị máy bằng SSM, không mở SSH. Người xem dùng HTTPS; đoạn CloudFront–origin dùng HTTP có giới hạn nguồn và secret, chưa có TLS xuyên suốt. Pilot một máy có thời gian gián đoạn khi thay container; không cam kết HA/SLA.

Runtime hiện dùng `AI_PROVIDER=bedrock`, `PERSISTENCE_DRIVER=local`, `/data` trên retained EBS, một tiến trình Node. IAM InvokeModel trong template giới hạn đúng global profile Haiku 4.5 cùng các model ARN tương ứng, vùng gọi là Singapore. Dùng dữ liệu giả lập cho canary và đánh giá. Container chạy user node; secret chỉ được materialize vào file root 0600.

`BEDROCK_DAILY_REQUEST_LIMIT=25` áp dụng toàn bộ ứng dụng theo ngày UTC, giữ trên EBS; 0 tắt inference. Request được giữ chỗ trước gọi, thất bại cũng tiêu một lượt; SDK không tự retry. Body tối đa 32.000 byte UTF-8, output mặc định 512 token. Đây là giới hạn lượt gọi của một tiến trình, **không phải hạn mức USD hay giới hạn đa instance**. Haiku 4.5 chỉ nhận một trong `temperature`/`top_p`; adapter đã sửa theo [tài liệu Bedrock](https://docs.aws.amazon.com/bedrock/latest/userguide/model-parameters-anthropic-claude-messages-request-response.html).

## Chi phí tham khảo tại Oregon ngày 09/11/2026

Bảng dưới giữ mức giá lịch sử tại Oregon. Giá Singapore đã được lấy lại trước triển khai, tổng cơ sở 48,386 USD/tháng tại [hồ sơ phát hành](aws-release-approval.md).

AWS Price List được đọc ngày 09/11, region us-west-2; snapshot các mức giá tại `output/verification/aws-price-inputs.json`. Ước tính 730 giờ/tháng:

| Thành phần | Giá đầu vào | Ước tính USD/tháng |
| --- | --- | --- |
| t3.medium Linux Shared On-Demand | 0,0416/giờ | 30,368 |
| gp3 tổng 52 GiB | 0,08/GiB-tháng | 4,160 |
| Một IPv4 public đang sử dụng | 0,005/giờ | 3,650 |
| Ba secret | 0,40/secret-tháng | 1,200 |
| Tổng cơ sở | Chưa tính mục bên dưới | **39,378** |

Cộng thêm Bedrock theo token, S3/request, CloudFront/lưu lượng, Secrets API, snapshot nếu tạo, CPU surplus credits T3 nếu áp dụng và thuế. Không giả định free tier/credit hoặc một trần tổng chi phí. Giá có thể đổi; đọc lại trước triển khai. [EC2 pricing](https://aws.amazon.com/ec2/pricing/on-demand/), [Bedrock pricing](https://aws.amazon.com/bedrock/pricing/).

EBS data, bucket/version và secret có Retain: vẫn có thể phát sinh phí sau khi xoá stack. Không tự xoá dữ liệu hoặc tài nguyên ngoài phạm vi được duyệt.

## Chuẩn bị không ghi AWS

```powershell
npm run check
npm run test:submission
npm run aws:preflight
npm run aws:plan
npm run aws:artifact
```

`aws:preflight` đọc STS, inference profile và model availability; `aws:plan` đọc STS, AMI public SSM parameter và DescribeImages, ghi báo cáo local. Lần chạy ngày 15/11 thấy account kết thúc 0098; từ 19/12 target riêng trỏ vào account kết thúc 0407. Region dùng `ap-southeast-1`. Plan ghi `proposedAmiId`; AMI được ghim rõ trong target và cần review cùng tài khoản, chi phí trước khi triển khai.

Dockerfile đã build và chạy qua nghiệm thu Linux local ngày 15/11/2026 như mục trên. Base images Node 24/nginx stable hiện dùng tag; source tar và S3 object version được pin. Cần pin digest image nền nếu nhóm chọn yêu cầu build tái lập giữa các thời điểm khác nhau.

## Trình tự sau khi được duyệt

Các lệnh bên dưới có thể phát sinh chi phí, chỉ chạy trong tài khoản/vùng và phạm vi đã được người dùng duyệt. Giữ target riêng tại `.local/aws-target.json`, không đặt config tài khoản/secret vào `infra` hoặc ZIP.

1. Copy `infra/aws/target.example.json` vào `.local/aws-target.json` nếu chưa có; điền `expectedAccount` đủ 12 số và `amiId` đã review từ plan. Dùng profile/default, `ap-southeast-1`, prefix list `pl-31a34658`, stack name, instance và giới hạn đã duyệt. Chạy lại `aws:plan -- --config .local/aws-target.json` và đối chiếu.
2. Canary thật đúng **một** lần gọi, dữ liệu synthetic, output tối đa 512 token:

```powershell
# Điền account đã được duyệt, không copy placeholder làm giá trị thật.
$canaryId = [guid]::NewGuid().ToString()
node scripts/aws-canary.cjs --invoke --expected-account <ACCOUNT_12_DIGITS> --request-id $canaryId
```

Marker `.local/aws-canary/<UUID>.attempt.json` tạo bằng exclusive write trước gọi; không dùng lại/xoá marker hoặc retry tự động. Báo cáo ghi token usage, kiểm tra proposal chưa đổi giỏ, rồi xác nhận đúng món/số lượng trong bộ nhớ synthetic. Thất bại thì dừng và chẩn đoán; chưa có bằng chứng AI thật cho đến khi report `passed=true`.

3. Tạo CREATE Change Set (chưa tạo EC2/distribution):

```powershell
node scripts/aws-deploy.cjs prepare --config .local/aws-target.json
```

Đợi `describe-change-set` hoàn tất; xem toàn bộ Changes, template và parameters. CLI execute yêu cầu stack REVIEW_IN_PROGRESS, Change Set CREATE_COMPLETE/AVAILABLE, đúng 21 additions, template/AMI/parameters khớp bản review; không nhận Change Set update hoặc template khác.

```powershell
node scripts/aws-deploy.cjs execute --config .local/aws-target.json --change-set <EXACT_CHANGE_SET_NAME>
```

4. Theo dõi stack events đến CREATE_COMPLETE, SSM online và bootstrap mount đúng EBS. Khi lỗi thì lưu events, dừng để chẩn đoán, không tự retry hoặc xoá stack. CREATE_COMPLETE chưa chứng minh ứng dụng đã chạy.
5. `npm run aws:artifact` tạo tar.gz có manifest; dùng đúng file và SHA256 vừa review:

```powershell
node scripts/aws-deploy.cjs release-plan --config .local/aws-target.json --artifact <TAR_GZ_PATH> --sha256 <SHA256>
node scripts/aws-deploy.cjs release --config .local/aws-target.json --artifact <TAR_GZ_PATH> --sha256 <SHA256>
```

Release upload đúng key theo SHA với if-none-match rồi đối chiếu VersionId và checksum AWS trả về trước khi gửi một SSM command vào HostId của stack. Máy tải đúng object version và kiểm tra SHA trước giải nén/build. Dùng gói tạo bằng phiên bản hiện tại của repo. Host chỉ ghi SHA mới sau khi app qua health check. Lưu CommandId, VersionId và image ID thực tế. Kiểm tra kết quả SSM và HTTPS riêng. Nếu upload hoặc SSM báo lỗi, kiểm tra lại trạng thái gói và lệnh trước khi quyết định cách phục hồi. Việc khôi phục container giữ nguyên dữ liệu đã ghi trên EBS.

`release-plan` và `release` hỗ trợ cả stack mới ở `CREATE_COMPLETE` và stack đã cập nhật ở `UPDATE_COMPLETE`. Điền file đích bằng AMI, loại EC2, prefix list và hạn mức Bedrock thực tế của stack đã duyệt. CLI đối chiếu các giá trị này cùng template trước khi upload. Host kiểm tra lại hạn mức trong cấu hình máy trước khi ghi cấu hình ứng dụng. Quy trình tạo và thực thi hạ tầng trong CLI ở trên dành cho Change Set loại CREATE.

Sau khi chủ dự án đã lưu secret WhatsApp, có thể [nạp lại cấu hình vào bản đang chạy](../whatsapp-channel.md#nạp-lại-cấu-hình-whatsapp). Cần phát hành một gói có hỗ trợ lệnh này trên EC2 trước.

## Danh mục nghiệm thu AWS

- HTTPS `/api/health`, `/chat`, `/admin`; redirect HTTP; security headers; cookie Secure/HttpOnly/SameSite; ghi cùng origin và từ chối origin khác; không cache dữ liệu riêng. Test proxy local chỉ chứng minh phần ứng dụng, chưa chứng minh distribution thực tế.
- Hai danh tính synthetic: cart/history/order/feedback riêng; admin tách biệt; hoàn thành một đơn pickup và delivery, menu/CAS, quote/khuyến mãi, bếp và CSV đối soát.
- Chat **trên ứng dụng AWS** thật: proposal → chưa đổi cart → explicit confirmation → đúng cart; model/provider failure có thông báo, không mock fallback. Giới hạn các lượt gọi trả phí theo lần duyệt tiếp theo.
- Restart container giữ session/cart/order/budget; backup mã hoá, verify và restore vào thư mục mới bằng synthetic data. Không thử restore đè lên volume đang dùng.
- Ghi URL, thời gian, source/template SHA, S3 VersionId, stack/SSM status, image IDs, ca kiểm tra và chi phí thực tế. Không đưa mật khẩu/secret/contact thật vào hồ sơ.

Chỉ sau các bước này mới ghi “AWS và AI thật đã nghiệm thu”. DynamoDB, thanh toán/giao hàng/POS thật, HA và khảo sát người dùng chưa có bằng chứng trong gói chuẩn bị này.
