# Thử tải, tắt đột ngột và khôi phục kho dữ liệu JSON

Đo ngày 27/12/2026 cho mục D1, D2 và D3 của [kế hoạch theo góp ý giảng viên](lecturer-feedback-plan.md). Câu hỏi: kho JSON chịu được bao nhiêu khách, và có mất hay trùng đơn khi máy chủ bị tắt giữa chừng không, và khôi phục được gì khi file hỏng?

## Cách đo

- **Máy đo:** một laptop Ryzen 5 5500U, Windows 11, Node v24.13.0. Máy chủ và khách giả lập chạy chung máy này. **Không đo trên AWS.**
- **Máy chủ:** bản build production (`next start`), một tiến trình, AI giả lập, dữ liệu trong thư mục tạm. Không gọi Bedrock.
- **Mỗi khách:** xem món, thêm món, đổi số lượng, xem giỏ, đặt đơn, rồi gửi lại đúng yêu cầu đặt đơn đó để kiểm chống trùng.
- **Sau mỗi trường hợp,** công cụ đọc file dữ liệu và so với điều khách được báo: đơn bị mất, sai tổng tiền, sai dòng hàng, hai đơn cho một giỏ, hoặc đơn thừa.
- **Đơn có sẵn** là một đơn mẫu được nhân lên, để giống kho đã dùng một thời gian.

Chạy lại:

```bash
npm run build
node scripts/measure-local-store.cjs load  --out output/load.json
node scripts/measure-local-store.cjs crash --out output/crash.json
node scripts/measure-local-store.cjs crash --customers 60 --out output/crash-60.json
node scripts/measure-local-store.cjs crash --orders 1040 --customers 60 --rounds 5 --out output/crash-1040.json
node scripts/measure-local-store.cjs restore --out output/restore.json
node scripts/measure-local-store.cjs restore --orders 12500 --rounds 1 --out output/restore-12500.json
node scripts/measure-local-store.cjs restore --orders 13000 --rounds 1 --out output/restore-13000.json
node --test scripts/test-measure-local-store.cjs
```

## Thử tải (D1)

15/15 trường hợp đạt: 3.780 yêu cầu không lỗi, 630 đơn không mất, không trùng, không sai tiền. Thời gian là p50 / p95 của bước đặt đơn.

| Đơn có sẵn | Cỡ file | 1 khách | 5 khách | 10 khách | 20 khách | 50 khách | Đơn mỗi giây |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 0 | 0,2–0,5 MB | 13 / 31 ms | 57 / 106 ms | 74 / 118 ms | 291 / 499 ms | 719 / 930 ms | 12–16 |
| 500 | 1,0–1,3 MB | 26 / 52 ms | 85 / 131 ms | 173 / 321 ms | 364 / 648 ms | 935 / 1.916 ms | 8–11 |
| 2.000 | 3,5–3,8 MB | 71 / 152 ms | 282 / 623 ms | 444 / 1.603 ms | 1.398 / 2.700 ms | 3.196 / 5.424 ms | 2–3 |

- **Kho lớn thì chậm.** Mỗi lần ghi phải viết lại cả file, và các lần ghi xếp hàng sau một khoá. "Đơn mỗi giây" tính cho cả sáu bước của một khách, không riêng bước đặt đơn.
- **Bước chậm nhất không phải là đặt đơn.** Với 2.000 đơn và 50 khách, đổi số lượng và xem giỏ có p95 khoảng 9,6 giây.
- **Suy ra cho demo:** vài khách cùng lúc trên kho vài trăm đơn thì nhanh. Hàng nghìn đơn cùng hàng chục khách thì cần cơ sở dữ liệu.

## Tắt đột ngột (D2)

Khi các khách đang đặt đơn, công cụ chờ có đơn đầu tiên được xác nhận, đợi thêm ngẫu nhiên 0–1,5 giây, rồi giết tiến trình máy chủ. Sau đó nó đọc file, mở lại máy chủ, và cho những khách chưa nhận trả lời gửi lại đúng yêu cầu cũ. Một lần chỉ tính là đạt khi có đơn được xác nhận trước lúc tắt, file đọc được, và không có đơn mất, trùng hay sai tiền.

| | 10 khách | 60 khách | 60 khách, chạy bổ sung |
|---|---:|---:|---:|
| Đơn có sẵn lúc bắt đầu | 500 | 500 | 1.040 |
| Số lần tắt | 30 | 30 | 5 |
| **Đạt** | **30** | **28** | **5** |
| Tắt khi còn khách chờ trả lời | 8 | 28 | 5 |
| Tắt đúng lúc đang ghi file tạm | 1 | 4 | 2 |
| Đơn đã lưu nhưng khách chưa nhận trả lời | 2 | 4 | 0 |
| Đơn đã xác nhận bị mất, đơn trùng, đơn sai tiền | 0 | 0 | 0 |
| Thời gian mở lại (giữa / lâu nhất) | 3,5 / 8,2 giây | 2,8 / 25,1 giây | 2,7 / 3,1 giây |

- **Đợt 10 khách là phép thử yếu:** 22/30 lần, cả 10 khách đã đặt xong trước khi máy chủ bị tắt. Vì vậy có thêm đợt 60 khách.
- **File dữ liệu luôn đọc được,** kể cả 7 lần tắt giữa lúc ghi, vì file chính chỉ được thay khi file tạm đã ghi xong.
- **Gửi lại không sinh đơn trùng.** Sáu đơn đã lưu mà khách chưa nhận trả lời đều được trả lại đúng đơn cũ.

**Hai lần không đạt (lần 10 và 11 của đợt 60 khách):** trong 30 giây không có đơn nào được xác nhận, nên hai lần này không chứng minh được gì. Dữ liệu vẫn đọc được, 540 đơn đã xác nhận trước đó còn đủ và đúng tiền. Mở lại máy chủ cũng mất 25,1 và 19,8 giây, dù lúc đó không có khách. Từ lần 12, mọi thứ trở lại bình thường trên cùng file dữ liệu.

**Nguyên nhân chưa xác định.** Máy đo có thể bị nghẽn tạm thời, nhưng không có số liệu CPU hay ổ đĩa lúc đó để chứng minh. Đã thử hai cách mà không tái hiện được: chạy 60 khách trong 26 giây (không yêu cầu nào lỗi, không kết nối nào bị kẹt), và chạy bổ sung 5 lần ở cùng cỡ kho.

## Sao lưu và khôi phục (D3)

Mỗi vòng dùng đúng công cụ `scripts/local-data.cjs` trong [hướng dẫn sao lưu](../local-backup.md), chạy với máy chủ thật:

1. 10 khách đặt đơn. Dừng máy chủ, sao lưu có mã hoá, mở lại.
2. Mỗi khách đặt thêm một đơn. Tắt máy chủ rồi cắt mất nửa file dữ liệu.
3. Khôi phục sang thư mục mới, mở lại máy chủ, rồi kiểm đơn, cho khách xem lại đơn cũ, gửi lại yêu cầu cũ và đặt đơn mới.

Thời gian là giá trị giữa của 3 vòng; riêng 12.500 đơn chạy một vòng.

| Đơn có sẵn | Cỡ file | Ngừng để sao lưu | Khôi phục đến khi chạy lại | Đơn trước lúc sao lưu | Đơn đặt sau lúc sao lưu | Vòng đạt |
|---:|---:|---:|---:|---|---|---:|
| 500 | 0,92 MB | 1,9 giây | 1,9 giây | còn đủ | mất hết | 3/3 |
| 2.000 | 3,41 MB | 2,1 giây | 2,1 giây | còn đủ | mất hết | 3/3 |
| 10.000 | 16,72 MB | 2,5 giây | 2,8 giây | còn đủ | mất hết | 3/3 |
| 12.500 | 20,92 MB | 2,9 giây | 3,1 giây | còn đủ | mất hết | 1/1 |
| 13.000 | 21,76 MB | — | — | — | — | **không sao lưu được** |

- **Đơn có trước lúc sao lưu:** cả 10 vòng, file khôi phục giống từng byte với lúc sao lưu. Khách cũ vẫn xem được đơn, gửi lại yêu cầu cũ nhận lại đúng đơn cũ, và đặt được đơn mới.
- **Lượng dữ liệu có thể mất là mọi thứ ghi sau lần sao lưu cuối.** Mã nguồn không có lịch sao lưu tự động, nên con số này tuỳ vào lần cuối có người chạy lệnh. Khách vẫn giữ lời báo "đã đặt" của những đơn bị mất, nên sau khi khôi phục, nhân viên phải đối chiếu với tin nhắn đã gửi.
- **Thời gian trên chỉ tính phần máy làm.** Phát hiện sự cố, tìm bản sao và nhập mật khẩu là việc của người trực, không đo ở đây.
- **File hỏng không bị ghi đè.** Thử mở máy chủ trên file bị cắt ở 4 cỡ kho: ứng dụng không phục vụ được trong 8 giây chờ, và file hỏng giữ nguyên.

**Giới hạn tìm thấy:** công cụ sao lưu từ chối file lớn hơn 20 MiB (20,97 MB), tương đương khoảng 12.500 đơn mẫu trong phép thử này. Nó báo lỗi và không tạo bản sao, nhưng ứng dụng không tự cảnh báo khi kho gần chạm mức đó. Chưa sửa, vì kho demo nhỏ hơn mức này nhiều.

## Hai lỗi của chính phép đo, đã sửa

1. **Lượt tắt đầu tiên báo 30/30 đạt nhưng không có đơn nào được đặt,** vì máy chủ bị tắt quá sớm. Kết quả đó bị bỏ. Công cụ giờ chờ có đơn, và lần nào không có đơn thì không đạt.
2. **Lượt tải đầu tiên có 20/240 yêu cầu lỗi** ở trường hợp 2.000 đơn, 50 khách. Nguyên nhân: Node đóng kết nối rảnh sau 5 giây, đúng lúc khách dùng lại kết nối đó. Thử lại 300 yêu cầu, hai lần mỗi cách: tăng thời gian giữ kết nối lên 70 giây thì 0 lỗi, mở kết nối mới cho từng yêu cầu cũng 0 lỗi. Công cụ dùng cách thứ hai, nên bảng trên không đo ảnh hưởng của việc dùng lại kết nối.

Lỗi thứ hai có thể xảy ra giữa proxy và ứng dụng trên AWS khi máy chủ chậm. **Chưa kiểm trên AWS**, và mã ứng dụng chưa đổi.

## Giới hạn

- Giết tiến trình không giống mất điện. Kho ghi ra file tạm rồi đổi tên, nhưng không gọi `fsync`, nên chưa chứng minh được dữ liệu còn nguyên khi mất điện.
- Mỗi trường hợp tải chạy một lượt, 40–50 đơn. Khách giả lập dùng chung CPU với máy chủ, nên thời gian chỉ để so sánh các trường hợp với nhau.
- Đơn có sẵn là bản sao của một đơn, không đa dạng như đơn thật.
- Diễn tập khôi phục chạy trên cùng một máy, cùng phiên bản ứng dụng. Chưa thử mất cả ổ đĩa, chuyển bản sao sang máy khác, hay khôi phục trên AWS ở bản đang chạy.
- Chưa đo nhiều tiến trình; kho JSON chỉ thiết kế cho một tiến trình.
