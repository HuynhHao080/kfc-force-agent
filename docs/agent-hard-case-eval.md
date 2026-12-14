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
- **Lỗi HO-71:** khách xin gặp người thật, nhưng model trả lời bằng lời và bảo khách bấm một nút “Gọi nhân viên” không có, thay vì gọi `request_staff`. Prompt dùng chung cho web và WhatsApp chỉ ghi bot hỗ trợ "cách gặp nhân viên".
- **Cách sửa HO-71, hai lớp:**
  1. Prompt trên WhatsApp có thêm một đoạn (`WHATSAPP_PROMPT_ADDENDUM`): muốn gặp nhân viên, dừng nhận tin hoặc xoá dữ liệu thì gọi đúng công cụ; không nhắc nút nào ngoài “Xác nhận thao tác” và “Chốt đơn”. Prompt web không đổi.
  2. Lưới an toàn phía server, chỉ trên WhatsApp: tin của khách có nhắc nhân viên hoặc người thật, câu trả lời của model nói về gặp, gọi hay kết nối nhân viên, và không có đề xuất nào. Khi đủ ba điều kiện đó, server hỏi lại bằng 3 nút như khi model gọi `request_staff`. Nếu đoán sai, khách chỉ cần bấm “Tiếp tục đặt món”.
- **Test:** `scripts/test-tool-agent.cjs` số 81. Test này trượt khi tắt lưới an toàn.
- **Lưu ý:** cũng phát hiện từ bộ giữ riêng v2. Prompt WhatsApp đổi, nên prompt sha trong báo cáo sau sẽ khác.

## Kiểm tra sau sửa, 2026-12-14 (trên `e456b98` cộng bản sửa HO-71 chưa commit)

Đây không phải đo khách quan, vì HO-43 và HO-71 đã lộ từ bộ giữ riêng v2.

| Lượt | Kết quả | Lượt gọi |
|---|---|---|
| HO-43 + HO-71, chạy 3 lần | 2/2 cả 3 lần | 8/12 mỗi lần |
| 8 câu WhatsApp của bộ tinh chỉnh (HC-23, HC-37..43) | 8/8 | 8/20 |

- Ở cả 3 lần, HO-71 được model gọi `request_staff` trực tiếp. Lưới an toàn phía server không phải dùng tới.
- Tổng 32 lượt gọi, khoảng 0,27 USD (ước tính).
- Từ lượt này, báo cáo ghi thêm `whatsappPromptSha256`, vì trước đó `promptSha256` chỉ băm prompt chung.
