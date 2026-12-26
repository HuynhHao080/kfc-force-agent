/* eslint-disable @typescript-eslint/no-require-imports -- Offline tests for the Telegram channel adapter: synthetic Bot API updates, fake Bot API, no network. */
require("./offline-network-guard.cjs");
require("./register-typescript.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");

const bytes = (value) => new Uint8Array(Buffer.from(typeof value === "string" ? value : JSON.stringify(value), "utf8"));
/** Test queue: records what was enqueued. */
const recorder = () => { const seen = []; return { seen, enqueue: async (messages) => { seen.push(...messages); } }; };
/** Captures console output so tests can assert what logs contain. */
async function captureLogs(run) {
  const lines = [], saved = { error: console.error, info: console.info, log: console.log, warn: console.warn };
  for (const name of Object.keys(saved)) console[name] = (...args) => lines.push(args.join(" "));
  try { await run(); } finally { Object.assign(console, saved); }
  return lines.join("\n");
}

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

test("05 sender: payloads for text, buttons, list; limits throw", () => {
  const { toBotApiRequests } = require("../src/lib/channels/telegram/sender.ts");
  const [t] = toBotApiRequests("123456789", { kind: "text", text: "Xin chào" });
  assert.deepEqual(t, { method: "sendMessage", body: { chat_id: "123456789", text: "Xin chào", link_preview_options: { is_disabled: true } } });
  const [b] = toBotApiRequests("123456789", { kind: "buttons", text: "Chọn", buttons: [{ id: "checkout:start", title: "Chốt đơn" }] });
  assert.deepEqual(b.body.reply_markup, { inline_keyboard: [[{ text: "Chốt đơn", callback_data: "checkout:start" }]] });
  assert.equal(toBotApiRequests("1", { kind: "text", text: "a".repeat(5000) }).length, 2);
  // Longest BUTTON id in messages.ts: review-edit:<uuid>:fulfillment (the longest REVIEW_CHOICE).
  const longest = "review-edit:" + "0".repeat(8) + "-0000-0000-0000-" + "0".repeat(12) + ":fulfillment";
  assert.ok(Buffer.byteLength(longest) <= 64, "every BUTTON id in messages.ts fits callback_data");
  assert.throws(() => toBotApiRequests("1", { kind: "buttons", text: "x", buttons: [{ id: "x".repeat(65), title: "A" }] }), RangeError);
  assert.throws(() => toBotApiRequests("1", { kind: "template", name: "a", language: "vi", params: [] }), RangeError);
  assert.throws(() => toBotApiRequests("-100", { kind: "text", text: "x" }), RangeError);
});

test("06 sender: retries 5xx, stops on 4xx, never logs the token", async () => {
  const { createTelegramSender } = require("../src/lib/channels/telegram/sender.ts");
  const calls = [];
  const fake = (statuses) => async (url) => { calls.push(url); const status = statuses.shift();
    return new Response(JSON.stringify(status === 200 ? { ok: true, result: {} } : { ok: false, error_code: status }), { status }); };
  const token = "123:SYNTHETIC-TOKEN-do-not-log";
  const ok = await createTelegramSender({ botToken: token, fetch: fake([500, 200]), sleep: async () => {} }).send("123456789", { kind: "text", text: "hi" });
  assert.deepEqual([ok.ok, ok.attempts], [true, 2]);
  const logs = await captureLogs(async () => {
    const bad = await createTelegramSender({ botToken: token, fetch: fake([403]), sleep: async () => {} }).send("123456789", { kind: "text", text: "hi" });
    assert.deepEqual([bad.ok, bad.attempts, bad.errorCode], [false, 1, 403]);
  });
  assert.doesNotMatch(logs, /SYNTHETIC-TOKEN|123456789|hi"/);
  assert.match(logs, /telegram_send_failed .*"channel":"telegram".*"to":"ID …6789"/);
  assert.match(calls[0], /\/bot123:SYNTHETIC-TOKEN-do-not-log\/sendMessage$/);
});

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
  const { useProfileName } = require("../src/lib/channels/checkout-flow.ts");
  const at = "2026-12-25T00:00:00.000Z";
  const state = {
    channel: "telegram", customerId: "tg_" + "c".repeat(32), externalUserId: "84912345678", profileName: "Vy", mode: "AI",
    lastInboundAt: at, createdAt: at, updatedAt: at, revision: "r1",
    checkout: { step: "name", fulfillment: "pickup", customerName: "Vy", startedAt: at },
  };
  const commerce = { quote: async () => { throw new Error("the review step must not be reached without asking for the phone"); } };
  const result = await useProfileName({ userId: state.customerId, state, commerce, now: () => new Date(at) });
  assert.equal(result.patch.checkout.step, "phone");
  assert.equal(result.patch.checkout.phone, undefined);
  assert.match(result.replies[0].text, /số điện thoại/);
});

test("09 greeting notice per channel", () => {
  const n = require("../src/lib/channels/notices.ts");
  assert.equal(n.greetingNotice("whatsapp"), n.GREETING_NOTICE);
  assert.match(n.greetingNotice("telegram"), /Telegram/);
  assert.doesNotMatch(n.greetingNotice("telegram"), /WhatsApp|số điện thoại/);
});

test("09b ordering switched off: a telegram customer is not told about WhatsApp", async () => {
  const { startCheckout } = require("../src/lib/channels/checkout-flow.ts");
  const commerce = { orderingEnabled: () => false, cart: async () => ({ lines: [], subtotal: 1 }) };
  const state = { channel: "telegram", externalUserId: "123456789", profileName: "Vy" };
  const [reply] = (await startCheckout({ userId: "tg_" + "d".repeat(32), state, commerce })).replies;
  assert.match(reply.text, /chưa nhận đặt đơn qua Telegram/);
  assert.doesNotMatch(reply.text, /WhatsApp/);
});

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

test("12 order notice goes only to customers of its own channel", async () => {
  const { notifyOrderStatus } = require("../src/lib/channels/order-notifications.ts");
  const order = { id: "o1", userId: "wa_" + "a".repeat(32), status: "READY", fulfillment: "pickup" };
  const deps = { channel: "telegram", states: { get: async () => null, recordEvent: async () => {} }, sender: { send: async () => ({ ok: true }) } };
  assert.equal(await notifyOrderStatus(deps, order), "other_channel");
});

test("12b channel diagnostics use masked chat IDs and keep WhatsApp formatting", async () => {
  const { createChannelWorker } = require("../src/lib/channels/worker.ts");
  const { createOutboundGuard } = require("../src/lib/channels/outbound-guard.ts");
  const { notifyOrderStatus } = require("../src/lib/channels/order-notifications.ts");
  const at = "2026-12-21T12:00:00.000Z";
  const state = {
    channel: "telegram", customerId: "tg_" + "d".repeat(32), externalUserId: "84900000678",
    mode: "AI", lastInboundAt: at, noticeShownAt: at,
  };
  const input = {
    channel: state.channel, externalUserId: state.externalUserId, externalMessageId: "tg:1",
    receivedAt: at, kind: "text", text: "Nội dung tổng hợp",
  };
  const sender = { send: async () => ({ ok: false }) };
  const states = {
    get: async () => state,
    recordInbound: async () => state,
    recordEvent: async () => {},
    update: async (_channel, _customerId, change) => ({ ...state, ...change(state) }),
  };
  const deps = {
    customerId: () => state.customerId, states, sender,
    commerce: { cart: async () => null },
    agent: { chat: async () => ({ reply: "Phản hồi tổng hợp" }) },
    now: () => new Date(at),
  };
  const logs = await captureLogs(async () => {
    const denied = createChannelWorker({ ...deps, inbound: new Set() });
    assert.equal(await denied.handleTurn([input]), "not_participant");
    assert.equal(await createChannelWorker(deps).handleTurn([input]), "send_failed");
    assert.equal(await notifyOrderStatus({ channel: "telegram", states, sender }, {
      id: "fixture", userId: state.customerId, status: "READY",
    }), "failed");

    const guard = createOutboundGuard({ transport: sender, now: deps.now });
    const message = { kind: "text", text: "Tin tổng hợp" };
    assert.equal((await guard.send({ ...state, externalUserId: "7342", optedOutAt: at }, message)).blocked, "C-WA-3");
    assert.equal((await guard.send({ ...state, channel: "whatsapp", optedOutAt: at }, message)).blocked, "C-WA-3");
  });
  assert.match(logs, /channel_inbound_blocked .*"channel":"telegram".*"from":"ID …0678"/);
  assert.match(logs, /channel_reply_not_delivered .*"channel":"telegram".*"to":"ID …0678"/);
  assert.match(logs, /channel_order_notice_failed .*"channel":"telegram".*"to":"ID …0678"/);
  assert.match(logs, /channel_outbound_blocked .*"channel":"telegram".*"to":"ID \*{3}"/);
  assert.match(logs, /channel_outbound_blocked .*"channel":"whatsapp".*"to":"\+84\*{6}678"/);
  assert.doesNotMatch(logs, /84900000678|7342|tổng hợp/);
});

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

test("14 poller: reports the webhook status of a failed forward", async () => {
  const { pollOnce } = require("../src/lib/channels/telegram/poller.ts");
  let forwardStatus = 401;
  const fake = async (url) => {
    if (url.includes("/getUpdates")) return new Response(JSON.stringify({ ok: true, result: [{ update_id: 7 }] }));
    if (forwardStatus === null) throw new TypeError("fetch failed");
    return new Response("", { status: forwardStatus });
  };
  const failures = [];
  const deps = { botToken: "t", apiBase: "https://api.telegram.org", forwardUrl: "http://localhost:3000/x", webhookSecret: "s", offset: 7,
    fetch: fake, onForwardFailed: (status) => failures.push(status) };
  assert.equal(await pollOnce(deps), 7, "the failed update is fetched again");
  forwardStatus = null;
  assert.equal(await pollOnce(deps), 7);
  forwardStatus = 200;
  assert.equal(await pollOnce(deps), 8);
  assert.deepEqual(failures, [401, null], "the webhook's status, or null when it could not be reached");
});

test("15 poller logs: status and a hint, once per failure streak, never the token", async () => {
  const { pollOnce, forwardFailureLog, botApiErrorLine } = require("../src/lib/channels/telegram/poller.ts");
  const lines = [];
  const report = forwardFailureLog((line) => lines.push(line));
  report.failed(401);
  report.failed(401);
  report.failed(503);
  report.recovered();
  report.failed(503);
  assert.equal(lines.length, 3, "once per streak; a new status or a new streak logs again");
  assert.match(lines[0], /^telegram_forward_failed \{"status":401\}/);
  assert.match(lines[0], /chạy lại/, "401: restart the task after editing .env.local");
  assert.match(lines[1], /CHANNEL_ID_SECRET/, "503: what the dev server is missing");

  // Bot API errors carry the HTTP status (409: a second poller), never the URL, which contains the token.
  const token = "123456:SECRET-token";
  const conflict = async () => new Response(JSON.stringify({ ok: false, description: "Conflict: terminated by other getUpdates request" }), { status: 409 });
  const error = await pollOnce({ botToken: token, apiBase: "https://api.telegram.org", forwardUrl: "http://localhost:3000/x", webhookSecret: "s",
    offset: 0, fetch: conflict }).then(() => null, (caught) => caught);
  const line = botApiErrorLine("telegram_poll_failed", error);
  assert.match(line, /^telegram_poll_failed \{"status":409\}/);
  assert.match(line, /poller/);
  const network = botApiErrorLine("telegram_poll_failed", new TypeError(`fetch failed https://api.telegram.org/bot${token}/getUpdates`));
  assert.match(network, /^telegram_poll_failed TypeError/, "other errors: the name only");
  for (const text of [...lines, line, network]) assert.ok(!text.includes(token) && !text.includes("api.telegram.org"), text);
});

// ---- Ordering without typing: commands, shared phone number, edited messages (spec 2026-12-23) ----
const privateMessage = (fields) => ({ update_id: 2001, message: {
  message_id: 40, from: { id: 123456789, is_bot: false, first_name: "Vy" }, chat: { id: 123456789, type: "private" }, date: 1798354800, ...fields } });

test("16 normalize: commands become navigation buttons, unknown commands open the help", () => {
  const { normalizeUpdate } = require("../src/lib/channels/telegram/normalize.ts");
  const read = (text) => normalizeUpdate(privateMessage({ text })).message;
  for (const [text, replyId] of [["/start", "nav:home"], ["/start abc", "nav:home"], ["/menu@ForceAgentDemoBot", "nav:menu"], ["/giohang", "nav:cart"],
    ["/donhang", "nav:orders"], ["/trogiup", "nav:help"], ["/MENU", "nav:menu"], ["/abc", "nav:help"]]) {
    const message = read(text);
    assert.deepEqual([message.kind, message.replyId], ["button_reply", replyId], text);
    assert.equal(message.sourceMessageId, undefined, "a typed command has no message to edit");
  }
  assert.equal(read("/start abc").text, "/start", "the deep-link payload is dropped");
  for (const text of ["cho 2 gà / 1 pepsi", "/", "/ menu", "1/2 con gà"]) assert.equal(read(text).kind, "text", text);
});

test("17 normalize: only the sender's own contact carries a phone number", () => {
  const { normalizeUpdate } = require("../src/lib/channels/telegram/normalize.ts");
  const own = normalizeUpdate(privateMessage({ contact: { phone_number: "84901234567", first_name: "Vy", user_id: 123456789 } })).message;
  assert.deepEqual([own.kind, own.phone], ["contact", "84901234567"]);
  for (const contact of [{ phone_number: "84901234567", first_name: "Bạn", user_id: 987654321 }, { phone_number: "84901234567", first_name: "Danh bạ" }, { user_id: 123456789 }, "x"]) {
    const other = normalizeUpdate(privateMessage({ contact })).message;
    assert.equal(other.kind, "contact");
    assert.equal(other.phone, undefined);
    assert.doesNotMatch(JSON.stringify(other), /84901234567|987654321/, "another person's number is dropped at the door");
  }
});

test("18 normalize: a tap names the message that held the button", () => {
  const u = require("../tests/data/telegram/updates.json");
  const { normalizeUpdate } = require("../src/lib/channels/telegram/normalize.ts");
  assert.equal(normalizeUpdate(u.callback).message.sourceMessageId, "12");
  assert.equal(normalizeUpdate(u.text).message.sourceMessageId, undefined);
});

test("19 sender: button rows, edits, contact keyboard and keyboard removal", () => {
  const { toBotApiRequests } = require("../src/lib/channels/telegram/sender.ts");
  const three = [{ id: "a", title: "A" }, { id: "b", title: "B" }, { id: "c", title: "C" }];
  const [rows] = toBotApiRequests("1", { kind: "buttons", text: "Chọn", buttons: three, rows: [2, 1] });
  assert.deepEqual(rows.body.reply_markup.inline_keyboard.map((row) => row.map((entry) => entry.callback_data)), [["a", "b"], ["c"]]);
  assert.throws(() => toBotApiRequests("1", { kind: "buttons", text: "Chọn", buttons: three, rows: [2] }), RangeError, "every button needs a row");
  assert.throws(() => toBotApiRequests("1", { kind: "buttons", text: "Chọn", buttons: three, rows: [9, -6] }), RangeError);

  const [edited] = toBotApiRequests("1", { kind: "buttons", text: "Mới", buttons: three.slice(0, 1), edit: "12" });
  assert.equal(edited.method, "editMessageText");
  assert.deepEqual([edited.body.chat_id, edited.body.message_id, edited.body.text], ["1", 12, "Mới"]);
  const [plain] = toBotApiRequests("1", { kind: "text", text: "Xong", edit: "12" });
  assert.equal(plain.method, "editMessageText");
  assert.equal(plain.body.reply_markup, undefined, "an edit without buttons drops the old keyboard");
  assert.ok(toBotApiRequests("1", { kind: "text", text: "a".repeat(5000), edit: "12" }).every((request) => request.method === "sendMessage"), "too long to edit: sent as new messages");
  assert.throws(() => toBotApiRequests("1", { kind: "text", text: "x", edit: "abc" }), RangeError);

  const [contact] = toBotApiRequests("1", { kind: "buttons", text: "Số điện thoại?", buttons: [{ id: "checkout:cancel", title: "Huỷ chốt đơn" }], requestContact: "Gửi số của tôi" });
  assert.deepEqual(contact.body.reply_markup, { keyboard: [[{ text: "Gửi số của tôi", request_contact: true }], [{ text: "Huỷ chốt đơn" }]], resize_keyboard: true, one_time_keyboard: true });
  const [removed] = toBotApiRequests("1", { kind: "text", text: "Đã nhận", removeKeyboard: true });
  assert.deepEqual(removed.body.reply_markup, { remove_keyboard: true });
});

test("20 sender: a refused edit is sent as a new message; an identical edit counts as delivered", async () => {
  const { createTelegramSender } = require("../src/lib/channels/telegram/sender.ts");
  const run = async (editReply, message) => {
    const calls = [];
    const fetch = async (url, init) => {
      const method = String(url).split("/").at(-1);
      calls.push([method, JSON.parse(init.body)]);
      const { status, body } = method === "editMessageText" ? editReply : { status: 200, body: { ok: true, result: {} } };
      return new Response(JSON.stringify(body), { status });
    };
    const result = await createTelegramSender({ botToken: "1:t", fetch, sleep: async () => {} }).send("123456789", message);
    return { result, calls };
  };
  const message = { kind: "buttons", text: "Mới", buttons: [{ id: "a", title: "A" }], edit: "12" };
  const same = await run({ status: 400, body: { ok: false, error_code: 400, description: "Bad Request: message is not modified: …" } }, message);
  assert.deepEqual([same.result.ok, same.calls.map(([method]) => method)], [true, ["editMessageText"]]);
  const gone = await run({ status: 400, body: { ok: false, error_code: 400, description: "Bad Request: message to edit not found" } }, message);
  assert.deepEqual([gone.result.ok, gone.calls.map(([method]) => method)], [true, ["editMessageText", "sendMessage"]]);
  assert.equal(gone.calls[1][1].message_id, undefined);
  assert.equal(gone.calls[1][1].text, "Mới");
  assert.ok(gone.calls[1][1].reply_markup.inline_keyboard, "the buttons come along");
});

test("21 sender: typing and clearing buttons never fail a turn and never log an id", async () => {
  const { createTelegramSender } = require("../src/lib/channels/telegram/sender.ts");
  const calls = [];
  const ok = createTelegramSender({ botToken: "1:t", fetch: async (url, init) => { calls.push([String(url).split("/").at(-1), JSON.parse(init.body)]); return new Response('{"ok":true}'); } });
  await ok.typing("123456789");
  await ok.clearButtons("123456789", "12");
  assert.deepEqual(calls, [["sendChatAction", { chat_id: "123456789", action: "typing" }], ["editMessageReplyMarkup", { chat_id: "123456789", message_id: 12 }]]);
  const logs = await captureLogs(async () => {
    const broken = createTelegramSender({ botToken: "1:SECRET", fetch: async () => { throw new TypeError("fetch failed https://api.telegram.org/bot1:SECRET/x"); } });
    await broken.typing("123456789");
    await broken.clearButtons("123456789", "12");
  });
  assert.doesNotMatch(logs, /SECRET|123456789/);
});

test("22 bot command list matches what the webhook understands", async () => {
  const { BOT_COMMANDS, registerCommands } = require("../src/lib/channels/telegram/poller.ts");
  const { normalizeUpdate } = require("../src/lib/channels/telegram/normalize.ts");
  for (const { command, description } of BOT_COMMANDS) {
    assert.match(command, /^[a-z0-9_]{1,32}$/);
    assert.ok(description.length >= 3 && description.length <= 256 && !/kfc/i.test(description), "C-BR-7");
    const { replyId } = normalizeUpdate(privateMessage({ text: "/" + command })).message;
    assert.ok(replyId !== "nav:help" || command === "trogiup", command + " is not an unknown command");
  }
  const calls = [];
  await registerCommands({ botToken: "1:t", apiBase: "https://api.telegram.org", fetch: async (url, init) => { calls.push([String(url).split("/").at(-1), JSON.parse(init.body)]); return new Response('{"ok":true,"result":true}'); } });
  assert.deepEqual(calls, [["setMyCommands", { commands: BOT_COMMANDS }]]);
});

test("23 the poller never silences a bot that runs on a webhook", () => {
  const { spawnSync } = require("node:child_process");
  const os = require("node:os"), fs = require("node:fs"), path = require("node:path");
  // An empty working folder: the script loads .env.local from there, so no real token can reach this test.
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "kfc-telegram-poll-"));
  const preload = path.join(cwd, "fake-bot-api.cjs");
  fs.writeFileSync(preload, `
    global.fetch = async (url) => {
      const method = String(url).split("/").at(-1);
      process.stdout.write("CALL " + method + "\\n");
      if (method === "getUpdates") process.exit(0);
      if (method === "getWebhookInfo" && process.env.FAKE_WEBHOOK === "down") throw new TypeError("fetch failed " + url);
      return new Response(JSON.stringify({ ok: true, result: method === "getWebhookInfo" ? { url: process.env.FAKE_WEBHOOK } : true }));
    };`);
  const run = (webhook, ...flags) => {
    const result = spawnSync(process.execPath, ["-r", preload, path.join(__dirname, "telegram-poll.cjs"), ...flags], {
      cwd, encoding: "utf8", timeout: 60_000,
      env: { ...process.env, TELEGRAM_BOT_TOKEN: "123:synthetic", TELEGRAM_WEBHOOK_SECRET: "synthetic-secret", TELEGRAM_API_BASE: "", FAKE_WEBHOOK: webhook },
    });
    assert.doesNotMatch(result.stdout + result.stderr, /123:synthetic|synthetic-secret|dfixture/);
    return { status: result.status, errors: result.stderr, calls: result.stdout.split("\n").filter((line) => line.startsWith("CALL ")).map((line) => line.slice(5).trim()) };
  };
  try {
    const live = "https://dfixture.cloudfront.net/api/channels/telegram/webhook";
    const refused = run(live);
    assert.deepEqual([refused.status, refused.calls], [1, ["getWebhookInfo"]], "stops without touching the webhook");
    assert.match(refused.errors, /webhook/);
    assert.match(refused.errors, /--take-over/);
    assert.deepEqual(run(live, "--take-over").calls, ["deleteWebhook", "setMyCommands", "getUpdates"]);
    assert.deepEqual(run("").calls, ["getWebhookInfo", "setMyCommands", "getUpdates"], "a bot without a webhook starts as before");
    const down = run("down");
    assert.deepEqual([down.status, down.calls], [1, ["getWebhookInfo"]], "unknown state: stop rather than guess");
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("24 normalize: a location, a venue and a live location carry two checked numbers and nothing else", () => {
  const { normalizeUpdate } = require("../src/lib/channels/telegram/normalize.ts");
  const read = (fields) => normalizeUpdate(privateMessage(fields)).message;
  const location = { latitude: 10.95, longitude: 106.82 };
  for (const fields of [{ location }, { location: { ...location, horizontal_accuracy: 12.5 } }, { location: { ...location, live_period: 900, heading: 90 } },
    { location, venue: { location, title: "Quán cà phê", address: "Số 1" } }]) {
    const message = read(fields);
    assert.equal(message.kind, "location");
    assert.deepEqual(message.location, location);
    assert.doesNotMatch(JSON.stringify(message), /cà phê|Số 1|heading|accuracy/);
  }
  for (const bad of [{}, "x", null, { latitude: 10.95 }, { latitude: "10.95", longitude: 106.82 }, { latitude: 90.1, longitude: 0 }, { latitude: 0, longitude: -180.1 }, { latitude: NaN, longitude: 1 }]) {
    const message = read({ location: bad });
    assert.equal(message.kind, "unsupported", JSON.stringify(bad));
    assert.equal(message.location, undefined);
  }
  const { message, ...update } = privateMessage({ location });
  assert.equal(normalizeUpdate({ ...update, edited_message: message }).message, null, "a live location that moves is ignored");
});

test("25 sender: the location keyboard keeps the other choices as text keys", () => {
  const { toBotApiRequests } = require("../src/lib/channels/telegram/sender.ts");
  const requests = toBotApiRequests("1", { kind: "buttons", text: "Quán nào?", requestLocation: "Gửi vị trí của tôi",
    buttons: [{ id: "store-areas:0", title: "Chọn theo khu vực" }, { id: "checkout:cancel", title: "Huỷ chốt đơn" }] });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, "sendMessage");
  assert.deepEqual(requests[0].body.reply_markup, { keyboard: [[{ text: "Gửi vị trí của tôi", request_location: true }], [{ text: "Chọn theo khu vực" }], [{ text: "Huỷ chốt đơn" }]],
    resize_keyboard: true, one_time_keyboard: true });
});
