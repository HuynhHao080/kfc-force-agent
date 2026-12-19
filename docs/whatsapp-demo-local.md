# Demo WhatsApp thật chạy trên máy local

Mục tiêu: khách dùng điện thoại thật nhắn số WhatsApp test của Meta và đặt trọn một đơn. Đơn lên bảng bếp, và khách nhận tin báo trạng thái. App chạy trên máy, webhook mở ra internet qua Cloudflare Tunnel. Bản này chưa dùng AWS; bản pilot AWS chạy cùng mã trên EC2 (mục D của [kế hoạch](graduation/final-plan.md)).

Luồng: điện thoại → Meta Cloud API → `https://<tunnel>/api/channels/whatsapp/webhook` → app local (hàng đợi trong tiến trình → agent → giỏ/đơn) → Graph API → điện thoại. Chi tiết kỹ thuật ở [kênh WhatsApp](whatsapp-channel.md).

## 1. Tạo app trên Meta (người phụ trách tự làm)

Giao diện Meta có thể đổi tên mục; các bước chính:

1. Vào developers.facebook.com, tạo app loại **Business**, rồi thêm sản phẩm **WhatsApp**.
2. Mở **WhatsApp → API Setup**. Meta cấp sẵn một **số test** miễn phí.
3. Ở mục "To", thêm **số điện thoại của người đã đồng ý tham gia thử nghiệm** (tối đa 5 số) và nhập mã xác minh Meta gửi tới số đó. Giữ app và hồ sơ thử nghiệm dưới tên **Force Agent Demo**. Xem [quy trình xin đồng ý](graduation/participant-consent.md).
4. Ghi lại 3 giá trị, **không dán vào chat, issue hay Git**:
   - **Temporary access token**, ở trang API Setup. Token này hết hạn sau khoảng 24 giờ; demo dài ngày thì tạo token của System User.
   - **Phone number ID** của số test, là dãy số, không phải số điện thoại.
   - Phiên bản Graph API trong lệnh `curl` mẫu trên trang, dạng `vNN.N`.
5. Mở **App settings → Basic** và ghi lại **App secret**.

## 2. Cấu hình `.env.local`

Tạo hai chuỗi ngẫu nhiên (mỗi lệnh in một chuỗi):

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Thêm vào `.env.local`. File này đã nằm trong `.gitignore`; không commit.

```dotenv
# Dữ liệu demo riêng, không đụng dữ liệu khác
PERSISTENCE_DRIVER=local
LOCAL_DATA_DIR=.local/whatsapp-demo
# Thực đơn KFC từ snapshot trong repo và đặt đơn xuống bếp
KFC_CATALOG=kfc
KFC_PURCHASE_ASSISTANT=0
# Lần thử đầu: AI mock, miễn phí
AI_PROVIDER=mock

WHATSAPP_VERIFY_TOKEN=<chuỗi ngẫu nhiên 1>
WHATSAPP_APP_SECRET=<App secret>
WHATSAPP_ACCESS_TOKEN=<access token>
WHATSAPP_PHONE_NUMBER_ID=<phone number ID>
WHATSAPP_GRAPH_VERSION=<vNN.N>
CHANNEL_ID_SECRET=<chuỗi ngẫu nhiên 2, tối thiểu 32 ký tự; giữ cố định>
CHANNEL_QUEUE_DRIVER=local
WHATSAPP_ENV=test
WHATSAPP_TEST_RECIPIENT_ALLOWLIST=<số người thử đã đồng ý, chỉ chữ số; nhiều số ngăn bằng dấu phẩy>
WHATSAPP_INBOUND_OPEN=0
WHATSAPP_ALLOW_TEMPLATES=0
```

Webhook trả 503 khi thiếu cấu hình bắt buộc. Với cấu hình trên, để `WHATSAPP_PILOT_ALLOWLIST` trống để cổng đầu vào dùng cùng danh sách số với cổng gửi tin. Chỉ lưu danh sách số trong cấu hình riêng.

## 3. Chạy app và mở tunnel

```powershell
npm run admin:setup          # đặt mật khẩu admin cho bảng bếp (lần đầu)
npm run build
npx next start -p 3110       # chạy bản build: ổn định hơn next dev khi truy cập qua tunnel
```

Ở cửa sổ khác:

```powershell
cloudflared tunnel --url http://localhost:3110
```

`cloudflared` in ra một URL `https://<tên ngẫu nhiên>.trycloudflare.com`. URL này đổi mỗi lần chạy lại tunnel, nên lần nào chạy lại cũng phải cập nhật trên Meta.

## 4. Nối webhook trên Meta

1. Mở **WhatsApp → Configuration → Webhook → Edit**.
2. Điền:
   - Callback URL: `https://<tunnel>/api/channels/whatsapp/webhook`
   - Verify token: đúng giá trị `WHATSAPP_VERIFY_TOKEN`
3. Bấm **Verify and save**. App trả `hub.challenge` khi token khớp.
4. Ở **Webhook fields**, bật **Subscribe** cho `messages`.

## 5. Kịch bản thử (AI mock trước)

**Điều kiện để tin từ điện thoại thật về được webhook:** lần thử ngày 03/12/2026, app ở chế độ Development nhận được tin mẫu gửi từ trang Meta nhưng không nhận tin nhắn từ điện thoại thật. Cần publish app trước. Meta đòi một URL chính sách quyền riêng tư công khai và cố định, nên không dùng được URL tunnel đổi mỗi lần chạy; dùng trang `/privacy` của bản chạy trên AWS hoặc một trang công khai khác có cùng nội dung (xem [kênh WhatsApp](whatsapp-channel.md)). Bấm publish là việc của người phụ trách app Meta. Ngày 19/12/2026 app Force Agent Demo đã được phát hành (Live), dùng trang `/privacy` của stack AWS làm URL chính sách và URL hướng dẫn xoá dữ liệu; webhook trỏ về stack AWS.

1. Từ điện thoại đã thêm ở bước 1.3, nhắn số test, ví dụ "thêm 2 pepsi". Khách phải nhắn trước: WhatsApp chỉ cho cửa hàng trả lời tự do trong 24 giờ kể từ tin gần nhất của khách.
2. Nhận tin đề xuất kèm nút **Xác nhận thao tác** / **Bỏ qua**. Bấm Xác nhận → nhận tổng giỏ và nút **Chốt đơn**.
3. Chốt đơn: chọn nhận tại quán hoặc giao hàng → tên → (địa chỉ) → xem lại → **Đặt đơn** → nhận mã đơn.
4. Mở `http://localhost:3110/admin` trên máy. Đơn nằm trên bảng bếp ở trạng thái CONFIRMED. Chuyển sang Đang chuẩn bị, rồi Sẵn sàng; mỗi lần đổi, điện thoại nhận tin.
5. Tab **09 Hội thoại**: thử **Tiếp quản**, nhắn khách, rồi **Trả lại AI**.
6. Bấm Đặt đơn hai lần: vẫn chỉ có một đơn.

### Thử mở lại bước chốt đơn

- Trong lúc nhập địa chỉ hoặc xem lại đơn, bấm **Chốt đơn** lần nữa. Bot tiếp tục bước đang làm và giữ thông tin đã nhập. Bản nháp vẫn hết hạn sau 30 phút tính từ lần bắt đầu.
- Sau khi chọn giao hàng, bấm **Nhận tại quán** từ tin nhắn cũ. Bản nháp vẫn giao hàng. Để đổi cách nhận, bấm **Huỷ chốt đơn** rồi chọn lại.
- Khi giỏ thay đổi, bấm nút **Đặt đơn** cũ để nhận bản xem lại mới. Bấm lại nút cũ khi giỏ và giá giữ nguyên chỉ gửi lại bản hiện hành. Dùng nút của bản hiện hành để đặt đúng một đơn.

## 6. Bật Haiku thật (khi đã duyệt số lượt)

```dotenv
AI_PROVIDER=bedrock
KFC_AGENT_MODE=tools
BEDROCK_MODEL_ID=global.anthropic.claude-haiku-4-5-20251001-v1:0
AWS_REGION=ap-southeast-1
AWS_PROFILE=<profile AWS của bạn>
BEDROCK_DAILY_REQUEST_LIMIT=<số lượt đã duyệt>
```

Một tin cần lập phương án có thể dùng đến 4 lượt gọi model trong chế độ tools. Agent trả lỗi có kiểm soát khi hết trần.

## 7. Bằng chứng và dữ liệu cá nhân

- Chụp màn hình điện thoại (che số điện thoại) và bảng bếp. Ghi kết quả vào mục "Thử với Meta thật" của [kênh WhatsApp](whatsapp-channel.md).
- Log của app chỉ ghi số đã che. Không đưa token, App secret, số điện thoại hay nội dung chat thật vào Git.
- Xong thì tắt tunnel. Token, vai trò thành viên và việc cần làm khi kết thúc dự án: xem [thiết lập Meta](whatsapp-setup.md).

## Giới hạn

- Mọi thứ chạy trong một tiến trình (hàng đợi trong bộ nhớ, dữ liệu JSON local). Tắt app khi còn tin đang chờ gộp thì mất các tin đó.
- Số test của Meta chỉ nhắn được tới tối đa 5 số đã đăng ký; mở cho khách bất kỳ cần số thật đã xác minh doanh nghiệp.
- Bản này chạy trên máy local qua tunnel. Bản pilot AWS chạy cùng mã trong một tiến trình trên EC2 (xem [kiến trúc](graduation/architecture.md#kênh-whatsapp-issue-16)); API Gateway, Lambda, SQS và Step Functions chỉ là hướng mở rộng.
