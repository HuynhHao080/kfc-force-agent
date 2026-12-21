# Telegram Channel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Customers chat with Force Agent through a Telegram bot, with the same agent, cart confirmation buttons, in-chat checkout, staff takeover and compliance rules the WhatsApp channel already has.

**Architecture:** Add a `telegram` channel adapter beside `src/lib/channels/whatsapp/` (config, identity, normalize, sender, webhook, local runtime). It reuses the channel-agnostic queue → debouncer → worker → Outbound Guard pipeline unchanged. A small long-polling script forwards Bot API updates to the local webhook route, so the local demo needs no public tunnel. WhatsApp-only rules (24-hour window, templates, phone number from id) are gated on `channel === "whatsapp"`.

**Tech Stack:** Next.js 16 route handlers, TypeScript strict, zod, Node `node:test` offline tests (`scripts/*.cjs` + `register-typescript.cjs` + `offline-network-guard.cjs`), Telegram Bot API over `fetch` (no new npm dependency).

**Spec:** No separate spec file. Requirements come from the project chat of 21/12/2026 (WhatsApp blocked by Meta error 131031 → add Telegram as a second chat-app channel, WhatsApp code stays) and from the existing contract in `docs/whatsapp-channel.md` and `docs/compliance.md`, which Telegram must match.

> 🇻🇳 *Cách chạy trong VS Code:* copy file này vào repo tại `docs/superpowers/plans/2026-12-21-telegram-channel.md`, mở Claude Code trong VS Code ở thư mục repo, gõ: `Thực hiện plan docs/superpowers/plans/2026-12-21-telegram-channel.md bằng superpowers:executing-plans`. Agent sẽ tự làm từng task, chạy test và commit. Bạn chỉ cần tự tạo bot ở Task 10.

## Global Constraints

- Work on branch `feat/telegram-channel` from `main`. Commits: prefix `feat|fix|docs|chore|test:`, imperative, ≤ 50 characters (CLAUDE.md).
- Code and identifiers in English; comments, docs and customer-facing text in Vietnamese (CLAUDE.md).
- Defaults stay `AI_PROVIDER=mock`, `PERSISTENCE_DRIVER=local`; no AWS writes, no paid inference, no Lambda/SQS work for Telegram (local runtime only).
- No new npm dependency. Telegram is called with global `fetch`.
- Every outbound message goes through Outbound Guard (`src/lib/channels/outbound-guard.ts`). Only that file may import a channel sender (ESLint `no-restricted-imports`, C-WA-9).
- Logs never contain the bot token, the webhook secret, message text or a full chat id. Bot API URLs contain the token, so never log a URL.
- Customer id: `tg_` + first 32 hex chars of HMAC-SHA256(`CHANNEL_ID_SECRET`, `"telegram:" + chatId`). Same secret as WhatsApp, 32+ chars required.
- Fail closed: missing `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` or `CHANNEL_ID_SECRET` → webhook returns 503. Empty `TELEGRAM_ALLOWLIST` with `TELEGRAM_INBOUND_OPEN` not `1` → nobody is processed.
- Telegram limits: text ≤ 4096 chars per message; `callback_data` 1–64 bytes; `secret_token` 1–256 chars of `A-Za-z0-9_-`, sent back in header `X-Telegram-Bot-Api-Secret-Token`.
- Only private chats (`chat.type === "private"`) are handled. Groups, channels, edited messages are ignored.
- WhatsApp behaviour must not change: `npm run test:whatsapp-channel`, `test:whatsapp-checkout`, `test:channel-queue`, `test:compliance`, `test:staff-takeover`, `test:tool-agent` stay green after every task that touches shared files.
- Shared files touched (`package.json`, `src/lib/channels/types.ts`, `src/lib/types/session.ts`, `eslint.config.mjs`, `.env.example`, notices): CLAUDE.md requires the integrator's agreement. Open the PR as draft and list these files in its description.
- Final gate: `npm run check` passes.

## Review Focus

1. A Telegram chat id that looks like a Vietnamese phone (`84` + 9 digits, e.g. `84912345678`) must **not** be used as the order phone; checkout must ask for the phone. (Task 5)
2. Double tap on an inline button (two `callback_query` updates for the same order button) must create exactly one order, and the same update delivered twice (poller retry) must be processed once. (Tasks 3, 10)
3. Updates from groups, channels, `edited_message`, or with no `message`/`callback_query` are ignored: no state, no agent call, no reply. (Task 3)
4. A POST to the webhook with a missing or wrong `X-Telegram-Bot-Api-Secret-Token` returns 401 and enqueues nothing. (Task 7)
5. A button id over 64 bytes throws `RangeError` instead of being truncated (a cut id could point a confirm button at the wrong proposal), and a failed send never logs the token. (Task 4)

---

### Task 1: Channel id and customer-id helpers

> 🇻🇳 *Thêm "telegram" vào danh sách kênh và các hàm dùng chung để nhận biết kênh từ mã khách.*

**Files:**
- Modify: `src/lib/channels/types.ts`
- Create: `src/lib/channels/channel-ids.ts`
- Modify: `src/lib/channels/worker.ts`, `src/lib/channels/staff-service.ts`, `src/lib/channels/order-notifications.ts` (replace `maskWaId` with `maskExternalId` from `@/lib/privacy`)
- Modify: `src/lib/channels/sqs-queue.ts` (zod enum gets `"telegram"`)
- Test: `scripts/test-telegram-channel.cjs` (new)

**Interfaces:**
- Produces:
  - `type ChannelId = "whatsapp" | "web" | "telegram"`
  - `type ChatAppChannel = "whatsapp" | "telegram"`
  - `isChatAppChannel(value: string | undefined): value is ChatAppChannel`
  - `CHANNEL_CUSTOMER_ID: RegExp` = `/^(?:wa|tg)_[0-9a-f]{32}$/`
  - `channelOfCustomerId(customerId: string): ChatAppChannel | null` (`wa_` → whatsapp, `tg_` → telegram, else null)

- [ ] **Step 1: Write the failing test** — create `scripts/test-telegram-channel.cjs` with the same header as `scripts/test-whatsapp-channel.cjs` (offline guard, register-typescript, `node:test`), then copy its helpers `bytes`, `recorder` and `captureLogs` (later tasks use them), then:

```js
test("01 channel ids: prefix decides the channel", () => {
  const { channelOfCustomerId, isChatAppChannel, CHANNEL_CUSTOMER_ID } = require("../src/lib/channels/channel-ids.ts");
  assert.equal(channelOfCustomerId("wa_" + "a".repeat(32)), "whatsapp");
  assert.equal(channelOfCustomerId("tg_" + "b".repeat(32)), "telegram");
  assert.equal(channelOfCustomerId("web-user"), null);
  assert.equal(CHANNEL_CUSTOMER_ID.test("tg_" + "0".repeat(32)), true);
  assert.equal(CHANNEL_CUSTOMER_ID.test("tg_" + "0".repeat(31)), false);
  assert.equal(isChatAppChannel("telegram"), true);
  assert.equal(isChatAppChannel("web"), false);
  assert.equal(isChatAppChannel(undefined), false);
});
```

- [ ] **Step 2: Run** `node scripts/test-telegram-channel.cjs` — Expected: FAIL, cannot find module `channel-ids.ts`.
- [ ] **Step 3: Implement** `channel-ids.ts`, extend `ChannelId`, add `"telegram"` to the zod enum in `sqs-queue.ts`, swap `maskWaId(x)` → `maskExternalId(x)` in the three files (same output for phone numbers, so WhatsApp logs do not change).
- [ ] **Step 4: Run** `node scripts/test-telegram-channel.cjs && npm run typecheck && npm run test:whatsapp-channel && npm run test:channel-queue` — Expected: all PASS.
- [ ] **Step 5: Commit**

```bash
git add src/lib/channels scripts/test-telegram-channel.cjs
git commit -m "feat: add telegram channel id helpers"
```

---

### Task 2: Telegram config and identity

> 🇻🇳 *Đọc biến môi trường của bot và tạo mã khách `tg_…` không chứa chat id thật.*

**Files:**
- Create: `src/lib/channels/telegram/config.ts`, `src/lib/channels/telegram/identity.ts`
- Modify: `.env.example` (new Telegram block after the WhatsApp block)
- Test: `scripts/test-telegram-channel.cjs`

**Interfaces:**
- Consumes: `OutboundPolicy` from `src/lib/channels/whatsapp/config.ts`.
- Produces:
  - `interface TelegramConfig { botToken?: string; webhookSecret?: string; apiBase: string; outbound: OutboundPolicy; inbound: ReadonlySet<string> | null }`
  - `readTelegramConfig(env?: Record<string, string | undefined>): TelegramConfig`
  - `isTelegramChatId(value: unknown): value is string` — `/^[1-9]\d{0,15}$/` (private chat ids are positive)
  - `telegramUserId(chatId: string, secret: string | undefined): string`

Env vars (exact names): `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_API_BASE` (default `https://api.telegram.org`), `TELEGRAM_ALLOWLIST` (comma-separated chat ids or `tg_…` ids), `TELEGRAM_INBOUND_OPEN` (`1` = no gate), `TELEGRAM_FORWARD_URL` (poller only, default `http://localhost:3000/api/channels/telegram/webhook`).

Policy rules: `inbound` = `null` when `TELEGRAM_INBOUND_OPEN=1`, else `Set(allowlist)` (empty set = nobody). `outbound` = `{ testRecipients: inbound, allowTemplates: false }`.

- [ ] **Step 1: Write the failing test**

```js
test("02 telegram config and identity", () => {
  const { readTelegramConfig } = require("../src/lib/channels/telegram/config.ts");
  const { telegramUserId, isTelegramChatId } = require("../src/lib/channels/telegram/identity.ts");
  const secret = "synthetic-channel-id-secret-32-chars-min";
  const empty = readTelegramConfig({});
  assert.equal(empty.apiBase, "https://api.telegram.org");
  assert.equal(empty.inbound.size, 0, "no allowlist: nobody (fail closed)");
  assert.equal(empty.outbound.allowTemplates, false);
  const cfg = readTelegramConfig({ TELEGRAM_ALLOWLIST: " 123456789 , tg_" + "a".repeat(32) });
  assert.deepEqual([...cfg.inbound], ["123456789", "tg_" + "a".repeat(32)]);
  assert.equal(readTelegramConfig({ TELEGRAM_INBOUND_OPEN: "1" }).inbound, null);
  const id = telegramUserId("123456789", secret);
  assert.match(id, /^tg_[0-9a-f]{32}$/);
  assert.equal(id, telegramUserId("123456789", secret), "stable");
  assert.notEqual(id.slice(3), require("../src/lib/channels/whatsapp/identity.ts").channelUserId("123456789", secret).slice(3), "telegram and whatsapp ids never collide");
  assert.throws(() => telegramUserId("123456789", "short"));
  assert.throws(() => telegramUserId("-100123", secret), "group chat ids are refused");
  assert.equal(isTelegramChatId("0"), false);
  assert.equal(isTelegramChatId("12345678901234567"), false);
});
```

- [ ] **Step 2: Run** `node scripts/test-telegram-channel.cjs` — Expected: FAIL on missing module.
- [ ] **Step 3: Implement** both files (mirror `whatsapp/config.ts` and `whatsapp/identity.ts`; same `idList` trimming) and add the `.env.example` block with a one-line comment per variable.
- [ ] **Step 4: Run** `node scripts/test-telegram-channel.cjs` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat: add telegram config and identity"`

---

### Task 3: Normalize Bot API updates

> 🇻🇳 *Chuyển `Update` của Telegram thành `InboundMessage` chuẩn mà worker đã hiểu.*

**Files:**
- Create: `src/lib/channels/telegram/normalize.ts`
- Create: `tests/data/telegram/updates.json` (fixtures: `text`, `callback`, `photo`, `group_text`, `edited`, `channel_post`, `no_from`)
- Test: `scripts/test-telegram-channel.cjs`

**Interfaces:**
- Consumes: `InboundMessage`, `isTelegramChatId`.
- Produces: `normalizeUpdate(update: unknown): { message: InboundMessage | null; callbackQueryId: string | null }`

Mapping:
- `externalMessageId` = `"tg:" + update_id` (dedupe key; a callback and a text can never share it).
- `message` in a private chat: `text` → `kind: "text"` (cut to 4096); anything else (photo, sticker, voice, location…) → `kind: "unsupported"`.
- `callback_query` whose `message.chat.type === "private"`: `kind: "button_reply"`, `replyId` = `data`, `text` = label of the inline button whose `callback_data === data` in `callback_query.message.reply_markup.inline_keyboard` (undefined if not found), `callbackQueryId` = `callback_query.id`.
- `externalUserId` = `String(chat.id)`; `receivedAt` from `date` (seconds) else now; `profileName` = `from.first_name` + optional `" " + last_name`, trimmed, ≤ 100 chars.
- Everything else (group, supergroup, channel, `edited_message`, `channel_post`, missing ids, `data` over 64 bytes) → `{ message: null, callbackQueryId }` (callback id still returned so the spinner can be stopped).

- [ ] **Step 1: Write the failing tests**

```js
test("03 normalize: private text, button with its label, unsupported", () => {
  const u = require("../tests/data/telegram/updates.json");
  const { normalizeUpdate } = require("../src/lib/channels/telegram/normalize.ts");
  const text = normalizeUpdate(u.text);
  assert.deepEqual(text.message, { channel: "telegram", externalUserId: "123456789", externalMessageId: "tg:1001",
    receivedAt: "2026-12-27T07:00:00.000Z", profileName: "Vy Tran", kind: "text", text: "cho 2 gà rán" });
  assert.equal(text.callbackQueryId, null);
  const button = normalizeUpdate(u.callback);
  assert.equal(button.message.kind, "button_reply");
  assert.equal(button.message.replyId, "checkout:start");
  assert.equal(button.message.text, "Chốt đơn");
  assert.equal(button.callbackQueryId, "cbq-1");
  assert.equal(normalizeUpdate(u.photo).message.kind, "unsupported");
});

test("04 normalize: groups, channels, edits and junk are ignored", () => {
  const u = require("../tests/data/telegram/updates.json");
  const { normalizeUpdate } = require("../src/lib/channels/telegram/normalize.ts");
  for (const key of ["group_text", "edited", "channel_post", "no_from"]) assert.equal(normalizeUpdate(u[key]).message, null, key);
  for (const junk of [null, 42, "x", [], {}, { update_id: "1" }]) assert.deepEqual(normalizeUpdate(junk), { message: null, callbackQueryId: null });
});
```

(Fixture `text`: `update_id 1001`, `date 1798354800`, `from.first_name "Vy"`, `last_name "Tran"`, `chat {id: 123456789, type: "private"}`.)

- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** `normalize.ts` with the same defensive helpers as `whatsapp/normalize.ts` (`isRecord`, never throw).
- [ ] **Step 4: Run** `node scripts/test-telegram-channel.cjs` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat: normalize telegram updates"`

---

### Task 4: Bot API sender and Outbound Guard transport

> 🇻🇳 *Gửi tin/nút qua Bot API. Chỉ Outbound Guard được gọi sender (giống WhatsApp).*

**Files:**
- Create: `src/lib/channels/telegram/sender.ts`
- Modify: `src/lib/channels/outbound-guard.ts` (add `createTelegramTransport`)
- Modify: `eslint.config.mjs` (add telegram sender to the restricted pattern)
- Test: `scripts/test-telegram-channel.cjs`

**Interfaces:**
- Consumes: `OutboundMessage`, `splitText` from `whatsapp/sender.ts`, `isTelegramChatId`, `maskExternalId`.
- Produces:
  - `TELEGRAM_LIMITS = { text: 4096, callbackData: 64, buttons: 10 } as const`
  - `toBotApiRequests(chatId: string, message: OutboundMessage): { method: "sendMessage"; body: Record<string, unknown> }[]`
  - `createTelegramSender(options: { botToken?: string; apiBase?: string; fetch?: typeof fetch; maxAttempts?: number; sleep?: (ms: number) => Promise<void>; timeoutMs?: number }): TelegramSender`
  - `interface TelegramSender { send(to: string, message: OutboundMessage): Promise<{ ok: boolean; status: number; attempts: number; errorCode?: number }>; answerCallback(callbackQueryId: string): Promise<void> }`
  - `createTelegramTransport(config: Pick<TelegramConfig, "botToken" | "apiBase">): ChannelTransport & { answerCallback(id: string): Promise<void> }` in `outbound-guard.ts`

Mapping (no `parse_mode`, so customer text is never parsed as HTML/Markdown):
- `text` → one `sendMessage` per `splitText(text, 4096)` part, `link_preview_options: { is_disabled: true }`.
- `buttons` → `sendMessage` with `reply_markup.inline_keyboard` = one button per row `[{ text: title, callback_data: id }]`. Text over 4096 → send the text first, then the keyboard with `"Bạn chọn một lựa chọn bên dưới nhé."` (same as WhatsApp `CHOICE_PROMPT`).
- `list` → same as buttons using `rows` (`title` as button text); row descriptions are appended to the message text as lines `"• title: description"`.
- `template` → throw `RangeError("Telegram không hỗ trợ template.")` (Outbound Guard already blocks it, Task 5).
- `Buffer.byteLength(id, "utf8")` must be 1–64, ids unique, 1–10 buttons, else `RangeError`.
- URL: `${apiBase}/bot${token}/${method}`. Retry like WhatsApp: 429 and 5xx and network errors, up to 3 attempts, backoff 500 ms × 2^n; on 429 wait `parameters.retry_after` seconds if ≤ 5, else give up. `errorCode` = Bot API `error_code`. Log line `telegram_send_failed` with `{ status, errorCode, attempts, to: maskExternalId(to) }` only.
- `answerCallback` POSTs `answerCallbackQuery` `{ callback_query_id }`, one attempt, swallows errors (logs `telegram_ack_failed` with status only).

- [ ] **Step 1: Write the failing tests**

```js
test("05 sender: payloads for text, buttons, list; limits throw", () => {
  const { toBotApiRequests } = require("../src/lib/channels/telegram/sender.ts");
  const [t] = toBotApiRequests("123456789", { kind: "text", text: "Xin chào" });
  assert.deepEqual(t, { method: "sendMessage", body: { chat_id: "123456789", text: "Xin chào", link_preview_options: { is_disabled: true } } });
  const [b] = toBotApiRequests("123456789", { kind: "buttons", text: "Chọn", buttons: [{ id: "checkout:start", title: "Chốt đơn" }] });
  assert.deepEqual(b.body.reply_markup, { inline_keyboard: [[{ text: "Chốt đơn", callback_data: "checkout:start" }]] });
  assert.equal(toBotApiRequests("1", { kind: "text", text: "a".repeat(5000) }).length, 2);
  const longest = "review-edit:" + "0".repeat(8) + "-0000-0000-0000-" + "0".repeat(12) + ":address";
  assert.ok(Buffer.byteLength(longest) <= 64, "every BUTTON id in messages.ts fits callback_data");
  assert.throws(() => toBotApiRequests("1", { kind: "buttons", text: "x", buttons: [{ id: "x".repeat(65), title: "A" }] }), RangeError);
  assert.throws(() => toBotApiRequests("1", { kind: "template", name: "a", language: "vi", params: [] }), RangeError);
  assert.throws(() => toBotApiRequests("-100", { kind: "text", text: "x" }), RangeError);
});

test("06 sender: retries 5xx, stops on 4xx, never logs the token", async () => {
  const { createTelegramSender } = require("../src/lib/channels/telegram/sender.ts");
  const calls = [];
  const fake = (statuses) => async (url, init) => { calls.push(url); const status = statuses.shift();
    return new Response(JSON.stringify(status === 200 ? { ok: true, result: {} } : { ok: false, error_code: status }), { status }); };
  const token = "123:SYNTHETIC-TOKEN-do-not-log";
  const ok = await createTelegramSender({ botToken: token, fetch: fake([500, 200]), sleep: async () => {} }).send("123456789", { kind: "text", text: "hi" });
  assert.deepEqual([ok.ok, ok.attempts], [true, 2]);
  const logs = await captureLogs(async () => {
    const bad = await createTelegramSender({ botToken: token, fetch: fake([403]), sleep: async () => {} }).send("123456789", { kind: "text", text: "hi" });
    assert.deepEqual([bad.ok, bad.attempts, bad.errorCode], [false, 1, 403]);
  });
  assert.doesNotMatch(logs, /SYNTHETIC-TOKEN|123456789|hi"/);
  assert.match(calls[0], /\/bot123:SYNTHETIC-TOKEN-do-not-log\/sendMessage$/);
});
```

(Copy the `captureLogs` helper from `test-whatsapp-channel.cjs` into this file.)

- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** `sender.ts`, `createTelegramTransport`, and add `"**/telegram/sender"`, `"@/lib/channels/telegram/sender"` with `importNames: ["createTelegramSender"]` to the ESLint pattern.
- [ ] **Step 4: Run** `node scripts/test-telegram-channel.cjs && npm run lint` — Expected: PASS, no lint errors.
- [ ] **Step 5: Commit** `git commit -m "feat: add telegram bot api sender"`

---

### Task 5: Channel-aware compliance rules

> 🇻🇳 *Telegram không có cửa sổ 24 giờ và không có số điện thoại: chỉ áp quy tắc riêng của WhatsApp cho WhatsApp.*

**Files:**
- Modify: `src/lib/channels/outbound-guard.ts` (rule function)
- Modify: `src/lib/channels/staff-service.ts` (`withinWindow`)
- Modify: `src/lib/channels/checkout-flow.ts` (line ~93, phone from id)
- Modify: `src/lib/channels/notices.ts`, `src/lib/channels/worker.ts` (greeting per channel)
- Test: `scripts/test-telegram-channel.cjs`

**Interfaces:**
- Produces:
  - `TELEGRAM_GREETING_NOTICE: string` and `greetingNotice(channel: ChannelId): string` in `notices.ts` (`GREETING_NOTICE` stays exported and unchanged for WhatsApp)
  - Outbound Guard rules: `C-WA-5` when `message.kind === "template"` and (`recipient.channel !== "whatsapp"` or templates not allowed); `C-WA-4` only when `recipient.channel === "whatsapp"`. Other rules unchanged.
  - `ConversationSummary.withinWindow` is `true` for non-WhatsApp channels.

Exact copy of `TELEGRAM_GREETING_NOTICE` (notices need the owner's approval, so the PR description must quote it):

```text
Xin chào! Mình là Force Agent Demo, trợ lý đặt món thử nghiệm của một dự án khóa luận.
• Đây KHÔNG phải kênh chính thức của KFC Việt Nam. Thực đơn và giá tham khảo từ website công khai; không thanh toán và không giao hàng thật.
• Tin nhắn và tên Telegram của bạn đi qua Telegram và máy chủ của nhóm, chỉ dùng để xử lý đơn thử nghiệm và nghiên cứu, lưu tối đa 90 ngày.
• Gõ "gặp nhân viên" để nói chuyện với người thật, "dừng" để ngừng nhận tin, "xóa dữ liệu" để xóa thông tin của bạn.
Vui lòng không gửi số thẻ, số tài khoản, CCCD hay mã OTP.
```

- [ ] **Step 1: Write the failing tests**

```js
test("07 guard: no 24h window and no templates on telegram", async () => {
  const { createOutboundGuard } = require("../src/lib/channels/outbound-guard.ts");
  const sent = [];
  const guard = createOutboundGuard({ transport: { send: async (to, m) => { sent.push(m); return { ok: true }; } },
    now: () => new Date("2026-12-25T00:00:00Z") });
  const old = { channel: "telegram", customerId: "tg_" + "a".repeat(32), externalUserId: "123456789", lastInboundAt: "2026-12-20T00:00:00Z" };
  assert.deepEqual(await guard.send(old, { kind: "text", text: "Đơn đã xong" }), { ok: true });
  assert.equal((await guard.send(old, { kind: "template", name: "x", language: "vi", params: [] })).blocked, "C-WA-5");
  assert.equal((await guard.send({ ...old, channel: "whatsapp", externalUserId: "84900000001" }, { kind: "text", text: "x" })).blocked, "C-WA-4", "whatsapp unchanged");
});

test("08 checkout: a telegram chat id that looks like a VN phone is never used as the phone", async () => {
  // Build a FlowContext like test-whatsapp-checkout.cjs does for startCheckout, with
  // state = { channel: "telegram", externalUserId: "84912345678", profileName: "Vy", ... },
  // draft = { step: "name", fulfillment: "pickup", customerName: "Vy" }.
  // Expect: result.patch.checkout.step === "phone" and the reply asks for "số điện thoại".
});

test("09 greeting notice per channel", () => {
  const n = require("../src/lib/channels/notices.ts");
  assert.equal(n.greetingNotice("whatsapp"), n.GREETING_NOTICE);
  assert.match(n.greetingNotice("telegram"), /Telegram/);
  assert.doesNotMatch(n.greetingNotice("telegram"), /WhatsApp|số điện thoại/);
});
```

Test 08: fill in by calling the exported `useProfileName(ctx)` of `checkout-flow.ts` (it advances to the phone step), following the setup in `scripts/test-whatsapp-checkout.cjs`; the two assertions above are the requirement.

- [ ] **Step 2: Run** — Expected: FAIL on 07 (C-WA-4 returned), 08 (phone auto-filled), 09 (missing export).
- [ ] **Step 3: Implement** the four changes. In checkout-flow: `ctx.state.channel === "whatsapp" ? vietnamPhoneFromWaId(ctx.state.externalUserId) : null`. In worker line ~297: `greetingNotice(first.channel)`. In staff-service: error text `"Kênh nhắn tin chưa được cấu hình."`.
- [ ] **Step 4: Run** `node scripts/test-telegram-channel.cjs && npm run test:compliance && npm run test:whatsapp-checkout && npm run test:staff-takeover` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat: gate whatsapp-only rules by channel"`

---

### Task 6: Agent accepts the telegram platform

> 🇻🇳 *Cho agent biết "telegram" cũng là kênh chat app: có tool gặp nhân viên/dừng/xoá dữ liệu và luật không dùng chữ "KFC".*

**Files:**
- Modify: `src/lib/types/session.ts` (`platform: "web" | "mobile" | "whatsapp" | "telegram"`)
- Modify: `src/lib/services/chat-service.ts` (keep `telegram` as platform)
- Modify: `src/lib/agent/agent-core.ts` (lines ~541, ~622, ~1286, `runToolAgent` channel param)
- Modify: `src/lib/agent/tool-agent/agent.ts`, `src/lib/agent/tool-agent/tools.ts`
- Modify: `src/agentcore/invocation.ts` (zod enum gets `"telegram"`)
- Test: `scripts/test-tool-agent.cjs` (add one test)

**Interfaces:**
- Consumes: `isChatAppChannel`, `ChatAppChannel` (Task 1).
- Produces:
  - `ToolAgentDeps["channel"]` and `toolDefinitionsFor(channel)` accept `"web" | "whatsapp" | "telegram"`.
  - `TELEGRAM_PROMPT_ADDENDUM` = `WHATSAPP_PROMPT_ADDENDUM` with `"Kênh WhatsApp:"` replaced by `"Kênh Telegram:"`. `WHATSAPP_PROMPT_ADDENDUM` text and its prompt hash do not change.
  - Every `channel === "whatsapp"` / `platform === "whatsapp"` check in these files becomes `isChatAppChannel(...)`, except the prompt choice above.

- [ ] **Step 1: Write the failing test** in `scripts/test-tool-agent.cjs`:

```js
test("telegram gets the chat-app tools and brand rule", () => {
  const { toolDefinitionsFor } = require("../src/lib/agent/tool-agent/tools.ts");
  const names = (c) => toolDefinitionsFor(c).map((t) => t.name);
  assert.deepEqual(names("telegram"), names("whatsapp"));
  assert.ok(names("telegram").includes("request_staff"));
  assert.ok(!names("web").includes("request_staff"));
});
```

Also add one case through the mock tool agent with `channel: "telegram"` asserting `brandRestricted: true` is set in the reply evidence (copy the existing WhatsApp brand test in that file and change the channel).

- [ ] **Step 2: Run** `npm run test:tool-agent` — Expected: FAIL.
- [ ] **Step 3: Implement** the changes listed above.
- [ ] **Step 4: Run** `npm run typecheck && npm run test:tool-agent && npm test && npm run test:agentcore` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat: treat telegram as a chat-app platform"`

---

### Task 7: Webhook handler, route and local runtime

> 🇻🇳 *Cổng nhận tin `/api/channels/telegram/webhook`: kiểm secret header → chuẩn hoá → hàng đợi → worker → trả lời.*

**Files:**
- Create: `src/lib/channels/telegram/webhook.ts`
- Create: `src/lib/channels/telegram/local-runtime.ts`
- Create: `src/app/api/channels/telegram/webhook/route.ts`
- Test: `scripts/test-telegram-channel.cjs`

**Interfaces:**
- Consumes: `normalizeUpdate`, `sameSecret` (from `whatsapp/signature.ts`), `InboundQueue`, `WebhookResponse` type (from `whatsapp/webhook.ts`), `createTelegramTransport`, `telegramUserId`, the worker deps shape from `whatsapp/local-runtime.ts`.
- Produces:
  - `MAX_TELEGRAM_UPDATE_BYTES = 1_000_000`
  - `handleTelegramUpdate(input: { rawBody: Uint8Array; secretHeader: string | null | undefined; webhookSecret: string | undefined; queue: InboundQueue; ackCallback?: (id: string) => Promise<void> }): Promise<WebhookResponse>`
  - `interface LocalTelegramRuntime { queue: LocalInboundQueue; drain(): Promise<void>; notifyOrder(order: OrderStatusUpdate): Promise<string>; outbound: OutboundGuard; ackCallback(id: string): Promise<void> }`
  - `localTelegramRuntime(config: TelegramConfig, env?): LocalTelegramRuntime | null` (singleton on `globalThis.kfcTelegramLocalRuntime`)
  - Route: `POST` only; `GET` not exported.

Handler order: no `webhookSecret` → 503; body > 1 MB → 413; secret header mismatch (constant-time) → 401, nothing parsed; bad JSON → 400; `normalizeUpdate`; `ackCallback(callbackQueryId)` fire-and-forget (not awaited, errors swallowed); enqueue message if any (queue error → 500 so Telegram retries); → `200 "OK"`.

Runtime: same as `localWhatsAppRuntime` but `customerId: (chatId) => telegramUserId(chatId, secret)`, agent `platform: "telegram"`, transport `createTelegramTransport(config)`, `notifyOrder` calls `notifyOrderStatus` with `channel: "telegram"` (Task 8). Returns null if `botToken`, `webhookSecret` or a 32+ char `CHANNEL_ID_SECRET` is missing.

- [ ] **Step 1: Write the failing tests**

```js
test("10 webhook: secret header is required and checked", async () => {
  const { handleTelegramUpdate } = require("../src/lib/channels/telegram/webhook.ts");
  const u = require("../tests/data/telegram/updates.json");
  const q = recorder();
  const body = bytes(u.text);
  assert.equal((await handleTelegramUpdate({ rawBody: body, secretHeader: "s3cret", webhookSecret: undefined, queue: q })).status, 503);
  assert.equal((await handleTelegramUpdate({ rawBody: body, secretHeader: null, webhookSecret: "s3cret", queue: q })).status, 401);
  assert.equal((await handleTelegramUpdate({ rawBody: body, secretHeader: "wrong", webhookSecret: "s3cret", queue: q })).status, 401);
  assert.equal(q.seen.length, 0, "nothing enqueued without the right secret");
  assert.equal((await handleTelegramUpdate({ rawBody: bytes("{"), secretHeader: "s3cret", webhookSecret: "s3cret", queue: q })).status, 400);
  assert.equal((await handleTelegramUpdate({ rawBody: new Uint8Array(1_000_001), secretHeader: "s3cret", webhookSecret: "s3cret", queue: q })).status, 413);
  assert.deepEqual(await handleTelegramUpdate({ rawBody: body, secretHeader: "s3cret", webhookSecret: "s3cret", queue: q }), { status: 200, body: "OK" });
  assert.equal(q.seen[0].externalMessageId, "tg:1001");
});

test("11 webhook: callback query is acknowledged; queue failure asks for a retry", async () => {
  const { handleTelegramUpdate } = require("../src/lib/channels/telegram/webhook.ts");
  const u = require("../tests/data/telegram/updates.json");
  const acked = [];
  await handleTelegramUpdate({ rawBody: bytes(u.callback), secretHeader: "s", webhookSecret: "s", queue: recorder(), ackCallback: async (id) => acked.push(id) });
  assert.deepEqual(acked, ["cbq-1"]);
  const failing = { enqueue: async () => { throw new Error("x"); } };
  assert.equal((await handleTelegramUpdate({ rawBody: bytes(u.text), secretHeader: "s", webhookSecret: "s", queue: failing })).status, 500);
  assert.equal((await handleTelegramUpdate({ rawBody: bytes(u.group_text), secretHeader: "s", webhookSecret: "s", queue: failing })).status, 200, "ignored update never touches the queue");
});
```

- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** `webhook.ts`, `local-runtime.ts`, `route.ts` (route mirrors the WhatsApp route: 503 if `CHANNEL_QUEUE_DRIVER` is not `local` or runtime is null; header `x-telegram-bot-api-secret-token`; pass `runtime.ackCallback`).
- [ ] **Step 4: Run** `node scripts/test-telegram-channel.cjs && npm run typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat: add telegram webhook route and runtime"`

---

### Task 8: Staff takeover and order notifications for Telegram

> 🇻🇳 *Tab "Hội thoại" của admin hiện cả khách Telegram; đổi trạng thái đơn thì báo khách Telegram.*

**Files:**
- Modify: `src/lib/channels/staff-service.ts` (`current`, `list`)
- Modify: `src/app/api/admin/conversations/route.ts`
- Modify: `src/components/admin/conversations-panel.tsx` (labels)
- Modify: `src/lib/channels/order-notifications.ts`
- Modify: `src/app/api/admin/orders/route.ts`
- Modify: `scripts/test-whatsapp-checkout.cjs` line ~347 (`"not_whatsapp"` → `"other_channel"`)
- Test: `scripts/test-staff-takeover.cjs` (add one test), `scripts/test-telegram-channel.cjs`

**Interfaces:**
- Consumes: `channelOfCustomerId`, `CHANNEL_CUSTOMER_ID`, `localTelegramRuntime`, `readTelegramConfig`.
- Produces:
  - `ChannelStaffService.current(customerId)` reads the state from `channelOfCustomerId(customerId)` (404 if null).
  - `ChannelStaffService.list(limit)` = WhatsApp + Telegram states, sorted by `lastInboundAt` descending, cut to `limit`.
  - `notifyOrderStatus(deps: { channel: ChatAppChannel; states; sender; policy?; now? }, order)` returns `"other_channel"` when `channelOfCustomerId(order.userId) !== deps.channel` (replaces `"not_whatsapp"`).
  - Admin conversations route: `customerId` schema uses `CHANNEL_CUSTOMER_ID`; POST picks `outbound` from the runtime of `channelOfCustomerId(id)`.
  - Admin orders route: calls `notifyOrder` on both runtimes that are configured (each ignores the other's customers).
  - Panel: fallback name `"Khách Telegram"` / `"Khách WhatsApp"` by `item.channel`; eyebrow text `"WHATSAPP · TELEGRAM · NHÂN VIÊN TIẾP QUẢN"`; the 24-hour sentence says it applies to WhatsApp only.

- [ ] **Step 1: Write the failing tests**

```js
// scripts/test-staff-takeover.cjs
test("telegram conversation: listed, taken over, staff message sent outside 24h", async () => {
  // Seed a ConversationState { channel: "telegram", customerId: "tg_…", externalUserId: "123456789",
  // lastInboundAt: 3 days ago } with the same repository setup the file already uses.
  // Expect: list() contains it; takeOver() works; send() with a fake OutboundGuard returns ok
  // (withinWindow true, no OUTSIDE_WINDOW error).
});

// scripts/test-telegram-channel.cjs
test("12 order notice goes only to customers of its own channel", async () => {
  const { notifyOrderStatus } = require("../src/lib/channels/order-notifications.ts");
  const order = { id: "o1", userId: "wa_" + "a".repeat(32), status: "READY", fulfillment: "pickup" };
  const deps = { channel: "telegram", states: { get: async () => null, recordEvent: async () => {} }, sender: { send: async () => ({ ok: true }) } };
  assert.equal(await notifyOrderStatus(deps, order), "other_channel");
});
```

(Fill the staff-takeover test with the helpers already in that file; the three expectations above are the requirement.)

- [ ] **Step 2: Run** `npm run test:staff-takeover && node scripts/test-telegram-channel.cjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the listed changes.
- [ ] **Step 4: Run** `npm run typecheck && npm run test:staff-takeover && npm run test:whatsapp-checkout && node scripts/test-telegram-channel.cjs` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat: staff and order notices for telegram"`

---

### Task 9: Local poller, npm scripts and VS Code tasks

> 🇻🇳 *Chạy local không cần tunnel: script hỏi Telegram có tin mới (long polling) rồi chuyển vào webhook local. VS Code tự bật dev server + poller khi mở thư mục.*

**Files:**
- Create: `src/lib/channels/telegram/poller.ts`
- Create: `scripts/telegram-poll.cjs`
- Modify: `package.json` (scripts)
- Create: `.vscode/tasks.json`
- Test: `scripts/test-telegram-channel.cjs`

**Interfaces:**
- Produces:
  - `pollOnce(deps: { botToken: string; apiBase: string; forwardUrl: string; webhookSecret: string; offset: number; timeoutSec?: number; fetch?: typeof fetch }): Promise<number>` — calls `getUpdates` with `offset`, `timeout` (default 25), `allowed_updates: ["message", "callback_query"]`; POSTs each update **in order** to `forwardUrl` with header `X-Telegram-Bot-Api-Secret-Token`; returns `update_id + 1` of the last update forwarded with a 2xx. Stops at the first failed forward and returns that update's id, so it is fetched again next time (the webhook dedupes by `tg:<update_id>`).
  - `clearWebhook(deps: { botToken: string; apiBase: string; fetch?: typeof fetch }): Promise<void>` — `deleteWebhook` (`getUpdates` does not work while a webhook is set).
  - npm scripts: `"telegram:poll": "node scripts/telegram-poll.cjs"`, `"test:telegram-channel": "node scripts/test-telegram-channel.cjs"`.
  - `scripts/telegram-poll.cjs`: `loadEnvConfig(process.cwd())` from `@next/env`, require `register-typescript.cjs`, exit with a Vietnamese error if `TELEGRAM_BOT_TOKEN` or `TELEGRAM_WEBHOOK_SECRET` is missing, `clearWebhook` once, then loop `pollOnce`; on error log the error name only and wait 2 s. Ctrl+C exits cleanly.
  - `.vscode/tasks.json`: task `"dev"` (`npm run dev`, `isBackground: true`, background problem matcher ending on `Ready`), task `"telegram:poll"` (`npm run telegram:poll`, background, `dependsOn: "dev"`), compound task `"Telegram demo"` with `runOptions: { runOn: "folderOpen" }`.

- [ ] **Step 1: Write the failing tests**

```js
test("13 poller: forwards in order, keeps the offset of a failed forward", async () => {
  const { pollOnce } = require("../src/lib/channels/telegram/poller.ts");
  const forwarded = [];
  let failOn = 2;
  const fake = async (url, init) => {
    if (url.includes("/getUpdates")) return new Response(JSON.stringify({ ok: true, result: [{ update_id: 1 }, { update_id: 2 }, { update_id: 3 }] }));
    const id = JSON.parse(init.body).update_id;
    assert.equal(init.headers["X-Telegram-Bot-Api-Secret-Token"], "s");
    forwarded.push(id);
    return new Response("", { status: id === failOn ? 500 : 200 });
  };
  const deps = { botToken: "t", apiBase: "https://api.telegram.org", forwardUrl: "http://localhost:3000/x", webhookSecret: "s", offset: 0, fetch: fake };
  assert.equal(await pollOnce(deps), 2, "retry update 2 next time");
  assert.deepEqual(forwarded, [1, 2], "update 3 is not forwarded before 2");
  failOn = 0;
  assert.equal(await pollOnce({ ...deps, offset: 2 }), 4);
});
```

- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** `poller.ts`, `telegram-poll.cjs`, the npm scripts and `.vscode/tasks.json`.
- [ ] **Step 4: Run** `npm run test:telegram-channel && npm run lint` — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat: add telegram poller and vscode tasks"`

---

### Task 10: End-to-end test, check gate, docs and manual demo

> 🇻🇳 *Test cả luồng như khách thật (AI mock): nhắn → trả lời → bấm nút → chốt đơn → đơn lên bếp. Sau đó tự thử với bot Telegram thật.*

**Files:**
- Create: `scripts/test-telegram-checkout.cjs`
- Modify: `package.json` (`test:telegram-checkout`; add `npm run test:telegram-channel && npm run test:telegram-checkout` to `check` right after `test:whatsapp-checkout`)
- Create: `docs/telegram-channel.md`
- Modify: `README.md` (one line linking the new doc)

**Interfaces:**
- Consumes: route `POST` from `src/app/api/channels/telegram/webhook/route.ts`, `localTelegramRuntime`, `readTelegramConfig`, `telegramUserId`, `BUTTON` from `messages.ts`, `services` from `agent-core.ts`.

Test setup: copy the env block and fake-`fetch` pattern from `scripts/test-whatsapp-checkout.cjs`, with `TELEGRAM_BOT_TOKEN: "123:synthetic"`, `TELEGRAM_WEBHOOK_SECRET: "synthetic-secret"`, `TELEGRAM_INBOUND_OPEN: "1"`, `CHANNEL_DEBOUNCE_MS: "20"`. The fake `fetch` records `sendMessage` bodies and returns `{ ok: true, result: { message_id: n } }`; `answerCallbackQuery` returns `{ ok: true, result: true }`. Helper `deliver(update)` POSTs a `Request` to the route with the secret header, then `await runtime.drain()`.

- [ ] **Step 1: Write the failing tests**

```js
test("first message: greeting notice then a reply, to the same chat", async () => {
  // deliver text "cho 1 pepsi" from chat 555000111
  // expect sendMessage[0].text === TELEGRAM_GREETING_NOTICE, a later sendMessage to chat_id "555000111"
});
test("proposal button confirms through the existing confirmation flow", async () => {
  // find the inline button whose callback_data starts with "confirm:", deliver it as callback_query
  // expect the cart of telegramUserId("555000111", secret) to contain the item; answerCallbackQuery was called
});
test("checkout over Telegram asks for the phone and places one order on a double tap", async () => {
  // checkout:start → fulfillment:pickup → name:profile → text "0901234567" → order:<token> delivered twice (two update_ids)
  // expect exactly one order for that user, status CONFIRMED; second tap answers with the same order id
});
test("same update_id delivered twice is processed once", async () => {
  // deliver the same text update twice; expect one agent reply only
});
test("not on the allowlist: nothing stored, nothing sent", async () => {
  // set TELEGRAM_INBOUND_OPEN=0, TELEGRAM_ALLOWLIST=999 in a fresh runtime (clear globalThis.kfcTelegramLocalRuntime)
  // deliver from 555000222: no sendMessage, no conversation state
});
```

Assertions are written in the comments; fill the bodies with the helpers of `test-whatsapp-checkout.cjs`.

- [ ] **Step 2: Run** `node scripts/test-telegram-checkout.cjs` — Expected: tests fail only where behaviour is missing; fix in the owning task's files, not in the test.
- [ ] **Step 3: Write** `docs/telegram-channel.md` in Vietnamese, same table style as `docs/whatsapp-channel.md`: flow, env vars, status table (implemented / tested offline / tested with a real bot — mark the last **chưa làm** until Step 6 is done), what differs from WhatsApp (no 24 h window, no templates, phone always asked, only private chats).
- [ ] **Step 4: Run** `npm run check` — Expected: PASS end to end.
- [ ] **Step 5: Commit**

```bash
git add scripts/test-telegram-checkout.cjs package.json docs/telegram-channel.md README.md
git commit -m "test: telegram end-to-end checkout"
```

- [ ] **Step 6: Manual demo with a real bot (the human does the Telegram part)**
  1. In Telegram, chat with `@BotFather` → `/newbot` → copy the token.
  2. In `.env.local`: `TELEGRAM_BOT_TOKEN=<token>`, `TELEGRAM_WEBHOOK_SECRET=<random 32 chars A-Za-z0-9_->`, `TELEGRAM_ALLOWLIST=<your chat id>` (first run with an empty list: the log line `channel_inbound_blocked` confirms it is blocked; get your id from `https://api.telegram.org/bot<token>/getUpdates` or `@userinfobot`), `CHANNEL_ID_SECRET` already set.
  3. In VS Code: *Terminal → Run Task → Telegram demo* (or reopen the folder and allow automatic tasks).
  4. Message the bot: greeting arrives, then `cho 2 gà rán` → proposal with buttons → *Xác nhận thao tác* → *Chốt đơn* → finish checkout → the order shows on the admin kitchen board; admin tab *Hội thoại* shows "Khách Telegram"; take over, send a message, release.
  5. Update the status table in `docs/telegram-channel.md` with the date, commit `docs: record telegram live test`.

- [ ] **Step 7: Open a draft PR** to `main` with the shared-file list from Global Constraints and the exact `TELEGRAM_GREETING_NOTICE` text for approval.
