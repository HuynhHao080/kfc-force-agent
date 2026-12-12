/**
 * Cấu hình WhatsApp Cloud API, chỉ đọc từ biến môi trường phía server.
 * Không ghi log giá trị nào ở đây. Thiếu cấu hình thì các cổng từ chối (fail closed).
 */
export interface WhatsAppConfig {
  verifyToken?: string;
  appSecret?: string;
  accessToken?: string;
  phoneNumberId?: string;
  graphVersion?: string;
  queueDriver: "local" | "sqs";
  outbound: OutboundPolicy;
  /** Cổng đầu vào (C-WA-10), xem `readInboundAllowlist`. */
  inbound: ReadonlySet<string> | null;
}

/**
 * Chính sách gửi tin của Outbound Guard (docs/compliance.md).
 * - `testRecipients`: khi dùng số test của Meta (`WHATSAPP_ENV=test`, mặc định) chỉ gửi tới người trong allowlist (C-WA-2).
 *   Phần tử là số WhatsApp (chữ số) hoặc mã khách nội bộ `wa_…` (mã băm, không lộ số điện thoại). Allowlist rỗng: không gửi cho ai.
 *   null: không kiểm (chỉ khi `WHATSAPP_ENV=live`, cần người dùng duyệt).
 * - `allowTemplates`: chỉ true khi `WHATSAPP_ALLOW_TEMPLATES=1` (C-WA-5).
 */
export interface OutboundPolicy {
  testRecipients: ReadonlySet<string> | null;
  allowTemplates: boolean;
}

const value = (raw: string | undefined) => raw?.trim() || undefined;
const idList = (raw: string | undefined) => (raw ?? "").split(",").map((entry) => entry.trim().replace(/^\+/, "")).filter(Boolean);
const isLive = (env: Record<string, string | undefined>) => value(env.WHATSAPP_ENV)?.toLowerCase() === "live";

export function readOutboundPolicy(env: Record<string, string | undefined> = process.env): OutboundPolicy {
  return { testRecipients: isLive(env) ? null : new Set(idList(env.WHATSAPP_TEST_RECIPIENT_ALLOWLIST)), allowTemplates: env.WHATSAPP_ALLOW_TEMPLATES === "1" };
}

/**
 * Cổng đầu vào (C-WA-10): chỉ tin của người tham gia đã đồng ý (C-DP-7) mới được xử lý. Người ngoài danh sách không
 * được lưu trạng thái, không gọi agent (không tốn lượt Bedrock) và không nhận trả lời. Outbound Guard chỉ chặn chiều gửi.
 * - `WHATSAPP_PILOT_ALLOWLIST`: số WhatsApp hoặc mã `wa_…`, phân tách bằng dấu phẩy. Cần khi `WHATSAPP_ENV=live`.
 * - Bỏ trống khi `WHATSAPP_ENV=test`: dùng `WHATSAPP_TEST_RECIPIENT_ALLOWLIST`, một danh sách cho cả hai chiều.
 * - `WHATSAPP_INBOUND_OPEN=1`: không kiểm, ai nhắn cũng được xử lý (chỉ khi người dùng duyệt). Trả về null.
 * Danh sách rỗng: không xử lý tin của ai (fail closed).
 */
export function readInboundAllowlist(env: Record<string, string | undefined> = process.env): ReadonlySet<string> | null {
  if (env.WHATSAPP_INBOUND_OPEN === "1") return null;
  const pilot = idList(env.WHATSAPP_PILOT_ALLOWLIST);
  if (pilot.length) return new Set(pilot);
  return new Set(isLive(env) ? [] : idList(env.WHATSAPP_TEST_RECIPIENT_ALLOWLIST));
}

export function readWhatsAppConfig(env: Record<string, string | undefined> = process.env): WhatsAppConfig {
  return {
    verifyToken: value(env.WHATSAPP_VERIFY_TOKEN),
    appSecret: value(env.WHATSAPP_APP_SECRET),
    accessToken: value(env.WHATSAPP_ACCESS_TOKEN),
    phoneNumberId: value(env.WHATSAPP_PHONE_NUMBER_ID),
    graphVersion: value(env.WHATSAPP_GRAPH_VERSION),
    queueDriver: value(env.CHANNEL_QUEUE_DRIVER)?.toLowerCase() === "sqs" ? "sqs" : "local",
    outbound: readOutboundPolicy(env),
    inbound: readInboundAllowlist(env),
  };
}
