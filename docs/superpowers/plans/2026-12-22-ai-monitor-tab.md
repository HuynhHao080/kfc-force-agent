# Tab Giám sát AI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trang quản trị có tab cho thấy từng bước AI làm, luật nào chặn và giỏ có đổi hay không.

**Architecture:** `ToolAgent` ghi danh sách bước theo thứ tự vào trace. `agentCore` bọc mỗi lượt: so chữ ký giỏ trước và sau, rồi lưu một mục vào bộ nhớ vòng 50 mục. Một API chỉ đọc cho quản trị trả danh sách; giao diện tải lại mỗi 2 giây.

**Tech Stack:** Next.js 16, React 19, TypeScript strict, node:test.

**Spec:** [2026-12-22-ai-monitor-tab-design.md](../specs/2026-12-22-ai-monitor-tab-design.md)

## Global Constraints

- Không đổi prompt, công cụ, luật, câu trả lời, hay bất cứ thứ gì gửi tới model.
- Không lưu hay trả về: nội dung khách nhắn, câu trả lời của AI, tham số công cụ, tên, số điện thoại, địa chỉ, mã khách, chat id, mã phiên.
- Giữ tối đa 50 mục, chỉ trong bộ nhớ. Ghi nhật ký lỗi không được làm hỏng lượt chat.
- API: `adminApi`, `private, no-store`, chỉ `GET`.
- Không sửa `package.json`. Nhãn cho người xem bằng tiếng Việt.

## Review Focus

- Khách gõ "ok" thay vì bấm nút: phải có mục riêng nói rõ giỏ không đổi (Task 2).
- Đề xuất bị giữ lại một phần: không được hiện như đạt hoàn toàn (Task 1).
- Bấm xác nhận khi đề xuất đã hết hạn hoặc đã bị thay: hiện "từ chối", không hiện "đã đổi" (Task 2).
- Model lỗi giữa chừng: vẫn có mục, các bước đã làm không mất (Task 2).
- Server chạy AI giả lập: màn hình nói rõ lý do trống (Task 3).

---

### Task 1: Danh sách bước trong trace

**Files:** Create `src/lib/agent/turn-steps.ts`; Modify `src/lib/agent/tool-agent/agent.ts`, `tool-agent/tools.ts`, `agent-core.ts`; Test `scripts/test-tool-agent.cjs`

**Interfaces — Produces:**
- `type MonitorRule = ReplyRule | "R-CART-01" | "R-CART-02" | "R-CART-03" | "R-CART-04" | "R-SOLDOUT-01" | "R-BUDGET-01"`
- `interface AgentTurnStep { actor: "ai" | "server" | "customer"; kind: StepKind; ok: boolean; tool?: string; rules?: MonitorRule[] }`
- `ToolAgentTrace.steps: AgentTurnStep[]`
- `ToolAgentDeps.heldBy?(): MonitorRule[]`: luật giữ lại đề xuất gần nhất. Đi qua deps, không nằm trong `ProposalResult`, vì kết quả đó được gửi cho model.
- `RULE_LABELS: Record<MonitorRule, string>`, `STEP_LABELS: Record<StepKind, string>`, `TOOL_LABELS`

- [ ] Test 102: giá bịa rồi sửa lại → `kind` lần lượt `tool, reply_written, reply_rejected, reply_written, reply_ok`; bước bị chặn có `["R-REPLY-01"]`.
- [ ] Test 103: ngân sách 50k, đề xuất 3 Pepsi → `proposal_held` với `["R-BUDGET-01"]`; 101 phần → bị từ chối; một món đúng kèm một món tạm hết → `proposal_partial` với `["R-SOLDOUT-01"]`. Kết quả gửi model chỉ có các khoá `status, summary, items, blocked, note`.
- [ ] Test 104: mọi mã `R-REPLY-*` trong `reply-guard.ts` có trong `RULE_LABELS`.
- [ ] Chạy `node scripts/test-tool-agent.cjs`: 102–104 fail, các test cũ qua.
- [ ] Viết code; chạy lại: qua hết. Commit `feat: record ordered agent turn steps`.

### Task 2: Nhật ký lượt và bước khách xác nhận

**Files:** Create `src/lib/agent/turn-log.ts`; Modify `src/lib/agent/agent-core.ts`; Test `scripts/test-tool-agent.cjs`

**Interfaces — Produces:**
- `interface AgentTurn { id: number; session: number; channel: "web" | "whatsapp" | "telegram"; at: string; latencyMs: number; confirm: boolean; steps: AgentTurnStep[]; cart: "changed" | "unchanged" | "unknown"; tech?: TurnTech }`
- `recordAgentTurn(sessionId: string, turn: Omit<AgentTurn, "id" | "session">): void` (không bao giờ ném lỗi)
- `listAgentTurns(): AgentTurn[]` (mới nhất trước), `TURN_LOG_LIMIT = 50`

- [ ] Test 105: đề xuất → mục `unchanged`; gõ "ok" → `typed_ok` với `R-CART-01`, `unchanged`; bấm → `customer_confirmed, confirm_ok`, `changed`; bấm lại → `confirm_refused`, `unchanged`.
- [ ] Test 106: giá đổi trước khi bấm → `confirm_refused` với `R-CART-03`; đề xuất bị thay → `R-CART-02`; giỏ không đổi.
- [ ] Test 107: tin có số điện thoại, địa chỉ, mã khách chứa chat id giả → JSON của `listAgentTurns()` không chứa chuỗi nào trong đó, kể cả mã phiên.
- [ ] Test 108: 51 mục giữ 50; `recordAgentTurn` gặp dữ liệu hỏng không ném lỗi; model lỗi giữa chừng → có `provider_error` và giữ bước trước đó; `toolAgent = null` không ghi gì.
- [ ] Chạy: fail. Viết code. Chạy: qua hết. Commit `feat: keep recent agent turns in memory`.

### Task 3: API, giao diện, tài liệu

**Files:** Create `src/app/api/admin/agent-turns/route.ts`, `src/components/admin/agent-monitor-panel.tsx`; Modify `src/components/admin/admin-console.tsx`, `src/app/globals.css`, `scripts/smoke-chat.cjs`, `docs/business-rules.md`, `docs/graduation/defense-demo.md`

**Interfaces — Produces:** `GET /api/admin/agent-turns` → `{ active: boolean, turns: AgentTurn[] }`; `active` là `services.toolAgent !== null`.

- [ ] Smoke: chưa đăng nhập 401; khách 401; quản trị 200 `no-store`, `{active: false, turns: []}` khi chạy mock; `POST` 405.
- [ ] Viết route, giao diện, tab thứ 10, CSS, tài liệu.
- [ ] `npm run lint`, `npm run typecheck`, đủ các bước `npm run check`, `npm run team:check`, `npm run test:team`.
- [ ] Xem trên trình duyệt với Ollama ở khổ máy tính và nửa màn hình.
- [ ] Commit `feat: add AI monitor admin tab`.
