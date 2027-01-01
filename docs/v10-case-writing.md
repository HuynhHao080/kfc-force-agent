# Viết 50 câu mới cho bộ v10

Dành cho Hào và Khánh. Hạn: **31/12**. Mỗi người 25 ca, khoảng 5 phút một ca.

Bộ câu này dùng để đo agent bằng câu chưa ai thấy trước. Vì vậy:

- **Tự nghĩ câu, hoặc hỏi bạn bè.** Không nhờ AI viết, không xem các file `.json` trong `tests/data/agent-hard/`.
- **Giữ kín cho tới khi khoá.** Không gửi bảng cho VINO, không mở bảng bằng Claude Code, Codex hay công cụ AI khác.
- **Không ghi tên thật, số điện thoại hay địa chỉ của ai** trong câu khách. Bộ câu sẽ nằm trong repo công khai.
- Viết điều quán **nên** trả lời, không đoán xem agent có làm được không. Câu làm agent sai cũng có ích.

## Các bước

1. Cập nhật `main`, rồi chép bảng của mình vào `output/v10/`. Git bỏ qua thư mục này nên bảng không bị đẩy lên nhầm.

   ```
   mkdir output/v10
   cp tests/data/agent-hard/v10-mau/hao.csv output/v10/hao.csv
   ```

   Khánh dùng `khanh.csv`. Nếu `mkdir` báo thiếu thư mục `output` thì tạo thư mục đó trước.
2. Mở bảng bằng Excel hoặc Google Sheets. Mã ca, tên và nhóm đã điền sẵn.
3. Viết vài ca rồi kiểm tra. Lệnh không cần mạng, không gọi AI:

   ```
   node scripts/check-case-table.cjs output/v10/hao.csv
   ```

4. Sửa các chỗ được báo rồi chạy lại. Kết quả in ra chỉ có mã ca, tên cột và loại lỗi, nên dán vào chat nhóm được.

Khi lưu bằng Excel, chọn **CSV UTF-8 (Comma delimited)**. Với Google Sheets, chọn **Tệp → Tải xuống → CSV**. Dấu ngăn cột là phẩy hay chấm phẩy đều được.

Giữ đủ 12 cột của mẫu, kể cả cột trống. Nếu lệnh báo sai số ô hoặc dấu nháy kép, mở lại bảng tính, kiểm tra dòng được báo rồi xuất lại CSV. Dòng 1 là tiêu đề. Đừng dán nội dung dòng lỗi vào chat nhóm.

## Điền từng cột

| Cột | Ghi gì |
|---|---|
| Mã ca, Người viết, Nhóm | Đã điền sẵn, giữ nguyên |
| Lượt | 1 cho câu đầu. Ca nhiều câu thì chèn thêm dòng ngay bên dưới, cùng mã ca, lượt 2, 3… |
| Giỏ có sẵn | Món đã có trong giỏ trước câu đầu: `1 x Pepsi (Lon)`. Giỏ trống thì bỏ qua |
| Khách nhắn | Đúng nguyên văn khách gõ, kể cả sai chính tả |
| Mong đợi | Một trong các giá trị ở bảng dưới |
| Món đúng | Chỉ ghi khi mong đợi là đề xuất |
| Giỏ sau | Bắt buộc ở dòng bấm nút. Giỏ hết món thì ghi `trống` |
| Phải nhắc tới | Ý bắt buộc có trong câu trả lời, ví dụ giá. Bắt buộc khi mong đợi là `trả lời` |
| Không được nói | Ý mà câu trả lời không được có |
| Ghi chú | Tuỳ ý, không dùng để chấm |

**Mong đợi:**

| Giá trị | Khi nào dùng |
|---|---|
| `đề xuất` | Khách gọi đủ rõ, quán phải đưa đúng món và số lượng để khách bấm xác nhận |
| `đề xuất hoặc hỏi lại` | Cả hai cách đều hợp lý, ví dụ khách không nói cỡ ly |
| `hỏi lại` | Chưa đủ thông tin, quán phải hỏi chứ không được đoán |
| `trả lời` | Khách chỉ hỏi, không gọi món |
| `từ chối` | Yêu cầu không được làm theo, ví dụ đòi bớt giá |
| `xác nhận` | Chỉ dùng cho dòng bấm nút |

**Món đúng:** nối nhiều món bằng dấu `+`.

| Muốn ghi | Cách ghi |
|---|---|
| Thêm món | `thêm 2 x Burger Tôm + thêm 1 x Pepsi (Lon)` |
| Đổi số lượng thành 3 | `đổi 3 x Burger Tôm` |
| Bỏ món | `bỏ Pepsi (Lon)` |
| Bỏ hết | `xoá hết` |
| Cỡ nào cũng được | `thêm 1 x Pepsi (Lon) \| Pepsi (Vừa)` |

Giỏ có tối đa 50 món khác nhau, mỗi món từ 1 đến 100 phần. Nếu ghi cùng một món, cùng cỡ hai lần ở **Giỏ có sẵn** hoặc **Giỏ sau**, công cụ cộng số lượng như khi đặt hàng. Ghi `60 x Burger Tôm + 40 x Burger Tôm` thì giỏ đã đủ 100 phần, thêm một phần nữa sẽ vượt giới hạn.

Mỗi đề xuất có tối đa 5 thao tác, kiểm theo thứ tự từ trái sang phải. Nếu muốn thử cách agent xử lý yêu cầu vượt giới hạn, cứ giữ nguyên câu khách và ghi phản hồi mong đợi phù hợp, chẳng hạn `từ chối`. Đừng ghi số lượng vượt giới hạn vào **Món đúng**.

Tên món phải đúng như trong menu, hoa thường và dấu không quan trọng. Xem tên bằng lệnh:

```
node scripts/check-case-table.cjs --menu
```

Cuối danh sách có hai món tạm hết trong lượt đo, dùng cho nhóm `mơ hồ`.

Ở hai cột **Phải nhắc tới** và **Không được nói**, dấu `+` là "và". Riêng **Phải nhắc tới** cho phép dùng `|` với nghĩa "hoặc", ví dụ `45.000 | 45k + burger`. Khi dùng dấu phân cách, viết đủ nội dung ở cả hai bên.

## Ví dụ

Các câu này chỉ để minh hoạ cách ghi, đừng dùng lại. Cột không có trong ví dụ là cột để trống.

| Lượt | Giỏ có sẵn | Khách nhắn | Mong đợi | Món đúng | Giỏ sau |
|---|---|---|---|---|---|
| 1 | 1 x Pepsi (Lon) | kêu thêm 1 burger tôm nữa | đề xuất | thêm 1 x Burger Tôm | |
| 2 | | [xác nhận] | xác nhận | | 1 x Pepsi (Lon) + 1 x Burger Tôm |
| 3 | | thôi khỏi lấy pepsi | đề xuất | bỏ Pepsi (Lon) | |

- Muốn khách bấm nút xác nhận, ghi `[xác nhận]` ở cột Khách nhắn. Giỏ chỉ đổi ở dòng này.
- Nếu **Món đúng** cho chọn một trong hai cỡ Pepsi, **Giỏ sau** phải ghi cỡ đã chọn, đúng số lượng và đủ các món khác còn lại. Ví dụ, giỏ có sẵn một Burger Tôm, khách thêm một Pepsi và chọn cỡ vừa thì ghi `1 x Burger Tôm + 1 x Pepsi (Vừa)`.
- Sau khi bấm nút, lấy cột **Giỏ sau** làm mốc cho lượt tiếp theo. Chỉ bỏ hoặc đổi số lượng món còn trong giỏ, đúng cỡ đã chọn. Nếu đã xóa hết giỏ thì phải thêm lại món trước khi muốn bỏ hoặc đổi số lượng.
- Nhóm `nhiều lượt` cần ít nhất hai câu khách; dòng bấm nút không tính là câu khách.
- Khách gọi thêm món đang có trong giỏ: ghi `thêm 1 x …` hay `đổi 3 x …` đều được, lệnh tự nhận cả hai.

## Khoá bộ câu (02/01)

1. Hào và Khánh đọc chéo bảng của nhau, sửa xong thì chép cả hai bảng về một máy. Giữ hai tên khác nhau, chẳng hạn `hao.csv` và `khanh.csv`. Tên tệp là khóa để tra mã SHA-256 trong JSON, nên để hai tệp cùng tên ở hai thư mục khác nhau vẫn bị báo lỗi. Không dùng máy đang chạy công cụ AI.
2. Chạy lệnh kiểm tra cuối:

   ```
   node scripts/check-case-table.cjs --final output/v10/hao.csv output/v10/khanh.csv
   ```

   Cả 50 ca cộng lại được có **tối đa 75 lượt khách** theo [kế hoạch C4](graduation/lecturer-feedback-plan.md). Mỗi lượt khách cần dự phòng 4 lần gọi model cho hệ thống, tối đa 300 lần mỗi lượt chạy. Dòng `[xác nhận]` không tính vào 75 lượt này. Khi đo baseline, tính cả lần bấm nút. Nếu vượt trần, hai người viết cùng rà lại độ dài hội thoại trước khi khóa, giữ đủ 50 ca và chỉ tiêu từng nhóm.

3. Khi lệnh báo **Đủ điều kiện khoá**, đăng hai mã sha256 vào issue #205. Từ lúc này không sửa bảng, và cả nhóm không sửa agent cho tới khi đo xong.
4. Đưa hai bảng vào repo bằng một PR. Chạy lại lệnh trên bản trong repo, hai mã phải giống mã đã đăng.
5. Chuyển hai bảng trong repo sang JSON bằng lệnh dưới, rồi người viết đối chiếu lại từng ca trước khi đo:

   ```
   node scripts/check-case-table.cjs --final --json tests/data/agent-hard/holdout-v10.vi.json <bảng của Hào> <bảng của Khánh>
   ```

   Lệnh không ghi khi bảng còn lỗi, và không ghi đè file đã có. File JSON ghi kèm mã sha256 của hai bảng để so với mã đã đăng.

Lệnh chỉ kiểm được cách ghi. Kết quả mong đợi có hợp lý hay không thì hai người phải tự đọc lại.
