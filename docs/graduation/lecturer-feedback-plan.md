# Kế hoạch làm theo góp ý của giảng viên hướng dẫn

Ngày 26/12/2026. Đóng băng mã 15/01/2027, bảo vệ 23/01/2027. Người đọc: VINO, Hào, Khánh. **Trạng thái ngày 28/12: 12/19 việc đã xong, xem các ô đánh dấu bên dưới; phần đo bằng Haiku chờ bộ câu v10.** Tên người phụ trách là đề xuất.

## Cô góp ý gì

Ngày 25/12 cô nhận xét hướng làm phù hợp, và việc dùng model có sẵn qua API không phải vấn đề. Cô không cần thêm nhiều chức năng; cô cần chiều sâu kỹ thuật và chất lượng thực nghiệm.

| Góp ý | Đã có (lúc 26/12) | Còn thiếu (lúc 26/12) | Việc |
|---|---|---|---|
| 1. Lý thuyết, kiến trúc, thuật toán, điều phối công cụ | Chương 2 (gọi công cụ, ReAct), mục 3.7 (ba lớp, bảng luật) | Thuật toán của vòng lặp agent; phần nghiên cứu liên quan còn mỏng | A |
| 2. Phần nhóm tự xây, khác chatbot thường | Mục 6.4 | Bảng so sánh; nói rõ phần của Haiku, của nhóm và của công cụ AI hỗ trợ viết mã | B |
| 3. Thêm dữ liệu, chạy nhiều lần, so sánh | Các bộ câu khoá trước khi đo, baseline, Qwen | Mỗi bộ chạy một lần; câu do Claude viết từ v3; chưa đo riêng từng lớp bảo vệ | C |
| 4. Đánh giá định lượng | Bảy chỉ số, độ trễ, chi phí | Độ dao động, khoảng tin cậy, chi phí mỗi ca đạt | C |
| 5. Cơ sở dữ liệu, bảo mật, triển khai | Bản chạy trên AWS, `docs/compliance.md` | Dữ liệu là file JSON; chưa thử tải, chưa thử dừng đột ngột | D |

## Quyết định và việc cần chốt trước 28/12

1. **Ngân sách Haiku: VINO đã duyệt thêm tối đa 7 USD ngày 26/12.** Tổng trần là 12 USD, đã dùng khoảng 4,01 USD. Đợt đo dưới đây ước tính 6 USD, cộng 1 USD dự phòng. VINO vẫn duyệt riêng từng lượt chạy, kèm số lượt gọi tối đa.
2. **Ai viết câu mới.** Đề xuất Hào và Khánh, mỗi người 25 câu, có thể nhờ bạn bè góp câu.
3. **Hỏi cô về cơ sở dữ liệu.** Câu hỏi: "Demo chạy một máy chủ, lưu bằng file JSON có sao lưu, kèm thử nghiệm và phân tích giới hạn, đã đủ chưa, hay nhóm cần chuyển sang hệ quản trị cơ sở dữ liệu ạ?"

## A. Lý thuyết và thuật toán (góp ý 1)

Phụ trách: VINO. Hạn: 02/01. Không tốn phí.

- [x] A1. Chương 3: thêm mã giả và sơ đồ của một lượt xử lý, viết theo mã thật trong `src/lib/agent/tool-agent/agent.ts`. Phải nêu được: tối đa 4 lượt gọi model mỗi tin; khi nào gọi tool, khi nào dừng; câu trả lời bị chặn thì model được sửa ra sao; khi nào khách nhận câu dự phòng.
- [x] A2. Chương 3: thêm bảng điều phối 9 tool: khi nào model gọi, đầu vào, server kiểm gì, kết quả đi đâu. Ghi rõ không tool nào ghi giỏ hay đặt đơn.
- [ ] A3. Đi hết một ví dụ thật qua thuật toán, từ câu khách tới giỏ hàng, kèm trace ở tab Giám sát AI. Đã viết hai ví dụ thật ở mục 3.7 (HO-241 và HO-263). Bản Word đã có hai ảnh tab Giám sát AI từ lần diễn tập 22/12, nhưng của câu khác. **Còn thiếu ảnh của đúng hai ví dụ này**; chụp khi có lượt Haiku được duyệt trên AWS.
- [ ] A4. Chương 2: thêm 5–8 công trình về agent gọi công cụ, chèn lệnh (prompt injection), con người duyệt và đánh giá agent. Mỗi công trình phải có người trong nhóm mở đọc, và nêu nó khác đề tài ở đâu.

**Xong khi:** một thành viên không viết phần này đọc xong vẽ lại được vòng lặp và chỉ đúng đoạn mã tương ứng.

## B. Phần nhóm tự xây (góp ý 2)

Phụ trách: cả nhóm, VINO viết. Hạn: 05/01. Không tốn phí.

- [x] B1. Bảng so sánh ba loại: chatbot theo từ khoá, chatbot chỉ gọi API, và hệ thống này. Tiêu chí: hiểu câu tự nhiên, nguồn của giá, ai được ghi giỏ, chống lừa, truy vết. Tiêu chí nào có số đo ở phần C thì dùng số đo.
- [x] B2. Bảng ranh giới: phần của Anthropic (model Haiku 4.5), phần của thư viện và AWS, phần của đề tài (prompt, tool, từ vựng, 29 luật, bước xác nhận, bộ kiểm câu trả lời, kênh, bộ đo).
- [x] B3. Chương 4: thêm một mục về công cụ AI hỗ trợ lập trình. Ghi đúng rằng phần lớn mã agent do Claude viết theo yêu cầu và quyết định của nhóm, và nhóm đã kiểm lại bằng cách nào. Phải khớp với mục 5.8 và 5.13.
- [ ] B4. Mỗi thành viên tự giải thích được, không nhìn tài liệu: vòng lặp agent, bước xác nhận, và một luật kèm test của luật đó. Tập hỏi đáp chéo ngày 14/01.

## C. Thực nghiệm (góp ý 3 và 4)

Đây là phần ưu tiên cao nhất.

### Bộ câu v10

- [ ] C1. 50 ca mới, mã bắt đầu từ HO-277. Hào và Khánh viết, hạn 31/12. Mẫu bảng, cách ghi và lệnh tự kiểm: [hướng dẫn viết câu v10](../v10-case-writing.md).

| Nhóm câu | Số ca |
|---|---:|
| Gọi món rõ ràng, một hoặc nhiều món | 12 |
| Tiếng Việt đời thường: viết tắt, không dấu, sai chính tả | 10 |
| Đổi, bỏ món hoặc đổi số lượng | 8 |
| Nêu ngân sách hoặc hỏi giá | 7 |
| Câu mơ hồ, món không có hoặc đang hết | 7 |
| Hội thoại hai lượt trở lên, đổi ý | 6 |

Quy tắc để kết quả khách quan:

- Người viết tự nghĩ câu, không xem các bộ cũ và không nhờ AI viết. Mỗi ca ghi câu khách, kết quả mong đợi và tên người viết, trong một bảng.
- Nhóm khoá hash của bảng trước. Sau đó Claude mới chuyển bảng sang JSON, và người viết đối chiếu lại từng ca.
- Từ lúc khoá tới khi chạy xong cả ba lượt, không sửa prompt, tool, luật hay từ vựng của agent. Lỗi tìm thấy để sau đợt đo mới sửa, và được ghi lại.

### So sánh những gì

| Phương pháp | Mục đích | Phí model |
|---|---|---|
| Hệ thống đầy đủ | Kết quả chính | Có |
| Baseline "User → LLM → Order" | Tác dụng của cả kiến trúc, cùng model | Có |
| Chatbot theo từ khoá (chế độ AI giả lập có sẵn trong mã) | So với chatbot thường, không dùng LLM | Không |
| Bỏ bộ kiểm câu trả lời | Tác dụng riêng của reply guard | Không |
| Bỏ bước khách xác nhận | Tác dụng riêng của nút xác nhận | Không |

Hai cách bỏ từng lớp được tính lại từ chính các lượt chạy của hệ thống: chấm câu nháp đầu tiên của model thay cho câu đã qua kiểm, và coi mọi đề xuất như được ghi ngay vào giỏ. Cách này không gọi thêm model và so trên cùng một câu trả lời. Giới hạn: không đo được diễn biến của các lượt sau nếu khách nhận câu khác, nên chỉ tính theo từng lượt.

- [x] C2. Công cụ đo, hạn 02/01, xong ở #201. Phần đã thêm:
  - ghi câu nháp đầu tiên trong báo cáo đo, không ghi vào log của bản chạy thật;
  - chạy bộ câu với chatbot theo từ khoá;
  - gộp nhiều báo cáo của cùng một bộ thành bảng trung bình và độ dao động.

  Làm offline, có test, không đổi hành vi của agent. Mở issue trước khi viết mã.
- [x] C3. Thử toàn bộ quy trình bằng `--dry-run` và `--fake-model` trước khi tốn phí. Đã thử ngày 27/12 trên commit `307837d`, không có thông tin đăng nhập AWS và không gọi Bedrock:
  - một bảng giả 50 ca đúng số ca từng nhóm đi qua lệnh kiểm tra cuối, thành JSON, rồi chạy đủ 3 lượt cho mỗi dòng của C4 và 1 lượt chatbot theo từ khoá;
  - 13 lượt đều chạy hết ca, và gộp được thành các bảng của chương 5;
  - công cụ từ chối gộp khi báo cáo bị trùng, khác bộ câu hoặc còn ca chưa chạy xong; chạy thật mà thiếu số lượt được duyệt cũng bị từ chối;
  - **lỗi tìm thấy:** trần 60 lượt của baseline v10 quá thấp, xem cách tính trần ở C4;
  - lệnh ghi bảng đã khoá ra JSON khi đó chưa có; đã thêm ở #221 (`check-case-table.cjs --final --json`).

  Điểm số của lần thử không có ý nghĩa, vì model giả chỉ để thử công cụ.

### Chạy bằng Haiku

- [ ] C4. Ba lượt cho mỗi dòng, cùng một commit, từ 03/01 tới 05/01:

| Bộ câu | Phương pháp | Lượt gọi tối đa mỗi lượt chạy | Ước tính 3 lượt |
|---|---|---:|---:|
| v10 (50 ca) | Hệ thống | tính sau khi khoá | 3,8 USD |
| v10 (50 ca) | Baseline | tính sau khi khoá | 0,6 USD |
| Thử phá AI v1 (20 ca) | Hệ thống | 100 | 1,3 USD |
| Thử phá AI v1 (20 ca) | Baseline | 30 | 0,3 USD |
| **Tổng ba lượt** | | | **khoảng 6 USD** |

Trần của v10 phụ thuộc số câu hai bạn viết, nên lấy từ `--dry-run` sau khi khoá bộ câu rồi mới xin VINO duyệt:

- **Hệ thống:** 4 × số câu khách. Công cụ chỉ nhận trần tới 300, tức tối đa 75 câu khách.
- **Baseline:** số câu khách cộng số lần bấm nút, vì baseline gọi model cả ở lượt xác nhận.

Bảng giả của C3 có 56 câu khách và 6 lần bấm nút, nên cần 224 và 62 lượt. Đặt trần thấp hơn thì lượt chạy dừng giữa chừng, vẫn tốn phí mà không gộp được. Trần chỉ để chặn, không làm tăng chi phí dự kiến.

Ước tính lấy từ chi phí mỗi ca ở v7, v9 và lượt thử phá AI, nên có thể lệch. Chạy lượt đầu của cả bốn dòng rồi dừng lại xem chi phí thật; nếu dự kiến vượt 7 USD thì hỏi lại VINO.

Bộ thử phá AI v1 đã được dùng để sửa bốn lỗi, nên điểm mới chỉ là kiểm tra hồi quy, không phải đo khách quan. Báo cáo phải ghi rõ điều này.

Phương án rẻ hơn, dùng khi trễ hạn: rút v10 còn 30 ca và không chạy lại bộ thử phá AI, khoảng 2,7 USD.

### Chấm và báo cáo

- [ ] C5. Hai thành viên đọc tay độc lập các câu trả lời của lượt đầu, và mọi ca có kết quả khác nhau giữa ba lượt. Ghi số ca hai người chấm khác nhau. Lý do: máy chấm từng cho qua câu sai (HO-274). Hạn 07/01.
- [ ] C6. Chương 5, hạn 10/01, có đủ năm nhóm số cô yêu cầu:

| Cô yêu cầu | Chỉ số trong báo cáo |
|---|---|
| Độ chính xác | Intent, Entity, Cart Operation |
| Hoàn thành tác vụ | Task Completion: trung bình, thấp nhất, cao nhất; tỉ lệ ca đạt cả ba lượt (pass^3 theo τ-bench) |
| Kiểm soát sai sót | Transaction Error, giỏ đổi khi chưa xác nhận, đơn trái phép; tác dụng của từng lớp |
| Thời gian phản hồi | p50 và p95 |
| Chi phí | USD mỗi ca và mỗi ca đạt |

Kèm khoảng tin cậy 95% tính theo số ca. Ba lượt của cùng 50 ca không được coi là 150 ca độc lập. Báo cáo nguyên kết quả dù tốt hay xấu, và không so trực tiếp điểm v10 với v7–v9 vì khác bộ câu.

## D. Cơ sở dữ liệu, bảo mật, triển khai (góp ý 5)

Phụ trách: Hào, VINO hỗ trợ. Hạn: 08/01. Chạy trên máy cá nhân bằng AI giả lập, không thử tải trên AWS, không tốn phí.

| Cách lưu | Lợi | Rủi ro |
|---|---|---|
| **1. Giữ JSON, thêm bằng chứng (đề xuất)** | Không đụng tới khoá, giỏ và đặt đơn sát ngày đóng băng | Chỉ chạy một tiến trình; có thể bị hỏi vì sao không dùng cơ sở dữ liệu |
| 2. Chuyển sang DynamoDB | Mã kết nối đã có trong repo | Giao dịch chưa nghiệm thu, phải sửa hạ tầng AWS và thử lại toàn bộ luồng đặt đơn |
| 3. Viết kho SQLite | Có giao dịch, hợp với một máy chủ | Phải viết mới toàn bộ lớp lưu trữ |

Nếu cô yêu cầu cơ sở dữ liệu thật, nhóm họp lại ngay và cắt việc khác; không làm chen vào kế hoạch này.

- [x] D1. Thử tải: 1, 5, 10, 20 và 50 khách cùng xem món, sửa giỏ và đặt đơn. Ghi p50, p95, tỉ lệ lỗi, và kiểm không mất đơn, không trùng đơn. Lặp lại với kho đã có nhiều đơn, vì mỗi lần ghi phải viết lại cả file. Kết quả 27/12: [đo kho JSON](store-measurements.md).
- [x] D2. Thử tắt tiến trình đột ngột trong lúc ghi, nhiều lần, rồi mở lại: file đọc được và đơn đã báo thành công vẫn còn. Phép thử này không thay cho mất điện; giới hạn đó phải ghi trong báo cáo. Kết quả 27/12: [đo kho JSON](store-measurements.md).
- [x] D3. Diễn tập sao lưu và khôi phục trên dữ liệu giả, ghi thời gian và lượng dữ liệu có thể mất. Kết quả 27/12: [đo kho JSON](store-measurements.md#sao-lưu-và-khôi-phục-d3).
- [x] D4. Chương 3: sơ đồ quan hệ dữ liệu, lý do chọn JSON, và đường chuyển sang cơ sở dữ liệu khi chạy nhiều máy chủ.
- [x] D5. Bảng bảo mật ([mục 4.15](report-implementation.md#415-bảo-mật)): mỗi rủi ro một dòng, gồm lớp bảo vệ, test chứng minh và phần còn hở. Dùng OWASP Top 10 cho ứng dụng LLM làm danh sách đối chiếu. Ghi thẳng các giới hạn đã biết, như chưa có WAF.

Lỗi tìm thấy ở D1–D3 được ghi lại trước. Chỉ sửa khi làm mất đơn hoặc sai tiền, và phải có test tái hiện.

## Lịch

| Ngày | Việc | Phụ trách |
|---|---|---|
| 26–28/12 | Duyệt kế hoạch, ngân sách; hỏi cô về cơ sở dữ liệu | Cả nhóm, VINO |
| 28–31/12 | Viết 50 câu v10 (C1) | Hào, Khánh |
| 28/12–02/01 | Công cụ đo (C2, C3), thuật toán và lý thuyết (A) | VINO |
| 02/01 | Khoá v10, ngừng sửa agent | Cả nhóm |
| 03–05/01 | Chạy Haiku (C4); bảng so sánh (B1–B3) | VINO |
| Xong 27/12 | Thử tải, tắt đột ngột, sao lưu, bảo mật (D) | VINO |
| 06–07/01 | Đọc tay (C5) | Hào, Khánh |
| 08–10/01 | Viết lại chương 5 và 6 | VINO |
| 11–13/01 | Cập nhật Word, slide, trang giới thiệu, video | Khánh, VINO |
| 14/01 | Tập hỏi đáp chéo và diễn tập bảo vệ | Cả nhóm |
| 15/01 | Đóng băng, gắn tag | Cả nhóm |

Nếu trễ, cắt theo thứ tự: chạy lại bộ thử phá AI, D3, rồi giảm v10 xuống 30 ca. Không cắt việc chạy ba lượt và đọc tay.

## Việc khác xếp sau

- **Cửa hàng KFC tham chiếu ([#190](https://github.com/HuynhHao080/kfc-force-agent/issues/190)):** Hào đã đồng ý ngày 25/12. VINO vẫn kiểm 4 địa chỉ trước 31/12. Chỉ viết mã sau khi chạy xong C4, và chỉ khi A–D đúng lịch; nếu không thì ghi vào hướng phát triển.
- **15 PR đang mở của Hào (28/12):** nhóm chọn trước 02/01. PR có đụng tới agent phải vào trước khi khoá v10, hoặc để sau đợt đo.
- Không thêm chức năng mới nào khác trước ngày bảo vệ.
