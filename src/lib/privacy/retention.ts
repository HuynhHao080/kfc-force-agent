/** Lịch sử chat và memory được giữ tối đa 90 ngày kể từ tin cuối của khách (C-DP-5). */
export const RETENTION_DAYS = 90;

/**
 * Thuộc tính `ttl` (giây epoch) cho DynamoDB Time to Live: item tự bị xoá sau 90 ngày kể từ `from`.
 * DynamoDB xoá trễ (thường trong vài ngày) nên `channel:purge` vẫn là cách xoá đúng hạn; TTL là lưới an toàn
 * khi lịch chạy purge bị lỡ. Mốc sai định dạng thì không đặt TTL (không xoá nhầm dữ liệu).
 */
export function retentionTtl(from: string): number | undefined {
  const at = Date.parse(from);
  if (!Number.isFinite(at)) return undefined;
  return Math.floor(at / 1000) + RETENTION_DAYS * 24 * 60 * 60;
}
