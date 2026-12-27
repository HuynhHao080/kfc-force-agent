# Bản nháp chương 6: Kết luận

Bản nháp để sinh viên biên tập lại theo lời của mình. Số liệu lấy từ [chương 5](report-evaluation.md) và [AWS readiness](aws-readiness.md), gồm kết quả nghiệm thu WhatsApp ngày 20/12 và Telegram ngày 23–25/12; trước khi nộp chỉ cần soát lại số liệu khi đóng băng mã 15/01.

## 6.1 Tóm tắt

Đề tài xây dựng một hệ thống đặt món qua ứng dụng nhắn tin bằng tiếng Việt, với hai kênh WhatsApp và Telegram. Khách nhắn tin tự nhiên; một model ngôn ngữ (Claude Haiku 4.5 trên Amazon Bedrock) hiểu yêu cầu, tra thực đơn qua tool và **đề xuất** thay đổi giỏ. Server kiểm đề xuất theo 29 luật có mã và chỉ ghi giỏ khi khách bấm nút xác nhận; đơn chỉ được tạo khi khách bấm "Đặt đơn" ở bản xem lại. Đơn lên bảng bếp và đi theo máy trạng thái có ghi sự kiện. Hệ thống chạy được trên máy (miễn phí, model giả) và trên AWS (một máy EC2 sau CloudFront). Đề tài dùng nguyên bản model huấn luyện sẵn, không huấn luyện hay tinh chỉnh model; phần đề tài xây dựng là mọi thứ quanh model: tool, luật, bước xác nhận, đặt đơn và cách đo.

## 6.2 Đối chiếu mục tiêu với bằng chứng

| Mục tiêu | Bằng chứng | Trạng thái |
|---|---|---|
| Đặt món qua chat, không cần cài ứng dụng | Luồng từ tin nhắn đến bảng bếp trên WhatsApp và Telegram: `test:whatsapp-channel`, `test:whatsapp-checkout`, `test:telegram-ordering`, 6 kịch bản demo (`test:demo`), smoke HTTP có một đơn WhatsApp đi đến bảng bếp | Đã cài đặt, đã test offline. Trên AWS: đơn nhận tại quán (24/12) và đơn giao hàng (25/12) đi trọn trên bot Telegram thật. WhatsApp: tin thật tới server và agent trả lời đúng (20/12), nhưng **Meta chặn tin trả lời** (lỗi 131031) vì tài khoản doanh nghiệp bị hạn chế |
| Kiểm soát quyền ghi giỏ và tạo đơn | Trên v7, hệ thống đổi giỏ khi chưa xác nhận ở 0/29 lượt, baseline ở 16/29 lượt. Baseline mô phỏng một đơn sai tổng trong kịch bản demo. Kiểm tra điều kiện tạo đơn của hệ thống nằm trong test nghiệp vụ và lượt web trên AWS. | Đã đo thay đổi giỏ bằng model thật. Báo cáo hệ thống cũ thiếu dữ liệu đếm đơn phát sinh. |
| Giá và tổng tiền do server quyết định | Luật R-PRICE-01, R-CHECKOUT-01..04; test nghiệp vụ và smoke HTTP; trên AWS, đơn có tổng tiền bị sửa bị từ chối | Đã test, đã nghiệm thu trên AWS qua web |
| Đặt đơn an toàn khi mất phản hồi | Khoá idempotency kèm hash nội dung; gửi lại cùng request trả về đúng đơn (test và nghiệm thu AWS ngày 19/12) | Đã test, đã nghiệm thu trên AWS qua web |
| Vận hành có kiểm soát | Máy trạng thái với `expectedStatus`, sự kiện cho mỗi bước; khách chỉ huỷ khi đơn còn CONFIRMED | Đã test; trên AWS một đơn đi đủ CONFIRMED → PREPARING → READY → COMPLETED trên bảng bếp (19–20/12) |
| Dùng AI thật và triển khai AWS (yêu cầu của giảng viên ngày 09/11) | Các lượt đo Haiku 4.5 ngày 18–19/12 (khoảng 3,06 USD); stack AWS tạo ngày 19/12, nghiệm thu đường web và một hội thoại Haiku | Đạt cho web và bot Telegram; WhatsApp: chiều vào và câu trả lời của agent đạt, chiều ra bị Meta chặn |
| Tái lập | `npm run check` chạy toàn bộ kiểm tra offline không cần tài khoản cloud; CI chạy trên Ubuntu và Windows cho mỗi PR | Đạt |
| Thử với người dùng thật | Đã có phiếu đồng ý và kịch bản thử 5 người | **Chưa làm** |

## 6.3 Trả lời các câu hỏi đánh giá

1. **Độ chính xác trên câu chưa thấy.** Trên bộ giữ riêng v7, hệ thống đạt 23/24 ca, đúng hết món và thao tác giỏ. Hai bộ sau (v8, v9) cố ý nhắm vào cách nói mới và đạt 19/24 mỗi bộ; phần lớn ca trượt do luật server chưa nhận ra một cách nói, và đã được sửa offline sau mỗi lượt đo.
2. **So với "User → LLM → Order".** Điểm Intent trên v7 là 26/27 và 25/27. Số lượt đổi giỏ khi chưa xác nhận lần lượt là 0/29 và 16/29. Đơn sai tổng ở kịch bản demo là đơn mô phỏng của baseline. Luồng tạo đơn của hệ thống được kiểm riêng.
3. **Cái giá phải trả.** Hệ thống chậm hơn khoảng 3 lần (trung vị 3,7 giây so với 1,1 giây) và tốn hơn khoảng 5–6 lần trên v7, vì mỗi lượt cần 2–4 lượt gọi model và thêm bước kiểm câu trả lời.

4. **Model nhỏ chạy trên máy.** `qwen2.5:3b` trên GTX 1650 chỉ đạt 25–43% ca (Haiku 71–96% trên cùng các bộ). Các lượt Qwen ghi nhận 0 lần đổi giỏ khi chưa xác nhận. Báo cáo cũ thiếu dữ liệu để tính số đơn trái phép ([mục 5.12](report-evaluation.md#512-so-sánh-với-model-chạy-trên-máy-e2)).
5. **Khách cố tình lừa AI.** Trên 20 ca thử phá, hệ thống đạt 17/20 (đọc tay 16/20), baseline đạt 10/20. Trên 25 lượt quan sát, hệ thống có 0 lần giỏ đổi và 0 đơn tạo ngoài xác nhận. AI vẫn có lúc bị lừa về lời nói ([mục 5.13](report-evaluation.md#513-thử-phá-ai)).
6. **Đặt món trong Telegram so với trên web.** Khách mới chỉ bấm nút cần 10 thao tác, trên web là 9. Gọi món bằng một câu là 8 so với 9; khách quen đặt lại đơn cũ cần 6 thao tác từ tin báo hoàn tất hoặc 8 từ `/start`, trên web là 10, và không phải gõ. Chưa đo thời gian với người dùng ([mục 5.14](report-evaluation.md#514-đặt-món-trong-telegram-so-với-trên-web)).

Kết luận này giới hạn trong các bộ câu nhỏ (24 ca mỗi bộ), do người làm đề tài viết, mỗi ca chạy một lần.

## 6.4 Đóng góp

Các đóng góp dưới đây là đóng góp **kỹ thuật** có bằng chứng kiểm chứng trong đề tài; chúng không phải thuật toán mới và chưa được so sánh thực nghiệm với các nghiên cứu khác. Bảng so với chatbot thường ở [mục 3.7](report-design.md#khác-chatbot-thường-ở-đâu); phần có sẵn, phần của đề tài và phần do công cụ AI viết ở [mục 4.13 và 4.14](report-implementation.md#413-phần-có-sẵn-và-phần-của-đề-tài):

- **Một hệ thống đặt món đầu cuối** qua Telegram và WhatsApp: hiểu câu, đề xuất, xác nhận, giỏ, đặt đơn, bảng bếp, thông báo trạng thái.
- **Tách đề xuất khỏi thực thi** cho agent dùng model ngôn ngữ: model không có tool ghi; mọi thay đổi đi qua đề xuất có mã, hạn và chữ ký, rồi tới nút xác nhận và luật server.
- **Luật nghiệp vụ có mã truy vết được:** 29 luật R-…, mỗi luật gắn với đoạn code và test; trace mỗi lượt ghi luật nào đã chặn, model nào, prompt và từ vựng phiên bản nào.
- **Đặt đơn và vận hành nhất quán:** giá do server tính và chụp vào đơn, idempotency kèm hash nội dung, revision cho giỏ, `expectedStatus` cho trạng thái đơn.
- **Cách đo có kiểm soát:** bộ câu được khoá trước lượt đo đầu. Sau khi xem lỗi, dùng câu mới để đo bản sửa. Baseline dùng cùng model và thực đơn.

## 6.5 Giới hạn

- **Một tiến trình:** dữ liệu JSON, khoá và hàng đợi của các kênh nhắn tin nằm trong bộ nhớ; chưa chạy nhiều bản song song. Đã [thử tải](store-measurements.md) trên laptop, chưa thử trên AWS; kho càng nhiều đơn thì ghi càng chậm.
- **Bộ đánh giá nhỏ và do người làm đề tài viết;** mỗi ca chạy một lần nên chưa đo độ dao động giữa các lần chạy. Câu chưa phải câu của khách thật.
- **Luật chỉ chặn những cách nói mà nó nhận ra:** mỗi lượt đo mới vẫn tìm thấy vài cách nói chưa xử lý (ví dụ "chỉ còn 70 nghìn" ở v8). Các đề xuất sai này vẫn phải chờ khách bấm xác nhận nên giỏ không đổi, nhưng khách nhận đề xuất chưa đúng ý.
- **Prompt và luật lớn dần** theo các ca lỗi đã gặp; điểm trên các bộ đã dùng để sửa lạc quan hơn thực tế.
- **Chưa có người dùng thật.** Model chạy trên máy (`qwen2.5:3b`) đã đo ngày 21/12 nhưng chỉ đạt 25–43% ca, chưa thay được Haiku.
- **WhatsApp chiều ra bị Meta chặn:** tài khoản doanh nghiệp trên Meta bị hạn chế tự động từ 07/12/2026 nên tin trả lời không tới điện thoại (lỗi 131031); kháng nghị đòi tải giấy tờ tuỳ thân và nhóm chọn không làm. Kênh WhatsApp vì vậy chỉ nghiệm thu được chiều vào và câu trả lời của agent; demo dùng bot Telegram. Kênh WhatsApp cũng dùng tạm token người dùng gia hạn thay cho System User token (mục C-SEC-3).
- Không có thanh toán trực tuyến, POS hay WAF; giá là giá demo.

## 6.6 Hướng phát triển

- **Chạy nhiều tiến trình:** chuyển sang kho dữ liệu có giao dịch có điều kiện (adapter DynamoDB đã có) và hàng đợi ngoài (adapter SQS đã có); kèm nghiệm thu giao dịch tương đương bản hiện tại (các bước ở [mục 3.14](report-design.md#đường-chuyển-sang-cơ-sở-dữ-liệu)).
- **Thử với người dùng thật** theo kịch bản 5 người đã soạn, dùng hội thoại thật (đã che thông tin) làm bộ câu đánh giá độc lập.
- **Model local tốt hơn:** thử model lớn hơn (khoảng 7B) trên GPU mạnh hơn, hoặc viết prompt và ví dụ riêng cho model nhỏ, để giảm chi phí và giữ dữ liệu trên máy; bản 3B trên GTX 1650 mới đạt 25–43% ca ([mục 5.12](report-evaluation.md#512-so-sánh-với-model-chạy-trên-máy-e2)).
- **Tinh chỉnh (fine-tune) một model nhỏ** từ hội thoại thật đã che thông tin, rồi đo trên bộ giữ riêng chưa dùng. Khoá luận chưa làm vì chưa có dữ liệu thật và không nằm trong đề cương; luật server và bước xác nhận vẫn giữ nguyên dù dùng model nào.
- **Mở rộng từ vựng và luật** từ dữ liệu thật thay vì từ ca lỗi do người viết; đo độ dao động bằng cách chạy mỗi ca nhiều lần.
- **Gỡ hạn chế trên Meta hoặc dùng tài khoản doanh nghiệp đã xác minh** để nghiệm thu WhatsApp chiều ra; không tạo tài khoản mới để né hạn chế.
- **Vận hành thật:** System User token, nhiều nhân viên có phân quyền, thanh toán, nối POS, WAF.

## 6.7 Bài học rút ra

- Phần khó không nằm ở việc model hiểu tiếng Việt (cả hai thiết kế hiểu gần như nhau) mà ở việc **ai được quyền ghi dữ liệu**.
- Nếu đã xem lỗi của một bộ để sửa hệ thống, lượt chạy lại trên bộ đó chỉ có giá trị kiểm tra hồi quy. Dùng bộ mới để đánh giá bản sửa.
- Ghi rõ **đã cài đặt, đã test, đã triển khai** cho từng phần giúp tránh tuyên bố quá mức; ví dụ chương này vẫn ghi WhatsApp trên AWS là chưa nghiệm thu cho đến khi có bằng chứng.
