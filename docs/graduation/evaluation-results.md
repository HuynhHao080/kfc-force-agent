# Kết quả đánh giá bộ phân tích ý định tiếng Việt

Ngày 29/12/2026, nhóm chạy `npm run evaluate` trên Windows x64 với Node.js v24.22.3 và provider `mock`. Thời điểm ghi báo cáo theo UTC là `2026-12-28T19:04:55.569Z`.

| Nhóm câu | Số câu | Đúng ý định | Đúng ý định và số lượng theo nhãn |
|---|---:|---:|---:|
| Trong phạm vi hỗ trợ | 40 | 40/40 | 40/40 |
| Thử thách | 10 | 10/10 | 10/10 |
| Toàn bộ | 50 | 50/50 | 50/50 |

Macro F1 của ý định đạt 1,0000. Thời gian xử lý trong bộ nhớ ở phân vị 50 là 0.206 ms và ở phân vị 95 là 1.485 ms. Phép đo chỉ tính thời gian chạy parser.

## Thay đổi ở VI-045

Khi chạy lại trên [bản 20e6ea4](https://github.com/HuynhHao080/kfc-force-agent/blob/20e6ea4dfd262fd629657d4cff5587105c6902c1/docs/graduation/evaluation-results.md), nhóm ghi nhận 49/50 câu đúng. Câu duy nhất đổi kết quả là “Giảm Pepsi bớt 1”, từ `NONE` sang `UPDATE_CART`.

VI-045 chỉ gắn nhãn ý định. Để kiểm tra phép trừ, nhóm dùng thêm giỏ có 4 Pepsi. Câu “Giảm Pepsi bớt 1” phải đề xuất còn 3. Câu “Giảm Pepsi còn 1” phải đề xuất còn 1. Giỏ chỉ thay đổi sau khi khách xác nhận đúng đề xuất.

Phạm vi mới là mẫu `Giảm <món> bớt <số>` với số nguyên dương viết bằng chữ số. Nếu có nhiều dòng phù hợp, số cần bớt lớn hơn số đang có hoặc khách viết “Giảm Pepsi bớt hai”, hệ thống hỏi lại. Khi số cần bớt bằng số đang có, đề xuất chỉ xóa dòng món đó.

## Kiểm tra tên món trong giỏ

Trong danh mục KFC lưu ở máy có 101 món đang bán. Ở [commit 1d078d0](https://github.com/HuynhHao080/kfc-force-agent/commit/1d078d0b9d89e8cfb6a55e4ee4b889c2394d176b), bộ phân tích nhận 61 tên khi điền lần lượt vào mẫu `Giảm <tên món> bớt 1`. Trong 40 tên còn lại có “4 Bánh Trứng”, “Pepsi Không Đường (Lon)” và “Combo Mì Ý & Gà Tenders”.

Sau khi sửa, nhóm dùng giỏ riêng cho từng món với số lượng ban đầu là 4. Ở cả hai chế độ mock và tools, 101/101 trường hợp đều chọn đúng dòng, chờ xác nhận, rồi giảm còn 3 và tính tiền theo đơn giá của món đó. Các lượt tools này được xử lý trực tiếp ở máy chủ, không gọi model.

Đây là thử nghiệm local với đúng tên trong danh mục. Các bài hồi quy trong `scripts/test-tool-agent.cjs` kiểm tra thêm trường hợp thiếu kích cỡ, trùng dòng và yêu cầu bớt “Burger Tôm” khi chỉ có “Combo Burger Tôm”. Với các trường hợp đó, hệ thống hỏi lại.

## Phạm vi và cách đối chiếu

Nhóm đã xem bộ 50 câu trong quá trình phát triển và giữ nguyên dữ liệu, nhãn và cách chia nhóm. Kết quả mô tả khả năng nhận diện trên bộ câu này. Phép đo chưa đánh giá khả năng hiểu câu mới, chất lượng Haiku trên AWS hay trải nghiệm của khách hàng thật.

Chạy `npm run evaluate` để xem từng câu trong `output/evaluation/intent-report.json`. Lệnh `npm run check` kiểm tra riêng việc chọn món, tính số lượng và xác nhận qua API, gồm bộ hồi quy 61 câu về an toàn ngôn ngữ. Kết quả trước parser v2 được lưu ở [báo cáo gốc](evaluation-baseline-before-parser-v2.md) và [dữ liệu gốc](../../tests/baselines/intent-report-before-parser-v2.json).

## SHA-256 của hai lần chạy

Kết quả ở đầu trang được đo ngày 29/12/2026 trên bộ đọc câu của commit `102632e`. Sau đó nhóm sửa cách đọc số lượng ở #246, nên chạy lại ngày 30/12/2026 (`2026-12-30T02:39:22.556Z`, Node.js v24.13.0) trên commit `ee7cf8d`. Lần chạy lại vẫn đúng 50/50 câu, Macro F1 1,0000. Thời gian xử lý ở đầu trang chỉ thuộc lần đo ngày 29/12.

Các giá trị dưới đây tính trên tệp ở máy Windows với xuống dòng CRLF. Tệp dùng xuống dòng LF sẽ cho mã khác.

| Thành phần | 29/12, `102632e` | 30/12, `ee7cf8d` |
|---|---|---|
| Bộ 50 câu | `5758073f7e1284e593afbea3a4b6b6e2a4e1f549b831aff185aacf648368b601` | Như cột trước |
| Trình đánh giá | `e46b171bb4ff378d1e31b30cff6101b86cb5a1acc4168183af896e5cf548f88e` | Như cột trước |
| Parser tổng hợp | `ae02e2f529e6cf6c1395907a26ec8a92840134cf9d38e880ef7b391b4cc5b7e3` | `4d33ff60c2ff37eb652fc5830c34cc5d90aad0249d4bd5bccb67ec41672b21aa` |
| `src/lib/agent/providers/mock-message.ts` | `81f9f6ded095970f7fb232af763b20222e78de2b5a11ff7f1a4b17f176813dad` | `984f097f423eabd77729a1cff21ea87f5d35cc77ab21162c40db655a9ee0407b` |
| `src/lib/agent/providers/mock-llm-provider.ts` | `816e278d0fd9087b55a9945ecab33e2c72de04fa235a134f59fdf9a9b4c4e634` | Như cột trước |
| `src/lib/services/menu-service.ts` | `b9dbb8926b8560809b741ed45ed223624af570ce757c4212feb00784808cdd0a` | Như cột trước |
