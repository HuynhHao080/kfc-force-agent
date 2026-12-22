import { maskExternalId } from "@/lib/privacy";
import { maskTelegramChatId } from "./telegram/identity";
import type { ChannelId } from "./types";

/** Giữ định dạng nhận biết đúng kênh và chỉ hiện phần đã che của mã khách. */
export function maskChannelExternalId(channel: ChannelId, externalUserId: string): string {
  return channel === "telegram" ? maskTelegramChatId(externalUserId) : maskExternalId(externalUserId);
}
