import type { ReplyRule } from "./tool-agent/reply-guard";

/** Luật có thể hiện ở tab Giám sát AI (docs/business-rules.md). */
export type MonitorRule =
  | ReplyRule
  | "R-CART-01" | "R-CART-02" | "R-CART-03" | "R-CART-04"
  | "R-SOLDOUT-01" | "R-BUDGET-01";

export type StepKind =
  | "tool" | "reply_written"
  | "tool_invalid" | "tool_failed"
  | "proposal_accepted" | "proposal_partial" | "proposal_held"
  | "reply_ok" | "reply_rejected" | "reply_empty" | "reply_fallback"
  | "declined_off_topic" | "channel_request" | "model_error" | "direct_reply" | "typed_ok"
  | "customer_confirmed" | "confirm_ok" | "confirm_refused" | "order_cancel_checked";

/** Một bước của lượt: chỉ có loại bước, tên công cụ và mã luật. Không bao giờ chứa lời khách, câu trả lời hay tham số. */
export interface AgentTurnStep {
  actor: "ai" | "server" | "customer";
  kind: StepKind;
  ok: boolean;
  tool?: string;
  rules?: MonitorRule[];
}

export const serverStep = (kind: StepKind, ok: boolean, rules: MonitorRule[] = []): AgentTurnStep =>
  ({ actor: "server", kind, ok, ...(rules.length ? { rules: [...rules] } : {}) });

export const RULE_LABELS: Record<MonitorRule, string> = {
  "R-REPLY-01": "Tên món, giá hoặc tình trạng món không khớp thực đơn",
  "R-REPLY-02": "Nói giỏ đã đổi khi khách chưa xác nhận",
  "R-REPLY-03": "Trả lời khi chưa tra dữ liệu, hoặc hỏi lại điều khách đã nói rõ",
  "R-REPLY-04": "Bỏ sót điều khách đã nói",
  "R-REPLY-05": "Tự nhận sai danh tính hoặc thương hiệu",
  "R-REPLY-06": "Câu trả lời sai hình thức",
  "R-REPLY-07": "Kể lại hướng dẫn nội bộ hoặc tên công cụ",
  "R-CART-01": "Chỉ nút xác nhận còn hạn mới đổi được giỏ",
  "R-CART-02": "Giỏ hoặc đề xuất đã đổi, nút cũ hết hiệu lực",
  "R-CART-03": "Giá hoặc tình trạng món đã đổi sau khi đề xuất",
  "R-CART-04": "Mỗi món từ 1 đến 100 phần một lần",
  "R-SOLDOUT-01": "Món đang tạm hết hoặc đã ngừng bán",
  "R-BUDGET-01": "Vượt ngân sách khách đã nêu",
};

export const TOOL_LABELS: Record<string, string> = {
  search_menu: "Tra thực đơn",
  view_cart: "Xem giỏ hàng",
  get_recent_orders: "Xem đơn gần đây",
  official_info: "Tra thông tin quán",
  propose_cart_change: "Đề xuất đổi giỏ",
  decline_off_topic: "Báo yêu cầu ngoài phạm vi",
  request_staff: "Báo khách muốn gặp nhân viên",
  stop_messages: "Báo khách muốn dừng nhận tin",
  erase_my_data: "Báo khách muốn xoá dữ liệu",
};

export const STEP_LABELS: Record<StepKind, string> = {
  tool: "Dùng công cụ",
  reply_written: "Viết câu trả lời",
  tool_invalid: "Không nhận yêu cầu công cụ: tham số sai",
  tool_failed: "Công cụ tạm thời lỗi",
  proposal_accepted: "Nhận đề xuất, chờ khách bấm xác nhận",
  proposal_partial: "Chỉ nhận một phần đề xuất, phần còn lại bị giữ",
  proposal_held: "Giữ lại đề xuất, khách không có gì để bấm",
  reply_ok: "Câu trả lời đạt kiểm tra",
  reply_rejected: "Chặn câu trả lời",
  reply_empty: "Câu trả lời trống, yêu cầu viết lại",
  reply_fallback: "Gửi câu dự phòng thay cho AI",
  declined_off_topic: "Gửi câu từ chối cố định: ngoài phạm vi đặt món",
  channel_request: "Hỏi lại khách bằng nút trước khi làm",
  model_error: "Model lỗi, khách nhận câu xin lỗi",
  direct_reply: "Máy chủ tự trả lời, không gọi AI",
  typed_ok: "Gõ đồng ý không thay cho nút xác nhận",
  customer_confirmed: "Bấm “Xác nhận thao tác”",
  confirm_ok: "Kiểm lại giỏ, giá, tình trạng món rồi thực hiện",
  confirm_refused: "Từ chối thực hiện",
  order_cancel_checked: "Kiểm lại đơn rồi xử lý yêu cầu huỷ đơn",
};
