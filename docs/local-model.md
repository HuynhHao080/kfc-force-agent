# Chạy agent bằng model trên máy (AI local)

`AI_PROVIDER=local` cho agent dùng một model chạy trên chính máy của bạn thay cho Haiku trên Bedrock. Dùng để thử agent và so sánh với Haiku mà không tốn tiền AWS.

Agent vẫn giữ nguyên:

- các tool (`search_menu`, `view_cart`, `propose_cart_change`…);
- reply guard và câu dự phòng theo luật;
- luật server (giá, ngân sách, món hết, giới hạn số lượng);
- bước khách bấm xác nhận.

Model local chỉ thay phần "hiểu câu và viết câu trả lời".

Mã nguồn: [`src/lib/ai/local-model.ts`](../src/lib/ai/local-model.ts). Test: số 99 trong `scripts/test-tool-agent.cjs`, dùng server giả nên không cần cài model.

## Giới hạn an toàn

- **Chỉ nhận địa chỉ trên máy này:** `localhost`, `127.0.0.1` hoặc `[::1]`. Địa chỉ khác bị từ chối trước khi gửi, nên hội thoại không rời khỏi máy.
- **Không chuyển sang mock khi lỗi.** Server tắt, hết giờ hay trả lời sai dạng thì khách nhận câu báo lỗi có kiểm soát, giống khi Bedrock lỗi.
- **Không dùng ngân sách Bedrock.** Khi chạy local, `BEDROCK_DAILY_REQUEST_LIMIT` của các script đo đặt bằng 0, nên không thể gọi Haiku nhầm.
- **Chỉ dùng cho thử nghiệm và đo.** Hệ thống bảo vệ khoá luận vẫn dùng Haiku 4.5.

## Cài đặt (người dùng tự làm)

1. Cập nhật driver card đồ hoạ nếu có GPU NVIDIA. Không có GPU vẫn chạy được, chỉ chậm hơn.
2. Cài Ollama từ trang chính thức `ollama.com`, rồi tải model:

   ```bash
   ollama pull qwen2.5:3b
   ```

   Ollama mở API tương thích OpenAI ở `http://127.0.0.1:11434/v1`. LM Studio hay `llama.cpp` server cũng dùng được nếu có endpoint `/v1/chat/completions` hỗ trợ tool.
3. Thêm vào `.env.local`:

   ```bash
   AI_PROVIDER=local
   KFC_AGENT_MODE=tools
   LOCAL_MODEL_ID=qwen2.5:3b
   # LOCAL_MODEL_URL=http://127.0.0.1:11434/v1   # mặc định
   # LOCAL_MODEL_TIMEOUT_MS=60000                 # 1000–300000
   # LOCAL_MODEL_MAX_TOKENS=1024                  # 1–2048
   # LOCAL_MODEL_TEMPERATURE=0.1                  # 0–1
   ```

4. Kiểm tra cấu hình (không gọi model):

   ```bash
   npm run llm:doctor
   ```

   Kết quả có `"provider": "local"`, `"mode": "local_tools"` và `"configValid": true`.

### Ghi chú khi cài trên Windows (đã gặp ngày 21/12/2026)

- **App Ollama giữ cài đặt riêng.** Thư mục lưu model và độ dài ngữ cảnh lấy từ phần Settings của app (mục *Model location* và *Context length*), không lấy từ biến `OLLAMA_MODELS` hay `OLLAMA_CONTEXT_LENGTH`. Muốn để model sang ổ khác thì đổi trong Settings rồi thoát và mở lại Ollama. Log `%LOCALAPPDATA%\Ollama\server.log` ghi giá trị đang dùng ở dòng `server config`.
- **Độ dài ngữ cảnh.** Mặc định chỉ 4.096 token. Prompt của agent khoảng 3.000–3.500 token theo tokenizer của Qwen, cộng lịch sử hội thoại, nên đặt 8.192. Với GPU 4 GB, mức 16.384 làm model tràn một phần sang CPU và chậm hẳn (log ghi `offloaded 32/37 layers to GPU`).
- **Lượt gọi đầu tiên rất chậm** (khoảng 1,5–3 phút) vì driver biên dịch mã cho card một lần; các lượt sau nhanh. Khi đo, đặt `LOCAL_MODEL_TIMEOUT_MS=180000` và gửi một câu thử trước để model nạp sẵn.
- Ollama cần driver NVIDIA mới (đã dùng 621.47); driver cũ thì model chạy bằng CPU.

## Đổi qua lại giữa Haiku và model local

| Muốn dùng | Đặt |
|---|---|
| Model giả (mặc định, test, CI) | `AI_PROVIDER=mock` |
| Haiku 4.5 trên Bedrock | `AI_PROVIDER=bedrock`, `BEDROCK_MODEL_ID`, `AWS_REGION`, `AWS_PROFILE` |
| Model trên máy | `AI_PROVIDER=local`, `LOCAL_MODEL_ID` |

Đổi xong thì khởi động lại `npm run dev`. Dòng log `tool_agent_turn` của mỗi lượt ghi `provider` (`bedrock` hoặc `local`) và `modelId`, nên biết câu trả lời do model nào viết.

## Đo trên cùng bộ ca với Haiku

Các script đo có thêm cờ `--local`. Không cần `--approve-invocations` và không tốn phí:

```bash
# Bộ held-out v7 và kịch bản demo
LOCAL_MODEL_ID=qwen2.5:3b node scripts/evaluate-hard-cases.cjs --local --dataset tests/data/agent-hard/holdout-v7.vi.json
LOCAL_MODEL_ID=qwen2.5:3b node scripts/evaluate-hard-cases.cjs --local --dataset tests/data/agent-hard/demo-scenarios.vi.json

# Held-out v8 và v9 (Haiku đã đo ngày 18–19/12)
LOCAL_MODEL_ID=qwen2.5:3b node scripts/evaluate-hard-cases.cjs --local --dataset tests/data/agent-hard/holdout-v8.vi.json
LOCAL_MODEL_ID=qwen2.5:3b node scripts/evaluate-hard-cases.cjs --local --dataset tests/data/agent-hard/holdout-v9.vi.json

# Bộ hội thoại nhiều lượt
LOCAL_MODEL_ID=qwen2.5:3b node scripts/evaluate-conversations.cjs --local

# Bảng 7 chỉ số, đặt cạnh các lần đo Haiku
node scripts/report-metrics.cjs
```

Báo cáo ghi `mode: "local"` và `model` là `LOCAL_MODEL_ID`. Bảng mặc định giữ lượt chạy đủ bộ mới nhất cho mỗi model, chế độ và dataset. Khi thử hai model local trên cùng bộ câu, cả hai xuất hiện cùng với kết quả Bedrock, baseline và chatbot theo luật nếu đã đo. Cùng một bộ câu lưu với kiểu xuống dòng LF hoặc CRLF được tính là một bộ. Cột Dataset vẫn ghi mã SHA của file tại thời điểm chạy.

Ví dụ, nếu ngày 19/12 chạy xong 24 ca và ngày 22/12 chỉ xong 23 ca, bảng dùng kết quả ngày 19/12. Mục **Ghi chú** ghi tên file ngày 22/12 và số ca đã xong (23/24). Khi chưa có lượt nào đủ bộ hoặc không tìm thấy dataset theo SHA, script vẫn in lý do bỏ qua. Nếu bảng trống, lệnh `--out` giữ lại file đã xuất trước đó.

Để xem một lượt chạy vài câu bằng `--only` hoặc một lượt bị gián đoạn, truyền đường dẫn báo cáo vào `node scripts/report-metrics.cjs <báo-cáo.json>`. Dòng ghi chú cho biết đã chạy xong bao nhiêu ca trên tổng số ca của bộ. Chi phí trong bảng là phí gọi model đã ghi nhận. Khi dùng local, nhóm chưa đo tiền điện và chi phí phần cứng.

## Lưu ý khi đọc kết quả

- Model nhỏ (3B) thường gọi tool sai tham số hoặc trả lời lạc đề nhiều hơn Haiku. Reply guard và luật server vẫn chặn câu sai, nên lỗi thường hiện ra thành câu dự phòng hoặc ca trượt, không thành đơn sai.
- Độ trễ phụ thuộc máy, không so trực tiếp với độ trễ Bedrock được.
- Bộ held-out chỉ dùng để đo. Theo quyết định ngày 20/12/2026, khoá luận chỉ **so sánh** model local với Haiku (E2), không fine-tune (E3 là hướng phát triển). Nếu sau này fine-tune, không dùng bộ held-out và không dùng câu trả lời của Haiku làm dữ liệu huấn luyện.

## Đã chạy và chưa xác minh

Ngày 21/12/2026 đã chạy các bộ đo ở trên với Ollama 0.40.25 và `qwen2.5:3b` trên GTX 1650; kết quả ở [chương 5 mục 5.12](graduation/report-evaluation.md#512-so-sánh-với-model-chạy-trên-máy-e2). Chưa chạy giao diện web hay WhatsApp với model local. Huy hiệu trạng thái AI trên giao diện web vẫn hiện "mock" khi chạy local, vì kiểu `AssistantUsage` dùng chung chỉ có `mock` và `bedrock`; muốn đổi phải thống nhất với nhóm.
