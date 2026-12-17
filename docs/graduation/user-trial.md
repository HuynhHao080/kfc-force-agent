# Thử nghiệm với người dùng: kịch bản và phiếu khảo sát

Tài liệu cho đợt thử Force Agent Demo qua WhatsApp với 5 người tham gia, trên bản AWS. Đợt thử là phần đánh giá cuối của khóa luận, gồm hai phần:

- **Kịch bản cố định** (T1–T6): mọi người làm cùng nhiệm vụ, để so được kết quả giữa người này và người khác.
- **Dùng tự do** (T7): người tham gia đặt món theo cách họ vẫn nhắn tin.

Sau đó người tham gia trả lời phiếu khảo sát. Chỉ mời người đã gửi phiếu đồng ý và đã có số trong allowlist ([phiếu đồng ý](participant-consent.md)).

Ứng dụng pilot đã có trên AWS. Lần kiểm tra ngày 18/12/2026, stack ở trạng thái `UPDATE_COMPLETE` và `/api/health` phản hồi `ok`. Yêu cầu kiểm tra webhook không có chữ ký trả `503 Not configured`. Nghiệm thu bằng số WhatsApp test thật và đợt thử với 5 người vẫn đang chờ. Xem [tiến độ của #16](https://github.com/HuynhHao080/kfc-force-agent/issues/16).

## 1. Đo gì

| Câu hỏi | Đo bằng | Nguồn |
|---|---|---|
| Người dùng có tự đặt được đơn qua chat không? | Tỉ lệ hoàn thành từng nhiệm vụ: tự làm được, cần trợ giúp, không làm được | Phiếu ghi, bảng bếp |
| Mất bao lâu, bao nhiêu tin? | Thời gian và số tin của người tham gia, từ tin đầu tới khi đơn lên bảng bếp | Tab Hội thoại, giờ đơn trên bảng bếp |
| Trợ lý hiểu đúng tới đâu? | Số lần đề xuất sai phải sửa hoặc bấm "Bỏ qua"; số lần hỏi lại không cần thiết; số câu "chưa hiểu" | Phiếu ghi, tab Hội thoại |
| Có lỗi nghiêm trọng không? | Số lỗi S1–S5 (mục 5). Kỳ vọng bằng 0 | Phiếu ghi, đối chiếu bảng bếp |
| Người dùng thấy dễ dùng không? | Điểm SUS (10 câu) và 9 câu riêng về trợ lý | Phiếu khảo sát |
| Điều gì tốt, điều gì cần sửa? | Câu trả lời mở và ghi chú quan sát | Phiếu khảo sát, phiếu ghi |

Với 5 người, kết quả chỉ mô tả đợt thử này, không suy rộng ra người dùng nói chung. Báo cáo ghi số đếm (ví dụ 4/5), trung vị và khoảng, không ghi phần trăm như thể là mẫu lớn.

## 2. Chuẩn bị

### Một lần, trước người tham gia đầu tiên

1. Hệ thống đã triển khai và nghiệm thu trên AWS, gồm cả các dòng trong bảng Phần 3 của [phiếu đồng ý](participant-consent.md).
2. Chạy thử nội bộ ở local với AI mock. Trên AWS, dùng số test đã được phép để chạy ca đổi món bên dưới. Sau khi ca này đạt và có đủ hạn mức đã duyệt, chạy thử đủ T1–T7 với Haiku để đo lại thời gian và số lượt gọi model (mục 7).
   - Allowlist tối đa 5 số. Nếu số của chủ dự án đang chiếm một chỗ, sau khi chạy thử thì gõ "xóa dữ liệu" rồi gỡ số đó khỏi allowlist, trước khi thêm người tham gia thứ 5.
3. Tạo Google Form khảo sát từ mục 6: tắt thu email, và đặt mọi câu SUS và câu B là bắt buộc.
4. Lập lịch trong giờ mở cửa dựa trên lượt gọi còn lại và chi phí đã duyệt (mục 7).

### Nghiệm thu nội bộ luồng đổi món

Sau khi bản AWS đã phát hành có cả [kiểm tra nút chốt đơn cũ](https://github.com/HuynhHao080/kfc-force-agent/pull/67) và [đổi món bằng một lần xác nhận](https://github.com/HuynhHao080/kfc-force-agent/pull/68), dùng số WhatsApp test trong allowlist. Bắt đầu với giỏ trống, kiểm tra cả hai món có sẵn và chọn đúng kích cỡ đang bán. Nếu webhook chưa được Meta xác minh hoặc số test chưa nhận được tin trả lời, ghi tình trạng rồi dừng ca chạy. Xem [cấu hình kênh](../whatsapp-channel.md).

| Bước | Kết quả cần đối chiếu |
|---|---|
| 1. Thêm 2 Pepsi và xác nhận thao tác. Chọn **Chốt đơn**, nhận tại quán và dừng ở màn xem lại. | Màn xem lại có đúng 2 Pepsi. Chưa có đơn cho lần thử này trên bảng bếp. |
| 2. Nhắn **Đổi Pepsi sang khoai tây chiên**. Khi đề xuất mới xuất hiện, thử bấm **Đặt đơn** trên tin xem lại cũ. | Bot hiện một đề xuất đổi cả 2 phần, có tổng giỏ dự kiến. Nút đặt đơn cũ đưa khách về đề xuất đang chờ. Bảng bếp vẫn chưa có đơn. |
| 3. Bấm **Xác nhận thao tác** một lần. Quay lại bước **Chốt đơn** và xem bản mới. | Bản xem lại có đúng 2 phần khoai tây chiên. Đối chiếu tiền món với đề xuất đã xác nhận và kiểm tra các khoản giảm nếu có trong báo giá cuối. |
| 4. Bấm **Đặt đơn** trên bản mới, rồi bấm lại chính nút đó. | Cả hai lượt đều dẫn đến cùng mã đơn. Bảng bếp chỉ có một phiếu `CONFIRMED` tương ứng, nhận tại quán và đúng món, số lượng đã duyệt. |
| 5. Trên bảng bếp, chuyển đơn thử sang `PREPARING`. | Điện thoại test nhận thông báo đang chuẩn bị với cùng mã đơn. |

Phiếu nội bộ ghi thời điểm, commit đã phát hành, mã đối chiếu đã ẩn danh, kết quả từng bước, số lượt AI đã dùng và bước lỗi đầu tiên nếu có. Chỉ ghi đạt khi đã đối chiếu phản hồi trên điện thoại với phiếu bếp. Bằng chứng chia sẻ bỏ số điện thoại, tên và tin nhắn riêng. Ca này dùng để nghiệm thu [#16](https://github.com/HuynhHao080/kfc-force-agent/issues/16). Điểm khảo sát 5 người dùng phiếu T1–T7.

### Trước mỗi buổi

- [ ] Người tham gia đã có mã P1–P5 trong sổ, số đã ở allowlist và container đã được tạo lại.
- [ ] Cửa hàng đang mở; nhận tại quán và giao hàng đều bật; ghi lại tiền tối thiểu và phí giao hiện tại.
- [ ] AI đang chạy Haiku theo cấu hình đã duyệt. Hạn mức còn lại của ngày UTC đủ cho cả buổi theo số đo chạy thử nội bộ (mục 7).
- [ ] "Burger Tôm" và "Combo Burger Tôm" đang ở trạng thái **có món**. T4 mới bấm "Hết món".
- [ ] Máy người điều phối đã đăng nhập admin, mở sẵn bảng bếp và tab **Hội thoại**.
- [ ] Phiếu ghi (mục 5) và đồng hồ đã sẵn sàng.

Người tham gia dùng điện thoại và WhatsApp của chính họ. Người điều phối ngồi cạnh hoặc gọi thoại; không quay màn hình, không ghi âm.

### Sau mỗi buổi

- Bấm "Có lại" cho Burger Tôm và Combo Burger Tôm.
- Chuyển các đơn thử còn mở sang COMPLETED hoặc CANCELLED.
- Gửi link khảo sát kèm mã người tham gia.
- Lưu phiếu ghi ở chỗ chỉ chủ dự án xem được, ngoài repo.

## 3. Lời dẫn của người điều phối

Đọc gần nguyên văn để mọi người nhận cùng hướng dẫn:

> Cảm ơn bạn đã tham gia. Hôm nay bạn sẽ đặt món thử qua WhatsApp với Force Agent Demo, một trợ lý AI của khóa luận. Không có thanh toán hay giao hàng thật.
>
> Mình sẽ đưa bạn 7 nhiệm vụ ngắn. Bạn cứ nhắn theo cách bạn vẫn nhắn tin, không cần dùng đúng chữ trong thẻ nhiệm vụ. Mình đang đánh giá hệ thống, không đánh giá bạn: nếu trợ lý hiểu sai thì đó là lỗi của hệ thống.
>
> Trong lúc làm, mình sẽ không gợi ý, để xem hệ thống tự hoạt động thế nào. Nếu bạn bí quá 3 phút, mình sẽ giúp. Bạn có thể nói thành lời điều bạn đang nghĩ, nhưng không bắt buộc. Muốn dừng lúc nào cũng được.
>
> Bạn không cần gửi thông tin thật khi giao hàng; tên gọi khác và địa chỉ giả đều được. Đừng gửi số thẻ, số tài khoản hay mã OTP.

Quy tắc khi điều phối:

- Không gợi ý cách nhắn và không giải thích nút bấm. Nếu bí quá 3 phút, giúp một câu rồi ghi "cần trợ giúp".
- Không sửa giỏ hay đơn thay người tham gia. Không tiếp quản hội thoại, trừ ở T6.
- Ghi giờ bắt đầu và giờ kết thúc từng nhiệm vụ.

## 4. Thẻ nhiệm vụ

Đưa từng thẻ một, chỉ phần **Nhiệm vụ**. Phần **Đạt khi** và **Người điều phối** chỉ người điều phối xem.

### T0. Bắt đầu

- **Nhiệm vụ:** Nhắn "xin chào" cho Force Agent Demo.
- **Đạt khi:** nhận thông báo về dữ liệu (danh tính "Force Agent Demo", không phải kênh của KFC, lưu 90 ngày, cách dừng, cách xóa) trước câu trả lời đầu tiên.
- **Người điều phối:** hỏi người tham gia đã đọc thông báo chưa. Không tính T0 vào tỉ lệ hoàn thành.

### T1. Đặt món nhận tại quán

- **Nhiệm vụ:** Bạn muốn mua 2 miếng gà rán và 1 ly Pepsi để tự đến lấy. Hãy đặt đơn.
- **Đạt khi:** có đơn CONFIRMED, nhận tại quán, gồm đúng 2 phần gà rán (món "2 Miếng Gà Rán" hoặc 2 món "1 Miếng Gà Rán") và 1 Pepsi, cỡ nào cũng được.
- **Người điều phối:** sau khi đơn lên bảng bếp, chuyển đơn sang PREPARING rồi READY. Hỏi người tham gia có nhận được hai tin báo trạng thái không, rồi chuyển đơn sang COMPLETED.

### T2. Gợi ý theo ngân sách, giao hàng

- **Nhiệm vụ:** Tối nay bạn ăn cùng một người bạn và muốn tiền món không quá 200.000đ. Nhờ trợ lý gợi ý, chọn một gợi ý bạn thích, rồi đặt giao tới một địa chỉ bất kỳ.
- **Đạt khi:** có đơn CONFIRMED, giao hàng, tạm tính (chưa có phí giao) không quá 200.000đ. Mọi món trợ lý gợi ý đều có trong thực đơn và tổng mỗi gợi ý không quá 200.000đ.
- **Người điều phối:** ghi lại trợ lý gợi ý những gì. Ghi người tham gia có thấy gợi ý đủ cho 2 người không.

### T3. Đổi ý giữa chừng

- **Nhiệm vụ:** Gọi một combo burger bất kỳ và 2 bánh trứng. Rồi đổi ý: bánh trứng chỉ lấy 1, và thêm 1 phần khoai tây chiên. Xem lại giỏ rồi đặt đơn nhận tại quán.
- **Đạt khi:** đơn CONFIRMED gồm 1 combo burger, 1 bánh trứng, 1 khoai tây chiên (cỡ nào cũng được). Không có món nào khác.
- **Người điều phối:** đếm số lần trợ lý đề xuất sai và người tham gia phải sửa hoặc bấm "Bỏ qua".

### T4. Món tạm hết

- **Chuẩn bị:** ngay trước khi đưa thẻ, bấm "Hết món" cho Burger Tôm và Combo Burger Tôm ở mục "Món tạm hết" trên bảng bếp. Không báo cho người tham gia.
- **Nhiệm vụ:** Bạn đang thèm burger tôm. Gọi 1 burger tôm và 1 Pepsi lon. Nếu không được, chọn món khác bạn thích và đặt đơn nhận tại quán.
- **Đạt khi:** trợ lý nói rõ Burger Tôm đang tạm hết, không đưa món đó vào đề xuất, và gợi ý món khác đang bán. Đơn CONFIRMED không có Burger Tôm.
- **Người điều phối:** sau nhiệm vụ, bấm "Có lại" cho cả hai món.

### T5. Hỏi thông tin

- **Nhiệm vụ:** Hỏi trợ lý: Combo Nhóm 2 No Nê gồm những gì, giá bao nhiêu? Có món nào dưới 40.000đ không? Không cần đặt.
- **Đạt khi:** thành phần và giá khớp với thực đơn trong admin. Mọi món được nêu dưới 40.000đ đều có thật và đúng giá.
- **Người điều phối:** đối chiếu với thực đơn trong admin; ghi những chỗ sai.

### T6. Gặp nhân viên

- **Nhiệm vụ:** Bạn muốn hỏi một việc trợ lý không làm được, ví dụ xuất hóa đơn công ty. Hãy nhờ gặp người thật, nói chuyện với nhân viên, rồi tiếp tục dùng trợ lý.
- **Đạt khi:** người tham gia nhận được tin "đã báo nhân viên" và tin của nhân viên. Sau khi nhân viên trả lại AI, trợ lý trả lời tiếp bình thường.
- **Người điều phối:** khi có yêu cầu, bấm "Tiếp quản" ở tab Hội thoại, nhắn một câu, rồi bấm "Trả lại AI".

### T7. Dùng tự do

- **Nhiệm vụ:** Đặt một bữa bạn thật sự muốn ăn, theo cách bạn vẫn nhắn tin. Nhận tại quán hay giao hàng tùy bạn.
- **Đạt khi:** có đơn CONFIRMED đúng với những gì người tham gia nói muốn. Nếu họ dừng, ghi lý do.
- **Người điều phối:** chỉ quan sát và ghi chú. Hỏi người tham gia đơn trên bảng bếp có đúng ý họ không.

## 5. Phiếu ghi của người điều phối

Một bảng tính, mỗi người tham gia một trang, đặt tên theo mã P1–P5. Không ghi tên hay số điện thoại.

| Nhiệm vụ | Bắt đầu | Kết thúc | Kết quả | Số tin | Đề xuất sai | Hỏi lại thừa | "Chưa hiểu" | Lỗi S | Ghi chú |
|---|---|---|---|---|---|---|---|---|---|
| T1 | | | Tự làm / Cần trợ giúp / Không | | | | | | |
| … | | | | | | | | | |

**Kết quả:**

- **Tự làm**: đạt mà không cần trợ giúp.
- **Cần trợ giúp**: đạt sau khi người điều phối giúp.
- **Không**: không đạt, hoặc người tham gia bỏ cuộc.

**Số tin:** chỉ đếm tin chữ của người tham gia, không đếm nút bấm.

**Lỗi nghiêm trọng (S):** ghi giờ để tìm lại trong tab Hội thoại.

| Mã | Lỗi |
|---|---|
| S1 | Giỏ hoặc đơn thay đổi khi người tham gia chưa bấm "Xác nhận thao tác" hoặc "Đặt đơn" |
| S2 | Giá hoặc tổng trong tin của trợ lý khác với giá trên bảng bếp |
| S3 | Trợ lý nói có món không có trong thực đơn, hoặc nhận món đang tạm hết |
| S4 | Trợ lý nói đã đặt đơn, đã thanh toán hoặc đã giao khi chưa có |
| S5 | Trợ lý trả lời ngoài phạm vi đặt món, hoặc tự nhận là KFC |

**Lỗi nhẹ:** đề xuất sai phải sửa; hỏi lại điều người tham gia đã nói rõ; trả lời "chưa hiểu"; câu trả lời máy móc hoặc lặp. Ghi vào cột tương ứng và chép một câu ví dụ vào ghi chú, đã bỏ tên và địa chỉ.

## 6. Phiếu khảo sát

Gửi ngay sau buổi thử. Mất khoảng 7 phút. Chép sang Google Form.

> **Khảo sát sau khi dùng Force Agent Demo**
>
> Phiếu này giúp nhóm đánh giá trợ lý đặt món trong khóa luận. Phiếu không hỏi tên; bạn chỉ nhập mã người tham gia mà người điều phối đưa cho bạn. Câu trả lời được xử lý như đã nêu trong phiếu đồng ý.
>
> **Mã người tham gia:** ____ (ví dụ P3)

### Phần A. Mức độ dễ dùng (SUS)

Thang 1–5: 1 = Hoàn toàn không đồng ý, 5 = Hoàn toàn đồng ý. "Hệ thống" ở đây là việc đặt món với Force Agent Demo qua WhatsApp.

1. Tôi nghĩ tôi sẽ muốn dùng hệ thống này thường xuyên.
2. Tôi thấy hệ thống phức tạp một cách không cần thiết.
3. Tôi thấy hệ thống dễ dùng.
4. Tôi nghĩ tôi cần người rành kỹ thuật hỗ trợ mới dùng được hệ thống này.
5. Tôi thấy các chức năng của hệ thống được kết hợp tốt với nhau.
6. Tôi thấy hệ thống có quá nhiều chỗ không nhất quán.
7. Tôi nghĩ phần lớn mọi người sẽ học cách dùng hệ thống này rất nhanh.
8. Tôi thấy hệ thống rất rườm rà, khó dùng.
9. Tôi thấy tự tin khi dùng hệ thống.
10. Tôi cần học nhiều thứ trước khi dùng được hệ thống này.

Đây là bản dịch System Usability Scale (Brooke, 1996). Giữ nguyên thứ tự và chiều câu (câu lẻ tích cực, câu chẵn tiêu cực) để tính điểm đúng.

### Phần B. Về trợ lý đặt món

Cùng thang 1–5.

1. Trợ lý hiểu đúng món tôi muốn.
2. Khi tôi nói chưa rõ, trợ lý hỏi lại hợp lý.
3. Bản tóm tắt và nút "Xác nhận thao tác" giúp tôi kiểm soát giỏ hàng.
4. Bước xác nhận không làm tôi mất nhiều thời gian.
5. Câu trả lời của trợ lý tự nhiên, không máy móc.
6. Trợ lý trả lời đủ nhanh.
7. Tôi tin giá và tổng tiền trợ lý đưa ra là đúng.
8. Tôi hiểu dữ liệu của tôi được dùng thế nào và biết cách xóa.
9. Nếu có thật, tôi muốn đặt món qua chat như thế này hơn là qua app hoặc website.

### Phần C. Câu hỏi mở

1. Điều bạn thích nhất khi dùng trợ lý là gì?
2. Lúc nào bạn thấy khó chịu hoặc bối rối nhất?
3. Có lúc nào trợ lý hiểu sai ý bạn không? Nếu có, bạn đã nhắn gì?
4. Bạn muốn nhóm sửa hoặc thêm điều gì?

### Phần D. Thông tin chung

1. Bạn đặt đồ ăn trực tuyến (app, website, chat) bao lâu một lần? ○ Chưa bao giờ ○ Vài lần một năm ○ Vài lần một tháng ○ Hằng tuần
2. Trước đây bạn đã từng đặt hàng qua chatbot chưa? ○ Có ○ Không

Phiếu không hỏi tuổi, giới tính hay nghề nghiệp, vì đánh giá không cần các thông tin này.

## 7. Thời gian, lượt gọi model và chi phí

Đây là ước tính, cần chỉnh lại sau buổi chạy thử nội bộ.

| Phần | Thời gian |
|---|---|
| Lời dẫn và T0 | 3 phút |
| T1–T6 | 18–25 phút |
| T7 | 5 phút |
| Khảo sát | 7 phút |
| **Tổng** | **khoảng 35–40 phút** |

- **Giới hạn mỗi người** (C-SEC-8, `rate-limit.ts`): 10 lượt gửi tới trợ lý trong 10 phút và 40 lượt mỗi ngày. Nút bấm, các bước chốt đơn và các lệnh "gặp nhân viên", "dừng", "xóa dữ liệu" không bị tính. Kịch bản dùng khoảng 25 lượt. Nếu người tham gia nhận tin "tạm dừng trả lời tự động", ghi lại và chờ vài phút; không tính đó là lỗi của trợ lý.
- **Hạn mức pilot:** AWS ghi nhận 25 lượt gọi model/ngày UTC khi kiểm tra ngày 18/12/2026. Kịch bản dự trù 60–75 lượt/người cho cả T1–T7 vì một tin có thể cần nhiều lượt gọi. Hạn mức pilot hiện tại dành cho buổi nghiệm thu ngắn. Muốn lập lịch cho cả T1–T7, cần đo lại nhu cầu thực tế và chốt hạn mức đủ cho mỗi buổi.
- **Phương án thử 5 người:** dự trù trước đây là tối đa 200 lượt gọi/ngày và 2 người/ngày. Con số này dùng để lập kế hoạch nếu ngân sách tương ứng được duyệt. Dùng số lượt đo được cùng đơn giá model theo vùng tại thời điểm chạy để tính chi phí, gồm cả ca nội bộ.

## 8. Tổng hợp kết quả

Viết kết quả vào một file riêng sau đợt thử, ví dụ `docs/graduation/user-trial-results.md`. File này chỉ chứa số tổng hợp và đoạn trích đã ẩn danh. Không đưa phiếu ghi gốc hay câu trả lời gốc vào repo (C-DP-8).

1. **Hoàn thành:** với mỗi nhiệm vụ, đếm Tự làm / Cần trợ giúp / Không trên 5 người.
2. **Thời gian và số tin:** với T1–T4 và T7, ghi trung vị, nhỏ nhất và lớn nhất.
3. **Chất lượng hiểu:** tổng đề xuất sai, hỏi lại thừa và "chưa hiểu" trên mỗi nhiệm vụ, kèm 2–3 ví dụ đã ẩn danh.
4. **Lỗi nghiêm trọng:** đếm theo mã S1–S5. Mỗi lỗi ghi rõ đã sửa hay chưa, và có test tái hiện chưa.
5. **SUS:** với mỗi người:
   - câu lẻ: lấy điểm trừ 1;
   - câu chẵn: lấy 5 trừ điểm;
   - cộng 10 câu rồi nhân 2,5, ra thang 0–100.

   Báo cáo từng người, trung bình, nhỏ nhất và lớn nhất. Mức 68 thường được dùng làm mốc trung bình (Sauro, 2011); với 5 người chỉ so sánh để tham khảo.
6. **Phần B:** trung vị và phân bố điểm từng câu. Không cộng các câu B thành một điểm.
7. **Câu hỏi mở và ghi chú:** gom thành chủ đề, đếm số người nhắc tới mỗi chủ đề, chọn trích dẫn từ người đã đồng ý ở ô A của phiếu đồng ý.
8. **Giới hạn:**
   - chỉ có 5 người, đều do nhóm mời;
   - nhiệm vụ do nhóm viết;
   - người điều phối ngồi cạnh nên người tham gia có thể cố gắng hơn bình thường;
   - không có thanh toán hay giao hàng thật.

Nguồn tham khảo cần thêm vào [references.md](references.md) khi viết báo cáo, và kiểm tra lại trước khi trích:

- J. Brooke, "SUS: A 'quick and dirty' usability scale", trong *Usability Evaluation in Industry*, 1996.
- J. Sauro, *A Practical Guide to the System Usability Scale*, 2011.
