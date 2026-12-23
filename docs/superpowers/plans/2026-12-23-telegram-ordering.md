# Telegram Ordering Experience Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer orders from start to finish inside the Telegram chat, with or without typing, through the existing proposal → confirm → checkout path.

**Architecture:** Telegram-only additions around the shared channel worker. A new `browse-flow.ts` answers menu, cart and order buttons without the model; picking an item stores the same pending proposal the agent stores. Optional fields on `OutboundMessage` (`edit`, `rows`, `requestContact`, `removeKeyboard`) are ignored by the WhatsApp sender.

**Tech Stack:** TypeScript strict, `node:test` offline scripts, Telegram Bot API over `fetch`. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-23-telegram-ordering-design.md`

## Global Constraints

- Branch `feat/telegram-ordering`; commits `feat|fix|docs|chore|test:`, ≤ 50 characters, no co-author line.
- No new path that writes a cart or creates an order. Confirm and checkout code paths stay as they are.
- WhatsApp and web behaviour unchanged: their tests are not edited.
- `callback_data` ≤ 64 bytes; a longer id is never cut (the button is left out).
- Never log chat id, phone, token, message text or Bot API URL.
- Prompt, tools and reply guard are not touched.

## Review Focus

1. A tap on another item or quantity after a proposal: only the newest confirm button works.
2. A shared contact that belongs to someone else, or a foreign number: not accepted, not stored, the customer is told to type.
3. An item sold out between showing the card and the tap: named, nothing proposed.
4. `editMessageText` refused by Telegram (old or deleted message): the reply is sent as a new message.
5. `/start` after "dừng": the customer is opted in again, as with "bắt đầu".

---

### Task 1: Inbound: commands, contact, pressed message

**Files:** Modify `src/lib/channels/types.ts`, `src/lib/channels/telegram/normalize.ts`; Test `scripts/test-telegram-channel.cjs`

**Interfaces — Produces:** `InboundMessage.kind` adds `"contact"`; `phone?: string` (only for the sender's own contact), `sourceMessageId?: string`; commands become `button_reply` with `replyId` `nav:home|nav:menu|nav:cart|nav:orders|nav:help`.

- [ ] Tests: `/start`, `/start abc`, `/menu@SomeBot`, `/giohang`, `/donhang`, `/trogiup`, unknown `/abc` → help; `/start` carries `text: "/start"`; own contact → `phone`, other person's contact → `kind: "contact"` without `phone`; callback carries `sourceMessageId`.
- [ ] Run, watch fail; implement; run, pass; commit `feat: Nhận lệnh và số chia sẻ trên Telegram`.

### Task 2: Outbound: edit, rows, contact keyboard, typing

**Files:** Modify `src/lib/channels/types.ts`, `telegram/sender.ts`, `outbound-guard.ts`, `telegram/poller.ts`, `scripts/telegram-poll.cjs`; Test `scripts/test-telegram-channel.cjs`

**Interfaces — Produces:** `OutboundMessage` text/buttons/list `edit?: string`; buttons `rows?: number[]` (buttons per row, sum = count), `requestContact?: string`; text `removeKeyboard?: true`. `ChannelTransport.typing?(to): Promise<void>`, `ChannelTransport.clearButtons?(to, messageId): Promise<void>`. `BOT_COMMANDS`, `registerCommands({ botToken, apiBase, fetch? })` in `poller.ts`.

- [ ] Tests: `editMessageText` payload; 400 "message is not modified" is success; any other 4xx on an edit falls back to `sendMessage`; row layout; contact keyboard has no inline keyboard; `remove_keyboard`; typing and clearButtons swallow errors and log no id; up to 40 buttons on Telegram.
- [ ] Implement; commit `feat: Sửa tin và bàn phím trên Telegram`.

### Task 3: Proposals from a button

**Files:** Modify `src/lib/agent/agent-core.ts` (new exported `proposeMenuItems`), `src/lib/channels/commerce.ts`; Test `scripts/test-telegram-ordering.cjs` (new), `package.json` (`test:telegram-ordering`, added to `check`)

**Interfaces — Produces:** `proposeMenuItems(userId, items: { itemId: string; quantity: number }[]): Promise<{ pending: PendingConfirmation } | { refused: string }>`; `ChannelCommercePort` optional members `menu()`, `propose()`, `orders()`, `reorder()`, `orderContact()`.

- [ ] Tests: proposal stored, cart unchanged, confirm adds once; quantity change invalidates the old button; sold out, over 100 and over budget are refused with the shared sentences; reorder of someone else's order is refused.
- [ ] Implement under `SHOP_ORDER_GATE`; commit `feat: Đề xuất món từ nút bấm`.

### Task 4: Browse flow and worker wiring

**Files:** Create `src/lib/channels/browse-flow.ts`; Modify `messages.ts` (button ids), `worker.ts`, `telegram/local-runtime.ts`; Test `scripts/test-telegram-ordering.cjs`

**Interfaces — Produces:** `browse(ctx, action): Promise<OutboundMessage[]>`; button ids `nav:*`, `cat:<id>:<page>`, `item:<id>:<qty>`, `reorder:<orderId>`.

- [ ] Tests: home, categories, paging, item card, cart, orders, help; no model call; the pressed message is edited; *Đặt đơn* only clears buttons; typing sent only while the agent runs; `/start` after "dừng" opts in again.
- [ ] Implement; commit `feat: Xem thực đơn, giỏ, đơn bằng nút`.

### Task 5: Checkout: shared phone, saved details

**Files:** Modify `checkout-flow.ts`, `types.ts` (`savedContact`, draft step `contact`), `state-service.ts`, `messages.ts`, `worker.ts`; Test `scripts/test-telegram-ordering.cjs`

- [ ] Tests: shared own number fills the phone step; foreign and other people's numbers refused; contact outside the phone step not stored; "huỷ chốt đơn" typed at the name step cancels; save only on the button; reuse for pickup and delivery; delete saved details; "xóa dữ liệu" removes them; WhatsApp never offers saving.
- [ ] Implement; commit `feat: Chia sẻ số và lưu thông tin nhận hàng`.

### Task 6: Documents and full check

- [ ] Update `/privacy`, `docs/compliance.md`, `participant-consent.md`, `docs/telegram-channel.md`; run `npm run check`; commit `docs: Mô tả đặt món trong Telegram`; push; open PR.
