# Thiết lập tài khoản Meta cho WhatsApp

Checklist cấu hình phía Meta cho nhóm: vai trò thành viên, token, tên hiển thị, số người nhận và việc cần làm khi kết thúc dự án. Cách chạy ứng dụng nằm ở tài liệu khác:

- chạy trên máy: [Demo WhatsApp local](whatsapp-demo-local.md);
- chạy trên AWS: [Chạy trên AWS](whatsapp-channel.md#chạy-trên-aws-stack-ec2-một-tiến-trình) (secret `WhatsAppSecret`, nạp lại cấu hình);
- quy tắc tuân thủ và mã C-…: [compliance.md](compliance.md).

Giao diện Meta hay đổi tên mục; các bước dưới đây mô tả việc cần làm, không cố định tên nút.

**Không dán** access token, App secret, verify token hay danh sách số điện thoại vào chat, issue, PR, Git hay log. Mỗi người tự nhập vào `.env.local` của mình hoặc vào Secrets Manager.

## 1. Vai trò thành viên (C-SEC-4)

- Một người phụ trách phát hành giữ vai trò **Admin** của app "Force Agent Demo".
- Các thành viên khác dùng **tài khoản Meta riêng**, được thêm vào app với vai trò **Developer**. Không dùng chung tài khoản hay mật khẩu.
- Developer đủ để xem cấu hình, trạng thái webhook và gửi thử; không cần Admin.
- Thành viên rời nhóm thì gỡ vai trò ngay.
- Khi mọi thành viên đã có vai trò riêng, đánh dấu mục C-SEC-4 trong [checklist thủ công](compliance.md#checklist-thủ-công).

## 2. Access token (C-SEC-3)

| Môi trường | Token | Ghi chú |
|---|---|---|
| Thử nhanh trên máy một người | Token tạm ở trang API Setup | Hết hạn sau khoảng 24 giờ |
| Môi trường dùng chung, AWS | **System User token** | Bắt buộc theo C-SEC-3 |
| AWS, khi chưa tạo được System User | Token người dùng đã gia hạn (khoảng 60 ngày) | Ngoại lệ tạm thời, ghi ở C-SEC-3 trong [bảng tuân thủ](compliance.md) |

Ngày 19/12/2026 tạo System User bị Meta từ chối ("Lỗi thực hiện truy vấn") vì tài khoản quản trị chưa xong xác thực 2 bước. Cách tạm thời: lấy token người dùng có hai quyền `whatsapp_business_messaging` và `whatsapp_business_management` ở Trình khám phá API Đồ thị, rồi gia hạn ở [trình gỡ lỗi mã truy cập](https://developers.facebook.com/tools/debug/accesstoken/) bằng nút **Gia hạn mã truy cập**. Token này gắn với tài khoản Facebook của người tạo: đổi mật khẩu hoặc rời doanh nghiệp thì token mất hiệu lực. Khi xong 2FA, thay bằng System User token theo các bước dưới.

Tạo System User token:

1. Trong phần cài đặt doanh nghiệp của Meta Business, tạo một **System User** cho dự án. Chọn vai trò thấp nhất mà Meta cho phép tạo token.
2. Gán cho System User này app "Force Agent Demo" và tài khoản WhatsApp của dự án.
3. Tạo token cho app đó với hai quyền `whatsapp_business_messaging` và `whatsapp_business_management`. Chọn thời hạn phủ hết đợt thử và buổi bảo vệ (sau 23/01/2027), rồi ghi ngày hết hạn vào lịch nhóm.
4. Nhập token vào đúng một nơi:
   - chạy trên máy: `WHATSAPP_ACCESS_TOKEN` trong `.env.local`;
   - AWS: trường `accessToken` của secret `WhatsAppSecret`, rồi [nạp lại cấu hình](whatsapp-channel.md#nạp-lại-cấu-hình-whatsapp). Đây là thao tác ghi trên AWS nên cần duyệt.

**Khi token hết hạn hoặc bị thu hồi**, Graph API trả lỗi 190. Ứng dụng không thử lại và ghi hai dòng log:

- `whatsapp_send_failed` với `errorCode: 190` (số người nhận đã che);
- `whatsapp_token_invalid`, trỏ về tài liệu này.

Khách sẽ không nhận được tin trả lời. Cách xử lý: tạo token mới theo các bước trên, cập nhật, nạp lại cấu hình rồi nhắn thử một tin.

**Theo dõi bằng health check:** `/api/health` có trường `whatsappToken`:

- `"invalid"`: lần gửi gần nhất bị Graph API từ chối với lỗi 190;
- `"ok"`: lần gửi gần nhất thành công;
- `"unknown"`: chưa gửi tin nào từ lúc ứng dụng khởi động.

Health check không tự gọi Graph API để dò token, nên token hết hạn chỉ hiện ra sau lần gửi đầu tiên bị từ chối. Trạng thái nằm trong bộ nhớ của tiến trình và về `"unknown"` khi khởi động lại. Health vẫn trả 200 khi token hỏng, vì web và bảng bếp vẫn chạy.

## 3. Tên hiển thị và hồ sơ (C-BR-1, C-BR-7)

- Tên app, tên hồ sơ doanh nghiệp và tên hiển thị đều là **"Force Agent Demo"**.
- Không dùng chữ "KFC", logo, màu nhận diện hay ảnh món của KFC ở tên, ảnh đại diện hoặc hồ sơ.
- Ảnh đại diện: ảnh trung tính do nhóm tự làm, ví dụ chữ "FA" trên nền trơn. Hiện **chưa đặt**.
- Mô tả hồ sơ, ví dụ: "Bản demo đồ án tốt nghiệp. Giá demo, không thanh toán thật." Kèm đường dẫn trang `/privacy` của bản đang chạy.
- Ảnh chụp WhatsApp trong báo cáo giữ nguyên tên "Force Agent Demo" và che số điện thoại (C-DP-6).

## 4. Số người nhận

- Chỉ thêm số của người đã ký [phiếu đồng ý](graduation/participant-consent.md) (C-DP-7). Số test của Meta nhận tối đa 5 số.
- Cùng một danh sách số phải có ở hai nơi:
  - danh sách người nhận của số test trên Meta;
  - `WHATSAPP_TEST_RECIPIENT_ALLOWLIST` (máy) hoặc trường `testRecipientAllowlist` của `WhatsAppSecret` (AWS).
- Danh sách số và phiếu đã ký lưu ngoài repo.

## 5. Kiểm tra trước mỗi buổi thử

- [ ] Token còn hạn (đối chiếu ngày hết hạn đã ghi).
- [ ] Webhook đã verify và đã subscribe trường `messages`.
- [ ] Danh sách người nhận trên Meta khớp với allowlist của ứng dụng.
- [ ] `AI_PROVIDER` và trần lượt gọi Bedrock đúng với phạm vi đã duyệt cho buổi đó.
- [ ] Nhắn thử một tin từ số của người phụ trách và thấy trả lời.

## 6. Kết thúc dự án (C-SEC-7)

Làm sau buổi bảo vệ, theo thời hạn lưu dữ liệu đã ghi trong phiếu đồng ý:

1. Thu hồi System User token và mọi token tạm còn hạn.
2. Gỡ số người thử khỏi danh sách người nhận và tắt webhook.
3. Xoá app Meta, hoặc ít nhất gỡ số test khỏi app.
4. Gỡ vai trò Developer của các thành viên.
5. Xoá các giá trị WhatsApp trong `.env.local` trên mọi máy. Trên AWS, xoá giá trị hoặc xoá secret `WhatsAppSecret` và `WhatsAppVerifySecret`. Stack giữ lại các secret này khi xoá stack, và đây là thao tác AWS nên cần duyệt.
6. Hội thoại tự xoá sau 90 ngày (C-DP-5). Muốn xoá sớm hơn thì làm theo quy trình xoá dữ liệu trong [kênh WhatsApp](whatsapp-channel.md); trên AWS cần duyệt.
7. Ghi ngày hoàn tất vào mục C-SEC-7 trong [checklist thủ công](compliance.md#checklist-thủ-công).
