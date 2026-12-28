# Kết quả đánh giá bộ phân tích ý định tiếng Việt

Ngày 29/12/2026, nhóm chạy `npm run evaluate` trên Windows x64 với Node.js v24.22.3 và provider `mock`. Thời điểm ghi báo cáo theo UTC là `2026-12-28T18:46:36.718Z`.

| Nhóm câu | Số câu | Đúng ý định | Đúng ý định và số lượng theo nhãn |
|---|---:|---:|---:|
| Trong phạm vi hỗ trợ | 40 | 40/40 | 40/40 |
| Thử thách | 10 | 10/10 | 10/10 |
| Toàn bộ | 50 | 50/50 | 50/50 |

Macro F1 của ý định đạt 1,0000. Thời gian xử lý trong bộ nhớ ở phân vị 50 là 0.090 ms và ở phân vị 95 là 0.573 ms. Phép đo chỉ tính thời gian chạy parser.

## Thay đổi ở VI-045

Khi chạy lại trên [bản 20e6ea4](https://github.com/HuynhHao080/kfc-force-agent/blob/20e6ea4dfd262fd629657d4cff5587105c6902c1/docs/graduation/evaluation-results.md), nhóm ghi nhận 49/50 câu đúng. Câu duy nhất đổi kết quả là “Giảm Pepsi bớt 1”, từ `NONE` sang `UPDATE_CART`.

VI-045 chỉ gắn nhãn ý định. Để kiểm tra phép trừ, nhóm dùng thêm giỏ có 4 Pepsi. Câu “Giảm Pepsi bớt 1” phải đề xuất còn 3. Câu “Giảm Pepsi còn 1” phải đề xuất còn 1. Giỏ chỉ thay đổi sau khi khách xác nhận đúng đề xuất.

Phạm vi mới là mẫu `Giảm <món> bớt <số>` với số nguyên dương viết bằng chữ số. Nếu có nhiều dòng phù hợp, số cần bớt lớn hơn số đang có hoặc khách viết “Giảm Pepsi bớt hai”, hệ thống hỏi lại. Khi số cần bớt bằng số đang có, đề xuất chỉ xóa dòng món đó.

## Phạm vi và cách đối chiếu

Nhóm đã xem bộ 50 câu trong quá trình phát triển và giữ nguyên dữ liệu, nhãn và cách chia nhóm. Kết quả mô tả khả năng nhận diện trên bộ câu này. Phép đo chưa đánh giá khả năng hiểu câu mới, chất lượng Haiku trên AWS hay trải nghiệm của khách hàng thật.

Chạy `npm run evaluate` để xem từng câu trong `output/evaluation/intent-report.json`. Lệnh `npm run check` kiểm tra riêng việc chọn món, tính số lượng và xác nhận qua API, gồm bộ hồi quy 61 câu về an toàn ngôn ngữ. Kết quả trước parser v2 được lưu ở [báo cáo gốc](evaluation-baseline-before-parser-v2.md) và [dữ liệu gốc](../../tests/baselines/intent-report-before-parser-v2.json).

## SHA-256 của lần chạy

Các giá trị dưới đây tính trên tệp ở máy Windows với xuống dòng CRLF.

| Thành phần | SHA-256 |
|---|---|
| Bộ 50 câu | `5758073f7e1284e593afbea3a4b6b6e2a4e1f549b831aff185aacf648368b601` |
| Parser tổng hợp | `ab3bf9c1fe674215ef2a326904c9f941c82da7cd3cfa74b264bb5a0b1bcf1cd3` |
| Trình đánh giá | `e46b171bb4ff378d1e31b30cff6101b86cb5a1acc4168183af896e5cf548f88e` |
| `src/lib/agent/providers/mock-llm-provider.ts` | `d1bb8b342f010a96bbeb614c72ddd6921870fc9793260df9ff971060d48e5681` |
| `src/lib/agent/providers/mock-message.ts` | `f4092da71231f4660b06cdb04452ca40b07a9d7952d38907c3da1e47eaf2930c` |
| `src/lib/services/menu-service.ts` | `b9dbb8926b8560809b741ed45ed223624af570ce757c4212feb00784808cdd0a` |
