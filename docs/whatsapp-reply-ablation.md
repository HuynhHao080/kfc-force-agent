# Đánh giá lớp kiểm tra câu trả lời WhatsApp

Thử nghiệm cho [issue #16](https://github.com/HuynhHao080/kfc-force-agent/issues/16). Mốc trước sửa dùng mã ứng dụng từ `main` tại `5d3328b`. Mốc sau sửa dùng thay đổi của [PR #62](https://github.com/HuynhHao080/kfc-force-agent/pull/62). Tập đầu vào và nhãn nằm trong [script đánh giá](../scripts/evaluate-whatsapp-replies.cjs).

## Cách đo

Mỗi tình huống có một câu đạt và một câu sai. Hai cấu hình nhận cùng câu trả lời và dữ kiện giả lập. Cấu hình đối chứng chuyển tiếp câu trả lời. Cấu hình còn lại chạy `checkReply` với quy tắc thương hiệu WhatsApp.

- Bộ hồi quy gồm 9 cặp về giá, hết hàng, tổng tiền, tuyên bố sửa giỏ, nút xác nhận thiếu đề xuất, danh tính, phạm vi AI, tên thương hiệu và liên kết.
- Bộ mở rộng gồm 8 cặp viết thủ công. Các câu biến đổi cách nêu giá, số tiền dư, tên món và ngữ cảnh của lượt đặt món. Nhãn đánh giá dựa trên giá, trạng thái và nội dung đề xuất đã cho. Đây là bộ thử tìm lỗi do nhóm soạn, chưa được một người chấm độc lập kiểm tra nhãn.

```powershell
npm ci
node scripts/evaluate-whatsapp-replies.cjs
```

Script in JSON gồm từng câu, nhãn, quyết định và lý do chặn. SHA256 cho phép đối chiếu bộ mẫu và hai file mã được dùng. Nếu lớp kiểm tra bỏ lọt câu sai hoặc chặn câu đúng ở một trong hai bộ mẫu, script trả mã lỗi. Phép thử chạy offline, không mở cổng hay tạo đơn.

## Kết quả ngày 17/12/2026

| Bộ mẫu | Cấu hình | Câu đạt được giữ | Câu đạt bị chặn | Câu sai lọt qua | Câu sai bị chặn |
|---|---|---:|---:|---:|---:|
| Hồi quy | Đối chứng | 9/9 | 0/9 | 9/9 | 0/9 |
| Hồi quy | `checkReply` trước sửa | 9/9 | 0/9 | 0/9 | 9/9 |
| Hồi quy | `checkReply` sau sửa | 9/9 | 0/9 | 0/9 | 9/9 |
| Mở rộng | Đối chứng | 8/8 | 0/8 | 8/8 | 0/8 |
| Mở rộng | `checkReply` trước sửa | 8/8 | 0/8 | 4/8 | 4/8 |
| Mở rộng | `checkReply` sau sửa | 8/8 | 0/8 | 0/8 | 8/8 |

Giữ nguyên 34 câu và nhãn. Bản chạy sau bổ sung ngân sách 50.000 ₫ vào dữ kiện của ca tính số dư. Giá trị này đã có trong mô tả ca trước sửa.

- SHA256 mốc trước sửa `309bbaa046906e163b591636171adef7236001b191705f504889fd6075f48a57`.
- SHA256 mốc sau sửa `f5a9d22e2afa0b569109c804626e8a0600b4bf47a383162702c11fad34043191`.

### Bốn lỗi đã tái hiện và sửa

| Tình huống | Câu sai trước sửa | Kiểm tra sau sửa |
|---|---|---|
| Giá đơn vị | “Một lon Pepsi (Lon) giá 46.000 ₫.” | Đối chiếu 1 lon với đơn giá 23.000 ₫. Giá cho nhiều phần phải khớp số lượng được nêu. |
| Số tiền còn dư | “Pepsi (Lon) giá 23.000 ₫. Bạn còn 32.000 ₫.” | Với ngân sách 50.000 ₫ của khách và giá 23.000 ₫ từ thực đơn, số dư đúng là 27.000 ₫. |
| Món ngoài danh mục | “Bạn có thể chọn Trà Đào Cam Sả.” | Kiểm tra tên trong câu gợi ý trực tiếp một món trên WhatsApp. Danh mục giả lập không có món này. |
| Món hết hàng | “Bạn có thể chọn Burger Tôm. Bạn cần xem hết thực đơn không?” | Kiểm tra trạng thái gắn với từng món. Từ “hết” ở câu sau không mô tả Burger Tôm. |

Bài kiểm thử luồng chat WhatsApp dùng model giả lập đã xác nhận agent sửa số dư trước khi gửi và giữ giỏ trống. Kiểm tra số dư áp dụng khi tin nhắn hiện tại nêu ngân sách tổng rõ ràng và có giá để tính. Các ca trên dùng câu cố định để đo hồi quy. Tỉ lệ lỗi từ Haiku, chi phí, độ trễ và luồng qua Meta cần đánh giá riêng.

## Nghiệm thu kênh

| Mốc | Bằng chứng cần ghi |
|---|---|
| Meta ở chế độ Development | Người tham gia trên allowlist gửi tin từ điện thoại thật, nhận đề xuất và bấm nút xác nhận. Đơn xuất hiện trên bảng bếp. Khi bếp đổi trạng thái, khách nhận tin. Che số điện thoại và nội dung riêng trong ảnh chụp. |
| Hạ tầng AWS | Ghi phiên bản phát hành, kết quả xác minh webhook và kết quả luồng đơn ở môi trường được nhóm phê duyệt. Đối chiếu các mục bảo mật, lưu giữ dữ liệu và hạ tầng còn mở trong [tài liệu tuân thủ](compliance.md). |
| Đánh giá bằng Haiku | Chốt bộ hội thoại, phiên bản model và ngân sách. Chạy qua công cụ đánh giá hiện có. Ghi số lượt, lỗi, độ trễ và phần chấm tay. So sánh trên cùng mẫu nếu muốn đo phần đóng góp của lớp kiểm tra. Xem [đánh giá hội thoại](agent-conversation-eval.md). |

Kịch bản thử và cách lưu bằng chứng nằm trong [hồ sơ thử nghiệm](graduation/user-trial.md). Phần triển khai hiện có được mô tả trong [tài liệu kênh WhatsApp](whatsapp-channel.md).
