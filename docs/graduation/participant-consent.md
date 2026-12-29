# Phiếu đồng ý tham gia thử nghiệm (C-DP-7)

Chỉ thêm số WhatsApp hoặc chat id Telegram của một người vào allowlist sau khi người đó đã gửi phiếu đồng ý (C-DP-7, C-WA-10). Tài liệu có hai phần:

- **Phần 1**: quy trình cho nhóm, từ lúc mời người tham gia tới khi kết thúc dự án.
- **Phần 2**: nội dung phiếu đưa cho người tham gia. Chép nguyên sang Google Form, điền các chỗ `[...]` khi gửi.

Nội dung phiếu phải khớp với trang `/privacy` (`src/app/privacy/page.tsx`) và với hành vi thật của hệ thống (bảng ở Phần 3). Đổi một bên thì sửa cả hai trong cùng PR.

Không đưa phiếu đã điền, họ tên, số điện thoại hay sổ người tham gia vào repo, báo cáo hoặc chat với AI (C-DP-8).

## Phần 1. Quy trình cho nhóm

### Chuẩn bị

1. Chủ dự án tạo Google Form từ Phần 2 bằng tài khoản Google của mình:
   - Tắt "Thu thập địa chỉ email"; phiếu không cần email.
   - Bật "Bắt buộc" cho 4 ô đồng ý ở mục *Xác nhận*. Thiếu một ô thì không gửi được phiếu.
   - Không chia sẻ trang kết quả của form. Chỉ chủ dự án xem được câu trả lời.
2. Mở một bảng tính riêng làm **sổ người tham gia**, cũng chỉ chủ dự án xem được. Mỗi dòng gồm: mã người tham gia (P1–P5), ngày đồng ý, đồng ý hay không với ô tuỳ chọn A và B, ngày thêm vào allowlist, ngày rút lui hoặc ngày xoá dữ liệu. Sổ không ghi số điện thoại và chat id: số chỉ nằm trong câu trả lời form và trong secret, chat id chỉ nằm trong `.env.local` của máy chạy thử.
3. Trước khi gửi phiếu cho ai, kiểm tra những gì phiếu hứa đã chạy được trên bản AWS (Phần 3). Hiện tất cả mới được kiểm thử offline, chưa triển khai.
4. Nếu có người thử qua Telegram, làm xong mục *Trước khi mời người ngoài nhóm* của [kênh Telegram](../telegram-channel.md).

### Mời và nhận phiếu

1. Chỉ mời người từ 18 tuổi trở lên, tối đa 5 người (giới hạn của allowlist).
2. Gửi link form kèm link `https://<tên miền CloudFront>/privacy`. Nói rõ người được mời có thể từ chối mà không ảnh hưởng gì.
3. Khi có phiếu mới, kiểm tra:
   - đủ 4 ô bắt buộc;
   - với WhatsApp: số đúng định dạng quốc tế; với Telegram: có tên hiển thị để nhận ra đúng người;
   - người tham gia không ghi chú thêm điều kiện gì trái với phiếu.
4. Gán mã P1–P5 và ghi vào sổ. Mã này dùng thay cho tên trong ghi chép, khảo sát và báo cáo.

### Thêm vào allowlist

1. Chủ dự án mở `WhatsAppSecret` trong Secrets Manager (Console) và thêm số vào `testRecipientAllowlist`, cách nhau bằng dấu phẩy. Không gửi số qua chat.
2. Tạo lại container để giá trị mới có hiệu lực, theo [kênh WhatsApp](../whatsapp-channel.md) mục secret. Đây là thao tác ghi trên AWS nên cần duyệt.
3. Ghi ngày thêm vào sổ, rồi hẹn giờ thử với người tham gia. Báo trước rằng tin đầu tiên họ nhận là thông báo của Force Agent Demo về dữ liệu và cách dừng.

Với Telegram, người ngoài nhóm chỉ dùng bot trên AWS. Bot thử trên máy chỉ dành cho thành viên nhóm, và ở đây dùng để lấy chat id:

1. Nhờ người tham gia mở **bot thử trên máy** và bấm *Start* **sau khi** đã gửi phiếu. Lấy chat id của họ như bước 3 của mục *Chạy thử với bot thật* trong [kênh Telegram](../telegram-channel.md), đối chiếu tên hiển thị với phiếu. Chat id của một người giống nhau ở mọi bot.
2. Thêm chat id vào `telegramAllowlist` của `WhatsAppSecret`, rồi [làm mới Telegram](../telegram-channel.md#chạy-trên-aws) (`telegram-refresh`). Đây là thao tác ghi trên AWS nên cần duyệt. Không gửi chat id qua chat.
3. Ghi ngày thêm vào sổ, rồi gửi người tham gia đường dẫn của bot trên AWS.

### Khi người tham gia rút lại đồng ý

Làm theo đúng thứ tự. Gỡ số hoặc chat id khỏi allowlist trước thì hệ thống bỏ qua mọi tin của họ, kể cả "xóa dữ liệu" (C-WA-10).

1. Người tham gia gõ "xóa dữ liệu" trong kênh đã dùng (WhatsApp hoặc Telegram; dùng cả hai thì gõ ở cả hai) và bấm **Xóa dữ liệu**. Nếu họ còn đơn chưa xong, hoàn tất hoặc huỷ đơn đó trên bảng bếp rồi nhờ họ gõ lại.
2. Gỡ số khỏi `testRecipientAllowlist` và tạo lại container; với Telegram, gỡ chat id khỏi `telegramAllowlist` rồi làm mới Telegram.
3. Xoá câu trả lời form, câu trả lời khảo sát và phiếu ghi quan sát của mã đó; ghi ngày xoá vào sổ.
4. Không dùng đoạn trích hay ảnh chụp của người đó. Nếu số liệu tổng hợp chưa chốt thì loại người đó khỏi số liệu.

Giới hạn hiện tại: chưa có nút xoá dữ liệu phía nhân viên. Nếu người tham gia không tự gõ được (ví dụ mất điện thoại), ghi lại trong sổ và xoá khi kết thúc dự án; cần xoá sớm hơn thì phải làm thêm công cụ.

### Khi kết thúc dự án

"Kết thúc" là sau khi có kết quả bảo vệ (bảo vệ dự kiến 23/01/2027). Ghi ngày cụ thể vào phiếu trước khi gửi.

1. Xoá dữ liệu của người tham gia trên máy chủ. Đây là thao tác xoá trên AWS, cần duyệt riêng. Trên máy của nhóm từng chạy bot thử, xoá thư mục `LOCAL_DATA_DIR` đã dùng.
2. Gỡ số test hoặc xoá app trên Meta, xoá bot Telegram và thu hồi token (C-SEC-7).
3. Xoá form, câu trả lời khảo sát, phiếu ghi quan sát và sổ người tham gia.
4. Chỉ giữ số liệu tổng hợp và đoạn trích đã ẩn danh nằm trong báo cáo.

## Phần 2. Nội dung phiếu

> Chép phần dưới đây sang Google Form. Các chỗ `[...]` điền khi gửi; không điền vào file này.

### Phiếu thông tin và đồng ý tham gia thử nghiệm Force Agent Demo

- **Đề tài:** KFC Force Agent – Hệ thống tác vụ đặt món KFC thông minh dựa trên tác tử AI
- **Sinh viên thực hiện:** [Sinh viên], [Khoa], [Trường]
- **Giảng viên hướng dẫn:** [Giảng viên]

"KFC" là nhãn hiệu của chủ sở hữu tương ứng. Đề tài là sản phẩm học thuật độc lập, không liên kết, không được tài trợ hay xác nhận bởi KFC Việt Nam. Thực đơn và giá được thu thập từ website công khai chỉ nhằm mục đích nghiên cứu.

#### Thử nghiệm này là gì

Force Agent Demo là trợ lý đặt món thử nghiệm qua WhatsApp hoặc Telegram, dùng AI để hiểu tin nhắn và đề xuất giỏ hàng. Nhóm muốn biết người dùng thật có đặt món dễ dàng không và trợ lý hiểu đúng tới đâu. Kết quả dùng cho báo cáo khóa luận.

#### Bạn sẽ làm gì

- Nhắn tin với "Force Agent Demo" trên Telegram để làm 3 nhiệm vụ ngắn: đặt một món nhóm đưa, đổi ý giữa chừng, và đặt một đơn theo ý bạn.
- Đặt lại món đầu tiên trên app hoặc website của KFC để nhóm so hai cách, và **dừng trước nút đặt đơn**, nên không phát sinh đơn thật. Nhóm chỉ ghi thời gian và bạn làm được hay không; nhóm không xem, không ghi thông tin tài khoản KFC của bạn. Bạn có thể bỏ qua phần này.
- Một thành viên nhóm ngồi cạnh hoặc gọi thoại để quan sát; không quay màn hình, không ghi âm.
- Trả lời một phiếu khảo sát ngắn, khoảng 5 phút, sau khi dùng.
- Tổng thời gian khoảng [25] phút, trong khoảng từ [ngày bắt đầu] đến [ngày kết thúc].

Không có mua bán thật: không thanh toán, không giao món, không ai gọi cho bạn để giao hàng. Đơn chỉ hiện trên bảng bếp của bản demo. Khi chốt đơn giao hàng, bạn có thể dùng tên gọi khác và một địa chỉ không có thật.

#### Dữ liệu được thu thập

- Nếu bạn dùng WhatsApp: số WhatsApp và tên hiển thị WhatsApp.
- Nếu bạn dùng Telegram: tên hiển thị và mã cuộc trò chuyện Telegram (chat ID). Bot không tự biết số điện thoại của bạn; bot chỉ nhận số khi bạn nhắn số hoặc bấm nút chia sẻ số lúc chốt đơn.
- Nội dung tin nhắn và các nút bạn bấm.
- Đơn thử nghiệm: món, số lượng, tổng tiền tham khảo, quán demo bạn chọn, tên người nhận, số điện thoại, ghi chú, và địa chỉ nếu bạn chọn giao hàng.
- Trên Telegram, chỉ khi bạn bấm "Lưu cho lần sau": tên người nhận, số điện thoại, địa chỉ và quán của đơn vừa đặt, để điền sẵn cho lần chốt đơn sau.
- Trên Telegram, chỉ khi bạn tự gửi vị trí ở bước chọn quán, bằng nút "Gửi vị trí của tôi" hoặc từ menu của Telegram: vị trí bạn gửi. Đây là dữ liệu cá nhân nhạy cảm. Hệ thống chỉ dùng một lần để tính khoảng cách tới các quán demo rồi bỏ, không lưu và không gửi cho AI; hệ thống chỉ ghi lại rằng bạn đã gửi và gửi lúc nào. Không muốn gửi thì bạn chọn quán theo khu vực. Vị trí bạn gửi vào lúc khác không được dùng và không được lưu.
- Câu trả lời khảo sát và ghi chú quan sát của thành viên nhóm (thời gian làm trên Telegram và trên app hoặc website KFC, hoàn thành nhiệm vụ hay không, đã từng dùng app KFC chưa, nhận xét), gắn với mã người tham gia (ví dụ P3), không gắn với tên.
- Phiếu này: họ tên, số WhatsApp hoặc tên hiển thị Telegram, và thời điểm bạn gửi phiếu.

Nhóm **không** hỏi và không lưu số thẻ, số tài khoản ngân hàng, số CCCD, mật khẩu hay mã OTP. Nếu bạn lỡ gửi, hệ thống che phần đó trước khi lưu và trước khi chuyển cho AI. Nhóm cũng không thu email hay ngày sinh của bạn.

#### Ai xử lý dữ liệu và ở đâu

- **Meta (WhatsApp)** chuyển tin nhắn. Meta có thể lưu tin nhắn ngoài Việt Nam theo điều khoản của Meta; nhóm không kiểm soát phần này.
- **Telegram** chuyển tin nhắn nếu bạn dùng bot Telegram. Cuộc trò chuyện với bot được lưu trên máy chủ của Telegram, không mã hóa đầu cuối, theo chính sách của Telegram; nhóm không kiểm soát phần này. Tin vị trí bạn gửi cũng nằm trong cuộc trò chuyện này tới khi bạn tự xóa.
- **Amazon Web Services (AWS)** chạy máy chủ của bản demo cho WhatsApp và Telegram tại Singapore, trên ổ đĩa được mã hóa. Amazon Bedrock chạy mô hình AI Claude (của Anthropic) để đọc tin nhắn đã che dữ liệu nhạy cảm và soạn câu trả lời; yêu cầu tới mô hình có thể được xử lý ở vùng AWS khác ngoài Singapore.
- **Thành viên nhóm** đọc cuộc trò chuyện khi bạn gõ "gặp nhân viên", khi cần hỗ trợ, hoặc khi kiểm tra chất lượng thử nghiệm.

Nhóm không bán dữ liệu, không dùng cho quảng cáo và không chia sẻ cho bên nào khác.

#### Dữ liệu được lưu bao lâu

- Tin nhắn và ngữ cảnh trò chuyện: tối đa 90 ngày kể từ tin nhắn cuối của bạn.
- Thông tin nhận hàng bạn đã bấm "Lưu cho lần sau": xóa cùng lúc với tin nhắn, hoặc sớm hơn khi bạn bấm "Xóa thông tin đã lưu" ở bước chốt đơn.
- Mọi dữ liệu còn lại của bạn trên máy chủ, phiếu này và câu trả lời khảo sát: xóa khi dự án kết thúc, dự kiến trước ngày [ngày xoá, sau buổi bảo vệ].
- Báo cáo khóa luận chỉ có số liệu tổng hợp, và đoạn trích hoặc ảnh chụp đã bỏ tên, số điện thoại và địa chỉ (chỉ khi bạn đồng ý ở ô A, B bên dưới). Báo cáo được lưu theo quy định của trường.

#### Rủi ro, chi phí và lợi ích

- Trợ lý có thể hiểu sai hoặc trả lời chậm vì đây là bản thử. Không có giao dịch thật nên bạn không mất tiền hay nhận món sai.
- Dữ liệu đi qua dịch vụ đặt ở nước ngoài. Nhóm giảm rủi ro bằng cách che dữ liệu nhạy cảm, mã hóa ổ đĩa, chỉ cho thành viên nhóm có mật khẩu xem dữ liệu, và xóa dữ liệu theo thời hạn ở trên.
- Chi phí của bạn: dung lượng mạng khi dùng WhatsApp hoặc Telegram. Thù lao: [không có / ghi rõ nếu có].
- Bạn không nhận lợi ích trực tiếp; kết quả giúp nhóm đánh giá đề tài.

#### Tham gia là tự nguyện

- Bạn có thể từ chối, hoặc rút lại đồng ý bất cứ lúc nào, không cần nêu lý do và không bị ảnh hưởng gì.
- Cách rút: gõ "xóa dữ liệu" trong WhatsApp hoặc Telegram và bấm xác nhận, rồi báo cho người đã mời bạn. Nhóm sẽ gỡ bạn khỏi danh sách thử và xóa câu trả lời của bạn. Nếu bạn rút sau ngày [ngày nộp báo cáo], số liệu tổng hợp đã nộp không sửa lại được, nhưng dữ liệu gốc của bạn vẫn bị xóa.
- Trong WhatsApp hoặc Telegram, bạn gõ:
  - "gặp nhân viên" để nói chuyện với người thật trong nhóm;
  - "dừng" để ngừng nhận tin, "bắt đầu" để dùng lại;
  - "xóa dữ liệu" để xóa lịch sử trò chuyện và thông tin nhận hàng nhóm đang giữ. Bản lưu trong ứng dụng WhatsApp hoặc Telegram thì bạn tự xóa.
- Bạn có thể hỏi nhóm đang giữ những dữ liệu gì của bạn.
- Chi tiết: Chính sách quyền riêng tư tại [https://<tên miền CloudFront>/privacy].

#### Liên hệ

[Sinh viên], qua [kênh liên hệ].

#### Xác nhận

Bắt buộc. Phiếu chỉ gửi được khi bạn đánh dấu cả 4 ô:

1. ☐ Tôi từ 18 tuổi trở lên.
2. ☐ Tôi đã đọc thông tin trên và trang Chính sách quyền riêng tư, và tự nguyện tham gia thử nghiệm.
3. ☐ Tôi đồng ý để dữ liệu nêu trên được xử lý qua Meta (nếu tôi dùng WhatsApp) hoặc Telegram (nếu tôi dùng Telegram), và AWS (gồm Amazon Bedrock), có thể ở ngoài Việt Nam, để chạy thử nghiệm và đánh giá khóa luận.
4. ☐ Tôi hiểu đây là bản thử: không thanh toán, không giao hàng thật, và không phải kênh của KFC Việt Nam.

Tuỳ chọn. Chọn "Không" thì bạn vẫn tham gia bình thường:

- A. Nhóm được trích nguyên văn một vài tin nhắn của tôi, đã bỏ tên, số điện thoại và địa chỉ, trong báo cáo và slide bảo vệ. ○ Có ○ Không
- B. Nhóm được dùng ảnh chụp màn hình cuộc trò chuyện của tôi, đã che số điện thoại và tên, trong báo cáo và slide bảo vệ. ○ Có ○ Không

Thông tin của bạn:

- Họ và tên: ________
- Kênh dùng để thử: ○ WhatsApp ○ Telegram
- Nếu dùng WhatsApp, số WhatsApp (để thêm vào danh sách được phép nhắn): ________
- Nếu dùng Telegram, tên hiển thị Telegram (để nhóm nhận ra bạn khi thêm vào danh sách): ________
- Thời điểm đồng ý: Google Form tự ghi khi bạn gửi phiếu.

## Phần 3. Phiếu hứa gì và hệ thống làm gì

Trạng thái ở cột cuối là hiện trạng ngày 29/12/2026 cho kênh Telegram; các dòng chỉ nói về WhatsApp giữ như ngày 15/12/2026. "Offline" nghĩa là đã có code và test chạy local, chưa chạy trên AWS. Các dòng ghi "Telegram" được thêm ngày 22/12/2026, dòng về vị trí thêm ngày 24/12/2026 và cập nhật ngày 25/12/2026; bảng đối chiếu đầy đủ ở [tuân thủ, mục 6.1b](../compliance.md).

| Phiếu hứa | Cơ chế | Mã | Trạng thái |
|---|---|---|---|
| Chỉ người đã đồng ý nhắn được | Allowlist đầu vào; người khác nhắn bị bỏ qua, không lưu, không gọi AI | C-WA-10, C-WA-2 | Offline |
| Thông báo dữ liệu ở tin đầu | `GREETING_NOTICE`; Telegram: `TELEGRAM_GREETING_NOTICE` | C-DP-1 | Telegram: đã thử trên bot AWS 23/12 |
| Chỉ thu tên, số, địa chỉ khi giao, ghi chú | Luồng chốt đơn có danh sách trường cố định | C-DP-2 | Telegram: đã đặt đơn nhận tại quán và đơn giao trên bot AWS 24–25/12 |
| Trên Telegram chỉ lưu thông tin nhận hàng khi người tham gia bấm nút | Nút "Lưu cho lần sau"; "Xóa thông tin đã lưu"; xoá cùng hội thoại | C-DP-2, C-DP-3, C-DP-5 | Đã thử lưu với bot thật trên máy (AI mock) 23/12; chưa thử trên AWS |
| Trên Telegram, vị trí chỉ dùng một lần khi người tham gia tự gửi ở bước chọn quán | Tính khoảng cách trong bộ nhớ rồi bỏ; gửi lúc khác thì không dùng; chỉ ghi sự kiện đồng ý `LOCATION_CONSENT` | C-DP-9 | Đã thử với bot thật trên máy (AI mock); có trong bản AWS từ 25/12/2026, chưa thử ở đó |
| Không lưu thẻ, tài khoản, CCCD, mật khẩu, OTP | Che trước khi lưu và trước AI | C-DP-4 | Offline |
| Lưu tin nhắn tối đa 90 ngày | Lịch xoá trong tiến trình, `CHANNEL_PURGE_AUTO=1` | C-DP-5 | Đang bật trên AWS, gồm cả Telegram; đã test offline |
| "xóa dữ liệu", "dừng", "gặp nhân viên" | Compliance Gate | C-DP-3, C-WA-3, C-WA-6 | Telegram: đã thử cả ba lệnh trên bot AWS 24–25/12 |
| Log che số điện thoại | `maskPhone()` | C-DP-6 | Offline |
| Ổ đĩa mã hóa, máy chủ ở Singapore | EBS `Encrypted: true`, vùng `ap-southeast-1` | — | Đã triển khai theo template 19/12 |
| Mật khẩu quản trị và khóa WhatsApp ngoài mã nguồn | Secrets Manager | — | Đã triển khai 19/12; bot Telegram đọc token từ đây từ 23/12 |
| Xóa dữ liệu khi kết thúc dự án | Thủ công, theo Phần 1 | C-SEC-7 | Chưa tới lúc |

Trước khi gửi phiếu cho người đầu tiên, nghiệm thu các dòng "Offline" trên bản AWS và cập nhật cột này.
