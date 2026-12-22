# Thiết kế: tab "Giám sát AI" trong trang quản trị

Ngày 22/12/2026. Trạng thái: **chờ duyệt**, chưa có code.

## Mục đích

Đóng góp chính của đề tài là "AI đề xuất, máy chủ quyết định", nhưng khi demo người xem chỉ thấy một khung chat. Tab này cho giảng viên và hội đồng thấy, ngay trong lúc demo: AI đã gọi công cụ nào, máy chủ chặn gì theo luật nào, và giỏ hàng có đổi hay không.

**Đạt khi:** mở `/chat` và tab này cạnh nhau, nhắn một câu, trong khoảng 3 giây sau khi AI trả lời thì lượt đó hiện lên, và người không đọc code hiểu được từng bước.

**Không làm:**
- Không đổi prompt, công cụ, luật hay câu trả lời của AI. Các số đã đo ở chương 5 vẫn dùng được.
- Không có nút nào làm thay đổi dữ liệu.
- Không làm thống kê, biểu đồ, tìm kiếm hay xuất file.
- Không lưu lâu dài. Đây là màn hình theo dõi trực tiếp, không phải nhật ký kiểm toán.

## Người xem thấy gì

Tab thứ 10 trong `/admin`, sau "Hội thoại". Lượt mới nhất ở trên cùng.

```text
Giám sát AI                                       Đang theo dõi · 2 giây
AI chỉ đề xuất. Máy chủ kiểm tra. Giỏ chỉ đổi khi khách bấm xác nhận.

┌ Phiên 3 · Web · 14:05:12 · 3,7 giây ────────────────── Đã chặn 1 lần ┐
│ AI        Tra thực đơn                                              │
│ AI        Đề xuất đổi giỏ                                           │
│ Máy chủ   ✗ Giữ lại đề xuất: vượt ngân sách khách nêu   R-BUDGET-01 │
│ AI        Đề xuất đổi giỏ                                           │
│ Máy chủ   ✓ Nhận đề xuất, chờ khách bấm                             │
│ AI        Viết câu trả lời                                          │
│ Máy chủ   ✓ Câu trả lời đạt kiểm tra                                │
│ Giỏ hàng  Không đổi trong lượt này                                  │
│ ▸ Chi tiết kỹ thuật: 4 lượt gọi model, token, phiên bản prompt      │
└──────────────────────────────────────────────────────────────────────┘
┌ Phiên 3 · Web · 14:05:40 ────────────────────────────────────────────┐
│ Khách     Bấm "Xác nhận thao tác"                                   │
│ Máy chủ   ✓ Kiểm lại giỏ, giá và tình trạng món                      │
│ Giỏ hàng  Đã đổi theo đề xuất                                       │
└──────────────────────────────────────────────────────────────────────┘
```

(Ví dụ minh hoạ bố cục, không phải kết quả đo.)

- Mỗi luật có mã kèm một câu tiếng Việt cố định, ví dụ R-REPLY-01: "Tên món hoặc giá không khớp thực đơn".
- Trạng thái luôn có chữ và ký hiệu, không chỉ dựa vào màu.
- Khi chưa có lượt nào: "Chưa có lượt nào. Hãy nhắn thử ở trang chat."
- Khi server chạy AI giả lập: báo rõ "Đang chạy AI giả lập nên không có dữ liệu ở đây".

## Những điều phát hiện khi đọc code

1. **AI giả lập không đi qua agent dùng công cụ.** `AI_PROVIDER=mock` chạy luồng khác nên không có trace. Xem được tab này cần Haiku trên AWS, hoặc model trên máy qua Ollama (`AI_PROVIDER=local`, miễn phí).
2. **Trace hiện tại không giữ thứ tự.** `ToolAgentTrace` có danh sách công cụ và danh sách luật nhưng không biết luật chặn ở bước nào. Cần thêm danh sách bước theo thứ tự.
3. **Lúc khách bấm xác nhận không có trace.** Nhánh xác nhận nằm trong `agent-core.ts`, ngoài `runToolAgent`, nên phải ghi thêm ở đó. Nếu không, tab thiếu đúng khoảnh khắc giỏ được đổi.

## Các cách làm đã xét

| Cách | Ưu | Nhược |
|---|---|---|
| **1. Giữ 50 lượt gần nhất trong bộ nhớ (đề xuất)** | Ít code; không đổi cấu trúc dữ liệu; không thêm dữ liệu cần xoá | Mất khi khởi động lại server |
| 2. Lưu vào kho dữ liệu JSON | Xem lại được các ngày trước | Đổi schema dùng chung; phải nối vào luồng xoá dữ liệu và lưu 90 ngày; quá sức cần thiết cho demo |
| 3. Đọc từ log CloudWatch | Không đụng luồng chat | Chậm; cần thêm quyền AWS; không chạy trên máy |

Chọn cách 1. Hệ thống vốn chạy một tiến trình, và `src/lib/agent/run-status.ts` đã dùng đúng kiểu này.

## Dữ liệu

Mỗi mục là một **lượt AI** hoặc một **lần khách bấm xác nhận**:

- số thứ tự phiên ("Phiên 3"), kênh (web, WhatsApp, Telegram), thời điểm, thời gian xử lý;
- các bước theo thứ tự: loại bước, đạt hay bị chặn, mã luật nếu có;
- kết quả của lượt;
- giỏ có đổi hay không, **đo bằng cách so chữ ký giỏ ở đầu và cuối lượt**, không suy ra từ thiết kế. Không đọc được giỏ thì ghi "Không xác định";
- chi tiết kỹ thuật: số lượt gọi model, token, mã model, phiên bản prompt, từ vựng và thực đơn.

**Không lưu và không hiển thị:** nội dung khách nhắn, câu trả lời của AI, tham số công cụ, tên, số điện thoại, địa chỉ, mã khách, chat id, mã phiên. Phiên được nhận ra bằng chuỗi băm có muối ngẫu nhiên tạo mới mỗi lần server chạy; API chỉ trả số thứ tự.

Đánh đổi: tab không hiện câu khách nói. Khi demo, câu đó đã có ở cửa sổ chat bên cạnh, còn tab không trở thành nơi xem trộm hội thoại.

## Các phần cần sửa

| Phần | Việc |
|---|---|
| `src/lib/agent/turn-log.ts` (mới) | Bộ nhớ vòng 50 mục, đánh số phiên, thêm và đọc |
| `src/lib/agent/rule-labels.ts` (mới) | Câu tiếng Việt cho mã luật; mã lạ thì chỉ hiện mã |
| `src/lib/agent/tool-agent/agent.ts` | Thêm `steps` vào trace. Không đổi gì gửi tới model |
| `src/lib/agent/agent-core.ts` | Ghi mục khi lượt xong, khi lỗi và khi khách bấm xác nhận |
| `src/app/api/admin/agent-turns/route.ts` (mới) | `GET` qua `adminApi`: cần đăng nhập, `private, no-store` |
| `src/components/admin/agent-monitor-panel.tsx` (mới) | Giao diện, tải lại mỗi 2 giây khi tab đang mở |
| `src/components/admin/admin-console.tsx` | Thêm tab thứ 10 |
| `docs/business-rules.md`, `docs/graduation/defense-demo.md` | Mô tả tab và cảnh demo |

Log `tool_agent_turn` giữ các trường cũ, chỉ thêm `steps`. Không sửa `package.json`. Theo danh sách file ngày 22/12, không PR nào đang mở sửa các file trên.

## Khi có lỗi

- Ghi nhật ký lỗi thì bỏ qua: **không bao giờ** làm hỏng lượt chat của khách.
- Model lỗi: vẫn có một mục "Model lỗi, khách nhận câu xin lỗi".
- Mất kết nối: giữ danh sách cũ và báo "Chưa cập nhật được". Hết phiên thì về màn hình đăng nhập.

## Kiểm thử

Viết trước, chạy fail rồi mới code; đặt trong các file test đã có trong `npm run check`:

1. Câu trả lời bị chặn một lần rồi đạt: các bước đúng thứ tự, đúng mã luật.
2. Đề xuất vượt ngân sách: có bước bị giữ lại kèm R-BUDGET-01, giỏ không đổi.
3. Khách bấm xác nhận: có mục riêng, giỏ đã đổi. Giá đổi trước khi bấm: bị từ chối, giỏ không đổi.
4. Gửi tin có số điện thoại, địa chỉ và chat id giả: phản hồi API không chứa chuỗi nào trong đó.
5. Chưa đăng nhập: API trả 401.
6. Mục thứ 51 đẩy mục cũ nhất ra; ghi nhật ký lỗi thì chat vẫn trả lời.
7. Mọi mã luật mà code có thể ghi đều có câu tiếng Việt.
8. Tin nhắn gửi tới model giống hệt trước khi thêm tab.

Sau đó xem thử trên trình duyệt với Ollama (miễn phí), ở khổ máy tính và nửa màn hình.

## Giới hạn cần biết khi demo

- Haiku thường làm đúng, nên có thể cả buổi không có lượt nào bị chặn. Cần chọn trước 2–3 câu dễ chạm luật, như nêu ngân sách thấp rồi gọi món đắt hơn, và diễn tập trên AWS. Diễn tập gọi Haiku phải duyệt số lượt trước.
- Phải phát hành lại lên AWS thì hội đồng mới thấy tab. Việc này duyệt riêng, gộp vào bản cuối của issue #125.
- Bộ nhớ trống sau mỗi lần phát hành hoặc khởi động lại.

## Để người làm quyết

Tên lớp CSS, cách chia component, câu chữ của các nhãn phụ.
