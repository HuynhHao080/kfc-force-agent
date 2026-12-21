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
  assert.match(calls[0], /\/bot123:SYNTHETIC-TOKEN-do-not-log\/sendMessage$/);
});
