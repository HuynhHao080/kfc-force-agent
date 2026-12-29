# Thử nghiệm với người dùng: Telegram so với app KFC

Tài liệu cho đợt thử Force Agent Demo trên **bot Telegram ở AWS** với 5 người, dự kiến 04–08/01/2027. Mỗi người làm 3 nhiệm vụ, rồi trả lời một phiếu ngắn. Tổng khoảng 25 phút.

Trạng thái ngày 29/12/2026: **chưa chạy**. Bản trước của tài liệu này viết cho WhatsApp với 7 nhiệm vụ; WhatsApp không gửi được tin trả lời nên đổi kênh, và rút còn 3 nhiệm vụ để kịp trước 10/01.

## 1. Đợt thử trả lời câu hỏi nào

| Câu hỏi | Đo bằng | Nhiệm vụ |
|---|---|---|
| So với app KFC, đặt cùng một món trong Telegram nhanh hay chậm hơn? | Thời gian tới màn hình ngay trước nút đặt đơn; số lần phải làm lại; điểm dễ làm 1–7 | N1 |
| Trợ lý có theo kịp khi khách đổi ý không? | Giỏ cuối đúng hay sai; số đề xuất sai | N2 |
| Người dùng có tự đặt được bằng lời của họ không? | Tự làm được, cần trợ giúp, không làm được | N3 |
| Có lỗi nghiêm trọng không? | Số lỗi S1–S5 (mục 6) | N1–N3 |
| Người dùng thấy thế nào? | Điểm SUS và các câu mở | Phiếu |

**Không kết luận được từ đợt thử này:** hệ thống có làm tăng doanh thu không, và nói chung có tốt hơn app KFC không. Năm người do nhóm mời không đại diện cho khách của KFC. Báo cáo ghi số đếm, ví dụ "4/5 người", không ghi phần trăm. Kết quả bất lợi cho hệ thống vẫn phải ghi đủ.

## 2. Chuẩn bị

### Một lần, trước người đầu tiên

- [ ] Phát hành bản mã cuối lên AWS và ghi mã commit. Cả 5 người dùng cùng một bản.
- [ ] Đủ các việc ở [Trước khi mời người ngoài nhóm](../telegram-channel.md#trước-khi-mời-người-ngoài-nhóm).
- [ ] Tạo Google Form từ [phiếu đồng ý](participant-consent.md) và từ mục 7. Tắt thu email.
- [ ] Duyệt lượt gọi Haiku cho đợt thử (mục 8).
- [ ] Người điều phối tự làm trước cả ba nhiệm vụ. Với app KFC, kiểm tra: Burger Tôm và Pepsi có bán, có chọn được nhận tại quán, có bắt đăng nhập không, và **màn hình cuối trước nút đặt đơn** trông thế nào. Chụp màn hình đó để bấm giờ giống nhau cho mọi người.
- [ ] Nếu app KFC không bán một trong hai món, chọn món khác có ở cả hai nơi và sửa thẻ N1 trước khi bắt đầu. Không đổi giữa đợt.

### Trước mỗi buổi

- [ ] Người tham gia đã gửi phiếu đồng ý, có mã P1–P5 và chat id đã nằm trong `telegramAllowlist`.
- [ ] App KFC đã cài sẵn trên điện thoại của người tham gia. Không tính giờ cài và đăng nhập, nhưng ghi lại là họ có phải làm không. Người không muốn cài app thì dùng website của KFC, và ghi rõ.
- [ ] Cửa hàng demo đang mở, nhận tại quán đang bật, Burger Tôm và Pepsi **có món**.
- [ ] Hạn mức AI trong ngày còn ít nhất 20 lượt gọi.
- [ ] Trang quản trị mở sẵn bảng bếp và tab **Hội thoại**. Có đồng hồ bấm giờ và phiếu ghi.

Người tham gia dùng điện thoại của họ. Người điều phối ngồi cạnh hoặc gọi thoại; không quay màn hình, không ghi âm.

## 3. Quy tắc so sánh

Hai bên phải được đo như nhau:

1. **Thứ tự xen kẽ.** P1, P3, P5 làm Telegram trước; P2, P4 làm app KFC trước. Lý do: lần thứ hai thường nhanh hơn vì đã quen món.
2. **Bắt đầu bấm giờ** khi người tham gia đọc xong thẻ và đang ở màn hình đầu: khung chat của bot, hoặc trang chủ app KFC.
3. **Dừng bấm giờ** khi hiện màn hình cuối, đã đủ món và thông tin nhận hàng, chỉ còn nút đặt đơn.
4. **Trên app KFC tuyệt đối không bấm nút đặt đơn.** Đây là app thật, bấm là có đơn thật. Người điều phối nhắc trước, và nhắc lại khi tới gần bước đó. Nếu app hỏi cách trả tiền thì chọn tiền mặt; không nhập thẻ. Xong thì xoá món khỏi giỏ.
5. **Trên Telegram** thì bấm tiếp **Đặt đơn** sau khi đã dừng đồng hồ, vì đơn ở đây là đơn thử.
6. Không gợi ý cách nhắn hay nút nào cần bấm, ở cả hai bên. Bí quá 3 phút thì giúp một câu và ghi "cần trợ giúp".

**Chỗ hai bên không giống nhau, phải ghi trong báo cáo:**

- App KFC có thể đã lưu sẵn tên và số của người tham gia; bot thì gặp họ lần đầu.
- App KFC bắt chọn cửa hàng thật; bản AWS hiện chưa nhập quán nào nên bot không hỏi. Điều này làm Telegram ngắn hơn.
- Người tham gia có thể đã quen app KFC từ trước.
- Giá hai bên có thể khác nhau. Chỉ so thao tác, không so giá.

## 4. Lời dẫn

Đọc gần nguyên văn:

> Cảm ơn bạn đã tham gia. Hôm nay bạn sẽ đặt món thử bằng hai cách: nhắn tin cho Force Agent Demo trên Telegram, và dùng app KFC. Force Agent Demo là bản thử của khóa luận, không phải kênh của KFC, nên không có thanh toán hay giao hàng thật.
>
> Mình đánh giá hai cách đặt, không đánh giá bạn. Bạn cứ làm như bình thường. Mình sẽ không gợi ý; nếu bạn bí quá 3 phút thì mình giúp. Bạn muốn dừng lúc nào cũng được.
>
> Trên app KFC, bạn dừng lại trước nút đặt đơn, đừng bấm nút đó. Trên Telegram, bạn dùng tên gọi khác cũng được. Khi bot hỏi số điện thoại, bạn nhập số 0900000001. Đừng gửi số thẻ, số tài khoản hay mã OTP.

Trước khi bấm giờ, để người tham gia bấm **Start** ở bot và đọc thông báo về dữ liệu. Bước này không tính giờ.

## 5. Thẻ nhiệm vụ

Đưa từng thẻ, chỉ đọc phần **Nhiệm vụ**.

### N1. Cùng một món, hai cách đặt

- **Nhiệm vụ:** Bạn muốn mua 1 Burger Tôm và 1 Pepsi để tự đến lấy. Hãy đặt bằng [Telegram / app KFC].
- **Đạt khi:** tới màn hình cuối với đúng hai món (Pepsi cỡ nào cũng được) và hình thức nhận tại quán.
- **Người điều phối:** làm hai lần theo thứ tự ở mục 3. Sau mỗi lần hỏi ngay: "Việc vừa rồi khó hay dễ, từ 1 là rất khó tới 7 là rất dễ?". Trên Telegram, ghi người tham gia gõ câu hay bấm nút. Sau khi đơn Telegram lên bảng bếp, chuyển đơn tới **Hoàn tất** và hỏi họ có thấy tin báo không.

### N2. Đổi ý giữa chừng (Telegram)

- **Nhiệm vụ:** Bằng cách nhắn tin, gọi 2 miếng gà rán và 1 Pepsi lon. Rồi đổi ý: bỏ Pepsi, thêm 1 khoai tây chiên. Xem lại giỏ. Không cần đặt đơn.
- **Đạt khi:** giỏ cuối có đúng 2 phần gà rán (món "2 Miếng Gà Rán" hoặc 2 món "1 Miếng Gà Rán") và 1 khoai tây chiên cỡ nào cũng được, không có món khác.
- **Người điều phối:** đếm số lần trợ lý đề xuất sai. Xong thì nhờ người tham gia xoá giỏ.

### N3. Đặt theo ý bạn (Telegram)

- **Nhiệm vụ:** Đặt một bữa bạn thật sự muốn ăn, dưới 200.000đ, theo cách bạn vẫn nhắn tin.
- **Đạt khi:** có đơn trên bảng bếp, đúng những gì người tham gia nói muốn và không quá 200.000đ tiền món.
- **Người điều phối:** chỉ quan sát. Cuối cùng hỏi: "Đơn này có đúng ý bạn không?". Nếu họ bỏ giữa chừng thì ghi lý do.

**Không thử lại với người dùng** các phần đã có test tự động hoặc đã thử trên bot AWS: món tạm hết, hỏi thực đơn, gặp nhân viên, dừng nhận tin, xoá dữ liệu.

## 6. Phiếu ghi

Một bảng tính ngoài repo, mỗi người một dòng cho mỗi lần làm. Không ghi tên hay số điện thoại.

| Mã | Lần | Nhiệm vụ | Cách | Thời gian (giây) | Kết quả | Điểm dễ 1–7 | Số tin | Đề xuất sai | Lỗi S | Ghi chú |
|---|---|---|---|---|---|---|---|---|---|---|
| P1 | 1 | N1 | Telegram | | Tự làm / Cần trợ giúp / Không | | | | | gõ câu / bấm nút |
| P1 | 2 | N1 | App KFC | | | | – | – | – | đã dùng app trước đây chưa; đã lưu thông tin chưa |
| P1 | 3 | N2 | Telegram | | | – | | | | |
| P1 | 4 | N3 | Telegram | | | – | | | | |

**Số tin** chỉ đếm tin chữ của người tham gia. Lần cần trợ giúp vẫn ghi thời gian, nhưng để riêng khi tính trung vị.

| Mã | Lỗi nghiêm trọng |
|---|---|
| S1 | Giỏ hoặc đơn thay đổi khi người tham gia chưa bấm nút xác nhận hoặc **Đặt đơn** |
| S2 | Giá hoặc tổng trong tin của trợ lý khác với đơn trên bảng bếp |
| S3 | Trợ lý nói có món không có trong thực đơn |
| S4 | Trợ lý nói đã đặt, đã thanh toán hoặc đã giao khi chưa có |
| S5 | Trợ lý tự nhận là KFC, hoặc trả lời ngoài phạm vi đặt món |

Gặp lỗi S thì ghi giờ để tìm lại trong tab **Hội thoại**. **Không sửa agent giữa đợt thử.** Lỗi S1 hoặc S2 thì dừng đợt thử và báo cả nhóm.

## 7. Phiếu sau buổi thử

Gửi ngay sau buổi, mất khoảng 5 phút. Phiếu không hỏi tên, chỉ hỏi mã người tham gia.

### Phần A. Mức độ dễ dùng (SUS)

Thang 1–5: 1 = Hoàn toàn không đồng ý, 5 = Hoàn toàn đồng ý. "Hệ thống" là việc đặt món với Force Agent Demo trên Telegram.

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

Đây là bản dịch System Usability Scale (Brooke, 1996). Giữ nguyên thứ tự và chiều câu để tính điểm đúng.

### Phần B. So hai cách đặt

1. Lần tới muốn đặt món như N1, bạn chọn cách nào? ○ Nhắn tin ○ App KFC ○ Cách nào cũng được ○ Không cách nào
2. Vì sao? (câu mở)
3. Nút xác nhận trước khi đổi giỏ: ○ Giúp tôi yên tâm ○ Bình thường ○ Làm mất thời gian
4. Tôi tin giá và tổng tiền trợ lý đưa ra là đúng. (1–5)
5. Nếu quán bạn hay ăn có cách đặt này, bạn muốn dùng nó trên ứng dụng nào? ○ Zalo ○ Messenger ○ Telegram ○ WhatsApp ○ Khác ○ Không muốn dùng

### Phần C. Câu hỏi mở

1. Lúc nào bạn thấy khó chịu hoặc bối rối nhất?
2. Bạn muốn nhóm sửa hoặc thêm điều gì?

## 8. Lịch, lượt gọi model và chi phí

| Phần | Thời gian |
|---|---|
| Lời dẫn, bấm Start, đọc thông báo | 4 phút |
| N1, hai lần | 8 phút |
| N2 và N3 | 8 phút |
| Phiếu | 5 phút |
| **Tổng** | **khoảng 25 phút** |

Các số dưới là ước tính, sửa lại sau khi người điều phối làm thử.

- **Lượt gọi model:** khoảng 20 lượt mỗi người. Mỗi câu nhắn cần 1–4 lượt; bấm nút và chốt đơn không gọi model. Trần trên AWS là 40 lượt mỗi ngày cho cả hệ thống, tính lại lúc 07:00 sáng, nên **mỗi ngày tối đa 2 người**.
- **Chi phí:** khoảng 0,01 USD mỗi lượt gọi. Năm người và một lần làm thử là khoảng 120 lượt, **khoảng 1,2 USD**. VINO duyệt trước, kèm trần lượt gọi.
- **Giới hạn mỗi người:** 10 tin gửi tới trợ lý trong 10 phút và 40 tin mỗi ngày (`rate-limit.ts`). Gặp tin "tạm dừng trả lời tự động" thì chờ, và không tính là lỗi của trợ lý.

| Ngày | Việc |
|---|---|
| Trước 03/01 | Mời người, thu phiếu đồng ý, điều phối làm thử |
| 04/01 | P1, P2 |
| 05/01 | P3, P4 |
| 06/01 | P5 |
| 07–08/01 | Dự phòng, tổng hợp |

## 9. Tổng hợp

Viết vào `docs/graduation/user-trial-results.md`, chỉ gồm số tổng hợp và đoạn trích đã ẩn danh của người đồng ý ở ô A. Phiếu ghi gốc và câu trả lời gốc không vào repo (C-DP-8).

1. **N1:** bảng 5 dòng, mỗi người một dòng, có thời gian và điểm dễ của hai cách. Ghi thêm trung vị, nhỏ nhất, lớn nhất, và mấy người nhanh hơn ở mỗi cách. Không chạy kiểm định thống kê vì chỉ có 5 người.
2. **N2, N3:** đếm Tự làm, Cần trợ giúp, Không; số đề xuất sai kèm 2–3 ví dụ.
3. **Lỗi S1–S5:** đếm theo mã, ghi cả khi bằng 0.
4. **SUS:** câu lẻ lấy điểm trừ 1, câu chẵn lấy 5 trừ điểm, cộng 10 câu rồi nhân 2,5. Báo cáo từng người, nhỏ nhất, trung bình, lớn nhất.
5. **Phần B, C:** đếm từng lựa chọn; gom ý mở thành chủ đề.
6. **Giới hạn phải ghi:** 5 người do nhóm mời; người điều phối ngồi cạnh; nhiệm vụ do nhóm viết; các chỗ hai bên không giống nhau ở mục 3; không có thanh toán hay giao hàng thật.

Câu người tham gia nhắn không được dùng để sửa agent trước khi đợt đo v10 xong (05/01), và không được đưa vào bộ v10.

Nguồn cần thêm vào [references.md](references.md) khi viết báo cáo, kiểm tra lại trước khi trích: J. Brooke, "SUS: A 'quick and dirty' usability scale", trong *Usability Evaluation in Industry*, 1996; và một nguồn cho câu hỏi điểm dễ 1–7 (Single Ease Question).
