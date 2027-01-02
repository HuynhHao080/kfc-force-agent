import { randomUUID } from "node:crypto";
import type { ChannelStateService } from "./state-service";
import { activeCheckout, editCheckoutReview, reconcileReview, staleCheckoutChoice } from "./checkout-flow";
import type { ConversationState, InboundMessage, OutboundMessage } from "./types";
import type { ChannelCommercePort } from "./commerce";
import type { TranscriptPort } from "./transcript";
import { bindCheckoutCancel, cancelCheckoutFromButton, checkoutText, chooseCheckoutPrompt, chooseStorePrompt, chooseSavedContact, guardReviewAddress, placeOrder, saveContact, shareContact, shareLocation, startCheckout, type FlowContext, type FlowResult } from "./checkout-flow";
import { AGENT_ERROR_WITH_BUTTONS, browse } from "./browse-flow";
import { BUTTON, CANCEL_CHECKOUT_BUTTON, isBrowseAction, parseButton, proposalMessage, withCheckoutButton } from "./messages";
import { isPlainDung, redactTurn, turnKeyword } from "./compliance-gate";
import {
  CHANNEL_CHOICE, CHANNEL_CHOICE_BUTTONS, CHANNEL_CONTINUE, ERASURE_BLOCKED_ACTIVE, ERASURE_CONFIRM, ERASURE_DONE, ERASURE_EXPIRED, ERASURE_KEPT,
  greetingNotice, HUMAN_HANDOFF, HUMAN_OFFER, HUMAN_WAITING, NAME_IS_DUNG, NAME_OR_STOP, OPT_OUT_CONFIRM, RATE_LIMITED_DAY_NOTICE, RATE_LIMITED_NOTICE,
  SENSITIVE_DATA_WARNING, STAFF_SILENT, STAFF_SILENT_BUTTON,
} from "./notices";
import { AGENT_RATE_LIMIT, checkAgentRate, type AgentRateLimit, type RateDecision } from "./rate-limit";
import { createOutboundGuard, type ChannelTransport, type OutboundGuard, type SendOptions } from "./outbound-guard";
import type { OutboundPolicy } from "./whatsapp/config";
import { maskChannelExternalId } from "./identity-display";
import { UNSUPPORTED_REPLY } from "./whatsapp/replies";

/** Giới hạn tin nhắn của ChatService (chatRequestSchema). */
export const MAX_TURN_TEXT = 1000;

/** Nút "Xóa dữ liệu" có hiệu lực 30 phút kể từ lúc khách yêu cầu (C-DP-3). */
export const ERASURE_CONFIRM_TTL_MS = 30 * 60 * 1000;

/** Nhân viên giữ hội thoại mà không nhắn gì trong 10 phút thì khách nhắn tới sẽ được báo (C-WA-6c). */
export const STAFF_SILENT_MS = 10 * 60 * 1000;

export const AGENT_ERROR_REPLY: OutboundMessage = {
  kind: "text",
  text: "Xin lỗi, mình đang gặp sự cố nên chưa trả lời được. Bạn nhắn lại sau ít phút giúp mình nhé.",
};

/** Telegram tắt "đang nhập…" sau 5 giây, nên nhắc lại tới khi agent trả lời xong. */
const TYPING_REPEAT_MS = 4000;
/** Bấm lại đúng nút đó trên đúng tin đó trong khoảng này là bấm đúp. */
const DOUBLE_TAP_MS = 10_000;

const STALE_BUTTON_REPLY: OutboundMessage = { kind: "text", text: "Nút này không còn dùng được. Bạn nhắn yêu cầu bằng chữ giúp mình nhé." };

/**
 * Cổng gọi agent: local gọi ChatService, AWS gọi AgentCore Runtime. Cùng pipeline agent → policy → xác nhận → tool.
 * `confirm` chỉ được đặt khi khách bấm đúng nút xác nhận; gõ chữ "xác nhận" không bao giờ thành `confirm`.
 */
export interface ChannelChatPort {
  chat(input: { userId: string; message: string; confirm?: boolean; confirmationId?: string }): Promise<{
    reply: string;
    pendingConfirmation?: { id: string; summary: string[] } | null;
    /** Off-topic request answered with the fixed OFF_TOPIC sentence (C-AI-2). */
    declined?: "off_topic";
    /** No usable answer this turn (C-WA-6b). */
    unresolved?: boolean;
    /** The AI gave no answer: the day's calls are used up, it is switched off, or it failed. `reply` is the web's sentence. */
    failureCode?: import("@/lib/types/assistant-status").ChatFailureCode;
    /** Staff, stop or erase request in the customer's own words, recognised by the agent (C-WA-3, C-WA-6, C-DP-3). */
    channelRequest?: "human" | "stop" | "erase";
  }>;
}

/** Transport thô của kênh; worker chỉ gửi qua Outbound Guard bọc transport này. */
export type ChannelSenderPort = ChannelTransport;

export type TurnOutcome =
  | "replied" | "checkout" | "unsupported" | "human" | "ignored" | "agent_error" | "send_failed"
  /** C-WA-3: khách vừa gõ "dừng" hoặc đang opt-out. */
  | "opted_out"
  /** C-WA-6: khách đã yêu cầu gặp nhân viên, bot không tự đặt món. */
  | "human_requested"
  /** C-DP-3: khách vừa yêu cầu xoá, huỷ yêu cầu, hoặc yêu cầu bị từ chối vì còn đơn đang xử lý. */
  | "erasure"
  /** C-DP-3: dữ liệu của khách đã bị xoá. */
  | "erased"
  /** C-SEC-8: khách vượt số lượt gọi agent cho phép; agent không chạy. */
  | "rate_limited"
  /** C-WA-10: người gửi không có trong danh sách thử nghiệm; không lưu, không gọi agent, không trả lời. */
  | "not_participant";

export interface ChannelWorkerDeps {
  /** externalUserId → userId nội bộ (identity.ts). */
  customerId(externalUserId: string): string;
  states: Pick<ChannelStateService, "recordInbound" | "update" | "releaseToBot" | "recordEvent">;
  agent: ChannelChatPort;
  commerce: ChannelCommercePort;
  /** Transport thô (Graph API); chỉ được gọi qua Outbound Guard. */
  sender: ChannelSenderPort;
  /** Chính sách Outbound Guard (allowlist số test, template). Mặc định không kiểm allowlist (test offline). */
  outbound?: OutboundPolicy;
  /** Cổng đầu vào (C-WA-10): số hoặc mã `wa_…` được xử lý. null/không có: không kiểm (test offline). */
  inbound?: ReadonlySet<string> | null;
  /** Quyền xoá dữ liệu (C-DP-3). Không có thì "xóa dữ liệu" đi tới agent như tin thường (test cũ). */
  erasure?: {
    activeOrders(userId: string): Promise<number>;
    erase(channel: ConversationState["channel"], customerId: string): Promise<unknown>;
  };
  /** Khoá theo khách (local: withUserLock, như route web). Trên AWS, SQS FIFO đã tuần tự theo khách. */
  lock?: <T>(key: string, run: () => Promise<T>) => Promise<T>;
  /** Lưu tin của khách khi nhân viên đang tiếp quản (agent không chạy nên ChatService không lưu); đọc lại để biết nhân viên nhắn lần cuối lúc nào. */
  transcript?: Pick<TranscriptPort, "append"> & Partial<Pick<TranscriptPort, "recent">>;
  /** Giới hạn lượt gọi agent của một khách (C-SEC-8). Mặc định `AGENT_RATE_LIMIT`. */
  agentRate?: AgentRateLimit;
  now?: () => Date;
}

/**
 * Gộp các tin chữ liên tiếp của một khách thành một lượt ("cho 2 gà" / "à 3 đi" / "thêm pepsi").
 * Quá giới hạn thì giữ các tin mới nhất (ý mới nhất của khách); một tin đơn quá dài bị cắt.
 */
export function mergeTurnText(messages: InboundMessage[], max = MAX_TURN_TEXT): string {
  const texts = messages.filter((message) => message.kind === "text").map((message) => message.text?.trim() ?? "").filter(Boolean);
  const kept: string[] = [];
  let length = 0;
  for (let index = texts.length - 1; index >= 0; index--) {
    const added = texts[index].length + (kept.length ? 1 : 0);
    if (length + added > max) break;
    kept.unshift(texts[index]);
    length += added;
  }
  if (!kept.length && texts.length) return texts.at(-1)!.slice(0, max);
  return kept.join("\n");
}

/**
 * Worker xử lý một lượt của một khách:
 * 1. ghi nhận trạng thái; nhân viên đang tiếp quản (HUMAN) thì AI im lặng, trừ một tin báo khi nhân viên im quá 10 phút;
 * 2. tin chữ: nếu đang ở bước nhập tên/số điện thoại/địa chỉ của chốt đơn thì dùng cho bước đó, không thì gửi agent;
 * 3. nút bấm: xác nhận/bỏ qua đề xuất (luồng xác nhận hiện có), các bước chốt đơn, "Đặt đơn".
 * Không bao giờ im lặng với khách: lỗi thì gửi câu xin lỗi. Log ghi kết quả và mã khách đã che.
 */
export function createChannelWorker(deps: ChannelWorkerDeps) {
  const lock = deps.lock ?? (<T>(_key: string, run: () => Promise<T>) => run());
  const now = deps.now ?? (() => new Date());
  const events = { record: (event: Parameters<ChannelStateService["recordEvent"]>[0]) => deps.states.recordEvent(event) };
  const guard: OutboundGuard = createOutboundGuard({ transport: deps.sender, policy: deps.outbound, events, now });
  /** Ghi sự kiện tuân thủ; lỗi ghi chỉ được log, không làm hỏng lượt tin. */
  const record = (event: Parameters<ChannelStateService["recordEvent"]>[0]) =>
    deps.states.recordEvent(event).catch((error) => console.error("compliance_event_failed", error instanceof Error ? error.name : "unknown"));

  /** Hiện "đang nhập…" trên kênh có hỗ trợ, cho tới khi gọi hàm trả về. Chỉ là tín hiệu: lỗi bị bỏ qua. */
  function showTyping(to: string): () => void {
    const { typing } = deps.sender;
    if (!typing) return () => undefined;
    const ping = () => void typing(to).catch(() => undefined);
    ping();
    const timer = setInterval(ping, TYPING_REPEAT_MS);
    return () => clearInterval(timer);
  }

  /** Gọi agent; đề xuất đang chờ thì gửi kèm nút xác nhận, giỏ có món thì kèm nút "Chốt đơn". */
  async function agentTurn(state: ConversationState, input: { message: string; confirm?: boolean; confirmationId?: string }) {
    const { customerId: userId, channel } = state;
    const stopTyping = input.confirm ? () => undefined : showTyping(state.externalUserId);
    const failed = { reply: channel === "telegram" ? AGENT_ERROR_WITH_BUTTONS : AGENT_ERROR_REPLY, outcome: "agent_error" as const };
    try {
      const result = await deps.agent.chat({ userId, ...input });
      if (!result.reply.trim() || result.failureCode) return failed;
      const flags = { declined: result.declined, unresolved: result.unresolved === true, channelRequest: result.channelRequest };
      if (result.pendingConfirmation) return { reply: proposalMessage(result.reply, result.pendingConfirmation), outcome: "replied" as const, ...flags };
      const cart = await deps.commerce.cart(userId);
      // Khách vừa bấm xác nhận bỏ món cuối cùng: câu trả lời thay tin có nút, nên phải còn lối đi tiếp.
      const emptied: OutboundMessage = channel === "telegram" && input.confirm
        ? { kind: "buttons", text: result.reply, buttons: [{ id: BUTTON.nav("menu"), title: "Xem thực đơn" }] }
        : { kind: "text", text: result.reply };
      return { reply: cart ? withCheckoutButton(result.reply, channel) : emptied, outcome: "replied" as const, ...flags };
    } catch (error) {
      console.error("channel_agent_failed", error instanceof Error ? error.name : "unknown");
      return failed;
    } finally {
      stopTyping();
    }
  }

  return {
    async handleTurn(messages: InboundMessage[]): Promise<TurnOutcome> {
      if (!messages.length) return "ignored";
      const [first] = messages;
      if (messages.some((message) => message.channel !== first.channel || message.externalUserId !== first.externalUserId))
        throw new Error("Một lượt chỉ gồm tin của một khách.");
      const userId = deps.customerId(first.externalUserId);
      // Cổng đầu vào (C-WA-10), trước mọi việc khác: người ngoài danh sách thử nghiệm không được lưu, không gọi agent.
      if (deps.inbound && !deps.inbound.has(first.externalUserId) && !deps.inbound.has(userId)) {
        console.warn("channel_inbound_blocked", JSON.stringify({
          channel: first.channel, from: maskChannelExternalId(first.channel, first.externalUserId),
        }));
        return "not_participant";
      }
      return lock(userId, async () => {
        const receivedAt = messages.map((message) => message.receivedAt).sort().at(-1)!;
        const profileName = [...messages].reverse().find((message) => message.profileName)?.profileName;
        let state: ConversationState = await deps.states.recordInbound({
          channel: first.channel, customerId: userId, externalUserId: first.externalUserId, receivedAt,
          ...(profileName ? { profileName } : {}),
        });
        const channel = first.channel;
        const event = (type: Parameters<ChannelStateService["recordEvent"]>[0]["type"], detail?: string) =>
          record({ channel, customerId: userId, type, ...(detail ? { detail } : {}) });
        const change = async (patch: Parameters<ChannelStateService["update"]>[2]) => { state = await deps.states.update(channel, userId, patch); };
        // Một bộ gửi cho cả lượt: tối đa 5 tin (C-WA-9). Trả false nếu tin không tới được khách.
        const turnGuard = guard.turn();
        // Telegram: lượt chỉ gồm một lần bấm nút thì câu trả lời thay nội dung tin chứa nút đó; các trường hợp khác chỉ gỡ nút,
        // để khách không bấm lại nút đã dùng. "Đặt đơn" giữ bản xem lại làm biên nhận; "Đặt lại đơn này" giữ tin báo hoàn tất.
        const tapped = [...messages].reverse().find((message) => message.kind === "button_reply" && message.sourceMessageId);
        const tappedAction = parseButton(tapped?.replyId);
        // "Đặt đơn" có chống trùng riêng theo mã của bản xem lại, nên không qua bộ lọc bấm đúp này.
        const singleTap = tapped !== undefined && messages.length === 1 && tappedAction !== null && tappedAction.kind !== "order";
        const tapInPlace = singleTap && !(tappedAction.kind === "reorder" && tappedAction.fromNotice);
        if (singleTap && state.lastTap?.messageId === tapped.sourceMessageId && state.lastTap?.replyId === tapped.replyId
          && now().getTime() - Date.parse(state.lastTap!.at) < DOUBLE_TAP_MS) return "ignored";
        let tapAnswered = false;
        const answerTap = async (list: OutboundMessage[]): Promise<OutboundMessage[]> => {
          if (!tapped?.sourceMessageId || tapAnswered || !list.length) return list;
          tapAnswered = true;
          const [first, ...rest] = list;
          const newMessageOnly = first.kind === "template" || (first.kind === "text" && first.removeKeyboard) || (first.kind === "buttons" && (first.requestContact || first.requestLocation));
          if (tapInPlace && !notices.length && !newMessageOnly) return [{ ...first, edit: tapped.sourceMessageId } as OutboundMessage, ...rest];
          await deps.sender.clearButtons?.(state.externalUserId, tapped.sourceMessageId).catch(() => undefined);
          return list;
        };
        const deliver = async (messagesOut: OutboundMessage[], options?: SendOptions): Promise<boolean> => {
          const delivered = await deliverAll(await answerTap(messagesOut), options);
          if (delivered && singleTap && messagesOut.length)
            await change(() => ({ lastTap: { messageId: tapped.sourceMessageId!, replyId: tapped.replyId!, at: now().toISOString() } }));
          return delivered;
        };
        const deliverAll = async (list: OutboundMessage[], options?: SendOptions): Promise<boolean> => {
          for (const message of list) {
            let reply = message;
            let result: Awaited<ReturnType<OutboundGuard["send"]>> = { ok: false };
            for (;;) {
              try {
                result = await turnGuard.send(state, reply, options);
              } catch (error) {
                console.error("channel_send_failed", error instanceof Error ? error.name : "unknown");
              }
              // C-DP-4a: a reply that reads like a request for card/OTP data is never sent, but the customer is not left
              // without an answer either (held-out v3, HO-112): the fixed apology goes out instead, once.
              if (result.blocked !== "C-DP-4" || reply === AGENT_ERROR_REPLY) break;
              reply = AGENT_ERROR_REPLY;
            }
            // Quá 5 tin trong một lượt: cắt phần còn lại, các tin trước đã tới khách.
            if (result.blocked === "C-WA-9") return true;
            if (!result.ok) {
              console.error("channel_reply_not_delivered", JSON.stringify({
                blocked: result.blocked ?? null, channel,
                to: maskChannelExternalId(channel, first.externalUserId),
              }));
              return false;
            }
          }
          return true;
        };
        const transcribe = async (text: string) => {
          const pressed = turnMessages.filter((message) => message.kind !== "text").map((message) =>
            message.kind === "unsupported" ? "[Khách gửi nội dung chưa hỗ trợ: ảnh, sticker…]"
              : message.kind === "contact" ? "[Khách bấm nút chia sẻ số điện thoại]"
              : message.kind === "location" ? `[Khách gửi vị trí${state.checkout?.step === "store" ? " để chọn quán" : ""}]`
              : message.replyId?.startsWith(BUTTON.cancelCheckout) ? `[Khách bấm nút: ${CANCEL_CHECKOUT_BUTTON.title}]`
              : message.replyId?.startsWith("fulfillment:") ? "[Khách chọn cách nhận món]"
              : message.replyId?.startsWith("name:") ? "[Khách bấm nút tên người nhận]"
              : message.replyId?.startsWith("contact:") ? "[Khách bấm nút thông tin nhận hàng]"
              : `[Khách bấm nút: ${message.text ?? message.replyId}]`);
          const content = [text, ...pressed].filter(Boolean).join("\n");
          if (content) await deps.transcript?.append(userId, { role: "user", content });
        };

        // Compliance Gate (docs/compliance.md mục 6.7). Bước 1–2 (chữ ký, tin trùng) đã làm ở webhook và hàng đợi.
        // 3. Che dữ liệu nhạy cảm trước khi lưu, ghi lịch sử hay gửi cho LLM (C-DP-4).
        const redaction = redactTurn(messages);
        const turnMessages = redaction.messages;
        const notices: OutboundMessage[] = [];
        if (redaction.kinds.length) {
          await event("SENSITIVE_DATA_REDACTED", redaction.kinds.join(","));
          notices.push({ kind: "text", text: SENSITIVE_DATA_WARNING });
        }
        const turnText = mergeTurnText(turnMessages);
        // Lệnh /start (không phải nút trên tin cũ) có hiệu lực như "bắt đầu" khi khách đang ngừng nhận tin.
        const startCommand = turnMessages.some((message) => message.kind === "button_reply" && message.replyId === BUTTON.nav("home") && !message.sourceMessageId);
        const texts = turnMessages.flatMap((message) => message.kind === "text" && message.text?.trim() ? [message.text.trim()] : []);
        const typed = turnKeyword(texts);
        // Nút bấm ngay sau tin chữ là ý rõ hơn "dung" không dấu, nhưng không thay được "dừng" nói rõ (C-WA-3). Ảnh, nhãn dán không phải là nút.
        const pressedToo = turnMessages.some((message) => message.kind !== "text" && message.kind !== "unsupported");
        const keyword = typed === "stop" || (typed === "maybe_stop" && !pressedToo) || turnMessages.every((message) => message.kind === "text") ? typed : null;
        // Nút chọn sau khi agent hiểu khách muốn ngừng nhận tin/gặp nhân viên: bấm nút có hiệu lực như gõ từ khoá.
        const pressedChoice = [...turnMessages].reverse().map((message) => message.kind === "button_reply" ? parseButton(message.replyId) : null)
          .find((action) => action?.kind === "channel");
        const choice = pressedChoice?.kind === "channel" ? pressedChoice.choice : null;
        // Các việc của Compliance Gate, dùng chung cho từ khoá và cho yêu cầu bằng lời mà agent nhận ra (channelRequest).
        const optOut = async (): Promise<TurnOutcome> => {
          await change(() => ({ optedOutAt: now().toISOString(), checkout: null }));
          await event("OPT_OUT");
          return (await deliver([{ kind: "text", text: OPT_OUT_CONFIRM }], { purpose: "opt_out_confirm" })) ? "opted_out" : "send_failed";
        };
        const askErasure = async (): Promise<TurnOutcome> => {
          const token = randomUUID();
          await change(() => ({ erasure: { token, requestedAt: now().toISOString() } }));
          await event("ERASURE_REQUESTED");
          const ask: OutboundMessage = { kind: "buttons", text: ERASURE_CONFIRM, buttons: [{ id: BUTTON.erase(token), title: "Xóa dữ liệu" }, { id: BUTTON.keepData, title: "Giữ lại" }] };
          return (await deliver([ask], { purpose: "data_rights" })) ? "erasure" : "send_failed";
        };
        const requestHuman = async (): Promise<TurnOutcome> => {
          if (!state.humanRequestedAt) {
            await change(() => ({ humanRequestedAt: now().toISOString(), checkout: null }));
            await event("HUMAN_REQUESTED");
          }
          await transcribe(turnText);
          return (await deliver([...notices, { kind: "text", text: HUMAN_HANDOFF }])) ? "human_requested" : "send_failed";
        };
        // Yêu cầu bằng câu thường mà agent nhận ra: không làm ngay, hỏi lại bằng nút (agent có thể nhầm ngừng nhận tin
        // với gặp nhân viên, held-out HO-37). Chỉ từ khoá đúng hoặc nút bấm mới ngừng nhận tin hay gọi nhân viên.
        // Cũng dùng cho tin chỉ có "dung" không dấu (C-WA-3c).
        const askChannelChoice = async (understood: "stop" | "human"): Promise<TurnOutcome> => {
          await event("CHANNEL_CHOICE_ASKED", understood);
          const [stop, human, goOn] = (["stop", "human", "continue"] as const).map((value) => ({ id: BUTTON.channel(value), title: CHANNEL_CHOICE_BUTTONS[value] }));
          // Đang chốt đơn thì nút cuối đưa khách về đúng bước đang dở.
          const draft = activeCheckout(state, now());
          const resume = draft ? { id: BUTTON.checkout, title: "Tiếp tục chốt đơn" } : goOn;
          // Đang hỏi tên người nhận thì "Dung" cũng là tên người.
          const ask: OutboundMessage = draft?.step === "name" && draft.profileOffer && isPlainDung(texts)
            ? { kind: "buttons", text: NAME_OR_STOP, buttons: [{ id: `${BUTTON.nameDung}:${draft.profileOffer.token}`, title: NAME_IS_DUNG }, stop, resume] }
            : { kind: "buttons", text: CHANNEL_CHOICE, buttons: [stop, human, resume] };
          return (await deliver([...notices, ask])) ? "replied" : "send_failed";
        };
        // 4. "dừng": ghi opt-out, gửi đúng một tin xác nhận cuối (C-WA-3).
        if (keyword === "stop" || choice === "stop") return optOut();
        // 6. Quyền xoá dữ liệu (C-DP-3). Xử lý trước bước opt-out: khách rút lại đồng ý bằng "dừng" rồi "xóa dữ liệu" (C-DP-7)
        // vẫn phải xoá được. Hỏi lại bằng nút; còn đơn đang xử lý thì không xoá (bếp cần thông tin giao/nhận món).
        const pressedErase = [...turnMessages].reverse().map((message) => message.kind === "button_reply" ? parseButton(message.replyId) : null)
          .find((action) => action?.kind === "erase" || action?.kind === "keepData");
        if (deps.erasure && (keyword === "erase" || pressedErase)) {
          const rights: SendOptions = { purpose: "data_rights" };
          const text = (value: string): OutboundMessage => ({ kind: "text", text: value });
          if (keyword === "erase") return askErasure();
          if (pressedErase?.kind === "keepData") {
            if (state.erasure) await change(() => ({ erasure: undefined }));
            return (await deliver([text(ERASURE_KEPT)], rights)) ? "erasure" : "send_failed";
          }
          const pending = state.erasure;
          const valid = pending && pressedErase?.kind === "erase" && pending.token === pressedErase.token
            && now().getTime() - Date.parse(pending.requestedAt) <= ERASURE_CONFIRM_TTL_MS;
          if (!valid) return (await deliver([text(ERASURE_EXPIRED)], rights)) ? "erasure" : "send_failed";
          if (await deps.erasure.activeOrders(userId)) {
            await change(() => ({ erasure: undefined }));
            await event("ERASURE_REQUESTED", "blocked_active_order");
            return (await deliver([text(ERASURE_BLOCKED_ACTIVE)], rights)) ? "erasure" : "send_failed";
          }
          // The confirmation goes out first: after erasure there is no state (and no number) left to send to.
          const delivered = await deliver([text(ERASURE_DONE)], rights);
          await deps.erasure.erase(channel, userId);
          return delivered ? "erased" : "send_failed";
        }
        // 5. Đang opt-out: chỉ nhận "bắt đầu", còn lại im lặng, không xử lý, không lưu.
        const startAgain = !!state.optedOutAt && keyword === "start";
        if (state.optedOutAt) {
          if (keyword !== "start" && !startCommand) return "opted_out";
          await change(() => ({ optedOutAt: undefined }));
          await event("OPT_IN_AGAIN");
        }
        // 7. "gặp nhân viên": báo dashboard, bot ngừng tự đặt món (C-WA-6).
        if ((keyword === "human" || choice === "human") && state.mode === "AI") return requestHuman();
        // 8. Nhân viên đang tiếp quản: AI không trả lời, không chạy nút bấm; tin của khách được lưu để nhân viên đọc.
        // Nhân viên im lặng quá 10 phút thì báo khách một lần, và chỉ lúc đó khách mới tự quay lại với bot được (C-WA-6c).
        if (state.mode === "HUMAN") {
          const lastStaffMessage = (await deps.transcript?.recent?.(userId, 50))?.filter((entry) => entry.sender === "staff").at(-1);
          const staffActiveAt = [state.takenOverAt ?? "", lastStaffMessage?.createdAt ?? ""].sort().at(-1)!;
          const silent = !!staffActiveAt && now().getTime() - Date.parse(staffActiveAt) >= STAFF_SILENT_MS;
          if (!silent || (keyword !== "resume_bot" && choice !== "continue")) {
            await transcribe(turnText);
            if (!silent || (state.staffSilentNoticeAt ?? "") > staffActiveAt) return "human";
            const told: OutboundMessage = { kind: "buttons", text: STAFF_SILENT, buttons: [{ id: BUTTON.channel("continue"), title: STAFF_SILENT_BUTTON }] };
            if (!(await deliver([...notices, told]))) return "send_failed";
            await change(() => ({ staffSilentNoticeAt: now().toISOString() }));
            await deps.transcript?.append(userId, { role: "assistant", content: STAFF_SILENT });
            return "human";
          }
          state = await deps.states.releaseToBot(channel, userId, state.takenOverAt);
          // Nhân viên vừa tiếp quản lại đúng lúc này: AI vẫn đứng ngoài.
          if (state.mode === "HUMAN") {
            await transcribe(turnText);
            return "human";
          }
          await event("RELEASE", "customer");
        }
        // Khách đã gọi nhân viên nhưng chưa ai tiếp quản: chờ, trừ khi khách quay lại với bot.
        if (state.humanRequestedAt) {
          if (keyword !== "resume_bot" && choice !== "continue") {
            await transcribe(turnText);
            if (keyword === "maybe_stop") return askChannelChoice("stop");
            return (await deliver([...notices, { kind: "text", text: HUMAN_WAITING }])) ? "human_requested" : "send_failed";
          }
          await change(() => ({ humanRequestedAt: undefined }));
        }
        // 9. Thông báo dữ liệu và danh tính demo ở lần tương tác đầu, trước phản hồi đầu tiên (C-DP-1, C-BR-3, C-WA-7).
        if (!state.noticeShownAt) {
          await change(() => ({ noticeShownAt: now().toISOString() }));
          await event("NOTICE_SHOWN");
          notices.unshift({ kind: "text", text: greetingNotice(first.channel) });
        }
        // "dung" gõ không dấu chưa chắc là "dừng": hỏi lại bằng nút, không ngừng ngay và không gọi agent (C-WA-3c).
        if (keyword === "maybe_stop") return askChannelChoice("stop");

        // 10. Agent → policy → xác nhận → Outbound Guard.
        const replies: OutboundMessage[] = [...notices];
        let outcome: TurnOutcome = "ignored";
        const context = (): FlowContext => ({ userId, state, commerce: deps.commerce, ...(deps.now ? { now: deps.now } : {}) });
        const apply = async (flow: FlowResult | ((current: ConversationState) => FlowResult)) => {
          const resolve = (current: ConversationState) => bindCheckoutCancel(current, typeof flow === "function" ? flow(current) : flow);
          let result = resolve(state);
          if (result.patch) await change((current) => {
            // Khi CAS thử lại, kiểm nút trên trạng thái mới nhất trước khi ghi.
            if (typeof flow === "function") result = resolve(current);
            return result.patch ?? {};
          });
          if (result.event) await event(result.event.type, result.event.detail);
          replies.push(...result.replies);
          outcome = outcome === "agent_error" ? outcome : "checkout";
        };
        // Kết quả tính trên nháp trước không được ghi đè nháp mới khi CAS thử lại.
        const applyPrompt = (result: FlowResult) => {
          const revision = state.revision;
          return apply((current) => {
            const at = now();
            if (current.revision === revision && activeCheckout(current, at)) return result;
            // Nếu đã dùng vị trí để tính khoảng cách, vẫn ghi nhận đồng ý dù bỏ kết quả.
            return { ...staleCheckoutChoice(current, at), event: result.event };
          });
        };
        // Đếm lượt gọi agent ngay trên bản ghi mới nhất (compare-and-set), nên đúng cả khi nhiều Lambda cùng chạy.
        const rateCheck = async (): Promise<RateDecision> => {
          let decision: RateDecision | undefined;
          await change((current) => {
            decision = checkAgentRate(current.agentUsage, now(), deps.agentRate ?? AGENT_RATE_LIMIT);
            return { agentUsage: decision.usage };
          });
          return decision!;
        };

        const continueOrdering = async (): Promise<OutboundMessage> =>
          (await deps.commerce.cart(userId)) ? withCheckoutButton(CHANNEL_CONTINUE, channel) : { kind: "text", text: CHANNEL_CONTINUE };

        try {
          if (startAgain) {
            // "bắt đầu" chỉ để nhận tin lại: trả lời cố định, không gọi agent. Telegram trả lời như lệnh /start.
            const port = channel === "telegram" ? deps.commerce.browse : undefined;
            replies.push(...(port ? await browse({ userId, channel, commerce: { ...deps.commerce, browse: port } }, { kind: "nav", to: "home" }) : [await continueOrdering()]));
            outcome = "replied";
          }
          // "maybe_stop" tới đây nghĩa là có nút đi kèm: làm theo nút.
          const text = startAgain || typed === "maybe_stop" ? "" : turnText;
          if (text) {
            const draft = activeCheckout(state, now());
            const consumed = await checkoutText(context(), text);
            // Đổi mã trước khi gọi agent, nên nút cũ hết hiệu lực cả khi agent lỗi hay khách hết lượt.
            const addressGuard = consumed ? null : await guardReviewAddress(context(), text);
            if (addressGuard?.patch) await change(() => addressGuard.patch!);
            const decision = consumed ? null : await rateCheck();
            if (consumed && draft) await applyPrompt(consumed);
            else if (consumed) await apply(consumed);
            else if (decision && !decision.allowed) {
              // C-SEC-8: quá số lượt cho phép. Báo một lần, các tin sau im lặng tới khi hết hạn chặn.
              if (decision.notify) {
                await event("RATE_LIMITED", decision.reason);
                replies.push({ kind: "text", text: decision.reason === "day" ? RATE_LIMITED_DAY_NOTICE : RATE_LIMITED_NOTICE });
              }
              await transcribe(text);
              outcome = "rate_limited";
            } else {
              const turn = await agentTurn(state, { message: text });
              // Yêu cầu bằng lời mà từ khoá không khớp ("đừng nhắn cho mình nữa"): hỏi lại bằng nút (C-WA-3, C-WA-6);
              // xoá dữ liệu hỏi xác nhận như từ khoá, dữ liệu chỉ bị xoá khi khách bấm "Xóa dữ liệu" (C-DP-3).
              const request = "channelRequest" in turn ? turn.channelRequest : undefined;
              if (request === "stop" || request === "human") return await askChannelChoice(request);
              if (request === "erase" && deps.erasure) return await askErasure();
              replies.push(turn.reply);
              // Đề xuất đổi giỏ có nút riêng; xác nhận xong thì bản xem lại đằng nào cũng phải báo giá lại.
              const proposal = turn.reply.kind === "buttons" && turn.reply.buttons.some((button) => parseButton(button.id)?.kind === "confirm");
              if (addressGuard && !proposal) replies.push(...addressGuard.replies);
              outcome = turn.outcome;
              if ("declined" in turn && turn.declined) await event("OFF_TOPIC_DECLINED");
              // C-WA-6b: after two turns in a row without a usable answer, offer a person.
              const failed = turn.outcome === "agent_error" || ("unresolved" in turn && turn.unresolved);
              const streak = failed ? (state.failedTurns ?? 0) + 1 : 0;
              if (streak >= 2) replies.push({ kind: "text", text: HUMAN_OFFER });
              if (streak !== (state.failedTurns ?? 0)) await change(() => ({ failedTurns: streak >= 2 || streak === 0 ? undefined : streak }));
            }
          }
          // Nút bấm sau cùng của lượt (debounce gửi nút ngay, nên thường chỉ có một).
          const pressed = [...turnMessages].reverse().find((message) => message.kind === "button_reply" || message.kind === "list_reply");
          if (pressed) {
            const action = parseButton(pressed.replyId);
            if (!action) {
              replies.push(STALE_BUTTON_REPLY);
              outcome = outcome === "ignored" ? "unsupported" : outcome;
            } else if (action.kind === "channel") {
              // "Ngừng nhận tin" và "Gặp nhân viên" đã xử lý ở Compliance Gate phía trên; tới đây là "Tiếp tục đặt món".
              replies.push(await continueOrdering());
              outcome = "replied";
            } else if (action.kind === "confirm") {
              // Đúng luồng xác nhận của web: kiểm id, hạn, chữ ký giỏ và giá trước khi thực thi.
              const turn = await agentTurn(state, { message: "Xác nhận", confirm: true, confirmationId: action.id });
              replies.push(turn.reply);
              outcome = turn.outcome;
            } else if (action.kind === "skip") {
              const result = await deps.commerce.skipProposal(userId, action.id);
              const pending = result === "changed" ? await deps.commerce.pendingConfirmation(userId) : null;
              if (pending) replies.push(proposalMessage("Đề xuất đã thay đổi, đây là đề xuất mới nhất:", pending));
              else {
                const message = result === "skipped" ? "Đã bỏ qua đề xuất, giỏ hàng giữ nguyên." : "Không có đề xuất nào đang chờ.";
                replies.push((await deps.commerce.cart(userId)) ? withCheckoutButton(message, channel) : { kind: "text", text: message });
              }
              outcome = "replied";
            } else if (isBrowseAction(action)) {
              // Xem thực đơn, giỏ, đơn và chọn món bằng nút: không gọi AI, chọn món chỉ tạo đề xuất chờ xác nhận.
              const port = deps.commerce.browse;
              replies.push(...(port ? await browse({ userId, channel, commerce: { ...deps.commerce, browse: port } }, action) : [STALE_BUTTON_REPLY]));
              outcome = "replied";
            } else if (action.kind === "checkout") await apply(await startCheckout(context()));
            else if (action.kind === "cancelCheckout") await apply((current) => cancelCheckoutFromButton(current, action.token, now()));
            else if (action.kind === "savedContact") await applyPrompt(await chooseSavedContact(context(), action.choice, action.token));
            else if (action.kind === "fulfillment" || action.kind === "profileName" || action.kind === "nameDung") await applyPrompt(await chooseCheckoutPrompt(context(), action));
            else if (action.kind === "saveContact") await apply(await saveContact(context(), action.orderId));
            else if (action.kind === "store" || action.kind === "storeAreas" || action.kind === "storeArea")
              await applyPrompt(await chooseStorePrompt(context(), action));
            else if (action.kind === "reviewEdit" || action.kind === "order") {
              const before = state;
              const result = action.kind === "reviewEdit"
                ? await editCheckoutReview(context(), action.token, action.choice)
                : await placeOrder(context(), action.token);
              await apply((current) => reconcileReview(before, current, result, now()));
            }
          }
          const contact = [...turnMessages].reverse().find((message) => message.kind === "contact");
          if (contact) {
            const askingPhone = activeCheckout(state, now())?.step === "phone";
            const result = await shareContact(context(), contact.phone);
            if (askingPhone) await applyPrompt(result);
            else await apply(result);
          }
          const point = [...turnMessages].reverse().find((message) => message.kind === "location")?.location;
          if (point) {
            const choosingStore = activeCheckout(state, now())?.step === "store";
            const result = await shareLocation(context(), point);
            if (choosingStore) await applyPrompt(result);
            else await apply(result);
          }
          if (replies.length === notices.length && turnMessages.some((message) => message.kind === "unsupported")) {
            replies.push(UNSUPPORTED_REPLY);
            outcome = "unsupported";
          }
        } catch (error) {
          // Lỗi ngoài dự kiến của bước chốt đơn/giỏ: báo khách thay vì im lặng.
          console.error("channel_turn_step_failed", error instanceof Error ? error.name : "unknown");
          replies.push(AGENT_ERROR_REPLY);
          outcome = "agent_error";
        }
        if (!replies.length) return "ignored";
        return (await deliver(replies)) ? outcome : "send_failed";
      });
    },
  };
}

export type ChannelWorker = ReturnType<typeof createChannelWorker>;
