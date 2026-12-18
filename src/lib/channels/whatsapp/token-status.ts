/**
 * C-SEC-3: trạng thái access token WhatsApp của tiến trình này, để `/api/health` báo khi token hết hạn.
 * - "unknown": chưa gửi tin nào từ lúc khởi động (health không gọi Graph API để dò token);
 * - "ok": lần gửi gần nhất thành công;
 * - "invalid": Graph API trả lỗi 190 (token hết hạn hoặc bị thu hồi) và chưa có lần gửi thành công sau đó.
 * Lỗi khác (429, 5xx, số chưa đăng ký…) không đổi trạng thái token.
 * Lưu trên globalThis để route health và runtime WhatsApp dùng chung một trạng thái trong cùng tiến trình.
 */
export type WhatsAppTokenState = "unknown" | "ok" | "invalid";

export interface WhatsAppTokenStatus {
  state: WhatsAppTokenState;
  /** Thời điểm chuyển sang trạng thái hiện tại (ISO), hoặc null khi "unknown". */
  since: string | null;
}

const shared = globalThis as typeof globalThis & { kfcWhatsAppTokenStatus?: WhatsAppTokenStatus };

/** Graph API error code for an expired or revoked access token. */
export const TOKEN_INVALID_ERROR_CODE = 190;

export function recordWhatsAppTokenResult(result: { ok: boolean; errorCode?: number }, now: Date = new Date()): void {
  const next: WhatsAppTokenState | null = result.ok ? "ok" : result.errorCode === TOKEN_INVALID_ERROR_CODE ? "invalid" : null;
  if (!next || shared.kfcWhatsAppTokenStatus?.state === next) return;
  shared.kfcWhatsAppTokenStatus = { state: next, since: now.toISOString() };
}

export function whatsappTokenStatus(): WhatsAppTokenStatus {
  return shared.kfcWhatsAppTokenStatus ?? { state: "unknown", since: null };
}

/** Test only: back to "unknown". */
export function resetWhatsAppTokenStatus(): void {
  delete shared.kfcWhatsAppTokenStatus;
}
