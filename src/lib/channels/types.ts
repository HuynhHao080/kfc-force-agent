/**
 * Hợp đồng dữ liệu của kênh chat (issue #16). Không phụ thuộc kênh: adapter của từng kênh
 * chuyển tin của kênh sang InboundMessage và dịch OutboundMessage sang định dạng của kênh.
 */
import type { GeoPoint } from "@/lib/store-distance";
import type { AgentUsage } from "./rate-limit";

export type ChannelId = "whatsapp" | "web" | "telegram";

/** Tin nhắn đã chuẩn hoá. */
export interface InboundMessage {
  channel: ChannelId;
  /** whatsapp: waId (số điện thoại dạng quốc tế, chỉ gồm chữ số). Dữ liệu liên hệ: không ghi log đầy đủ. */
  externalUserId: string;
  /** whatsapp: wamid, dùng để chống trùng. */
  externalMessageId: string;
  /** ISO, theo timestamp của kênh. */
  receivedAt: string;
  /** Tên hiển thị WhatsApp, chỉ để gợi ý tên nhận đơn. */
  profileName?: string;
  /** contact, location: khách chia sẻ số điện thoại hoặc vị trí (chỉ Telegram). */
  kind: "text" | "button_reply" | "list_reply" | "contact" | "location" | "unsupported";
  /** kind = text: nội dung; button_reply/list_reply: tiêu đề nút khách bấm (để ghi lịch sử). */
  text?: string;
  /** Id nút/dòng khi kind = button_reply | list_reply. */
  replyId?: string;
  /** kind = contact: số của chính người gửi. Không có khi khách gửi danh thiếp của người khác. Không ghi log, không ghi lịch sử. */
  phone?: string;
  /** kind = location: chỉ có trong bộ nhớ khi xử lý lượt này. Không ghi log, không ghi lịch sử, không lưu, không gửi cho AI (R-STORE-04). */
  location?: GeoPoint;
  /** Tin của bot chứa nút khách vừa bấm (Telegram): câu trả lời có thể thay nội dung tin đó. */
  sourceMessageId?: string;
}

/**
 * Phản hồi đã chuẩn hoá; adapter tự dịch sang định dạng của kênh. Không có kiểu ảnh: trên WhatsApp chỉ gửi chữ (C-BR-6).
 * Mọi tin đi ra phải qua Outbound Guard (outbound-guard.ts, C-WA-9).
 *
 * Chỉ Telegram dùng, adapter WhatsApp bỏ qua:
 * - `edit`: thay nội dung tin có id này thay vì gửi tin mới;
 * - `rows`: số nút trên mỗi hàng, cộng lại bằng số nút (mặc định một nút mỗi hàng);
 * - `requestContact`: nhãn nút chia sẻ số điện thoại, hiện thành bàn phím thay cho nút trong tin;
 * - `requestLocation`: nhãn nút gửi vị trí, hiện thành bàn phím như trên;
 * - `removeKeyboard`: gỡ bàn phím đó.
 */
export type OutboundMessage =
  | { kind: "text"; text: string; edit?: string; removeKeyboard?: true }
  /** WhatsApp: tối đa 3 nút, tiêu đề ≤ 20 ký tự. */
  | { kind: "buttons"; text: string; buttons: { id: string; title: string }[]; edit?: string; rows?: number[]; requestContact?: string; requestLocation?: string }
  | { kind: "list"; text: string; buttonLabel: string; rows: { id: string; title: string; description?: string }[]; edit?: string }
  /** Chỉ dùng ngoài cửa sổ 24 giờ; Outbound Guard chặn ở cấu hình mặc định (C-WA-5). */
  | { kind: "template"; name: string; language: string; params: string[] };

/**
 * Trạng thái hội thoại của một khách trên một kênh (tạo tự động ở tin đầu tiên).
 * Nhân viên tiếp quản dùng mode/takenOver* ở giai đoạn 6.
 */
export interface ConversationState {
  channel: ChannelId;
  /** whatsapp: waId, cần để gửi trả lời. Dữ liệu liên hệ: chỉ lưu ở đây, không ghi log, không đưa vào id. */
  externalUserId: string;
  /** userId nội bộ: wa_ + HMAC của waId (identity.ts). */
  customerId: string;
  mode: "AI" | "HUMAN";
  takenOverBy?: string;
  takenOverAt?: string;
  /** Tên hiển thị WhatsApp gần nhất, gợi ý tên nhận đơn. */
  profileName?: string;
  /** Để biết còn trong cửa sổ 24 giờ của WhatsApp không. */
  lastInboundAt: string;
  /** Bản nháp chốt đơn trong chat (giai đoạn 4); null khi không chốt đơn. */
  checkout?: CheckoutDraft | null;
  /** Đơn vừa đặt từ nút "Đặt đơn": bấm lại cùng nút trả về đúng đơn này, không tạo đơn mới. */
  lastOrder?: { token: string; orderId: string; total: number; placedAt: string } | null;
  /** Thông tin nhận hàng khách bấm "Lưu cho lần sau" (Telegram); xoá cùng hội thoại (C-DP-3, C-DP-5) hoặc khi khách bấm xoá. */
  savedContact?: { customerName: string; phone: string; address?: string; storeId?: string; savedAt: string; revision?: string };
  /** Lượt bấm vừa xử lý: bấm đúp cùng nút trên cùng tin thì bỏ qua, không đè kết quả khách đang xem. */
  lastTap?: { messageId: string; replyId: string; at: string };
  /** Ai tiếp quản / trả lại AI và lúc nào (giai đoạn 6); giữ 20 sự kiện gần nhất. */
  handoffEvents?: HandoffEvent[];
  /** Đã gửi thông báo dữ liệu và danh tính demo (GREETING_NOTICE) lúc nào (C-DP-1, C-BR-3, C-WA-7). */
  noticeShownAt?: string;
  /** Khách yêu cầu ngừng nhận tin (C-WA-3): Outbound Guard chặn mọi tin cho tới khi khách nhắn "bắt đầu". */
  optedOutAt?: string;
  /** Khách yêu cầu gặp nhân viên (C-WA-6): bot không tự đặt món cho tới khi khách nói "tiếp tục với bot" hoặc nhân viên trả lại AI. */
  humanRequestedAt?: string;
  /** Lần gần nhất báo khách rằng nhân viên đang giữ hội thoại chưa trả lời (C-WA-6c). */
  staffSilentNoticeAt?: string;
  /** Lượt liên tiếp bot không trả lời được (C-WA-6b); tới 2 thì đề nghị gặp nhân viên rồi đếm lại. */
  failedTurns?: number;
  /** Khách đã gõ "xóa dữ liệu" và đang chờ bấm nút xác nhận (C-DP-3); mã của nút xác nhận và lúc yêu cầu. */
  erasure?: { token: string; requestedAt: string };
  /** Số lượt gọi agent gần đây của khách (C-SEC-8, `rate-limit.ts`). */
  agentUsage?: AgentUsage;
  createdAt: string;
  updatedAt: string;
  /** Đổi ở mỗi lần ghi; ghi kèm revision cũ (compare-and-set) để hai lần ghi đồng thời không đè nhau. */
  revision: string;
}

/**
 * Nhật ký tuân thủ: bằng chứng cho báo cáo (docs/compliance.md). Lưu riêng với trạng thái hội thoại.
 * `detail` chỉ chứa mã lý do (ví dụ "C-WA-4"), không bao giờ chứa số điện thoại, nội dung chat hay dữ liệu nhạy cảm.
 */
export interface ComplianceEvent {
  id: string;
  at: string;
  channel: ChannelId;
  customerId: string;
  type:
    | "NOTICE_SHOWN" | "OPT_OUT" | "OPT_IN_AGAIN"
    | "ERASURE_REQUESTED" | "ERASURE_COMPLETED"
    | "HUMAN_REQUESTED" | "TAKEOVER" | "RELEASE"
    | "OUTBOUND_BLOCKED" | "OFF_TOPIC_DECLINED" | "SENSITIVE_DATA_REDACTED"
    | "RATE_LIMITED"
    /** Khách gửi vị trí ở bước chọn quán, ngay sau câu xin phép (C-DP-9). detail = phiên bản câu đó, không bao giờ là toạ độ. */
    | "LOCATION_CONSENT"
    /** Khách nói bằng câu thường muốn ngừng nhận tin/gặp nhân viên; đã hỏi lại bằng nút. detail = điều agent hiểu ("stop"/"human"). */
    | "CHANNEL_CHOICE_ASKED";
  detail?: string;
}

export interface HandoffEvent {
  type: "TAKEOVER" | "RELEASE";
  /** Mã nhân viên (hiện là "admin": repo có một tài khoản quản trị), hoặc "customer" khi khách tự quay lại với bot (C-WA-6c). */
  by: string;
  at: string;
}

/**
 * Các bước chốt đơn: hình thức nhận → quán (Telegram, khi có từ hai quán) → tên → số điện thoại (bỏ qua nếu số WhatsApp là số Việt Nam) →
 * địa chỉ (chỉ khi giao hàng) → xem lại và bấm "Đặt đơn".
 */
export interface CheckoutDraft {
  /** contact: hỏi có dùng thông tin nhận hàng đã lưu không (Telegram). */
  step: "fulfillment" | "store" | "contact" | "name" | "phone" | "address" | "review";
  /** Khách đã trả lời bước contact: không hỏi lại trong lần chốt đơn này. */
  contactAsked?: true;
  /** Chỉ có khi hỏi lại thông tin đã lưu. Mã nút và phiên bản thông tin không chứa dữ liệu liên hệ. */
  contactOffer?: { token: string; revision: string };
  /** Mã lần hỏi cách nhận gần nhất. Sau khi chọn, nút đó chỉ được nhắc lại cùng bản xem đơn. */
  fulfillmentToken?: string;
  /** Mã của câu hỏi tên hiện tại, cho nút tên hồ sơ và nút “Tên là Dung”. nameHash chỉ có khi gợi ý tên hồ sơ; không lưu thêm bản sao tên. */
  profileOffer?: { token: string; nameHash?: string };
  fulfillment?: "pickup" | "delivery";
  /** Quán khách chọn (R-STORE-03). Không có khi chưa bật quán nào. Vị trí của khách không bao giờ nằm ở đây. */
  storeId?: string;
  /** Khoá ngẫu nhiên chỉ dùng cho các nút của danh sách quán hiện tại, không lưu kết quả tìm theo vị trí. */
  storePromptKey?: string;
  /** Bàn phím gửi vị trí đang ở trên màn hình của khách; rời bước chọn quán thì phải gỡ. */
  locationKeyboard?: true;
  customerName?: string;
  phone?: string;
  address?: string;
  /** Mã giảm giá khách nhắn ở bước xem lại đơn (B4); server kiểm lại mỗi lần báo giá và khi đặt đơn. */
  promotionCode?: string;
  /** Có ở bước review: khoá idempotency của đơn và dữ liệu giỏ/tổng tiền khách đã xem. */
  review?: { token: string; cartId: string; cartSignature: string; expectedTotal: number; shopRevision: string; promotionRevision?: string; storeRevision?: string };
  /** Mã riêng cho nút huỷ bản nháp, độc lập với mã đặt đơn. Bản nháp cũ chưa có trường này. */
  cancelToken?: string;
  startedAt: string;
}
