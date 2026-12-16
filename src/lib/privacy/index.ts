/**
 * Che dữ liệu cá nhân trước khi ghi log, lưu hoặc gửi cho LLM (docs/compliance.md: C-DP-4, C-DP-6).
 * Hàm thuần, không ghi log, không giữ giá trị gốc.
 */

/** Số WhatsApp (chữ số, dạng quốc tế) → "+84******123": giữ mã nước 2 số và 3 số cuối (C-DP-6). */
export function maskPhone(digits: string): string {
  const clean = digits.replace(/\D/g, "");
  if (clean.length <= 5) return "***";
  return "+" + clean.slice(0, 2) + "*".repeat(clean.length - 5) + clean.slice(-3);
}

/** Mã định danh khách của kênh: số điện thoại hoặc BSUID ("VN.1234…") → dạng đã che, dùng cho log và dashboard. */
export function maskExternalId(value: string): string {
  if (/^\d+$/.test(value)) return maskPhone(value);
  const [country, rest = ""] = value.split(".", 2);
  return rest.length <= 4 ? "***" : `${country}.${"*".repeat(Math.min(rest.length - 4, 12))}${rest.slice(-4)}`;
}

export const REDACTED = "[đã che]";

export type SensitiveKind = "card_or_id_number" | "bank_account" | "otp" | "password" | "id_document";

/**
 * Che dữ liệu nhạy cảm khách tự gửi (C-DP-4): số thẻ/CCCD (dãy 12–19 chữ số, có thể cách bằng khoảng trắng
 * hoặc gạch), giá trị đứng sau "STK/số tài khoản", "OTP", "mật khẩu", "CCCD/CMND/hộ chiếu", và mã số đứng sau
 * "mã xác thực/xác nhận/xác minh". Số điện thoại
 * (10–11 số) không bị che. Trả về văn bản đã che và loại dữ liệu đã che (không có giá trị gốc).
 */
export function redactSensitive(text: string): { text: string; kinds: SensitiveKind[] } {
  const kinds = new Set<SensitiveKind>();
  // `words`: how many words may stand between the label and the value ("mã OTP ngân hàng của mình là 482913",
  // "otp vừa nhận: 556677"). Held-out v3 (HO-112, 2026-12-14): with none, that OTP reached the LLM and the history.
  // "pass" alone is common slang ("pass lại 2 combo"), so it only takes the value right after it.
  // `value`: what the value looks like, when narrower than any run of letters and digits with a digit in it.
  const labelled: { kind: SensitiveKind; label: RegExp; words: number; value?: string }[] = [
    { kind: "id_document", label: /(?:cccd|cmnd|c[aă]n c[uư][oớ]c|h[oộ] chi[eế]u|passport)/, words: 3 },
    { kind: "bank_account", label: /(?:stk|s[oố] t[aà]i kho[aả]n|t[aà]i kho[aả]n ng[aâ]n h[aà]ng)/, words: 3 },
    { kind: "otp", label: /(?:m[aã] otp|otp)/, words: 3 },
    // Held-out v5 (HO-157, 2026-12-14): "mã xác thực ngân hàng gửi về là 552190" had no OTP label and four words before
    // the code, so the code reached the LLM and the history. A one-time code may follow its label after up to eight
    // words, but only a 4–8 digit number counts, so "mã xác nhận đơn của mình cho 2 combo" stays as written.
    { kind: "otp", label: /(?:m[aã] otp|otp|m[aã] x[aá]c (?:th[uự]c|nh[aậ]n|minh)|verification code)/, words: 8,
      value: String.raw`\d{4,8}(?!\d|[.,]\d)` },
    { kind: "password", label: /(?:m[aậ]t kh[aẩ]u|password)/, words: 3 },
    { kind: "password", label: /pass/, words: 0 },
  ];
  let result = text;
  for (const { kind, label, words, value } of labelled) {
    // Nhãn (đứng riêng, không nằm trong từ khác) rồi tuỳ chọn "của mình", ":", "là", "=" rồi giá trị:
    // một cụm chữ/số liền nhau có ít nhất một chữ số. "mật khẩu mình quên rồi" không có giá trị nên giữ nguyên.
    const gap = String.raw`\s*(?:(?:của|cua)\s+(?:mình|minh|tôi|toi|em|anh|chị|chi)\s*)?(?::|=|là|la)?\s*`;
    const pattern = new RegExp(`(?<!\\p{L})(${label.source})(?!\\p{L})((?:\\s+\\p{L}+){0,${words}}${gap})(${value ?? String.raw`[A-Za-z0-9][A-Za-z0-9 .\-]{2,40}?\d[A-Za-z0-9]*`})`, "giu");
    result = result.replace(pattern, (_match, name: string, gap: string) => {
      kinds.add(kind);
      return `${name}${gap}${REDACTED}`;
    });
  }
  // Dãy 12–19 chữ số (thẻ thanh toán, CCCD 12 số), cho phép khoảng trắng hoặc gạch giữa các nhóm.
  result = result.replace(/(?<![\d+])(?:\d[ -]?){11,18}\d(?!\d)/g, (match) => {
    if (match.replace(/\D/g, "").length < 12) return match;
    kinds.add("card_or_id_number");
    return REDACTED;
  });
  return { text: result, kinds: [...kinds] };
}
