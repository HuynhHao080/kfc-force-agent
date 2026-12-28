# G11 · Đo thời gian đặt món trên Telegram và web

[Mục 5.14](report-evaluation.md#514-đặt-món-trong-telegram-so-với-trên-web) đã có số thao tác.
Phần thời gian trong [kế hoạch G11](final-plan.md) cần ba người tự đặt món.
Mỗi người đo một lần trên mỗi kênh. Sáu lượt tạo thành ba cặp.

## Trước khi đo

1. Mở [g11-order-timing.html](../../tools/g11-order-timing.html) từ máy bằng Edge hoặc Chrome.
   Nếu đang xem trên GitHub, tải riêng tệp HTML về rồi mở. Không cần cài gói, chạy server hay đăng nhập vào công cụ.
2. Chia ba mã **A, B, C**. Mỗi người dùng cùng một mã trên cả hai kênh.
   Thống nhất thứ tự trước khi đo. Gợi ý A và C bắt đầu bằng Telegram, B bắt đầu bằng web để giảm ảnh hưởng của việc đã quen thao tác.
3. Chọn **Tập thử** và tập bấm, dừng đồng hồ. Có thể tập mà không đặt đơn. Lượt tập không vào bảng.
4. Chốt cùng bản phát hành, quán, loại khách và trạng thái giỏ ban đầu trên cả hai kênh.
   Kiểm tra quyền dùng bot của Hào và Khánh với người phụ trách AWS trước khi đặt.
   Đồng hồ hoạt động ngoại tuyến. Bot Telegram và web AWS vẫn cần mạng và quyền thử đơn của nhóm.

## Cách bấm giờ

Nên nhờ một bạn giữ đồng hồ trên máy khác để người đặt không phải chuyển cửa sổ.
Dùng cùng cách bấm giờ, thiết bị đặt và mạng cho hai lượt của mỗi người.
Mở sẵn bot hoặc web, để giỏ trống. Không tính thời gian mở ứng dụng.

1. Chọn **Đo chính thức**, kiểm tra mã người đo và kênh.
2. Bấm **Bắt đầu** cùng lúc người đặt thực hiện thao tác đầu tiên trên màn hình đã mở.
   Ví dụ, khách mới bấm **Start** trên Telegram. Chọn **1 Burger Tôm**, nhận tại quán.
   Chỉ dùng nút để chọn món. Nhập tên và số giả khi hệ thống hỏi. Không dùng câu lệnh gọi món hay nút đặt lại.
3. Bấm **Đã thấy mã đơn** ngay khi mã đơn hiện trên màn hình. Tính cả thời gian chờ sau khi xác nhận.
   Không cần nhập mã đơn vào công cụ.
4. Đối chiếu hai mốc giờ Việt Nam và bấm **Lưu lượt đo**. Đồng hồ chuyển sang kênh còn thiếu của cùng mã.
   Thực hiện lượt còn lại rồi **Xuất JSON**. Chọn số giây trong bảng để xem lại một lượt đã lưu.

Nếu bấm nhầm, chọn **Bỏ lượt** trước khi lưu. Với lượt đã lưu, nhấn vào số đo rồi chọn **Bỏ lượt đã lưu** và xác nhận.
Thao tác này chỉ bỏ số đo trên máy, không hủy đơn. Nếu chưa thấy mã sau khi gửi đơn, kiểm tra lịch sử trước khi thử lại.
Ghi riêng lý do loại lượt hoặc đo lại. Không chọn lượt nhanh nhất.

## Ghép trên một máy

- Gửi tệp JSON trong nhóm. Tệp có mã người đo, kênh, giờ bắt đầu và giờ thấy mã đơn.
  Giữ riêng các tệp gốc, không đưa JSON hay bảng đối chiếu tên thành viên lên Git hoặc vào báo cáo.
- Chọn **Ghép JSON** và chọn các tệp cùng đợt. Nhập lại cùng một lượt không tạo bản sao.
  Nếu trùng mã và kênh nhưng khác thời gian, hai lượt cùng người chồng giờ hoặc có tệp sai, cả lần ghép bị từ chối.
  Đối chiếu tệp gốc trước khi bỏ lượt sai và ghép lại. Không tự sửa số trong JSON.
- Kiểm tra **3/3 cặp**, sau đó chọn **Xuất CSV**. CSV dùng UTF-8, dấu phẩy tách cột, dấu chấm thập phân.
  Chỉ có mã A/B/C và số giây. Nếu xuất sớm, ô thiếu để trống và không tính vào trung vị.
- Dùng một tab cho mỗi máy. Trình duyệt có thể giới hạn lưu trữ khi mở tệp trực tiếp hoặc đổi đường dẫn.
  Nếu có cảnh báo, xuất JSON trước khi đóng. Với đợt khác, tách hồ sơ trình duyệt và giữ bản sao đợt trước.
- Không để máy ngủ hay chỉnh giờ trong lúc đo. Công cụ kiểm tra thời lượng dưới 60 phút và từ chối nếu hai đồng hồ của máy lệch nhau quá một giây trong lượt.

## Cách đọc kết quả cho mục 5.14

Cột **T − W** bằng thời gian Telegram trừ thời gian web của cùng người.
Số âm nghĩa là Telegram nhanh hơn, số dương nghĩa là web nhanh hơn.
Tính trung vị trên các chênh lệch từng cặp đủ dữ liệu. Khi chỉ có hai cặp, lấy trung bình hai chênh lệch.
Không thay lượt thiếu bằng số 0. Giữ số gốc khi tính rồi mới làm tròn khi viết báo cáo.

Ghi ngày đo, bản phát hành, điều kiện, thứ tự kênh, số cặp hợp lệ và các lượt bị gián đoạn.
Ba thành viên là mẫu nội bộ. Kết quả chỉ mô tả các lượt đã đo và có sai số do bấm giờ bằng tay.
Không suy ra tốc độ từ số thao tác hay dùng dữ liệu kiểm thử làm kết quả thực nghiệm.

## Kiểm tra ngoại tuyến

Từ thư mục gốc chạy `node scripts/test-g11-order-timing.cjs`. Bài kiểm tra dùng thời điểm giả lập và đọc trực tiếp logic trong HTML.
Để thử giao diện, dùng hồ sơ trình duyệt riêng, tập bấm giờ rồi mô phỏng hai lượt cho một mã.
Thử tải lại, ghép hai lần cùng tệp, kiểm tra CSV và thử ghép một tệp sai cùng một tệp hợp lệ. Bảng cũ phải được giữ nguyên.
