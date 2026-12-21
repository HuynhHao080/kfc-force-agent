/* eslint-disable @typescript-eslint/no-require-imports -- Offline end-to-end tests for the Telegram channel: mock AI, demo catalog, fake Bot API, no network. */
require("./offline-network-guard.cjs");
const os = require("node:os"), fs = require("node:fs"), path = require("node:path");
Object.assign(process.env, {
  // Main flow: orders go to the kitchen (no redirect to the KFC website).
  AI_PROVIDER: "mock", PERSISTENCE_DRIVER: "local", KFC_PURCHASE_ASSISTANT: "0",
  LOCAL_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "kfc-telegram-checkout-")),
  SESSION_SECRET: "synthetic-telegram-checkout-signing-secret-2026",
  CHANNEL_ID_SECRET: "synthetic-channel-id-secret-32-chars-min", CHANNEL_QUEUE_DRIVER: "local",
  TELEGRAM_BOT_TOKEN: "123:synthetic", TELEGRAM_WEBHOOK_SECRET: "synthetic-secret",
  // Functional tests use many synthetic chats; the allowlist gate is tested at the end of this file.
  TELEGRAM_INBOUND_OPEN: "1", CHANNEL_DEBOUNCE_MS: "20",
});
require("./register-typescript.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");

// Fake Bot API: records sendMessage bodies and answered callback queries.
const sent = [], acked = [];
global.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  if (String(url).endsWith("/answerCallbackQuery")) {
    acked.push(body.callback_query_id);
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200, headers: { "content-type": "application/json" } });
  }
  sent.push(body);
  return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), { status: 200, headers: { "content-type": "application/json" } });
};
const { services } = require("../src/lib/agent/agent-core.ts");
const route = require("../src/app/api/channels/telegram/webhook/route.ts");
const { localTelegramRuntime } = require("../src/lib/channels/telegram/local-runtime.ts");
const { readTelegramConfig } = require("../src/lib/channels/telegram/config.ts");
const { telegramUserId } = require("../src/lib/channels/telegram/identity.ts");
const { BUTTON } = require("../src/lib/channels/messages.ts");
const { TELEGRAM_GREETING_NOTICE } = require("../src/lib/channels/notices.ts");

let runtime = localTelegramRuntime(readTelegramConfig());
let updateId = 5000;
const now = () => Math.floor(Date.now() / 1000);
const person = (chatId, name) => ({ id: chatId, is_bot: false, first_name: name });
const textUpdate = (chatId, text, name = "Vy") =>
  ({ update_id: ++updateId, message: { message_id: updateId, from: person(chatId, name), chat: { id: chatId, type: "private", first_name: name }, date: now(), text } });
/** A tap on an inline button, as Telegram sends it: the keyboard of the message that held the button comes along. */
const tap = (chatId, data, label = "nút", name = "Vy") => ({
  update_id: ++updateId,
  callback_query: {
    id: "cbq-" + updateId, from: person(chatId, name), chat_instance: "1", data,
    message: { message_id: 1, chat: { id: chatId, type: "private" }, date: now(), text: "…", reply_markup: { inline_keyboard: [[{ text: label, callback_data: data }]] } },
  },
});
/** POSTs updates to the route with the secret header (an array: all are delivered before any is processed), then waits. */
async function deliver(updates) {
  for (const update of Array.isArray(updates) ? updates : [updates]) {
    const response = await route.POST(new Request("http://localhost/api/channels/telegram/webhook", {
      method: "POST", body: JSON.stringify(update), headers: { "x-telegram-bot-api-secret-token": "synthetic-secret" },
    }));
    assert.equal(response.status, 200);
  }
  await runtime.drain();
  return sent.splice(0);
}
const textOf = (out) => out.map((body) => body.text ?? "").join("\n");
const buttonsOf = (out) => out.flatMap((body) => body.reply_markup?.inline_keyboard?.flat() ?? []);
const button = (out, prefix) => buttonsOf(out).find((entry) => entry.callback_data.startsWith(prefix));
const userOf = (chatId) => telegramUserId(String(chatId), process.env.CHANNEL_ID_SECRET);
const cartOf = async (chatId) => (await services.cartService.getCartView(userOf(chatId)))?.items ?? [];

test("first message: greeting notice then a reply, to the same chat", async () => {
  const out = await deliver(textUpdate(555000111, "cho 1 pepsi"));
  assert.equal(out[0].text, TELEGRAM_GREETING_NOTICE);
  assert.ok(out.length >= 2, "a reply follows the notice");
  assert.ok(out.every((body) => body.chat_id === "555000111"), "every message goes to the customer's chat");
  assert.ok(out.every((body) => body.parse_mode === undefined), "customer-visible text is never parsed as HTML/Markdown");
});

test("proposal button confirms through the existing confirmation flow", async () => {
  const proposed = await deliver(textUpdate(555000111, "Thêm 1 Pepsi"));
  assert.doesNotMatch(textOf(proposed), /Xin chào! Mình là Force Agent Demo/, "the notice is shown once");
  const confirm = button(proposed, "confirm:");
  assert.ok(confirm, "the proposal comes with a confirm button");
  assert.equal(confirm.text, "Xác nhận thao tác");
  assert.equal((await cartOf(555000111)).length, 0, "nothing changes before the tap");
  const pressed = tap(555000111, confirm.callback_data, confirm.text);
  const done = await deliver(pressed);
  const cart = await cartOf(555000111);
  assert.equal(cart.length, 1);
  assert.match(cart[0].nameSnapshot, /pepsi/i);
  assert.equal(cart[0].quantity, 1);
  assert.ok(acked.includes(pressed.callback_query.id), "answerCallbackQuery stops the spinner");
  assert.equal(button(done, BUTTON.checkout)?.text, "Chốt đơn", "a non-empty cart offers checkout");
});

test("checkout over Telegram asks for the phone and places one order on a double tap", async () => {
  // A chat id shaped like a Vietnamese number (84 + 9 digits) is not the customer's phone.
  const chat = 84912345678;
  const confirm = button(await deliver(textUpdate(chat, "Thêm 1 Pepsi")), "confirm:");
  await deliver(tap(chat, confirm.callback_data, confirm.text));
  const start = await deliver(tap(chat, BUTTON.checkout, "Chốt đơn"));
  assert.deepEqual(buttonsOf(start).map((entry) => entry.callback_data), [BUTTON.pickup, BUTTON.delivery, BUTTON.cancelCheckout]);
  const named = await deliver(tap(chat, BUTTON.pickup, "Nhận tại quán"));
  assert.match(textOf(named), /Tên người nhận: Vy/);
  const phone = await deliver(tap(chat, BUTTON.profileName, "Dùng tên này"));
  assert.match(textOf(phone), /số điện thoại/, "the phone is asked, never taken from the chat id");
  assert.equal(button(phone, "order:"), undefined);
  const review = await deliver(textUpdate(chat, "0901234567"));
  assert.match(textOf(review), /Người nhận: Vy · 0901234567/);
  const order = button(review, "order:");
  assert.equal(order.text, "Đặt đơn");

  // Double tap: two callback queries (two update_ids) for the same button, both delivered before either is processed.
  const both = await deliver([tap(chat, order.callback_data, "Đặt đơn"), tap(chat, order.callback_data, "Đặt đơn")]);
  assert.equal((textOf(both).match(/Đặt đơn thành công/g) ?? []).length, 1);
  assert.match(textOf(both), /đã được đặt rồi/);
  const orders = await services.orderService.getUserOrders(userOf(chat));
  assert.equal(orders.length, 1, "the same idempotency key never creates a second order");
  assert.equal(orders[0].status, "CONFIRMED");
  assert.equal(orders[0].phone, "0901234567");
});

test("same update_id delivered twice is processed once", async () => {
  const update = textUpdate(555000333, "Thêm 1 Pepsi");
  const first = await deliver(update);
  assert.ok(button(first, "confirm:"), "the first delivery is answered");
  const again = await deliver(update);
  assert.deepEqual(again, [], "a resent update (poller retry) gets no second reply");
});

test("not on the allowlist: nothing stored, nothing sent", async () => {
  const saved = { open: process.env.TELEGRAM_INBOUND_OPEN, list: process.env.TELEGRAM_ALLOWLIST };
  Object.assign(process.env, { TELEGRAM_INBOUND_OPEN: "0", TELEGRAM_ALLOWLIST: "999" });
  delete globalThis.kfcTelegramLocalRuntime;
  runtime = localTelegramRuntime(readTelegramConfig());
  try {
    const out = await deliver(textUpdate(555000222, "cho 2 gà rán"));
    assert.deepEqual(out, []);
    assert.equal(await services.channelStateService.get("telegram", userOf(555000222)), null, "no conversation state");
  } finally {
    Object.assign(process.env, { TELEGRAM_INBOUND_OPEN: saved.open });
    if (saved.list === undefined) delete process.env.TELEGRAM_ALLOWLIST;
    else process.env.TELEGRAM_ALLOWLIST = saved.list;
    delete globalThis.kfcTelegramLocalRuntime;
  }
});
