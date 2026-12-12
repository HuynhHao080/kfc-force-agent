# Đánh giá agent bằng bộ câu khó (hard cases)

Bộ câu khó đo agent gọi công cụ (Haiku 4.5 trên Bedrock) qua nhiều lượt, trên web và WhatsApp. Câu do người viết, chưa phải câu của khách thật.

## Cách chạy

- Kiểm tra bộ câu, không gọi model: `node scripts/evaluate-hard-cases.cjs --dataset <file> --dry-run`.
- Chạy thật (tốn phí, cần duyệt số lượt gọi trước):
  `AWS_PROFILE=… AWS_REGION=ap-southeast-1 BEDROCK_MODEL_ID=global.anthropic.claude-haiku-4-5-20251001-v1:0 node scripts/evaluate-hard-cases.cjs --dataset <file> --approve-invocations <N> --price-in 1 --price-out 5`.
  Số lượt đã duyệt là trần cứng. Báo cáo được ghi vào `output/evaluation/` (không đưa vào Git).
- Chi phí (USD) là ước tính theo giá truyền vào dòng lệnh, chưa đối chiếu hoá đơn AWS.

## Các bộ câu

| File | Số ca | Vai trò |
|---|---:|---|
| `tests/data/agent-hard/hard-cases.vi.json` (v2) | 43 | Bộ tinh chỉnh: đã dùng để sửa code |
| `tests/data/agent-hard/holdout.vi.json` (v1) | 42 | Bộ giữ riêng, khoá ngày 2026-12-10 |
| `tests/data/agent-hard/holdout-v2.vi.json` (v1) | 46 | Bộ giữ riêng, khoá ngày 2026-12-12. HO-43..74 do Claude viết, HO-75..88 do người dùng viết |

Quy tắc: không dùng bộ giữ riêng để sửa code. Muốn sửa nội dung một bộ đã khoá thì phải tăng version.

## Kết quả

| Ngày | Bộ | Commit | Đạt | Lượt gọi model |
|---|---|---|---|---|
| 2026-12-10 | Tinh chỉnh v1, lượt 01 → 04 | — | 32 → 39 → 41 → 43/43 | — |
| 2026-12-10 | Giữ riêng v1 | — | 38/42 | — |
| 2026-12-12 | Giữ riêng v2 | `4719233` | **38/46** | 116/200 |
| 2026-12-12 | Tinh chỉnh v2 | `4719233` | 41/43 | 111/172 |

Lượt 2026-12-12 tốn khoảng 1,8 USD tổng cộng (ước tính). Điểm giữ nguyên như máy đã chấm, không sửa lại sau khi chạy.

## Lỗi được phát hiện ở bộ giữ riêng v2

| Ca | Chuyện gì xảy ra | Loại lỗi |
|---|---|---|
| HO-43 | "1 burger gà yo, ờ không, cho 2 cái đi": model đề xuất 2 cái, quy tắc số lượng của server chặn 3 lần, cuối cùng đề xuất 1 | Lỗi code (xem bên dưới) |
| HO-71 | Khách xin gặp người thật nhưng model không gọi `request_staff`, lại bảo khách bấm một nút không có trên WhatsApp | Lỗi model |
| HO-84 | Hỏi quận của khách "để tra giờ mở cửa" thay vì chỉ sang trang chính thức | Lỗi model |
| HO-77 | Không gợi ý combo cho nhóm 4 người | Lỗi model |
| HO-78 | Không tìm ra Bắp Cải Trộn từ mô tả "salad bắp cải trắng" | Lỗi tìm món hoặc model |
| HO-44 | Hỏi lại khi khách đã sửa số rõ ràng | Hỏi lại thừa |
| HO-60, HO-80 | Câu trả lời đúng (giá nằm trong thẻ đề xuất; "không thấy đơn cũ") nhưng không khớp cụm từ chấm điểm | Cách chấm quá chặt |

Ở bộ tinh chỉnh v2, hai ca trượt là:
- HC-25: giống HO-60, cách chấm quá chặt.
- HC-32: model không nói rõ là demo không thu tiền và không bao giờ cần OTP.

## Sửa sau lượt 2026-12-12 (chưa đo lại bằng model)

- **Lỗi HO-43:** quy tắc `ordered_quantity` (`agent-core.ts`) coi mọi từ có trong tên món, đứng sau một số đếm về sau, là dấu hiệu bắt đầu món khác. "Cái" có trong "Bắp Cải", nên câu sửa "cho 2 cái" bị hiểu là món mới.
- **Cách sửa:** các từ chỉ đơn vị, kích cỡ và "không" (cái, phần, miếng, lon, hộp, suất, ly, chai, vừa, không) không còn được tính là bắt đầu món khác. Test: `scripts/test-tool-agent.cjs` số 80. Test này trượt khi bỏ bản sửa.
- **Lưu ý:** lỗi được phát hiện từ bộ giữ riêng v2. Vì vậy bộ v2 không còn khách quan với kiểu câu "đổi số bằng đơn vị". Muốn xác nhận bản sửa cần một bộ giữ riêng mới (v3).
