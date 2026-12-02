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

export function readOutboundPolicy(env: Record<string, string | undefined> = process.env): OutboundPolicy {
  const live = value(env.WHATSAPP_ENV)?.toLowerCase() === "live";
  const entries = (env.WHATSAPP_TEST_RECIPIENT_ALLOWLIST ?? "").split(",").map((entry) => entry.trim().replace(/^\+/, "")).filter(Boolean);
  return { testRecipients: live ? null : new Set(entries), allowTemplates: env.WHATSAPP_ALLOW_TEMPLATES === "1" };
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
  };
}
