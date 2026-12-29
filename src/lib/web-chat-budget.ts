import type { AssistantUsage } from "./types/assistant-status";

/** Web stops accepting new AI messages at the share reserved for Telegram and WhatsApp.
 * This is a threshold for starting a turn, not a count of messages a customer can send.
 */
export function webChatBudget({ provider, limit, remaining }: AssistantUsage) {
  if (provider !== "bedrock" || !limit || remaining === null) return null;
  const reserved = Math.ceil(limit * 0.4);
  return { reserved, blocked: remaining <= reserved };
}
