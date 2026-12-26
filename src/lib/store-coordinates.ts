/** Khung toạ độ quanh Việt Nam. Hai khoảng không giao nhau, nên dán ngược vĩ độ và kinh độ luôn bị phát hiện. */
export const COORDINATE_LIMITS = { latitude: { min: 8, max: 24 }, longitude: { min: 102, max: 118 } } as const;

/** Đọc toạ độ dán từ Google Maps, ví dụ "10.95, 106.82". Trả null khi sai dạng hoặc nằm ngoài khung. */
export function parseCoordinates(value: string): { latitude: number; longitude: number } | null {
  const text = value.trim().replace(/^\((.*)\)$/, "$1").trim();
  const match = /^(\d{1,3}(?:\.\d+)?)\s*,\s*(\d{1,3}(?:\.\d+)?)$/.exec(text);
  if (!match) return null;
  const latitude = Number(match[1]), longitude = Number(match[2]);
  const inside = (number: number, limit: { min: number; max: number }) => number >= limit.min && number <= limit.max;
  return inside(latitude, COORDINATE_LIMITS.latitude) && inside(longitude, COORDINATE_LIMITS.longitude) ? { latitude, longitude } : null;
}
