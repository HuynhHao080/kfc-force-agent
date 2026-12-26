# Thiết kế: chọn quán ngay trong chat Telegram

Ngày 24/12/2026. Trạng thái: VINO đã chọn cách làm trong chat. **Chưa code.** Cần VINO và Hào duyệt tài liệu này trước, vì phần này sửa dữ liệu dùng chung của đơn hàng, trang quản trị và bảng bếp.

## Mục đích

Hệ thống hiện chỉ có một cửa hàng. Khách chọn *Nhận tại quán* trên Telegram không được hỏi quán nào, và bản xem lại đơn cũng không ghi địa chỉ. Khách cần chọn được quán gần mình như trong các app đồ uống, nhưng không phải rời khung chat.

**Đạt khi:**
- Khách bấm một nút gửi vị trí, thấy 3 quán gần nhất và tự chọn một quán. Bản xem lại, đơn hàng và bảng bếp đều ghi đúng quán đó.
- Khách không muốn gửi vị trí vẫn chọn được quán theo khu vực.
- Khách quen đặt lại đơn cũ vẫn chỉ mất 6 lần bấm.
- Vị trí của khách không còn trên máy chủ sau khi trả lời.

**Không làm trong bản này:**
- Không có bản đồ, mini app hay dịch vụ bản đồ bên ngoài.
- Không đổi prompt, công cụ hay luật của AI. AI không chọn quán và không thấy vị trí. Số đo ở chương 5 vẫn dùng được.
- Không dùng tên, địa chỉ hay danh sách quán KFC thật (C-BR-2, C-BR-7).
- Không có thực đơn riêng hay tình trạng hết món riêng cho từng quán.
- Không tính phí giao theo khoảng cách và không chặn địa chỉ giao ở xa.
- Không đổi web chat, website và WhatsApp. Đơn từ các kênh này vẫn vào điểm nhận món chung.

## Các cách đã cân nhắc

| Cách | Được | Mất |
|---|---|---|
| **1. Chọn quán trong chat (VINO đã chọn)** | Khách không rời khung chat; không cần dịch vụ bản đồ | Không có bản đồ để xem |
| 2. Mini app có bản đồ | Dễ nhìn, giống app đồ uống nhất | Thêm một trang web; khách lại phải rời khung chat |
| 3. Chỉ chọn theo khu vực | Đơn giản nhất, không xử lý vị trí | Khách phải tự biết quán nào gần |

Cách 1 gồm luôn cách 3, dành cho khách không gửi vị trí.

## Khách thấy gì

```text
Khách  [Chốt đơn] → [Nhận tại quán]
Bot    Bạn muốn nhận ở quán nào?
       Bấm "Gửi vị trí của tôi" để xem 3 quán gần bạn nhất. Vị trí là dữ liệu cá nhân
       nhạy cảm: mình chỉ dùng một lần để tính khoảng cách, không lưu và không gửi cho AI.
       Không muốn gửi thì bạn chọn theo khu vực nhé.
       [Gửi vị trí của tôi]                         (bàn phím của Telegram)
       [Chọn theo khu vực]
       [Huỷ chốt đơn]

Khách  (gửi vị trí)
Bot    Đã nhận vị trí. Mình tính xong khoảng cách và không giữ lại.
Bot    3 quán gần bạn nhất, tính theo đường chim bay:
       1. Quán demo A · khoảng 1,2 km · đang mở
          (địa chỉ)
       2. Quán demo B · khoảng 2,4 km · đang mở
          (địa chỉ)
       3. Quán demo C · khoảng 5,1 km · đang ngoài giờ (hôm nay 08:00–20:00)
          (địa chỉ)
       [Quán demo A]                                (quán ngoài giờ không có nút)
       [Quán demo B]
       [Chọn theo khu vực] [Huỷ chốt đơn]

Khách  [Quán demo A]
Bot    (hỏi tên, số điện thoại như hiện nay)
Bot    Bạn kiểm tra lại đơn nhé: …
       Nhận tại: Quán demo A, (địa chỉ)
       [Đặt đơn] [Đổi quán]
       [Sửa thông tin] [Huỷ chốt đơn]
```

Khách quen thấy quán đã lưu cùng tên và số điện thoại, nên không thêm lần bấm nào:

```text
Khách  [Đặt lại đơn này] → [Xác nhận thao tác] → [Chốt đơn] → [Nhận tại quán]
Bot    Dùng lại thông tin nhận hàng đã lưu?
       (tên) · (số điện thoại)
       Nhận tại: Quán demo A
       [Dùng thông tin này] [Nhập thông tin khác] [Xóa thông tin đã lưu]
Khách  [Dùng thông tin này] → [Đặt đơn]
```

Đơn giao hàng cũng hỏi quán theo cách này, với câu "Quán nào giao cho bạn?". Phí giao vẫn cố định.

## Quy tắc

**Hỏi quán**

1. **Chưa bật quán nào thì mọi thứ như hiện nay.** Khi đã bật ít nhất một quán, đơn Telegram mới luôn thuộc về một quán. Chỉ một quán có hình thức khách chọn thì dùng luôn quán đó và ghi tên, địa chỉ ở bản xem lại; từ hai quán thì hỏi khách. Không quán nào có hình thức đó thì báo hình thức này đang tạm tắt và cho chọn lại.
2. **Kiểm trước khi hỏi quán.** Cửa hàng chung đang đóng, tắt hình thức nhận, hoặc đơn chưa đủ tiền tối thiểu thì báo ngay như hiện nay. Không quán nào đang nhận đơn thì bot báo giờ mở cửa hôm nay của từng quán, dừng chốt đơn và giữ nguyên giỏ. Không xin vị trí của khách rồi mới báo đóng cửa.
3. **Khách là người chọn.** Máy chủ tính khoảng cách, xếp thứ tự và kiểm quán. AI không tham gia bước này.
4. **Quán không nhận đơn lúc này** (ngoài giờ hoặc tạm ngừng) vẫn hiện, ghi rõ lý do và không có nút. Nếu cả 3 quán gần nhất đều như vậy, danh sách thêm quán gần nhất còn nhận đơn.
5. **Chọn theo khu vực:** khách chọn khu vực rồi chọn quán, mỗi trang 8 mục. Chỉ có một khu vực thì vào thẳng danh sách quán.
6. **Gõ chữ ở bước này:** gõ đúng tên quán hoặc tên khu vực thì tính như bấm nút. Chữ khác vẫn đi tới AI như ở các bước bấm nút hiện nay.
7. **Hỏi về quán bằng câu thường,** ví dụ "quán nào gần mình": khi đã bật quán, máy chủ trả danh sách quán và không gọi AI, giống cách đang làm với mã giảm giá. Câu trả lời ghi rõ đây là quán demo của khoá luận, không phải cửa hàng KFC. Nếu để AI trả lời, khách sẽ nhận thông tin nhà hàng KFC thật và hiểu nhầm.
8. **Đổi ý:** nút *Đổi quán* ở bản xem lại quay về bước chọn quán và giữ tên, số điện thoại, địa chỉ. Đổi cách nhận thì giữ quán nếu quán có hình thức mới, không thì hỏi lại.
9. **Khách quen:** *Lưu cho lần sau* nhớ thêm quán. Quán đã lưu đang ẩn, ngoài giờ hoặc không có hình thức khách chọn thì hỏi lại và nói lý do. *Nhập thông tin khác* và *Xóa thông tin đã lưu* đều hỏi lại cả quán.

**Vị trí**

10. **Xin phép ngay cạnh nút.** Câu xin phép nói rõ đây là dữ liệu nhạy cảm, dùng để làm gì và không lưu. Khi nhận vị trí ở bước này, hệ thống ghi sự kiện `LOCATION_CONSENT` gồm khách nào, lúc nào và phiên bản câu xin phép. Sự kiện không có toạ độ.
11. **Dùng một lần rồi bỏ.** Chỉ giữ trong bộ nhớ khi đang tính; không ghi vào trạng thái hội thoại, đơn hàng, lịch sử chat, log hay lịch sử của AI. Khoảng cách cũng không ghi, vì ba khoảng cách đủ để suy ra vị trí.
12. **Vị trí gửi ngoài bước chọn quán** không được dùng. Bot nói rõ là không lưu. Khi nhân viên đang giữ cuộc trò chuyện, bot im lặng như với các tin khác.
13. Vị trí trực tiếp (live) chỉ lấy điểm đầu tiên. Địa điểm khách tự chọn trên bản đồ của Telegram cũng dùng được.

**Đơn hàng**

14. **Kiểm lại lúc tạo đơn.** Yêu cầu đặt đơn gửi kèm mã quán và phiên bản quán mà khách đã xem. Trong `SHOP_ORDER_GATE`, máy chủ kiểm quán còn bật, đang nhận đơn, có hình thức khách chọn và chưa đổi thông tin. Lưu quán ở trang quản trị dùng cùng khoá này; thứ tự khoá không đổi.
15. **Quán vừa đóng, bị ẩn hoặc tắt hình thức khách chọn:** trả lỗi `STORE_UNAVAILABLE`, không tạo đơn, đưa khách về bước chọn quán và giữ giỏ, tên, số điện thoại. Quán chỉ đổi thông tin, ví dụ địa chỉ, thì gửi lại bản xem lại mới.
16. **Chống trùng đơn như hiện nay** (R-CHECKOUT-01). Mã quán nằm trong mã băm của yêu cầu khi có. Bấm *Đặt đơn* hai lần vẫn ra một đơn, kể cả khi quán đóng cửa ngay sau lần đầu.
17. **Đơn giữ bản chụp** tên, địa chỉ và số điện thoại của quán. Sửa hoặc ẩn quán sau này không đổi đơn cũ.
18. **Điều kiện chung vẫn áp dụng cho mọi quán:** giờ nhận đơn, phí giao, tiền tối thiểu và món hết.

## Vị trí đi qua những đâu

| Nơi | Có vị trí của khách không |
|---|---|
| Webhook và hàng đợi | Có, chỉ trong bộ nhớ khi đang xử lý. Telegram luôn chạy với hàng đợi trong bộ nhớ |
| Tính khoảng cách | Có, tính ngay trên máy chủ, không gọi dịch vụ ngoài |
| Ổ đĩa, đơn hàng, log | Không |
| Tab Hội thoại của nhân viên | Không, chỉ có dòng "[Khách gửi vị trí để chọn quán]" |
| AI | Không |
| Cuộc trò chuyện Telegram của khách | Có, tin vị trí nằm ở đó tới khi khách tự xoá. Trang quyền riêng tư phải nói điều này |

Lý do phải làm chặt là Nghị định 356/2025/NĐ-CP, hiệu lực từ 01/01/2026:

- Vị trí của một người xác định qua dịch vụ định vị là dữ liệu cá nhân nhạy cảm (Điều 4 khoản 1 điểm h).
- Sự đồng ý phải kiểm chứng được và được lưu lại, không được đặt mặc định, và người dùng phải được báo đây là dữ liệu nhạy cảm (Điều 6 khoản 1 đến 4). Quy tắc 10 làm theo các điểm này.

Nội dung trên đọc từ [một bản đăng lại của nghị định](https://ketoananpha.vn/nghi-dinh-356-2025-nd-cp). Cần đối chiếu bản chính thức trên vbpl.moj.gov.vn trước khi trích vào báo cáo; nhóm chưa có tư vấn pháp lý.

## Dữ liệu

**Quán** là một tập dữ liệu mới tên `stores`, tách khỏi `shopSettings`. Không thêm trường vào `shopSettings`: bản cũ kiểm cấu hình rất chặt, gặp trường lạ sẽ báo `SHOP_UNAVAILABLE` và chặn mọi đơn nếu phải quay lại bản cũ.

| Trường | Ghi chú |
|---|---|
| `id`, `revision`, `updatedAt` | Máy chủ tạo. Lưu phải kèm phiên bản cũ, sai thì từ chối |
| `name`, `area`, `address` | Không được chứa "KFC" |
| `phone` | Có thể để trống |
| `latitude`, `longitude` | Phải nằm trong phạm vi Việt Nam, nên dán ngược hai số sẽ bị báo lỗi |
| `pickupEnabled`, `deliveryEnabled`, `acceptingOrders` | Như cửa hàng chung |
| `scheduleEnabled`, `hours` | Dùng lại cách kiểm và cách tính giờ của cửa hàng chung |
| `isActive` | Ẩn quán thay cho xoá |

**Đơn hàng:** `createOrderSchema` thêm `storeId` và `storeRevision`, có thì phải có cả hai. Tên và địa chỉ quán luôn lấy từ máy chủ, không nhận từ client. `OrderStoreSnapshot` thêm `id`. Đơn cũ và đơn từ web không có `id`, vẫn đọc được. `legacyMatches` chỉ dùng cho đơn rất cũ không có mã băm nên không phải đổi.

**Công cụ sao lưu:** `scripts/local-data.cjs` từ chối tập dữ liệu lạ. Phải thêm `stores` vào danh sách cho phép và danh sách không bắt buộc, nếu không thì sao lưu sẽ lỗi ngay khi nhập quán đầu tiên.

**DynamoDB:** adapter có cùng các hàm để hai bản không lệch nhau, nhưng chưa nghiệm thu trên AWS thật. Bản AWS đang chạy dùng dữ liệu local.

## Quản trị và bếp

- **Tab Cửa hàng:** thêm mục *Các quán* bên dưới cấu hình chung, gồm danh sách, thêm, sửa, ẩn. Toạ độ là một ô, dán thẳng từ Google Maps. Tạo và sửa cần phiên quản trị. Không có API công khai liệt kê quán.
- **Bảng bếp:** mỗi thẻ ghi tên quán, và có bộ lọc theo quán. Đơn không có quán ghi *Điểm nhận món chung*. Quán đã ẩn mà còn đơn đang làm vẫn có trong bộ lọc.
- **Chi tiết đơn ở trang quản trị:** ghi tên và địa chỉ quán. Hiện chỗ này chưa hiện cửa hàng.
- **Tin báo đơn sẵn sàng trên Telegram:** ghi tên và địa chỉ quán để khách biết đến đâu.

## Chia việc

| PR | Nội dung | Khách thấy gì khi merge |
|---|---|---|
| **A. Dữ liệu quán** | `stores`, tab Cửa hàng, kiểm quán khi tạo đơn, bảng bếp, chi tiết đơn, công cụ sao lưu | Không đổi gì |
| **B. Chọn quán trong chat** | Bước chọn quán, vị trí, khách quen, tin báo, trang quyền riêng tư và tài liệu | Không đổi gì cho tới khi nhập quán đầu tiên |

- PR A cần Hào review kỹ. File dùng chung bị sửa: `package.json` (thêm bài test), `scripts/local-data.cjs`, kiểu dữ liệu đơn hàng và bếp.
- **Trùng file với PR đang mở của Hào:** #165 (`kitchen-board-panel.tsx`) và #169 (`admin-console.tsx`). Nên merge hoặc chốt hai PR này trước PR A.
- **Trùng file với #176:** bốn tài liệu. Nên merge #176 trước PR B.
- Mỗi PR có issue riêng trước khi code, theo `CONTRIBUTING.md`.

**Mốc dừng đề xuất:** tới 05/01/2027 mà PR A chưa merge thì dừng, giữ một điểm nhận món như hiện nay và chuyển phần này sang hướng phát triển ở chương 6. Khoá code là 15/01, cần chừa thời gian thử trên bot thật và quay video.

## Phát hành, tắt và quay lại bản cũ

- **Phát hành:** một lần, sau khi merge cả hai PR và có phê duyệt riêng. Sau đó nhập ít nhất 3 quán demo ở trang quản trị.
- **Tắt nhanh:** ẩn hết quán thì luồng cũ hoạt động lại, không cần phát hành.
- **Quay lại bản cũ:** đơn hàng vẫn đọc được. Bản cũ bỏ qua `stores` và làm mất danh sách này ở lần ghi kế tiếp, nên phải ghi lại thông tin các quán trước, hoặc nhập lại sau.

## Kiểm tra

**Test tự động, dùng Bot API giả:**
- Không có quán, một quán, từ hai quán; quán thiếu hình thức khách chọn. Test hiện có của WhatsApp, web và Telegram giữ nguyên và phải xanh.
- Thứ tự khoảng cách, quán ngoài giờ không có nút, cả 3 quán gần nhất đều đóng, tất cả đều đóng, một khu vực, hơn 8 quán.
- Vị trí gửi sai bước, vị trí trực tiếp, địa điểm chọn trên bản đồ, vị trí gửi khi nhân viên đang giữ cuộc trò chuyện.
- **Vị trí không bị giữ lại:** gửi một toạ độ dễ nhận ra, rồi tìm toạ độ và các khoảng cách trong toàn bộ thư mục dữ liệu, log và nội dung gửi cho AI. Không được thấy ở đâu.
- Đặt đơn khi quán vừa đóng, vừa ẩn, vừa đổi địa chỉ; bấm *Đặt đơn* hai lần; cùng khoá nhưng khác quán.
- Khách quen đặt lại đúng 6 lần bấm; quán đã lưu đang đóng thì hỏi lại.
- Bảng bếp lọc theo quán, đơn không có quán, quán đã ẩn còn đơn.
- Sao lưu và khôi phục khi có và không có `stores`.

**Thử tay trước khi đưa vào demo:**
- Bot trên máy với AI giả lập, rồi bot AWS sau khi phát hành.
- Điện thoại Android và iPhone.
- Telegram Web và bản máy tính. **Chưa kiểm được** hai bản này có nút gửi vị trí không; nếu không thì khách chọn theo khu vực.

## Tài liệu phải sửa cùng

- `/privacy` và `docs/graduation/participant-consent.md` đang ghi là **không thu vị trí**. Phải sửa trong cùng PR B, trước khi bước này chạy với khách và trước khi mời người thử.
- `docs/compliance.md`: C-DP-2 đang liệt kê đủ các dữ liệu được thu, trong đó chưa có vị trí. Sửa C-DP-2, thêm một mục riêng cho vị trí kèm nguyên văn câu xin phép theo phiên bản.
- `docs/business-rules.md`: thêm các luật về quán.
- Chương 1 và chương 3 đang ghi "nhiều chi nhánh" là ngoài phạm vi. Sửa thành: có chọn quán, còn thực đơn riêng, tồn kho riêng và phân quyền theo quán là ngoài phạm vi.
- `docs/telegram-channel.md`, `docs/local-backup.md`, và dòng "Không xin vị trí" trong [thiết kế đặt món](2026-12-23-telegram-ordering-design.md).
- Slide, kịch bản quay và số lần bấm ở chương 5: chỉ sửa sau khi đã thử trên bot AWS.

## Giới hạn của bản đầu

- Khoảng cách là đường chim bay, ngắn hơn đường đi thật.
- Mọi nhân viên thấy đơn của mọi quán, vì repo có một tài khoản quản trị.
- Báo cáo doanh thu chưa tách theo quán.
- Đơn khách đã xem lại trước khi bật quán đầu tiên vẫn đặt được và vào điểm nhận món chung.

## Cần nhóm quyết

| Việc | Ai | Đề xuất |
|---|---|---|
| Sửa dữ liệu chung của đơn hàng, quản trị, bếp và review PR A | Hào | Trả lời trước 28/12 |
| Tên, khu vực, địa chỉ, toạ độ và giờ mở cửa của 3 quán demo | VINO và nhóm | Dùng địa điểm công cộng; không dùng nhà riêng hay địa chỉ quán KFC thật. Cho một quán đóng sớm để thấy cảnh "đang ngoài giờ" |
| Duyệt câu xin phép dùng vị trí ở phần "Khách thấy gì" | Cả nhóm | Dùng như bản trên |

**Để người làm quyết:** tên hàm, chia file, mã nút, cách nhận ra câu hỏi về quán, câu chữ của các tin phụ. Câu chữ mới được liệt kê trong PR để nhóm duyệt.
