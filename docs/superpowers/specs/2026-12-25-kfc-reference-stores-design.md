# Thiết kế: dùng vị trí cửa hàng KFC thật để mô phỏng bước chọn quán

Ngày 25/12/2026. Trạng thái: VINO đã chọn hướng dùng cửa hàng KFC thật. **Chưa code.** Cần VINO và Hào duyệt trước, vì tài liệu này đổi quy tắc C-BR-7 và một điểm trong [thiết kế chọn quán](2026-12-24-telegram-store-picker-design.md) đã duyệt ngày 24/12 ("Không dùng tên, địa chỉ hay danh sách quán KFC thật").

## Mục đích

Bước chọn quán trên Telegram đã chạy trên AWS từ ngày 25/12, nhưng chưa hiện vì chưa nhập quán nào. Nhóm muốn khách thấy cửa hàng KFC thật ở gần mình, để bản demo sát với cách một doanh nghiệp sẽ dùng, và không phải nhập tay từng quán.

**Đạt khi:**
- Khách ở Biên Hòa gửi vị trí thì thấy các cửa hàng KFC gần nhất với đúng tên đường và khoảng cách.
- Người quản trị nạp cả danh sách bằng một thao tác, rồi chọn quán nào hiện ra.
- Ở mọi tin có tên quán, khách đều thấy đây là mô phỏng. Không ai hiểu rằng KFC nhận được đơn hay tới cửa hàng lấy món.

**Không làm trong bản này:**
- Không gửi gì tới KFC và không kết nối hệ thống của KFC.
- Không lấy dữ liệu từ website KFC (lý do ở mục Nguồn dữ liệu).
- Không gọi dịch vụ bản đồ khi bot đang chạy, và không tự cập nhật danh sách.
- Không dùng logo, ảnh hay số điện thoại của KFC. Tên bot vẫn là "Force Agent".
- Không đổi prompt, công cụ hay luật của AI. AI vẫn không thấy và không chọn quán.
- Không đổi web chat, website và WhatsApp.

## Các cách đã cân nhắc

| Cách | Được | Mất |
|---|---|---|
| **1. Cửa hàng thật, vị trí từ OpenStreetMap, luôn ghi "(mô phỏng)" (VINO đã chọn)** | Sát thực tế; nạp một lần; được phép dùng lại khi ghi nguồn | Phải đổi C-BR-7; phải kiểm lại địa chỉ; có rủi ro khách hiểu nhầm, xử lý ở mục dưới |
| 2. Giữ quán demo do nhóm đặt tên | Không đổi quy tắc, không cần code | Nhập tay; khách thấy tên giả nên kém thuyết phục |
| 3. Lấy danh sách từ website KFC | Đầy đủ nhất | Quy định của KFC không cho sao chép; loại |

Cách 2 là phương án dự phòng: đã có sẵn trên AWS, chỉ cần nhập 3 quán.

## Nguồn dữ liệu

**Không dùng website KFC.** [Quy định sử dụng của KFC Việt Nam](https://kfcvietnam.com.vn/terms-condition), mục 1.5 (đọc ngày 25/12/2026), không cho sao chép thông tin trên web cho bên thứ ba và hạn chế truy cập tự động.

**Dùng OpenStreetMap.** Dữ liệu theo giấy phép ODbL: được dùng lại nếu ghi nguồn OpenStreetMap và giấy phép ([hướng dẫn ghi nguồn](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines)). Hướng dẫn này không nói riêng về tin nhắn chat hay tệp nhỏ trong Git, nên nhóm chọn cách chặt hơn là ghi nguồn ở cả hai nơi.

Đếm ngày 25/12/2026:

| Khu vực | Số điểm | Tình trạng |
|---|---|---|
| Biên Hòa | 4 | Đủ số nhà và tên đường; lần sửa gần nhất từ 08/2023 đến 11/2025 |
| TP.HCM và vùng giáp ranh | 38 | Phần lớn chỉ có toạ độ; vài điểm nằm sát nhau, có thể trùng |
| Cả nước | 97 | 19 điểm có đủ số nhà và tên đường |

Hầu hết các điểm chỉ mang tên "KFC", nên nhóm phải tự đặt tên theo đường để phân biệt.

**Danh sách đề xuất: tối đa 10 quán.** Bắt đầu với 4 quán ở Biên Hòa, thêm tối đa 6 quán ở TP.HCM mà nhóm kiểm được địa chỉ:

| Tên trong bot | Địa chỉ trên OpenStreetMap | Mã |
|---|---|---|
| KFC Phan Trung (mô phỏng) | 135 Đường Phan Trung, Phường Tam Hiệp | way/1450221695 |
| KFC Phạm Văn Thuận 37/21 (mô phỏng) | 37/21 Đường Phạm Văn Thuận, Phường Tam Hiệp | way/1158678268 |
| KFC Phạm Văn Thuận 121 (mô phỏng) | 121 Đường Phạm Văn Thuận, Phường Tân Tiến | node/10815700151 |
| KFC Nguyễn Ái Quốc (mô phỏng) | 1135 Đường Nguyễn Ái Quốc, Phường Tân Hiệp | node/12845372046 |

Dữ liệu trong bảng: © OpenStreetMap contributors, [ODbL](https://www.openstreetmap.org/copyright).

Mỗi quán phải có một người trong nhóm xác nhận còn hoạt động và đúng địa chỉ, bằng cách tới nơi hoặc nhìn biển hiệu. Không chép từ website KFC hay Google Maps. Quán chưa kiểm thì không nạp được.

## Khách thấy gì

```text
Bot    3 quán gần bạn nhất, tính theo đường chim bay:
       1. KFC Phan Trung (mô phỏng) · khoảng 1,2 km · đang nhận đơn thử
          135 Đường Phan Trung, Phường Tam Hiệp
       2. …
       Đây là vị trí cửa hàng KFC thật, chỉ dùng để mô phỏng.
       Đơn không được gửi tới cửa hàng.
       Vị trí: © OpenStreetMap, giấy phép ODbL (openstreetmap.org/copyright)
       [KFC Phan Trung (mô phỏng)]
       …

Bot    Bạn kiểm tra lại đơn nhé: …
       Nhận tại: KFC Phan Trung (mô phỏng), 135 Đường Phan Trung, Phường Tam Hiệp
       Đây là đơn thử: KFC không nhận được đơn, bạn đừng tới cửa hàng lấy món nhé.
       Bấm "Đặt đơn" để lưu đơn thử.
       [Đặt đơn] [Đổi quán] …

Bot    Đặt đơn thử thành công. Mã đơn #…, tổng 45.000 ₫.
       Đơn chỉ nằm trên bảng bếp của khoá luận, không gửi tới KFC.

Bot    Đơn #… đã sẵn sàng (mô phỏng) tại KFC Phan Trung (mô phỏng).
       Đơn thử, không có món thật: bạn đừng tới cửa hàng nhé.
```

Các quy tắc hiển thị, chỉ áp dụng cho quán trong danh sách tham khảo:

1. **Tên luôn có "(mô phỏng)".** Chữ này nằm trong chính tên quán được lưu, nên nút bấm, bản xem lại, tin trạng thái, bảng bếp, chi tiết đơn và phiếu đơn đều có mà không phải sửa từng nơi.
2. **Câu "đơn thử" xuất hiện ở bốn chỗ:** danh sách quán, bản xem lại, tin đặt đơn thành công và mọi tin báo trạng thái.
3. **Không dùng câu gây hiểu nhầm.** "Gửi đơn tới cửa hàng", "Cửa hàng đã nhận đơn", "mời bạn đến … nhận món" được thay bằng các câu ở trên.
4. **Không nói cửa hàng thật "đang mở" hay "đang đóng".** Bot không biết điều đó. Các nhãn là "đang nhận đơn thử", "ngoài giờ nhận đơn thử (hôm nay 08:00–20:00)" và "tạm ngừng nhận đơn thử".
5. **Khách hỏi "quán nào gần mình":** câu mở đầu đổi từ "không phải cửa hàng KFC" sang "Đây là vị trí cửa hàng KFC thật, chỉ dùng để mô phỏng. Bot này không phải kênh của KFC và không gửi đơn tới cửa hàng."
6. **Ghi nguồn OpenStreetMap** ở cuối danh sách quán và câu trả lời ở mục 5.

Đơn giao hàng theo cùng quy tắc: "Quán giao: KFC Phan Trung (mô phỏng)", kèm câu đơn thử.

Quán demo do nhóm tự đặt tên và điểm nhận món chung giữ nguyên câu chữ hiện nay.

## Cách làm

**Dữ liệu.** Một tệp tĩnh trong code, `src/lib/stores/reference-stores.json`. Mỗi quán có `id` (UUID cố định), `osm`, `name`, `area`, `address`, `latitude`, `longitude`, `osmEditedAt` và `checkedAt`. Cạnh tệp là `README.md` ghi nguồn, giấy phép ODbL, ngày lấy và câu truy vấn đã dùng, vì repo đang công khai.

**Nhận biết quán tham khảo bằng `id`.** Quán là tham khảo khi `id` có trong tệp. Bản chụp quán trong đơn đã lưu `id`, nên **không đổi cấu trúc `Store`, `Order`, API đặt đơn hay thứ tự khoá.**

**Nạp trong trang quản trị.** Tab *Cửa hàng* → *Các quán* có thêm nút **Nạp cửa hàng KFC (mô phỏng)**:

- Hiện danh sách trong tệp để tick chọn; quán chưa có `checkedAt` thì không tick được.
- Route mới `POST /api/admin/stores/reference` chỉ nhận danh sách `id`. Tên, địa chỉ và toạ độ lấy từ tệp trên máy chủ, không lấy từ trình duyệt. Dùng cùng kiểm tra đăng nhập, origin và khoá như route quán hiện có.
- Quán nạp vào ở trạng thái **ẩn**, không có số điện thoại, bật cả nhận tại quán và giao hàng, chưa giới hạn giờ. Người quản trị xem lại rồi bấm **Hiện**.
- `StoreService` có thêm một hàm nạp riêng, vì hàm lưu hiện nay tự sinh `id` mới. Nạp lại không tạo quán trùng và không ghi đè phần đã sửa.

**Kiểm tra tên.** Luật "quán không được mang tên KFC" chuyển từ bước đọc dữ liệu sang `StoreService.save`, và chặt theo cả hai chiều:

- quán ngoài tệp: vẫn bị từ chối nếu tên, khu vực hay địa chỉ có chữ KFC, cùng câu lỗi như hiện nay;
- quán trong tệp: tên phải kết thúc bằng "(mô phỏng)", nên không ai xoá được chữ này khi sửa quán.

**Câu chữ.** Các câu mới nằm ở một chỗ, `src/lib/stores/reference-store.ts`; `store-step.ts`, `checkout-flow.ts`, `order-notifications.ts`, `store-question.ts` và `store-distance.ts` gọi từ đó.

## Quy tắc cần đổi

| Mã | Hiện nay | Đề xuất |
|---|---|---|
| C-BR-7 | "KFC" chỉ xuất hiện trong câu miễn trừ | Thêm một ngoại lệ, chỉ cho tin cố định của máy chủ trên Telegram: tên quán tham khảo, luôn kèm "(mô phỏng)". Câu do AI viết vẫn theo luật cũ |
| C-BR-8 (mới) | Chưa có | Đơn ở quán tham khảo phải nói rõ là đơn thử và không gửi tới KFC, ở bốn chỗ nêu trên |
| C-BR-9 (mới) | Chưa có | Vị trí quán chỉ lấy từ nguồn cho phép dùng lại, ghi nguồn và ngày; không lấy từ website KFC |
| R-STORE-05 (mới) | Chưa có | Quán tham khảo chỉ vào hệ thống qua tệp đã kiểm; tên giữ chữ "(mô phỏng)" |

C-BR-1, C-BR-2 và C-BR-3 giữ nguyên: bot không mang tên KFC, không tự nhận là KFC, và tin chào vẫn nói đây không phải kênh chính thức.

**Test của C-BR-7 đổi theo quy tắc, không nới.** Hiện test cấm mọi chữ "KFC" ngoài câu miễn trừ. Bản mới kiểm từng dòng có chữ "KFC": hoặc là câu miễn trừ, hoặc nói rõ mô phỏng hay đơn thử.

Trang `/privacy` và phiếu đồng ý thêm một câu: "Tên và vị trí cửa hàng KFC (nguồn OpenStreetMap) chỉ dùng để mô phỏng. Nhóm không gửi thông tin nào của bạn cho KFC." Câu xin phép vị trí `vi-tri-3` không đổi.

## Rủi ro

| Rủi ro | Cách xử lý |
|---|---|
| Khách tới KFC lấy món | Bốn chỗ ghi đơn thử, tên có "(mô phỏng)"; chỉ người trong allowlist đã đồng ý (tối đa 10 người) mới dùng được bot |
| Người xem tưởng nhóm hợp tác với KFC | Tin chào, trang `/privacy`, slide và báo cáo ghi rõ không phải kênh của KFC |
| Địa chỉ sai hoặc cửa hàng đã đóng | Người trong nhóm kiểm từng quán, ghi ngày; ẩn quán ngay trong trang quản trị |
| Phải quay lại bản đang chạy hiện nay (`ab0854c`) | Bản đó đọc được dữ liệu và vẫn hiện "(mô phỏng)" trong tên, nhưng thiếu câu đơn thử và nói "đang mở". Vì vậy phải **ẩn hết quán tham khảo trước khi quay lại** |
| KFC yêu cầu gỡ | Ẩn hết quán là bước chọn quán biến mất ngay, không cần phát hành lại; sau đó xoá tệp |

Phần này là đánh giá kỹ thuật của nhóm, không phải tư vấn pháp lý. Nên hỏi giảng viên hướng dẫn trước khi mời người ngoài nhóm.

## Kiểm chứng

Test tự động, viết trước khi code:

1. Đi trọn luồng nhận tại quán và giao hàng ở quán tham khảo: **mọi** tin và nút có tên quán đều có "(mô phỏng)"; bốn chỗ bắt buộc có câu đơn thử; không tin nào chứa ba câu gây hiểu nhầm.
2. Khách quen, đổi quán, quán ngoài giờ, mọi quán đều ngoài giờ: cùng quy tắc.
3. Danh sách quán và câu trả lời "quán nào gần mình" có dòng ghi nguồn; không có chữ "đang mở".
4. Nạp: cần đăng nhập và đúng origin; từ chối `id` lạ và quán chưa kiểm; nạp hai lần không trùng; quán nạp vào đang ẩn; trình duyệt gửi kèm tên hay toạ độ thì bị từ chối.
5. Sửa quán: bỏ chữ "(mô phỏng)" thì bị từ chối; quán ngoài tệp mang tên KFC vẫn bị từ chối.
6. Tệp dữ liệu: `id` và tên không trùng, toạ độ nằm trong Việt Nam, đủ trường, có `README.md` ghi ODbL.
7. Quán demo thường, điểm nhận món chung, WhatsApp và web giữ nguyên câu chữ: các test hiện có không đổi.

Thử tay: một đơn nhận tại quán và một đơn giao hàng trên bot ở máy phát triển, rồi trên bot AWS sau khi được duyệt phát hành. Không cần gọi Haiku.

## Mốc

| Ngày | Việc | Ai |
|---|---|---|
| 28/12 | Duyệt hoặc từ chối tài liệu này | VINO, Hào |
| 31/12 | Kiểm 4 quán ở Biên Hòa, chọn thêm quán ở TP.HCM nếu muốn | VINO và nhóm |
| 05/01 | Code xong, thử trên bot ở máy phát triển | VINO |
| 08/01 | Phát hành lên AWS, cần duyệt riêng | VINO |
| 15/01 | Khoá code | Cả nhóm |

Quá 28/12 mà chưa thống nhất thì dùng cách 2: nhập 3 quán demo trên AWS và giữ nguyên quy tắc.

## Cần nhóm quyết

1. Có đồng ý đổi C-BR-7 như trên không?
2. Chỉ dùng 4 quán ở Biên Hòa, hay thêm TP.HCM? Đề xuất: chỉ Biên Hòa cho bản đầu, vì dữ liệu đủ và nhóm kiểm được.
3. Ai đi kiểm địa chỉ?
4. Các câu ở mục "Khách thấy gì" đã đủ rõ chưa?

## Ngoài phạm vi, nhưng cần nhóm biết

Mục 1.5 trong quy định của KFC cũng liên quan tới **thực đơn, giá và ảnh** mà dự án đã lấy từ website KFC. C-BR-4 đang giới hạn phần này ở mục đích học thuật, có ghi nguồn, nhưng repo đang công khai. Nhóm nên hỏi giảng viên hướng dẫn, ghi vào phần giới hạn của báo cáo, và cân nhắc chuyển repo sang riêng tư. Tài liệu này không thay đổi phần đó.
