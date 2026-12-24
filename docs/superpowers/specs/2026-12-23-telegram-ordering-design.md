# Thiết kế: đặt món trọn vẹn trong Telegram

Ngày 23/12/2026. Trạng thái: người dùng đã duyệt hướng A trong chat. PR 1 (#162) đã code, test offline với Bot API giả và phát hành lên AWS cùng ngày. Phần đã thử với bot thật: [kênh Telegram](../../telegram-channel.md#đã-thử-với-bot-thật).

## Mục đích

Meta đang chặn tin trả lời trên WhatsApp, nên Telegram thành kênh demo chính. Người xem phải thấy một khách đặt được món từ đầu tới cuối trong chat, nhờ AI, mà không mở app hay website của cửa hàng.

**Đạt khi:** khách mới bấm *Start*, đặt một đơn và nhận tin báo trạng thái mà chỉ phải gõ chữ khi muốn; khách cũ đặt lại đơn trước mà không gõ gì.

**Không làm:**
- Không đổi prompt, công cụ, luật hay câu trả lời của AI. Số đo ở chương 5 vẫn dùng được.
- Không thêm đường ghi giỏ hay tạo đơn mới. Nút chọn món cũng tạo *đề xuất* và chờ **Xác nhận thao tác** như AI.
- Không gửi ảnh món (C-BR-6), không xưng là KFC (C-BR-1, C-BR-2, C-BR-7), không thanh toán.
- Không xin vị trí: đổi toạ độ thành địa chỉ phải gửi vị trí của khách cho dịch vụ bản đồ bên ngoài. **Đã đổi ngày 24/12:** bot xin vị trí ở bước chọn quán và tự tính khoảng cách, không dùng dịch vụ ngoài; xem [thiết kế chọn quán](2026-12-24-telegram-store-picker-design.md).
- Không đổi hành vi của WhatsApp và web chat, trừ một lỗi sửa chung ở quy tắc 9.
- Không sửa giỏ bằng nút (bớt, xoá từng món): khách nhắn "bỏ 1 pepsi", AI xử lý. **Đã đổi ngày 24/12,** xem [phần bổ sung](#bổ-sung-ngày-2412-bỏ-món-và-đặt-lại-nhanh).

## Các cách đã cân nhắc

| Cách | Được | Mất |
|---|---|---|
| **A. Hoàn thiện trong chat, rồi đưa lên AWS (đã chọn)** | Đúng ý "không cần vào app hay web"; dùng lại toàn bộ luồng xác nhận | Hai PR, một lần phát hành |
| B. Chỉ đưa bot hiện tại lên AWS | Nhanh nhất | Vẫn phải gõ lại số điện thoại, nút cũ còn nguyên, không có thực đơn bằng nút |
| C. Mini App trong Telegram | Giao diện như app | Khách quay lại dùng app; phần AI bị che khuất; dễ trễ hạn 15/01 |

PR 1 (tài liệu này): trải nghiệm trong chat, chạy local. PR 2: webhook trên AWS, thiết kế riêng, cần duyệt riêng.

## Khách thấy gì

```text
Khách  bấm Start
Bot    (thông báo demo và dữ liệu, như hiện tại, chỉ lần đầu)
Bot    Bạn muốn đặt món gì? Nhắn như nói chuyện, ví dụ "cho 2 pepsi lon", hoặc chọn:
       [Xem thực đơn] [Giỏ hàng]
       [Đơn của tôi]  [Đặt lại đơn gần nhất]      ← chỉ khi đã có đơn

Khách  [Xem thực đơn]                               (tin trên đổi thành danh mục)
Bot    Chọn nhóm món:  [Ưu Đãi] [Món Mới] …
Khách  [Thức Uống & Tráng Miệng]
Bot    Thức Uống & Tráng Miệng (trang 1/3)
       [Pepsi (Lon) · 20.000 ₫] …
       [Trước] [Sau]  [Nhóm món]
Khách  [Pepsi (Lon) · 20.000 ₫]
Bot    Thêm 1 × Pepsi (Lon): 20.000 ₫
       Giá demo, chưa thanh toán.
       [• 1 •] [2] [3] [4] [5]
       [Xác nhận thao tác]
       [Chọn món khác] [Bỏ qua]
Khách  [2] → [Xác nhận thao tác]
Bot    Đã thêm … Tổng cộng 40.000 ₫                 (cùng tin đó, nút cũ mất)
       [Chốt đơn] [Thêm món]
```

Chốt đơn thêm hai điểm:
- **Bước số điện thoại:** bàn phím có nút *Gửi số điện thoại của tôi*. Vẫn gõ số được.
- **Sau khi đặt đơn:** hỏi *Lưu cho lần sau*. Lần sau khách thấy tên, số, địa chỉ đã lưu với ba nút *Dùng thông tin này*, *Nhập thông tin khác*, *Xóa thông tin đã lưu*.

Lệnh trong menu của bot: `/start`, `/menu`, `/giohang`, `/donhang`, `/trogiup`. Lệnh lạ trả hướng dẫn, không gọi AI.

## Quy tắc

1. **Chọn món bằng nút là một đề xuất.** Máy chủ lấy tên, giá và tình trạng món theo mã trong nút; tạo đề xuất với mã, hạn 15 phút, chữ ký giỏ và chữ ký thực đơn như đề xuất của AI. Chỉ *Xác nhận thao tác* mới đổi giỏ. Bấm số lượng khác tạo đề xuất mới, nút cũ hết hiệu lực.
2. **Ngân sách khách đã nêu (R-BUDGET-01), giới hạn 100 phần (R-CART-04) và món hết (R-SOLDOUT-01)** áp dụng cho nút như cho AI.
3. **Đặt lại** dùng kiểm tra của `ReorderService` (đúng chủ đơn, giỏ đang trống, món còn bán) rồi tạo đề xuất theo giá hiện tại.
4. **Nút xem không gọi AI** và không tính vào giới hạn lượt AI. Xem không làm mất đề xuất đang chờ; chọn món thì thay đề xuất đó.
5. **Tin được bấm:** với bước xem, chọn và xác nhận, câu trả lời thay nội dung tin đó. Với *Đặt đơn*, bản xem lại được giữ làm biên nhận, chỉ gỡ nút. Sửa tin không được thì gửi tin mới; khách không bao giờ mất câu trả lời.
6. **Số điện thoại chia sẻ** chỉ nhận khi là số của chính người gửi, là số Việt Nam và đang ở bước hỏi số. Ngoài ra không lưu. Số không vào log, lịch sử chat hay prompt.
7. **Lưu thông tin nhận hàng** chỉ khi khách bấm *Lưu cho lần sau*. Lưu trong trạng thái hội thoại, nên bị xoá cùng "xóa dữ liệu" (C-DP-3) và lịch 90 ngày (C-DP-5). Trang quản trị không hiện.
8. **"Đang nhập…"** chỉ hiện khi đã qua mọi cổng tuân thủ và đang chờ AI. Lỗi của tín hiệu này không ảnh hưởng lượt tin.
9. Gõ "huỷ chốt đơn" có tác dụng như nút. Trước đây ở bước hỏi tên, câu này bị hiểu là tên người nhận. Trên WhatsApp cũng vậy, khi đang có bước chốt đơn dở.

## Bổ sung ngày 24/12: bỏ món và đặt lại nhanh

**Vì sao đổi.** Đặt thử trọn đơn trên bot AWS cho thấy hai chỗ vướng:

- Muốn bỏ món, khách chỉ có cách nhắn cho AI. Câu này tốn lượt gọi model, và khi AI hết lượt trong ngày thì khách không bỏ được món. Giỏ có món vừa hết cũng kẹt như vậy ở bước chốt đơn.
- Đặt lại đơn cũ cần 8 thao tác, vì khách phải gọi `/start` hoặc `/donhang` trước.

```text
Khách  [Giỏ hàng]
Bot    Giỏ hàng của bạn: 3 × Pepsi (Lon) … Tạm tính: 60.000 ₫
       [Chốt đơn] [Thêm món]
       [Bỏ Pepsi (Lon)]                             (mỗi món một nút, 8 món một trang)
Khách  [Bỏ Pepsi (Lon)]
Bot    Giỏ đang có 3 × Pepsi (Lon). … Giỏ sau khi đổi: 0 ₫
       [• Bỏ hết •] [Giữ 1] [Giữ 2]                 (món chỉ có 1 phần thì không có hàng này)
       [Xác nhận thao tác]
       [Bỏ qua]
```

10. **Bớt món bằng nút là một đề xuất** như quy tắc 1, và chỉ làm giỏ nhỏ đi. Dòng không còn trong giỏ, dòng của giỏ khác, hoặc số giữ lại không nhỏ hơn số đang có thì bị từ chối; khách được mời mở lại giỏ.
11. **Bớt món luôn được phép,** kể cả khi món đã hết hoặc giỏ đang vượt ngân sách (R-BUDGET-01).
12. **Giỏ có món vừa hết:** tin báo ở bước chốt đơn kèm nút *Bỏ món*.
13. **Tin báo đơn hoàn tất có nút *Đặt lại đơn này*.** Bấm nút thì áp dụng quy tắc 3 trong một tin mới; tin báo được giữ lại, chỉ gỡ nút. Đặt lại cả đơn còn 6 thao tác khi khách đã lưu thông tin nhận hàng.

**Vẫn không làm:** không tăng số lượng ngay trong giỏ (khách chọn lại món đó trong thực đơn), không đổi WhatsApp và web chat.

**Giới hạn:** giỏ đang có món thì *Đặt lại đơn này* bị từ chối như quy tắc 3, và nút trong tin báo đã gỡ; khách đặt lại từ `/donhang`.

## Phần để người làm quyết

Tên hàm, chia file, số món mỗi trang (chọn 8), câu chữ của hướng dẫn. Câu chữ mới do người dùng duyệt trong PR.

## Kiểm tra

- Test offline với Bot API giả: từng quy tắc ở trên, kèm trường hợp sai (nút của khách khác, số của người khác, món vừa hết, sửa tin lỗi).
- Test WhatsApp và tuân thủ giữ nguyên, phải xanh.
- `npm run check`. Thử với bot thật là bước của người dùng, cần token mới.

## Tài liệu phải sửa cùng

`/privacy`, `docs/compliance.md` mục 6.1b, `docs/graduation/participant-consent.md` (thông tin nhận hàng đã lưu, nút chia sẻ số), `docs/telegram-channel.md`. Kế hoạch, slide và trang giới thiệu đổi kênh demo chính sau PR 2, khi Telegram đã chạy trên AWS.
