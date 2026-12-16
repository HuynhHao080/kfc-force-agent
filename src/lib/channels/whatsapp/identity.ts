import { createHmac } from "node:crypto";
import { maskExternalId } from "@/lib/privacy";
import { isBsuid, isWaId } from "./normalize";

/**
 * Mã khách WhatsApp (số điện thoại hoặc BSUID) → userId nội bộ: "wa_" + HMAC-SHA256(CHANNEL_ID_SECRET, …), 32 ký tự hex.
 * Số điện thoại không nằm trong id, log hay DTO. Cần khoá bí mật vì số điện thoại có ít
 * khả năng nên băm không khoá thì dò ngược được. Đổi khoá thì khách thành người mới.
 * Khách chỉ có BSUID dùng tiền tố riêng nên không trùng với khách định danh bằng số.
 */
export function channelUserId(externalUserId: string, secret: string | undefined): string {
  if (!secret || secret.length < 32) throw new Error("CHANNEL_ID_SECRET phải có ít nhất 32 ký tự.");
  const source = isWaId(externalUserId) ? "whatsapp:" + externalUserId
    : isBsuid(externalUserId) ? "whatsapp-bsuid:" + externalUserId : null;
  if (!source) throw new Error("WhatsApp id không hợp lệ.");
  return "wa_" + createHmac("sha256", secret).update(source).digest("hex").slice(0, 32);
}

/** Che mã khách để ghi log/hiển thị: số điện thoại thành "+84******123" (C-DP-6), BSUID chỉ giữ 4 ký tự cuối. */
export function maskWaId(externalUserId: string): string {
  return maskExternalId(externalUserId);
}

/** Số Việt Nam (84 + 9 số) → dạng 0xxxxxxxxx cho đơn hàng; số nước ngoài hoặc BSUID → null (hỏi khách khi checkout). */
export function vietnamPhoneFromWaId(waId: string): string | null {
  return /^84[0-9]{9}$/.test(waId) ? "0" + waId.slice(2) : null;
}
