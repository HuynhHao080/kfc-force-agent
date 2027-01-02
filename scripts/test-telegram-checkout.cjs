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

// Fake Bot API: records the messages a customer reads (sent or edited), answered callback queries, and apart from those the
// signals without text ("typing…", buttons taken off an old message). Silence means neither messages nor signals.
const sent = [], acked = [], signals = [];
const keyboards = new Map();
global.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  if (String(url).endsWith("/answerCallbackQuery")) {
    acked.push(body.callback_query_id);
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (/\/(sendChatAction|editMessageReplyMarkup)$/.test(String(url))) {
    signals.push(body);
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200, headers: { "content-type": "application/json" } });
  }
  assert.match(String(url), /\/(sendMessage|editMessageText)$/);
  keyboards.set(String(body.chat_id), body.reply_markup?.inline_keyboard?.flat() ?? []);
  sent.push(body);
  return new Response(JSON.stringify({ ok: true, result: { message_id: sent.length } }), { status: 200, headers: { "content-type": "application/json" } });
};
const { services } = require("../src/lib/agent/agent-core.ts");
const route = require("../src/app/api/channels/telegram/webhook/route.ts");
const { localTelegramRuntime } = require("../src/lib/channels/telegram/local-runtime.ts");
const { readTelegramConfig } = require("../src/lib/channels/telegram/config.ts");
const { telegramUserId } = require("../src/lib/channels/telegram/identity.ts");
const { BUTTON } = require("../src/lib/channels/messages.ts");
const notices = require("../src/lib/channels/notices.ts");
const { TELEGRAM_GREETING_NOTICE } = notices;

let runtime = localTelegramRuntime(readTelegramConfig());
let updateId = 5000;
const now = () => Math.floor(Date.now() / 1000);
const person = (chatId, name) => ({ id: chatId, is_bot: false, first_name: name });
const textUpdate = (chatId, text, name = "Vy") =>
  ({ update_id: ++updateId, message: { message_id: updateId, from: person(chatId, name), chat: { id: chatId, type: "private", first_name: name }, date: now(), text } });
/** A tap on an inline button, as Telegram sends it: the keyboard of the message that held the button comes along. */
const rawTap = (chatId, data, label = "nút", name = "Vy") => ({
  update_id: ++updateId,
  callback_query: {
    id: "cbq-" + updateId, from: person(chatId, name), chat_instance: "1", data,
    message: { message_id: 1, chat: { id: chatId, type: "private" }, date: now(), text: "…", reply_markup: { inline_keyboard: [[{ text: label, callback_data: data }]] } },
  },
});
// Happy paths tap a choice on the keyboard actually sent to this chat.
// Replay tests call rawTap with exactly the old callback data, even for legacy buttons.
function tap(chatId, data, label, name) {
  if ([BUTTON.pickup, BUTTON.delivery, BUTTON.profileName].includes(data)) {
    const entry = keyboards.get(String(chatId))?.find((b) => b.callback_data.startsWith(data + ":"));
    assert.ok(entry, "expected an offered choice " + data);
    assert.equal(entry.text, label);
    return rawTap(chatId, entry.callback_data, entry.text, name);
  }
  return rawTap(chatId, data, label, name);
}
/** POSTs updates to the route with the secret header (an array: all are delivered before any is processed), then waits. */
async function deliver(updates) {
  signals.length = 0;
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
const titlesOf = (out) => buttonsOf(out).map((entry) => entry.text);
const button = (out, prefix) => buttonsOf(out).find((entry) => entry.callback_data.startsWith(prefix));
const userOf = (chatId) => telegramUserId(String(chatId), process.env.CHANNEL_ID_SECRET);
const cartOf = async (chatId) => (await services.cartService.getCartView(userOf(chatId)))?.items ?? [];

// Use buttons from the actual replies so an old tap cannot silently get the newest token.
async function promptSession(index) {
  const id = 555000280 + index;
  const state = async () => (await services.channelStateService.get("telegram", userOf(id))).checkout;
  const send = (value) => deliver(textUpdate(id, value, "An"));
  const press = (entry, name = "An") => {
    const update = rawTap(id, entry.callback_data, entry.text, name);
    update.callback_query.message.message_id = update.update_id;
    return deliver(update);
  };
  const start = () => press({ callback_data: BUTTON.checkout, text: "Chốt đơn" });
  await press(button(await send("Thêm 1 Pepsi"), "confirm:"));
  const ask = async (step) => {
    const pickup = button(await start(), BUTTON.pickup);
    return step === "fulfillment" ? pickup : button(await press(pickup), BUTTON.profileName);
  };
  return { id, state, send, press, ask };
}

for (const [index, step] of ["fulfillment", "name"].entries()) {
  test(`prompt: Telegram ignores an old ${step} button on a new draft and accepts the current one`, async () => {
    const { id, state, send, press, ask } = await promptSession(index);
    const old = await ask(step);
    await send("Huỷ chốt đơn");
    const fresh = await ask(step);
    const before = await state();
    assert.equal(before.step, step);
    const legacy = { ...old, callback_data: step === "name" ? BUTTON.profileName : BUTTON.pickup };
    for (const stale of [old, legacy]) {
      const reply = await press(stale);
      assert.deepEqual(await state(), before);
      assert.ok(button(reply, BUTTON.checkout));
      assert.equal(button(reply, "order:"), undefined);
    }
    assert.notEqual(old.callback_data, fresh.callback_data);
    assert.ok(Buffer.byteLength(fresh.callback_data) <= 64);
    await press(fresh);
    const next = await state();
    assert.equal(next.step, step === "fulfillment" ? "name" : "phone");
    assert.equal(next.startedAt, before.startedAt);
    if (step === "name") assert.equal(next.profileOffer, undefined);
    else assert.notEqual(next.profileOffer.token, before.fulfillmentToken);
    assert.equal((await cartOf(id))[0].quantity, 1);
    assert.equal((await services.orderService.getUserOrders(userOf(id))).length, 0);
  });

  test(`prompt: Telegram preserves a replacement draft just before the ${step} write`, async (t) => {
    const { state, press, ask } = await promptSession(index + 2);
    const current = await ask(step);
    const service = services.channelStateService;
    const update = service.update.bind(service);
    const replacement = { step: "fulfillment", startedAt: new Date().toISOString(), cancelToken: require("node:crypto").randomUUID() };
    const hook = t.mock.method(service, "update", async (channel, user, change) => {
      await update(channel, user, () => ({ checkout: replacement }));
      return update(channel, user, change);
    }, { times: 1 });
    const reply = await press(current);
    assert.equal(hook.mock.callCount(), 1);
    assert.deepEqual(await state(), replacement);
    assert.ok(button(reply, BUTTON.checkout));
    assert.equal(button(reply, "order:"), undefined);
  });
}

test("prompt: Telegram rejects a replaced question, even at the same step or at review", async () => {
  const { state, send, ask, press } = await promptSession(5);
  const old = await ask("fulfillment");
  const fresh = button(await send("bỏ mã"), BUTTON.pickup);
  const pending = await state();
  assert.notEqual(old.callback_data, fresh.callback_data);
  await press(old);
  assert.deepEqual(await state(), pending);
  const profile = button(await press(fresh), BUTTON.profileName);
  await press(profile);
  await send("0900000285");
  const review = await state();
  assert.equal(review.step, "review");
  const stale = await press(old);
  assert.deepEqual(await state(), review);
  assert.ok(button(stale, BUTTON.checkout));
  assert.equal(button(stale, "order:"), undefined);
});

test("prompt: Telegram shows the changed profile name before accepting it", async () => {
  const { state, press, ask } = await promptSession(4);
  const old = await ask("name");
  const before = await state();
  const reply = await press(old, "Bình");
  const pending = await state();
  assert.equal(pending.step, "name");
  assert.equal(pending.customerName, undefined);
  assert.equal(pending.startedAt, before.startedAt);
  assert.equal(button(reply, "order:"), undefined);
  assert.match(textOf(reply), /Tên người nhận: Bình/);
  const fresh = button(reply, BUTTON.profileName);
  assert.notEqual(fresh.callback_data, old.callback_data);
  assert.ok(!fresh.callback_data.includes("Bình"));
  await press(old, "Bình");
  assert.deepEqual(await state(), pending);
  await press(fresh, "Bình");
  assert.equal((await state()).customerName, "Bình");
});

async function reviewSession(index) {
  const session = await promptSession(index);
  const { ask, press, send } = session;
  await press(await ask("name"));
  const review = await send("0900000286");
  return { ...session, edit: button(review, "review-edit:"), order: button(review, "order:") };
}

test("review: Telegram old edit and order buttons keep the current delivery and name choices usable", async () => {
  const { id, send, press, state, edit, order } = await reviewSession(6);
  await send("Huỷ chốt đơn");
  const methods = await press({ callback_data: BUTTON.checkout, text: "Chốt đơn" });
  const delivery = button(methods, BUTTON.delivery);
  const tryOld = async () => {
    const before = await state();
    for (const old of [edit, order]) {
      const reply = await press(old);
      assert.match(textOf(reply), /bản xem lại cũ/);
      assert.deepEqual(await state(), before);
      assert.equal(button(reply, "order:"), undefined);
      assert.ok(button(reply, BUTTON.checkout));
    }
  };
  await tryOld();
  const profile = button(await press(delivery), BUTTON.profileName);
  assert.equal((await state()).fulfillment, "delivery");
  await tryOld();
  await press(profile);
  assert.equal((await state()).customerName, "An");
  assert.equal((await state()).step, "phone");
  assert.equal((await cartOf(id))[0].quantity, 1);
  assert.deepEqual(await services.orderService.getUserOrders(userOf(id)), []);
});

// A second update wins. Only the first read is stale, so the real revision check forces a retry.
function interruptReviewWrite(t, patch) {
  const service = services.channelStateService;
  const update = service.update.bind(service);
  let attempts = 0;
  t.mock.method(service, "update", async (channel, user, change) => {
    const before = await service.get(channel, user);
    await update(channel, user, () => patch);
    t.mock.method(service.repository, "getConversationState", async () => before, { times: 1 });
    return update(channel, user, (current) => {
      attempts++;
      return change(current);
    });
  }, { times: 1 });
  return () => assert.equal(attempts, 2, "the write retried on the newer revision");
}

const newDraft = () => ({ step: "fulfillment", startedAt: new Date().toISOString(), cancelToken: require("node:crypto").randomUUID() });

test("review: Telegram a delayed edit cannot overwrite the next checkout on retry", async (t) => {
  const { id, press, state, edit } = await reviewSession(7);
  const menu = await press(edit);
  const rename = buttonsOf(menu).find((entry) => entry.callback_data.endsWith(":name"));
  const replacement = newDraft();
  const interrupted = interruptReviewWrite(t, { checkout: replacement });
  const reply = await press(rename);
  interrupted();
  assert.deepEqual(await state(), replacement);
  assert.ok(button(reply, BUTTON.checkout));
  assert.equal(button(reply, BUTTON.profileName), undefined);
  assert.deepEqual(await services.orderService.getUserOrders(userOf(id)), []);
});

for (const newerReceipt of [false, true]) {
  test(`review: Telegram returns the receipt without losing a newer ${newerReceipt ? "receipt" : "draft"}`, async (t) => {
    const { id, press, state, order } = await reviewSession(newerReceipt ? 9 : 8);
    const token = (await state()).review.token;
    const replacement = newDraft();
    const newer = { token: require("node:crypto").randomUUID(), orderId: "order_later", total: 32000, placedAt: new Date().toISOString() };
    const interrupted = interruptReviewWrite(t, {
      checkout: replacement, ...(newerReceipt ? { lastOrder: newer } : {}),
    });
    const reply = await press(order);
    interrupted();
    assert.match(textOf(reply), /Đặt đơn thành công/);
    const [placed] = await services.orderService.getUserOrders(userOf(id));
    assert.ok(textOf(reply).includes(placed.id.slice(-8).toUpperCase()));
    assert.deepEqual(await state(), replacement);
    const { lastOrder } = await services.channelStateService.get("telegram", userOf(id));
    if (newerReceipt) assert.deepEqual(lastOrder, newer);
    else {
      assert.equal(lastOrder.orderId, placed.id);
      assert.equal(lastOrder.token, token);
      assert.match(textOf(await press(order)), /đã được đặt rồi/);
    }
    assert.deepEqual(await state(), replacement);
    assert.equal((await services.orderService.getUserOrders(userOf(id))).length, 1);
  });
}

async function contactBatch(index, method = BUTTON.delivery) {
  const id = 555000300 + index;
  const send = (...lines) => deliver(lines.map((line) => textUpdate(id, line)));
  const press = (entry) => deliver(rawTap(id, entry.callback_data, entry.text));
  await press(button(await send("Thêm 1 Pepsi"), "confirm:"));
  const methods = await deliver(rawTap(id, BUTTON.checkout, "Chốt đơn"));
  await press(button(methods, method));
  const state = () => services.channelStateService.get("telegram", userOf(id));
  const orders = () => services.orderService.getUserOrders(userOf(id));
  assert.equal((await state()).checkout.step, "name");
  return { id, send, press, state, orders };
}

test("batch: Telegram keeps the explicit delivery details separate and waits for confirmation", async () => {
  const { send, press, state, orders } = await contactBatch(1);
  const before = await state();
  const address = "12 Đường Thử Nghiệm, Phường 4";
  const review = await send("Minh Anh", "0900 000 321", address);
  const current = await state();
  assert.equal(current.checkout.step, "review");
  assert.equal(current.checkout.customerName, "Minh Anh");
  assert.equal(current.checkout.phone, "0900000321");
  assert.equal(current.checkout.address, address);
  assert.equal(current.checkout.cancelToken, before.checkout.cancelToken);
  assert.equal(current.checkout.startedAt, before.checkout.startedAt);
  assert.deepEqual(current.agentUsage, before.agentUsage);
  assert.deepEqual(await orders(), []);
  assert.ok(textOf(review).includes(address));
  const order = button(review, "order:");
  await press(order);
  await press(order);
  const placed = await orders();
  assert.equal(placed.length, 1);
  assert.equal(placed[0].customerName, "Minh Anh");
  assert.equal(placed[0].phone, "0900000321");
  assert.equal(placed[0].shippingAddress.address, address);
  assert.equal(placed[0].total, current.checkout.review.expectedTotal);
});

test("batch: Telegram accepts a multiline pickup without silently keeping a delivery address", async () => {
  const { send, state, orders } = await contactBatch(2, BUTTON.pickup);
  const before = await state();
  const mixed = await send("Minh Anh", "0900000322", "12 Đường Thử Nghiệm");
  assert.equal(button(mixed, "order:"), undefined);
  assert.deepEqual((await state()).checkout, before.checkout);
  const reply = await send("Tên: Minh Anh\r\nSĐT: 0900000322");
  assert.ok(button(reply, "order:"));
  const { checkout } = await state();
  assert.equal(checkout.customerName, "Minh Anh");
  assert.equal(checkout.phone, "0900000322");
  assert.equal(checkout.address, undefined);
  assert.deepEqual(await orders(), []);
});

test("batch: Telegram does not guess between two phones or mix commands into contact details", async () => {
  const { id, send, state, orders } = await contactBatch(3);
  await send("mã TEST20");
  const before = await state();
  assert.equal(before.checkout.promotionCode, "TEST20");
  for (const lines of [
    ["Minh Anh", "0900000323", "0900000324"],
    ["Minh Anh", "bỏ mã TEST20"],
    ["Minh Anh", "Huỷ chốt đơn"],
    ["Minh Anh", "0900000323", "hủy đơn #ABCDE123"],
    ["Minh Anh", "0900000323", "Đặt đơn giúp mình"],
    ["Minh Anh", "0900000323", "2 phần gà rán"],
    ["Minh Anh", "0900000323", "12 Đường Thử Nghiệm", "24 Đường Kiểm Thử"],
    ["Minh Anh", "0900000323", "Địa chỉ: Tòa nhà A", "Địa chỉ: Tòa nhà B"],
    ["Minh Anh", "0900000323", "12 Đường Thử Nghiệm", "0900000324"],
  ]) {
    const reply = await send(...lines);
    assert.match(textOf(reply), /gửi riêng/i);
    assert.equal(button(reply, "order:"), undefined);
    assert.deepEqual((await state()).checkout, before.checkout);
  }
  assert.deepEqual((await state()).agentUsage, before.agentUsage);
  assert.equal((await cartOf(id))[0].quantity, 1);
  assert.deepEqual(await orders(), []);
});

test("batch: Telegram separates a name with Vietnamese accents from the ward", async () => {
  const { send, state, orders } = await contactBatch(8);
  const review = await send("Phương Anh", "0900000328", "12 Đường Thử Nghiệm", "Phường 4");
  assert.ok(button(review, "order:"));
  const { checkout } = await state();
  assert.equal(checkout.customerName, "Phương Anh");
  assert.equal(checkout.address, "12 Đường Thử Nghiệm Phường 4");
  assert.deepEqual(await orders(), []);
});

test("batch: Telegram keeps a separate address when the phone is missing", async () => {
  const { send, state, orders } = await contactBatch(4);
  const address = "12 Đường Thử Nghiệm";
  await send("Minh Anh", address);
  const { checkout } = await state();
  assert.equal(checkout.customerName, "Minh Anh");
  assert.equal(checkout.address, address);
  assert.equal(checkout.step, "phone");
  assert.equal(checkout.phone, undefined);
  assert.ok(button(await send("0900000324"), "order:"));
  assert.deepEqual(await orders(), []);
});

test("batch: Telegram address lines cannot absorb a promo command or a second phone", async () => {
  const { send, state, orders } = await contactBatch(5);
  await send("Minh Anh");
  await send("0900000325");
  const { checkout } = await state();
  assert.equal(checkout.step, "address");
  for (const extra of ["bỏ mã TEST20", "0900000326"]) {
    const reply = await send("12 Đường Thử Nghiệm", extra);
    assert.match(textOf(reply), /gửi riêng/i);
    assert.deepEqual((await state()).checkout, checkout);
    assert.equal(button(reply, "order:"), undefined);
  }
  assert.ok(button(await send("12 Đường Thử Nghiệm", "Phường 4, Biên Hòa"), "order:"));
  assert.equal((await state()).checkout.address, "12 Đường Thử Nghiệm Phường 4, Biên Hòa");
  assert.deepEqual(await orders(), []);
});

test("batch: Telegram retries on the current draft before writing contact details", async (t) => {
  const { send, state, orders } = await contactBatch(6);
  const replacement = newDraft();
  const interrupted = interruptReviewWrite(t, { checkout: replacement });
  const reply = await send("Minh Anh", "0900000326", "12 Đường Thử Nghiệm");
  interrupted();
  assert.deepEqual((await state()).checkout, replacement);
  assert.ok(button(reply, BUTTON.checkout));
  assert.equal(button(reply, "order:"), undefined);
  assert.deepEqual(await orders(), []);
});

test("batch: Telegram accepts phone and delivery address together at the phone step", async () => {
  const { send, state, orders } = await contactBatch(7);
  await send("Minh Anh");
  assert.equal((await state()).checkout.step, "phone");
  const reply = await send("0900000327", "Địa chỉ: 12 Đường Thử Nghiệm");
  assert.ok(reply.some((body) => body.reply_markup?.remove_keyboard));
  assert.ok(button(reply, "order:"));
  const { checkout } = await state();
  assert.equal(checkout.phone, "0900000327");
  assert.equal(checkout.address, "12 Đường Thử Nghiệm");
  assert.deepEqual(await orders(), []);
});

for (const [index, fields] of [
  "Minh Anh, 0900 000 312, 12 Đường Thử Nghiệm, Phường 4",
  "Tên: Minh Anh, SĐT: 0900000312, Địa chỉ: 12 Đường Thử Nghiệm, Phường 4",
  "Minh Anh 0900000312 Địa chỉ: 12 Đường Thử Nghiệm, Phường 4",
].entries()) {
  test(`inline: Telegram splits contact format ${index + 1} without losing address punctuation`, async () => {
    const { send, state, press, orders } = await contactBatch(10 + index);
    const before = await state();
    const reply = await send(fields);
    const current = await state();
    assert.equal(current.checkout.step, "review");
    assert.equal(current.checkout.customerName, "Minh Anh");
    assert.equal(current.checkout.phone, "0900000312");
    assert.equal(current.checkout.address, "12 Đường Thử Nghiệm, Phường 4");
    assert.equal(current.checkout.cancelToken, before.checkout.cancelToken);
    assert.equal(current.checkout.startedAt, before.checkout.startedAt);
    assert.deepEqual(current.agentUsage, before.agentUsage);
    assert.deepEqual(await orders(), []);
    await press(button(reply, "order:"));
    const placed = await orders();
    assert.equal(placed.length, 1);
    assert.equal(placed[0].customerName, "Minh Anh");
    assert.equal(placed[0].phone, "0900000312");
    assert.equal(placed[0].shippingAddress.address, current.checkout.address);
  });
}

test("inline: Telegram refuses ambiguous or mixed details locally and keeps the prompt", async () => {
  const { id, send, state, orders } = await contactBatch(13);
  const before = await state();
  for (const line of [
    // The privacy gate masks the phone and house number together as a possible ID.
    "Minh Anh 0900000312 12 Đường Thử Nghiệm, Phường 4",
    "Minh Anh, 0900000313, 0900000314",
    "Minh Anh, SĐT: 09012",
    "Thêm 1 Pepsi, 0900000313",
    "Thêm 1 Pepsi giao tới 12 Đường Thử Nghiệm",
    "Minh Anh, 0900000313, bỏ mã TEST20",
    "Minh Anh, 0900000313, 12 Đường Thử Nghiệm, thêm 1 Pepsi",
    "Minh Anh, 0900000313, 12 Đường Thử Nghiệm thêm 1 Pepsi",
  ]) {
    const reply = await send(line);
    assert.match(textOf(reply), /gửi riêng/i);
    assert.equal(button(reply, "confirm:"), undefined);
    assert.equal(button(reply, "order:"), undefined);
    assert.deepEqual((await state()).checkout, before.checkout);
    assert.deepEqual((await state()).agentUsage, before.agentUsage);
  }
  assert.equal((await cartOf(id))[0].quantity, 1);
  assert.deepEqual(await orders(), []);
  const reply = await send("Minh Anh 0900000313");
  assert.equal(button(reply, "order:"), undefined);
  const awaitingAddress = (await state()).checkout;
  assert.equal(awaitingAddress.customerName, "Minh Anh");
  assert.equal(awaitingAddress.phone, "0900000313");
  assert.equal(awaitingAddress.step, "address");
  for (const line of ["0900000314", "SĐT: 0900000314", "12 Đường Thử Nghiệm, 0900000314", "Thêm 1 Pepsi giao tới 12 Đường Thử Nghiệm", "12 Đường Thử Nghiệm, thêm 1 Pepsi"]) {
    assert.equal(button(await send(line), "order:"), undefined);
    assert.deepEqual((await state()).checkout, awaitingAddress);
  }
  assert.ok(button(await send("Địa chỉ: 12 Đường Thử Nghiệm, Phường 4"), "order:"));
  assert.equal((await state()).checkout.address, "12 Đường Thử Nghiệm, Phường 4");
  assert.deepEqual((await state()).agentUsage, before.agentUsage);
});

test("inline: Telegram keeps a Vietnamese family name and separates a one-digit house number", async () => {
  const { send, state, orders } = await contactBatch(17);
  const review = await send("Dương Minh Anh 0900000317 5 Đường Thử Nghiệm");
  assert.ok(button(review, "order:"));
  const { checkout } = await state();
  assert.equal(checkout.customerName, "Dương Minh Anh");
  assert.equal(checkout.phone, "0900000317");
  assert.equal(checkout.address, "5 Đường Thử Nghiệm");
  assert.deepEqual(await orders(), []);
});

test("inline: Telegram a cart change at the name step waits for approval and preserves checkout", async () => {
  const { id, send, state, press, orders } = await contactBatch(14);
  const before = (await state()).checkout;
  const remove = await send("Bỏ Pepsi khỏi giỏ");
  assert.ok(button(remove, "confirm:"));
  assert.deepEqual((await state()).checkout, before);
  assert.equal((await cartOf(id))[0].quantity, 1);
  await press(button(remove, "skip:"));
  const add = await send("Thêm 1 Pepsi");
  assert.deepEqual((await state()).checkout, before);
  assert.equal((await cartOf(id))[0].quantity, 1);
  await press(button(add, "confirm:"));
  assert.equal((await cartOf(id))[0].quantity, 2);
  assert.deepEqual((await state()).checkout, before);
  const review = await send("Minh Anh, 0900000314, 12 Đường Thử Nghiệm");
  assert.match(textOf(review), /2 × Pepsi/);
  assert.ok(button(review, "order:"));
  assert.deepEqual(await orders(), []);
});

test("inline: Telegram cart requests at the address step never submit the order or change the draft", async () => {
  const { id, send, press, state, orders } = await contactBatch(18);
  await send("Minh Anh, 0900000318");
  const before = (await state()).checkout;
  assert.equal(before.step, "address");
  const cart = await send("Xem giỏ hàng");
  assert.match(textOf(cart), /Pepsi/i);
  assert.equal(button(cart, "order:"), undefined);
  assert.deepEqual((await state()).checkout, before);
  for (const line of ["Xóa toàn bộ giỏ hàng", "Thêm 1 Pepsi vào giỏ hàng", "Xóa Pepsi trong giỏ"]) {
    const reply = await send(line);
    assert.ok(button(reply, "confirm:"));
    assert.equal(button(reply, "order:"), undefined);
    assert.equal((await cartOf(id))[0].quantity, 1);
    await press(button(reply, "skip:"));
    assert.deepEqual((await state()).checkout, before);
  }
  assert.equal((await cartOf(id))[0].quantity, 1);
  assert.deepEqual(await orders(), []);
});

test("inline: Telegram changing a dish while entering the address never fills the address", async () => {
  const { id, send, press, state, orders } = await contactBatch(15);
  await send("Minh Anh");
  await send("0900000315");
  const before = (await state()).checkout;
  assert.equal(before.step, "address");
  const swap = await send("Đổi Pepsi sang khoai tây chiên");
  assert.equal(button(swap, "order:"), undefined);
  assert.deepEqual((await state()).checkout, before);
  assert.match((await cartOf(id))[0].nameSnapshot, /Pepsi/);
  await press(button(swap, "confirm:"));
  assert.deepEqual((await state()).checkout, before);
  const review = await send("12 Đường Thử Nghiệm, Phường 4");
  assert.ok(button(review, "order:"));
  assert.match(textOf(review), /Khoai Tây Chiên/i);
  assert.equal((await state()).checkout.address, "12 Đường Thử Nghiệm, Phường 4");
  assert.deepEqual(await orders(), []);
});

test("inline: Telegram can change the cart at the phone step and resume with a labelled number", async () => {
  const { send, press, state, orders } = await contactBatch(16);
  await send("Minh Anh");
  const before = (await state()).checkout;
  assert.equal(before.step, "phone");
  const add = await send("Thêm 1 Pepsi");
  assert.ok(button(add, "confirm:"));
  assert.deepEqual((await state()).checkout, before);
  await press(button(add, "skip:"));
  const review = await send("SĐT: 0900000316, Địa chỉ: 12 Đường Thử Nghiệm");
  assert.ok(button(review, "order:"));
  assert.ok(review.some((body) => body.reply_markup?.remove_keyboard));
  assert.equal((await state()).checkout.phone, "0900000316");
  assert.deepEqual(await orders(), []);
});

test("vi: Telegram keeps action words out of the name and address until the customer supplies both", async () => {
  const { send, press, state, orders } = await contactBatch(20);
  const checkPrompt = async (step) => {
    const before = await state();
    assert.equal(before.checkout.step, step);
    const missing = { name: "tên người nhận", phone: "số điện thoại", address: "địa chỉ giao hàng" };
    for (const line of ["Đặt đơn giúp mình", "Chốt đơn", "Xác nhận", "Sửa thông tin", "Xem thực đơn", "Tăng số lượng", "OK"]) {
      const reply = await send(line);
      assert.ok(textOf(reply).includes(missing[step]), line);
      assert.equal(button(reply, "order:"), undefined, line);
      assert.equal(button(reply, "confirm:"), undefined, line);
      assert.deepEqual((await state()).checkout, before.checkout, line);
      assert.deepEqual((await state()).agentUsage, before.agentUsage, line);
    }
    assert.deepEqual(await orders(), []);
  };
  await checkPrompt("name");
  await send("Tăng Minh Anh");
  if ((await state()).checkout.step === "phone") {
    await checkPrompt("phone");
    await send("0900000320");
  }
  await checkPrompt("address");
  const address = "12 Phan Đình Phùng, Phường 4";
  const before = await state();
  const review = await send(address);
  assert.ok(button(review, "order:"));
  assert.equal((await state()).checkout.address, address);
  assert.deepEqual((await state()).agentUsage, before.agentUsage);
  assert.deepEqual(await orders(), []);
  await press(button(review, "order:"));
  const placed = await orders();
  assert.equal(placed.length, 1);
  assert.equal(placed[0].customerName, "Tăng Minh Anh");
  assert.equal(placed[0].shippingAddress.address, address);
});

for (const [index, [name, address]] of [
  ["Ngô Minh An", "10 Lý Thường Kiệt, Phường 4"],
  ["Huy Hoàng", "22 Phan Chu Trinh"],
  ["Tăng Minh Anh", "Tầng 2, Tòa nhà Thử Nghiệm"],
  ["tăng minh anh", "12 phan đình phùng, phường 4"],
  ["ngô minh an", "10 lý thường kiệt"],
  ["Ngô Huy", "Tầng 2, 15 Phan Đình Phùng"],
].entries()) {
  test("vi: Telegram separates Vietnamese names and streets from commands " + index, async () => {
    const { send, state, orders } = await contactBatch(21 + index);
    const before = await state();
    const fields = [name, "0900000321", address];
    const reply = index === 0 ? await send(fields.join(", ").normalize("NFD")) : await send(...fields);
    assert.ok(button(reply, "order:"));
    const current = await state();
    assert.equal(current.checkout.customerName, name);
    assert.equal(current.checkout.phone, fields[1]);
    assert.equal(current.checkout.address, address);
    assert.deepEqual(current.agentUsage, before.agentUsage);
    assert.deepEqual(await orders(), []);
  });
}

test("vi: Telegram does not mistake quantities or a mixed request for a street", async () => {
  const { send, state, orders } = await contactBatch(27);
  await send("Minh Anh, 0900000324");
  const before = await state();
  assert.equal(before.checkout.step, "address");
  for (const line of [
    "12 Phan Đình Phùng, đặt đơn giúp mình", "10 Lý Thường Kiệt, thêm 1 Pepsi",
    "2 phần gà rán", "2 ly Pepsi", "2 phan ga ran", "2 Phan Ga Ran", "2 Phan Ga Ran, Phường 4", "Tầng 2, 2 phần gà rán",
  ]) {
    const reply = await send(line);
    assert.equal(button(reply, "order:"), undefined);
    assert.deepEqual((await state()).checkout, before.checkout);
  }
  assert.deepEqual(await orders(), []);
});

// Real names and places whose unaccented form looks like a cart word ("đối" / "đổi", "tầng" / "tăng", "bờ" / "bỏ").
test("contact: Telegram keeps real addresses that only resemble a cart request", async () => {
  const { send, press, state, orders } = await contactBatch(50);
  await send("Minh Anh, 0900000350");
  const usage = (await state()).agentUsage;
  for (const address of [
    "đối diện chợ Tân Phong, Biên Hòa", "12 Trần Phú, đối diện Vincom", "12 Tran Phu, doi dien Vincom",
    "Đội 3, thôn Bình Minh, xã An Phước", "12 Bình Minh, đội 3, xã An Phước", "Tầng trệt tòa nhà Pegasus, Biên Hòa",
    "toa nha pegasus, tang 3, phong 305", "Bồ Đề, Long Biên, Hà Nội", "Bờ kè Nguyễn Văn Trị, Biên Hòa",
    "5 Phan Trung, Biên Hòa", "10 ly thuong kiet, bien hoa", "12 phan dinh phung bien hoa",
    "3 Ga Biên Hòa, phường Trung Dũng", "Tòa nhà Pegasus, tầng trệt", "12 Trần Phú, giao hàng ở cổng sau", "12 Trần Phú, bỏ ở bảo vệ",
  ]) {
    for (const line of [address, "Địa chỉ: " + address]) {
      const review = await send(line);
      const { checkout, agentUsage } = await state();
      assert.equal(checkout.address, address, line);
      assert.deepEqual(agentUsage, usage, line);
      assert.ok(button(review, "order:"), line);
      const menu = await press(button(review, "review-edit:"));
      await press(buttonsOf(menu).find((entry) => entry.callback_data.endsWith(":address")));
      assert.equal((await state()).checkout.step, "address");
    }
  }
  assert.deepEqual(await orders(), []);
});

test("contact: Telegram reads a landmark after the phone as the address, and an unaccented street behind a label", async () => {
  const { send, state } = await contactBatch(53);
  await send("Minh Anh, 0900000353, đối diện chợ Tân Phong");
  const { checkout } = await state();
  assert.equal(checkout.customerName, "Minh Anh");
  assert.equal(checkout.address, "đối diện chợ Tân Phong");
  const other = await contactBatch(54);
  await other.send("Minh Anh, 0900000354");
  await other.send("Địa chỉ: 5 phan trung, bien hoa");
  assert.equal((await other.state()).checkout.address, "5 phan trung, bien hoa");
});

test("contact: Telegram keeps short real names that only resemble a cart request", async () => {
  const { send, press, state } = await contactBatch(51, BUTTON.pickup);
  await send("Minh Anh, 0900000351");
  const rename = async (line) => {
    const review = (await state()).checkout.review;
    assert.ok(review, line);
    await press({ callback_data: BUTTON.reviewEdit(review.token, "name"), text: "Đổi tên người nhận" });
    return send(line);
  };
  for (const name of ["Bơ", "Bo", "Đôi", "Tăng Bảo", "Tặng Lan", "Bố Nam", "Đội Kỹ Thuật"]) {
    for (const line of [name, "Tên: " + name]) {
      await rename(line);
      assert.equal((await state()).checkout.customerName, name, line);
    }
  }
});

test("contact: Telegram still never stores a cart request as an address, even with a label", async () => {
  const { id, send, state, orders } = await contactBatch(52);
  await send("Minh Anh, 0900000352");
  const before = (await state()).checkout;
  for (const line of [
    "đổi địa chỉ giao hàng", "tăng Pepsi lên 2", "tang 2 pepsi giup minh", "doi 2 pepsi sang 7up", "khoan đã, đợi chút",
    "2 ly nước cam", "2 ly nuoc cam", "12 Trần Phú, tăng 2 Pepsi", "12 Tran Phu, tang 2 pepsi", "12 Trần Phú, bỏ Pepsi",
    "Địa chỉ: thêm 1 Pepsi", "Địa chỉ: 12 Trần Phú, thêm 1 Pepsi", "Địa chỉ: đặt đơn giúp mình",
  ]) {
    const reply = await send(line);
    assert.equal(button(reply, "order:"), undefined, line);
    assert.deepEqual((await state()).checkout, before, line);
  }
  assert.equal((await cartOf(id))[0].quantity, 1);
  assert.deepEqual(await orders(), []);
});

for (const [index, line] of [
  "2 người ăn gì?", "Kiểm tra đơn hàng", "Địa chỉ: Có combo nào ngon không?",
].entries()) {
  test("address intent: Telegram stays at the address prompt for a question " + index, async () => {
    const { send, state, orders } = await contactBatch(60 + index);
    await send("Minh Anh, 0900000352");
    const before = await state();
    assert.equal(before.checkout.step, "address");
    const reply = await send(line);
    assert.equal(button(reply, "order:"), undefined);
    assert.match(textOf(reply), /địa chỉ giao hàng/i);
    assert.deepEqual((await state()).checkout, before.checkout);
    assert.deepEqual((await state()).agentUsage, before.agentUsage);
    assert.ok(button(await send("12 Phan Đình Phùng, Phường 4"), "order:"));
    assert.deepEqual(await orders(), []);
  });
}

for (const [index, [line, address]] of [
  ["Giao tới 32 Đường Thử Nghiệm", "32 Đường Thử Nghiệm"],
  ["Đối diện chợ Tân Phong", "Đối diện chợ Tân Phong"],
  ["12/3 Đường Thử Nghiệm", "12/3 Đường Thử Nghiệm"],
  ["Số 24B/2/6A lê lợi, phường 4", "Số 24B/2/6A lê lợi, phường 4"],
  ["Giao cho mình ở 32 Đường Thử Nghiệm", "32 Đường Thử Nghiệm"],
  ["ship giup em den 12/3 le loi", "12/3 le loi"],
  ["Đổi sang 32 Đường Thử Nghiệm", "32 Đường Thử Nghiệm"],
  ["Mình muốn đổi sang 12/3 đường thử nghiệm", "12/3 đường thử nghiệm"],
].entries()) {
  test("address intent: Telegram confirms only the revised destination " + index, async () => {
    const { id, send, press, state, orders } = await contactBatch(70 + index);
    const old = button(await send("Minh Anh, 0900000352, 12 Đường Thử Nghiệm"), "order:");
    const before = await state();
    const reply = await send(line);
    const after = await state();
    assert.deepEqual(after.agentUsage, before.agentUsage);
    const session = await services.sessionService.getActiveSession(userOf(id));
    assert.ok(!JSON.stringify(await services.sessionService.getConversationContext(session.id)).includes(address));
    assert.equal(after.checkout.address, address);
    for (const key of ["customerName", "phone", "startedAt", "cancelToken"])
      assert.equal(after.checkout[key], before.checkout[key]);
    assert.equal(after.checkout.review.expectedTotal, before.checkout.review.expectedTotal);
    assert.ok(textOf(reply).includes("Giao tới: " + address));
    const current = button(reply, "order:");
    assert.ok(current);
    assert.notEqual(current.callback_data, old.callback_data);
    assert.match(textOf(await press(old)), /bản xem lại cũ/i);
    assert.deepEqual(await orders(), []);
    await press(current);
    await press(current);
    const placed = await orders();
    assert.equal(placed.length, 1);
    assert.equal(placed[0].shippingAddress.address, address);
  });
}

test("address intent: Telegram asks for a single destination and retires the old order button", async () => {
  const { id, send, press, state, orders } = await contactBatch(67);
  await send("Minh Anh, 0900000352");
  const before = await state();
  for (const line of [
    "12/3 Đường Thử Nghiệm hay 26 Đường Khác", "Giao cho em ở chỗ cũ",
    "Địa chỉ: 12/3 Lê Lợi hoặc 15 Lê Lợi", "12/3 giao lúc 10 giờ",
  ]) {
    assert.equal(button(await send(line), "order:"), undefined);
    assert.deepEqual((await state()).checkout, before.checkout);
  }
  const review = await send("Giao giúp mình tới 12/3 Đường Thử Nghiệm");
  const old = button(review, "order:");
  assert.ok(old);
  const original = (await state()).checkout;
  assert.equal(original.address, "12/3 Đường Thử Nghiệm");
  const session = await services.sessionService.getActiveSession(userOf(id));
  const history = () => services.sessionService.getConversationContext(session.id);
  const initialHistory = await history();
  for (const line of [
    "Giao tới 32 Đường Thử Nghiệm hay 12 Đường Khác", "Đổi sang 12/3 Đường Khác hay 14/5 Lê Lợi",
    "Thêm 1 Pepsi, giao cho mình ở 32 Đường Thử Nghiệm", "Thêm 1 Pepsi giao giúp em tới 12/3 Lê Lợi",
    "32 nguyễn ái quốc", "Đừng giao cho mình ở 12/3 Đường Khác", "Giao cho em ở 12/3 Đường Khác?",
    "Đừng đổi sang 12/3 Đường Khác", "12/3 giao lúc 10 giờ", "Thêm 1 Pepsi, 12/3 Đường Khác",
  ]) {
    const token = (await state()).checkout.review.token;
    const reply = await send(line);
    if (line.includes(" hay ")) assert.match(textOf(reply), /một địa chỉ nhận hàng/);
    assert.equal(button(reply, "order:"), undefined);
    assert.equal(button(reply, "confirm:"), undefined);
    const current = await state();
    assert.equal(current.checkout.address, original.address);
    assert.notEqual(current.checkout.review.token, token);
    assert.deepEqual(current.agentUsage, before.agentUsage);
    assert.deepEqual(await history(), initialHistory);
  }
  await press(old);
  assert.deepEqual(await orders(), []);
  assert.equal((await cartOf(id))[0].quantity, 1);
});

test("mixed delivery: Telegram separates cart commands before and after the address", async () => {
  const { id, send, press, state, orders } = await contactBatch(98);
  const messages = [
    "Giao tới 24 Lê Lợi rồi đổi Pepsi thành 7Up lon",
    "Địa chỉ: 24 Lê Lợi và đổi Pepsi sang 7Up lon",
    "Giao ở 24 Lê Lợi, đổi Pepsi thành 7Up lon nha",
    "Đổi Pepsi thành 7Up lon rồi giao 24 Lê Lợi",
    "Đổi Pepsi qua 7Up lon rồi giao 24 Lê Lợi",
    "Đổi Pepsi lấy 7Up lon rồi giao 24 Lê Lợi",
    "Thêm 1 Pepsi rồi giao 24 Lê Lợi",
    "Giảm Pepsi bớt 1 rồi giao 24 Lê Lợi",
    "Bỏ Pepsi rồi giao 24 Lê Lợi",
    "Đổi Pepsi thành 7Up lon, giao đến 24 Lê Lợi",
    "Giao 24 Lê Lợi, đổi Pepsi sang 7Up lon",
    "Đổi pepsi thành 7up lon rồi ship 24 Lê Lợi",
    "24 Lê Lợi thêm Pepsi",
    "Bạn ơi thêm 1 Pepsi rồi giao 24 Lê Lợi",
    "Giao tới 24 Lê Lợi rồi bỏ Milo",
  ];
  const session = await services.sessionService.getActiveSession(userOf(id));
  const history = () => services.sessionService.getConversationContext(session.id);
  const initialHistory = await history();
  const initialCart = await cartOf(id);
  const usage = (await state()).agentUsage;
  await send("Minh Anh, 0900000398");
  const waiting = (await state()).checkout;
  assert.equal(waiting.step, "address");
  const checkPrivate = async (line) => {
    const reply = await send(line);
    const current = await state();
    assert.equal(button(reply, "order:"), undefined, line);
    assert.equal(button(reply, "confirm:"), undefined, line);
    assert.match(textOf(reply), /gửi riêng/i, line);
    assert.deepEqual(current.agentUsage, usage, line);
    assert.deepEqual(await history(), initialHistory, line);
    assert.deepEqual(await cartOf(id), initialCart, line);
    return current.checkout;
  };
  for (const line of messages) assert.deepEqual(await checkPrivate(line), waiting, line);

  const old = button(await send("12 Đường Thử Nghiệm"), "order:");
  assert.ok(old);
  for (const line of messages) {
    const prior = (await state()).checkout;
    const current = await checkPrivate(line);
    assert.notEqual(current.review.token, prior.review.token, line);
    assert.deepEqual(current, { ...prior, review: { ...prior.review, token: current.review.token } }, line);
  }
  await press(old);
  assert.deepEqual(await orders(), []);
  const address = "24 Lê Lợi, phường Tăng Nhơn Phú, tầng 2, bỏ ở bảo vệ";
  const fresh = button(await send("Giao tới " + address), "order:");
  assert.ok(fresh);
  assert.deepEqual(await orders(), []);
  await press(fresh);
  assert.deepEqual((await orders()).map((order) => order.shippingAddress.address), [address]);
});

test("mixed swap: Telegram keeps delivery details out of the agent and retires the order button", async () => {
  const { id, send, press, state, orders } = await contactBatch(95);
  const old = button(await send("Minh Anh, 0900000395, 12 Đường Thử Nghiệm"), "order:");
  assert.ok(old);
  const session = await services.sessionService.getActiveSession(userOf(id));
  const history = () => services.sessionService.getConversationContext(session.id);
  const before = await history();
  const cart = await cartOf(id);
  const usage = (await state()).agentUsage;
  for (const line of [
    "Đổi Pepsi thành 7Up lon rồi giao 24 Lê Lợi",
    "Đổi Pepsi sang khoai tây chiên, mình ở 24 Lê Lợi",
    "Doi Pepsi sang 7Up lon ship 24 Le Loi nha",
    "Bạn đổi Pepsi sang khoai tây chiên rồi giao 24 Lê Lợi nhé",
    "Đổi Pepsi sang 7Up lon\nGiao 24 Lê Lợi",
    "Đổi Pepsi sang khoai tây chiên gửi về 24/3 Lê Lợi giúp mình nhé!",
  ]) {
    const prior = (await state()).checkout;
    const reply = await send(line);
    const current = (await state()).checkout;
    assert.deepEqual(await history(), before, line);
    assert.deepEqual((await state()).agentUsage, usage, line);
    assert.match(textOf(reply), /gửi riêng/i, line);
    assert.equal(button(reply, "confirm:"), undefined, line);
    assert.equal(button(reply, "order:"), undefined, line);
    assert.notEqual(current.review.token, prior.review.token, line);
    assert.deepEqual(current, { ...prior, review: { ...prior.review, token: current.review.token } }, line);
  }
  await press(old);
  assert.deepEqual(await orders(), []);
  assert.deepEqual(await cartOf(id), cart);
  const fresh = button(await send("Địa chỉ mới: 24/3 Đường Thử Nghiệm"), "order:");
  assert.ok(fresh);
  assert.deepEqual(await orders(), []);
  await press(fresh);
  assert.deepEqual((await orders()).map((order) => order.shippingAddress.address), ["24/3 Đường Thử Nghiệm"]);
});

test("mixed swap: Telegram accepts polite item-only swaps while waiting for an address", async () => {
  const { id, send, press, state, orders } = await contactBatch(96);
  await send("Minh Anh, 0900000396");
  const waiting = (await state()).checkout;
  assert.equal(waiting.step, "address");
  const before = await state();
  const mixed = await send("Đổi Pepsi thành 7Up lon rồi giao 24 Lê Lợi");
  assert.equal(button(mixed, "confirm:"), undefined);
  assert.equal(button(mixed, "order:"), undefined);
  assert.deepEqual((await state()).agentUsage, before.agentUsage);
  assert.deepEqual((await state()).checkout, waiting);
  for (const suffix of ["nha", "giúp mình nhé"]) {
    const reply = await send("Đổi Pepsi sang khoai tây chiên " + suffix);
    assert.ok(button(reply, "confirm:"), suffix);
    assert.equal(button(reply, "order:"), undefined);
    assert.match((await cartOf(id))[0].nameSnapshot, /Pepsi/);
    await press(button(reply, "skip:"));
    assert.deepEqual((await state()).checkout, waiting);
  }
  assert.deepEqual(await orders(), []);
});

test("mixed swap: Telegram keeps bare quantity corrections separate from delivery instructions", async () => {
  const { id, send, press, state, orders } = await contactBatch(97);
  await send("Minh Anh, 0900000397, 12 Đường Thử Nghiệm");
  const original = (await state()).checkout;
  for (const quantity of ["mười hai", "100"]) {
    const reply = await send("Đổi Pepsi thành " + quantity);
    assert.ok(button(reply, "confirm:"), quantity);
    assert.equal(button(reply, "order:"), undefined);
    assert.equal((await cartOf(id))[0].quantity, 1);
    await press(button(reply, "skip:"));
    assert.deepEqual((await state()).checkout, original);
  }
  assert.deepEqual(await orders(), []);
});

test("address intent: Telegram still routes a drink substitution to the agent", async () => {
  const { send, state, orders } = await contactBatch(68);
  await send("Minh Anh, 0900000352, 12/3 Đường Thử Nghiệm");
  const before = await state();
  assert.equal(before.checkout.step, "review");
  const reply = await send("Đổi Pepsi sang 7Up");
  const after = await state();
  assert.notDeepEqual(after.agentUsage, before.agentUsage);
  assert.deepEqual(after.checkout, before.checkout);
  assert.equal(button(reply, "order:"), undefined);
  assert.deepEqual(await orders(), []);
});

test("address intent: Telegram rejects questions in a batch and keeps mixed directions private", async () => {
  const { send, state, press, orders } = await contactBatch(65);
  const before = await state();
  for (const line of ["2 nguoi an gi", "Địa chỉ: Kiểm tra đơn hàng", "Địa chỉ: Có combo nào ngon không?"]) {
    const reply = await send("Minh Anh, 0900000352, " + line);
    assert.equal(button(reply, "order:"), undefined);
    assert.deepEqual((await state()).checkout, before.checkout);
  }
  const old = button(await send("Minh Anh, 0900000352, Địa chỉ: Giao tới 12 Đường Thử Nghiệm"), "order:");
  assert.equal((await state()).checkout.address, "12 Đường Thử Nghiệm");
  for (const line of [
    "Giao tới 32 Đường Thử Nghiệm, thêm 1 Pepsi", "Thêm 1 Pepsi giao tới 32 Đường Thử Nghiệm",
    "Đối diện chợ Tân Phong?", "Đổi địa chỉ thành 2 người ăn gì", "Địa chỉ: Kiểm tra đơn hàng",
    "Giao tới chỗ như hôm trước", "Giao hàng đến mấy giờ", "Giao tới 32 Đường Thử Nghiệm hoặc 12 Đường Khác",
  ]) {
    const previous = (await state()).checkout;
    const reply = await send(line);
    assert.equal(button(reply, "order:"), undefined);
    assert.equal(button(reply, "confirm:"), undefined);
    const after = await state();
    assert.deepEqual(after.agentUsage, before.agentUsage);
    assert.equal(after.checkout.address, previous.address);
    assert.notEqual(after.checkout.review.token, previous.review.token);
  }
  await press(old);
  assert.deepEqual(await orders(), []);
});

test("address intent: Telegram does not switch pickup to delivery on a typed destination", async () => {
  const { send, state, press, orders } = await contactBatch(66, BUTTON.pickup);
  const old = button(await send("Minh Anh, 0900000352"), "order:");
  const before = await state();
  const reply = await send("Giao hàng đến 32 Đường Thử Nghiệm");
  assert.match(textOf(reply), /nhận tại quán/i);
  await press(old);
  const after = await state();
  assert.equal(after.checkout.fulfillment, "pickup");
  assert.equal(after.checkout.address, undefined);
  assert.deepEqual(after.agentUsage, before.agentUsage);
  assert.deepEqual(await orders(), []);
});

test("location change: Telegram asks for an address instead of saving a change of location", async () => {
  const { send, state, orders } = await contactBatch(90);
  const initial = await state();
  const hint = "mình đang ở chỗ khác rồi bạn ơi";
  for (const parts of [
    ["Minh Anh, 0900000390, Địa chỉ: " + hint],
    ["Minh Anh", "0900000390", "Địa chỉ: qua nhà bạn mình nha"],
  ]) {
    assert.equal(button(await send(...parts), "order:"), undefined);
    assert.deepEqual((await state()).checkout, initial.checkout);
  }
  await send("Minh Anh, 0900000390");
  const before = await state();
  assert.equal(before.checkout.step, "address");
  for (const line of [
    hint, "Địa chỉ: " + hint, "qua nhà bạn mình nha", "mình chuyển chỗ rồi",
    "minh dang o noi khac roi", "đổi chỗ khác giúp mình", "Giao chỗ khác được không",
    "mình không ở đó nữa", "mình không ở địa chỉ đó nữa", "chuyển địa điểm giao hàng",
  ]) {
    const reply = await send(line);
    assert.equal(button(reply, "order:"), undefined);
    assert.match(textOf(reply), /địa chỉ giao hàng/i);
    assert.deepEqual((await state()).checkout, before.checkout);
    assert.deepEqual((await state()).agentUsage, before.agentUsage);
  }
  const address = "12/3 Đường Chợ Mới, Phường 4";
  assert.ok(button(await send(address), "order:"));
  assert.equal((await state()).checkout.address, address);
  assert.deepEqual(await orders(), []);
});

test("location change: Telegram keeps an incomplete move private and confirms only the new address", async () => {
  const { id, send, press, state, orders } = await contactBatch(91);
  const address = "12 Đường Thử Nghiệm, Phường 4";
  const old = button(await send("Minh Anh, 0900000391, " + address), "order:");
  const before = await state();
  const session = await services.sessionService.getActiveSession(userOf(id));
  const history = () => services.sessionService.getConversationContext(session.id);
  const previous = await history();
  let edit;
  let firstEdit;
  for (const line of [
    "mình đang ở chỗ khác rồi bạn ơi", "đổi chỗ khác giúp mình", "qua nhà bạn mình nha",
    "minh dang o noi khac roi", "Mình chuyển chỗ rồi".normalize("NFD"),
    "mình đang ở chỗ khác rồi, thêm 1 Pepsi", "Giao chỗ khác được không",
    "mình muốn đổi nơi nhận", "chuyển địa điểm giao hàng", "mình không ở đó nữa",
  ]) {
    const prior = (await state()).checkout;
    const reply = await send(line);
    const now = await state();
    assert.deepEqual(now.agentUsage, before.agentUsage);
    assert.deepEqual(await history(), previous);
    assert.notEqual(now.checkout.review.token, prior.review.token);
    assert.deepEqual(now.checkout, { ...prior, review: { ...prior.review, token: now.checkout.review.token } });
    assert.ok(textOf(reply).includes(address));
    assert.match(textOf(reply), /địa chỉ mới/i);
    assert.equal(button(reply, "order:"), undefined);
    assert.equal(button(reply, "confirm:"), undefined);
    edit = button(reply, BUTTON.reviewEdit(now.checkout.review.token, "address"));
    assert.ok(edit);
    firstEdit ??= edit;
  }
  assert.equal((await cartOf(id))[0].quantity, 1);
  const latest = (await state()).checkout;
  await press(firstEdit);
  assert.deepEqual((await state()).checkout, latest);
  await press(old);
  assert.deepEqual(await orders(), []);
  await press(edit);
  assert.equal((await state()).checkout.step, "address");
  const updated = "23/5 Đường Thử Nghiệm, Phường 3";
  const review = await send(updated);
  const current = button(review, "order:");
  assert.ok(current);
  assert.ok(textOf(review).includes(updated));
  assert.deepEqual(await history(), previous);
  assert.deepEqual((await state()).agentUsage, before.agentUsage);
  await press(old);
  assert.deepEqual(await orders(), []);
  await press(current);
  await press(current);
  assert.deepEqual((await orders()).map((order) => order.shippingAddress.address), [updated]);
});

test("location change: Telegram clarifies rejected addresses and references to a previous delivery", async () => {
  const { id, send, press, state, orders } = await contactBatch(94);
  const rejected = [
    "Địa chỉ: đừng giao tới 12 Đường Thử Nghiệm nữa", "Không giao ở đây nữa",
    "Đừng giao chỗ này nữa", "12 Đường Thử Nghiệm, không phải 23 Đường Thử Nghiệm",
    "Mình gửi nhầm địa chỉ rồi", "Địa chỉ này sai rồi", "Địa chỉ của mình thay đổi rồi",
    "Địa chỉ: chỗ cũ nha", "Địa chỉ vẫn như cũ", "Giao như cũ giúp mình",
    "Như lần trước nhé", "giao lai cho hom qua", "Ship như hôm qua giúp mình",
    "Địa chỉ cũ nha", "Địa chỉ mới", "Địa chỉ mới của mình", "Giao lại địa chỉ đã lưu",
    "Địa chỉ giao hàng chưa đúng", "Đừng gửi về nhà cũ", "Giao giúp mình như lần trước",
    "Địa chỉ: không phải ở đó", "Địa chỉ này sai rồi".normalize("NFD"),
  ];
  const initial = await state();
  const session = await services.sessionService.getActiveSession(userOf(id));
  const history = () => services.sessionService.getConversationContext(session.id);
  const before = await history();
  for (const parts of [
    ["Minh Anh, 0900000394, " + rejected[0]],
    ["Minh Anh", "0900000394", "Địa chỉ: như lần trước nhé"],
  ]) {
    assert.equal(button(await send(...parts), "order:"), undefined);
    assert.deepEqual((await state()).checkout, initial.checkout);
  }
  await send("Minh Anh, 0900000394");
  const waiting = (await state()).checkout;
  assert.equal(waiting.step, "address");
  for (const line of rejected) {
    const reply = await send(line);
    assert.equal(button(reply, "order:"), undefined, line);
    assert.match(textOf(reply), /địa chỉ giao hàng/i, line);
    assert.deepEqual((await state()).checkout, waiting, line);
  }

  const original = "12 Đường Chợ Cũ, Phường 3";
  const old = button(await send("Địa chỉ mới: " + original), "order:");
  assert.ok(old);
  assert.equal((await state()).checkout.address, original);
  for (const line of rejected) {
    const prior = (await state()).checkout;
    const reply = await send(line);
    const current = (await state()).checkout;
    assert.equal(button(reply, "order:"), undefined, line);
    assert.ok(button(reply, BUTTON.reviewEdit(current.review.token, "address")), line);
    assert.notEqual(current.review.token, prior.review.token, line);
    assert.deepEqual(current, { ...prior, review: { ...prior.review, token: current.review.token } }, line);
  }
  assert.deepEqual(await history(), before);
  assert.deepEqual((await state()).agentUsage, initial.agentUsage);
  await press(old);
  assert.deepEqual(await orders(), []);
  const updated = "24/3 Đường Hàng Không, giao cho bảo vệ";
  const fresh = button(await send("Địa chỉ mới của mình là " + updated), "order:");
  assert.ok(fresh);
  assert.equal((await state()).checkout.address, updated);
  assert.deepEqual(await orders(), []);
  await press(fresh);
  await press(fresh);
  assert.deepEqual((await orders()).map((order) => order.shippingAddress.address), [updated]);
});

test("location change: Telegram keeps pickup and leaves an explicit delivery correction usable", async () => {
  const pickup = await contactBatch(92, BUTTON.pickup);
  await pickup.send("Minh Anh, 0900000392");
  const reply = await pickup.send("Mình đang ở chỗ khác rồi bạn ơi");
  assert.match(textOf(reply), /nhận tại quán/i);
  assert.equal((await pickup.state()).checkout.fulfillment, "pickup");
  assert.equal((await pickup.state()).checkout.address, undefined);
  assert.deepEqual(await pickup.orders(), []);

  const { send, state, orders } = await contactBatch(93);
  await send("Minh Anh, 0900000393, 12 Đường Thử Nghiệm");
  const before = await state();
  await send("giao chỗ khác giúp mình");
  const updated = "28 Đường Chợ Mới, Phường 2";
  const revised = await send("Giao tới " + updated);
  assert.ok(button(revised, "order:"));
  assert.equal((await state()).checkout.address, updated);
  assert.deepEqual((await state()).agentUsage, before.agentUsage);
  assert.deepEqual(await orders(), []);
});

const reopenAddress = async ({ press, state }) => {
  const id = BUTTON.reviewEdit((await state()).checkout.review.token, "address");
  await press({ callback_data: id, text: "Đổi địa chỉ", id, title: "Đổi địa chỉ" });
  assert.equal((await state()).checkout.step, "address");
};

test("clear address: Telegram keeps notes and place names that resemble a change of location", async () => {
  const chat = await contactBatch(110);
  await chat.send("Minh Anh, 0900000410");
  for (const [line, address = line] of [
    ["Địa chỉ: Sài Gòn Pearl, 92 Nguyễn Hữu Cảnh, Bình Thạnh", "Sài Gòn Pearl, 92 Nguyễn Hữu Cảnh, Bình Thạnh"],
    ["địa chỉ Sài Gòn Centre, Quận 1"],
    ["dia chi sai gon pearl, binh thanh"],
    ["Địa chỉ: Cư xá Bắc Hải, Quận 10", "Cư xá Bắc Hải, Quận 10"],
    ["dia chi cu xa Bac Hai, quan 10"],
    ["Nơi nhận: cư xá Lữ Gia, Quận 11"],
    ["Tòa soạn báo Hà Nội Mới, Hoàn Kiếm"],
    ["Địa chỉ La Ngà, Định Quán, Đồng Nai"],
    ["dia chi la 24 Le Loi, phuong 5", "24 Le Loi, phuong 5"],
    ["địa chỉ cụ thể là 24 Lê Lợi, Phường 5", "24 Lê Lợi, Phường 5"],
    ["địa chỉ khác: 24 Lê Lợi, Phường 5", "24 Lê Lợi, Phường 5"],
    ["24 Lê Lợi, Phường 5, không giao cho bảo vệ"],
    ["24 lê lợi phường 5, đừng giao trước 5 giờ"],
    ["24 Lê Lợi, Phường 5, không ở đây thì gửi bảo vệ"],
    ["24 Lê Lợi, Phường 5, gặp chị Dung giao hàng ở cổng"],
    ["24 Lê Lợi, Phường 5, giao cho bảo vệ như lần trước"],
    ["24 Lê Lợi, Phường 5, không phải hẻm đâu nha"],
    ["Vinhomes Central Park, Bình Thạnh, không giao cho bảo vệ"],
    ["chỗ mới thuê 24 Lê Lợi, Phường 5"],
    ["quán cà phê Chỗ Cũ, 12 Nguyễn Ái Quốc"],
    ["mình chuyển nhà rồi, giao tới 24 Lê Lợi, Phường 5"],
  ]) {
    const review = await chat.send(line);
    const { checkout } = await chat.state();
    assert.equal(checkout.step, "review", line);
    assert.equal(checkout.address, address, line);
    assert.ok(button(review, "order:"), line);
    await reopenAddress(chat);
  }
  assert.deepEqual(await chat.orders(), []);
});

test("clear address: Telegram still asks when a message rejects a place or gives no usable one", async () => {
  const { send, state, orders } = await contactBatch(111);
  await send("Minh Anh, 0900000411");
  const waiting = (await state()).checkout;
  assert.equal(waiting.step, "address");
  for (const line of [
    "địa chỉ cũ của mình là 24 Lê Lợi", "đừng giao tới 12 Đường Thử Nghiệm, giao 24 Lê Lợi",
    "24 Lê Lợi, không phải 24/1 Lê Lợi", "24 Lê Lợi, địa chỉ này sai rồi", "mình không ở 12 Đường Thử Nghiệm nữa",
    "bạn ơi, giao như lần trước nha", "đừng giao tối nay nha bạn", "mình chuyển chỗ rồi, 5 phút nữa mình gửi lại",
    "địa chỉ khác rồi bạn ơi",
  ]) {
    const reply = await send(line);
    assert.match(textOf(reply), /địa chỉ giao hàng/i, line);
    assert.equal(button(reply, "order:"), undefined, line);
    assert.deepEqual((await state()).checkout, waiting, line);
  }
  assert.deepEqual(await orders(), []);
});

test("clear address: Telegram saves a written address at review without cutting its name", async () => {
  const { send, press, state, orders } = await contactBatch(112);
  const old = button(await send("Minh Anh, 0900000412, 12 Đường Thử Nghiệm"), "order:");
  let fresh;
  for (const [line, address = line] of [
    ["Địa chỉ: Sài Gòn Pearl, 92 Nguyễn Hữu Cảnh", "Sài Gòn Pearl, 92 Nguyễn Hữu Cảnh"],
    ["đổi địa chỉ: Cư xá Bắc Hải, Quận 10", "Cư xá Bắc Hải, Quận 10"],
    ["địa chỉ cụ thể là 24 Lê Lợi, Phường 5", "24 Lê Lợi, Phường 5"],
    ["đổi địa chỉ La Ngà, Định Quán, Đồng Nai", "La Ngà, Định Quán, Đồng Nai"],
    ["đổi địa chỉ Thanh Đa, Bình Thạnh, lô C", "Thanh Đa, Bình Thạnh, lô C"],
    ["đổi địa chỉ thành 24 Lê Lợi, Phường 5", "24 Lê Lợi, Phường 5"],
    ["doi dia chi thanh 30 Le Loi, phuong 5", "30 Le Loi, phuong 5"],
    ["26 Lê Lợi, Phường 5, không giao cho bảo vệ"],
  ]) {
    fresh = button(await send(line), "order:");
    assert.ok(fresh, line);
    assert.equal((await state()).checkout.address, address, line);
  }
  await press(fresh);
  await press(old);
  assert.deepEqual((await orders()).map((order) => order.shippingAddress.address), ["26 Lê Lợi, Phường 5, không giao cho bảo vệ"]);
});

test("clear request: Telegram hands a cart request to the agent unless it carries a delivery place", async () => {
  const { send, press, state, orders } = await contactBatch(113);
  const address = "12 Đường Thử Nghiệm";
  await send("Minh Anh, 0900000413, " + address);
  for (const line of [
    "đổi pepsi thành 7up giùm mình", "đổi pepsi thành 7up nha bạn", "đổi pepsi thành 7up được không",
    "đổi hết pepsi thành 7up", "đổi pepsi sang coca", "đổi pepsi thành 7up, cảm ơn", "đổi pepsi thành 7up dc ko shop",
    "giảm phí ship được không", "thêm tương ớt khi giao nha", "thôi không giao nữa",
  ]) {
    const before = await state();
    const reply = await send(line);
    const after = await state();
    assert.notDeepEqual(after.agentUsage, before.agentUsage, line);
    assert.equal(after.checkout.address, address, line);
    if (button(reply, "skip:")) await press(button(reply, "skip:"));
  }
  for (const line of [
    "đổi pepsi thành 7up nhà 24 Lê Lợi", "đổi pepsi thành 7up, mình ở Thủ Đức", "đổi pepsi thành 7up lon quận 7",
    "đổi pepsi thành 7up, 24 Lê Lợi", "thêm 1 pepsi giao qua cty FPT",
  ]) {
    const before = await state();
    const reply = await send(line);
    const after = await state();
    assert.deepEqual(after.agentUsage, before.agentUsage, line);
    assert.notEqual(after.checkout.review.token, before.checkout.review.token, line);
    assert.equal(button(reply, "order:"), undefined, line);
    assert.equal(button(reply, "confirm:"), undefined, line);
  }
  assert.deepEqual(await orders(), []);
});

function assertReviewRetired(before, after, line) {
  assert.notEqual(after.checkout.review.token, before.checkout.review.token, line);
  assert.deepEqual(after.checkout, {
    ...before.checkout, review: { ...before.checkout.review, token: after.checkout.review.token },
  }, line);
  assert.deepEqual(after.agentUsage, before.agentUsage, line);
}

test("clear request: Telegram asks which order to cancel instead of asking for an address", async () => {
  const { send, press, state, orders } = await contactBatch(114);
  let review = await send("Minh Anh, 0900000414, 12 Đường Thử Nghiệm");
  for (const line of ["đừng giao nữa, hủy đơn giúp mình", "không giao nữa nha, hủy chốt đơn", "nhầm địa chỉ rồi, hủy chốt đơn giúp mình"]) {
    const before = await state();
    assert.match(textOf(await send(line)), /dừng chốt đơn này hay huỷ một đơn đã đặt/, line);
    assertReviewRetired(before, await state(), line);
    review = await press(button(review, "order:"));
    assert.deepEqual(await orders(), [], line);
  }
  // Có nơi giao mới đi kèm: khoá nút cũ rồi hỏi lại, không chỉ trả lời phần hủy.
  const before = await state();
  await send("hủy đơn, giao tới 24 Lê Lợi");
  assert.notEqual((await state()).checkout.review.token, before.checkout.review.token);
  await press(button(review, "order:"));
  assert.deepEqual(await orders(), []);
});

// Thêm tên món của thực đơn KFC dưới dạng tạm hết: nút “Xem thực đơn” không có, nhưng khách vẫn có thể gõ.
function withKfcNames(t) {
  const { menuService } = services, getMenuItems = menuService.getMenuItems;
  const names = [
    "1 Cơm Gà Rán", "4 Phô Mai Viên", "6 Phô Mai Viên", "1 Bắp Cải Trộn (Vừa)", "Khoai Tây Chiên (Vừa)", "Khoai Tây Chiên (Lớn)", "7Up (Lon)",
    "Combo Mì Ý & Gà Tenders", "Combo Cơm Gà Rán & Súp", "Xô Zui Zẻ 139K", "4 Bánh Trứng",
    "1 Miếng Gà Xốt Mắm Tỏi", "1 Phần Cơm Gà Xốt Mắm Tỏi",
  ];
  menuService.getMenuItems = async () => {
    const items = await getMenuItems.call(menuService);
    return [...items, ...names.map((name, index) => ({ ...items[0], id: "kfc-name-" + index, name, isAvailable: false }))];
  };
  t.after(() => { menuService.getMenuItems = getMenuItems; });
}

test("dish name: Telegram sends a dish typed at the address step to the agent instead of saving it", async (t) => {
  withKfcNames(t);
  // Mỗi khách chỉ được 10 lượt agent trong một khung giờ nên chia cho hai khách.
  let chat = await contactBatch(115);
  await chat.send("Minh Anh, 0900000415");
  for (const [index, line] of [
    "1 Cơm Gà Rán", "1 com ga ran", "4 Phô Mai Viên", "cho mình 4 phô mai viên nha", "1 Bắp Cải Trộn (Vừa)", "1 Khoai Tây Chiên (Lớn)",
    "2 khoai tây chiên", "Khoai Tây Chiên (Vừa)", "1 7Up (Lon)", "1 Combo Mì Ý & Gà Tenders", "1 Cơm Gà Rán, 4 Phô Mai Viên",
    "1 cơm gà rán và 4 phô mai viên", "1 Xô Zui Zẻ 139K", "Cơm Gà Rán 4 Phô Mai Viên",
    "Miếng Gà Xốt Mắm Tỏi", "Phần Cơm Gà Xốt Mắm Tỏi",
  ].entries()) {
    if (index === 8) {
      chat = await contactBatch(120);
      await chat.send("Minh Anh, 0900000420");
    }
    const before = await chat.state();
    const reply = await chat.send(line);
    const after = await chat.state();
    assert.notDeepEqual(after.agentUsage, before.agentUsage, line);
    assert.equal(after.checkout.address, undefined, line);
    assert.equal(after.checkout.step, "address", line);
    assert.equal(button(reply, "order:"), undefined, line);
    assert.deepEqual(await chat.orders(), [], line);
  }
});

test("dish name: Telegram keeps the address when a dish is typed at review", async (t) => {
  withKfcNames(t);
  const { send, press, state, orders } = await contactBatch(116);
  const address = "12 Đường Thử Nghiệm";
  const order = button(await send("Minh Anh, 0900000416, " + address), "order:");
  for (const line of ["1 Cơm Gà Rán", "4 Phô Mai Viên", "6 phô mai viên", "1 bắp cải trộn (vừa)", "1 Combo Cơm Gà Rán & Súp", "4 Bánh Trứng, giao nhanh nha"]) {
    const before = await state();
    await send(line);
    const after = await state();
    assert.notDeepEqual(after.agentUsage, before.agentUsage, line);
    assert.equal(after.checkout.address, address, line);
  }
  await press(order);
  assert.ok((await orders()).every((entry) => entry.shippingAddress.address === address));
});

test("dish name: Telegram asks again when a dish and an address share one message", async (t) => {
  withKfcNames(t);
  const { send, state, orders } = await contactBatch(117);
  await send("Minh Anh, 0900000417");
  const waiting = await state();
  const mixed = ["1 Cơm Gà Rán, 24 Lê Lợi, Phường 5", "24 Lê Lợi, Phường 5, 1 Cơm Gà Rán", "4 phô mai viên, giao tới 24 Lê Lợi", "1 Cơm Gà Rán, phường 5", "1 cơm gà rán, 0900000499"];
  for (const line of mixed) {
    await send(line);
    const after = await state();
    assert.deepEqual(after.checkout, waiting.checkout, line);
    assert.deepEqual(after.agentUsage, waiting.agentUsage, line);
  }
  await send("12 Đường Thử Nghiệm, Phường 4");
  for (const line of mixed) {
    const before = await state();
    const reply = await send(line);
    const after = await state();
    assert.equal(after.checkout.address, "12 Đường Thử Nghiệm, Phường 4", line);
    assert.deepEqual(after.agentUsage, before.agentUsage, line);
    assert.equal(button(reply, "order:"), undefined, line);
  }
  assert.deepEqual(await orders(), []);
});

test("dish name: Telegram finds a dish joined to an address without a comma or a quantity", async (t) => {
  withKfcNames(t);
  const { send, state, orders } = await contactBatch(121);
  await send("Minh Anh, 0900000421");
  const start = await state();
  await send("xóa 1 pepsi khỏi giỏ");
  const waiting = await state();
  assert.notDeepEqual(waiting.agentUsage, start.agentUsage);
  assert.equal(waiting.checkout.address, undefined);
  const mixed = [
    "Cơm Gà Rán, 24 Lê Lợi, Phường 5", "Khoai Tây Chiên (Lớn), 24 Lê Lợi", "1 Cơm Gà Rán giao tới 24 Lê Lợi", "1 Cơm Gà Rán - 24 Lê Lợi, Phường 5",
    "24 Lê Lợi - 1 Cơm Gà Rán", "giao tới 24 Lê Lợi 1 Cơm Gà Rán", "1 cơm gà rán 24 Lê Lợi", "1 cơm gà rán mang tới 24 Lê Lợi",
    "1 Cơm Gà Rán + 1 pepsi, 24 Lê Lợi", "1 Cơm Gà Rán ship về ktx khu B", "Cơm Gà Rán giao 24 Lê Lợi",
  ];
  for (const line of mixed) {
    const reply = await send(line);
    const after = await state();
    assert.deepEqual(after.checkout, waiting.checkout, line);
    assert.deepEqual(after.agentUsage, waiting.agentUsage, line);
    assert.equal(button(reply, "order:"), undefined, line);
  }
  await send("12 Đường Thử Nghiệm, Phường 4");
  for (const line of mixed) {
    const before = await state();
    const reply = await send(line);
    const after = await state();
    assert.equal(after.checkout.address, "12 Đường Thử Nghiệm, Phường 4", line);
    assert.deepEqual(after.agentUsage, before.agentUsage, line);
    assert.equal(button(reply, "order:"), undefined, line);
  }
  // Không có nơi giao đi kèm thì vẫn là yêu cầu chọn món.
  for (const line of ["1 Cơm Gà Rán giao nhanh nha", "1 Cơm Gà Rán + 4 Phô Mai Viên", "đổi 1 pepsi thành 1 lipton 1 7up", "thêm 1 cơm gà rán 1 pepsi"]) {
    const before = await state();
    await send(line);
    const after = await state();
    assert.notDeepEqual(after.agentUsage, before.agentUsage, line);
    assert.equal(after.checkout.address, "12 Đường Thử Nghiệm, Phường 4", line);
  }
  assert.deepEqual(await orders(), []);
});

test("dish name: Telegram separates an uncounted dish from a street address in either order", async (t) => {
  withKfcNames(t);
  const { id, send, press, state, orders } = await contactBatch(122);
  await send("Minh Anh, 0900000422");
  const waiting = await state();
  const cart = await cartOf(id);
  const mixed = [
    "Cơm Gà Rán 24 Lê Lợi", "Khoai Tây Chiên (Lớn) 24 Lê Lợi", "com ga ran 24 le loi",
    "Cho mình Cơm Gà Rán 24B Lê Lợi, Phường 5", "Khoai Tây Chiên 12/3 Đường Thử Nghiệm",
    "Combo Mì Ý & Gà Tenders 24 Lê Lợi", "24 Lê Lợi Cơm Gà Rán", "24/3 Lê Lợi Khoai Tây Chiên (Lớn)",
    "24 Lê Lợi Cơm Gà Rán nha", "Cơm Gà Rán 12 Phan Đình Phùng",
    "24 Lê Lợi Gà Xốt Mắm Tỏi", "24 Lê Lợi Gà Xốt Mắm Tỏi nha",
    "Miếng Gà Xốt Mắm Tỏi 24 Lê Lợi", "Phần Cơm Gà Xốt Mắm Tỏi 24 Lê Lợi",
    "Cơm Gà Rán KTX khu B", "Khoai Tây Chiên (Lớn) chung cư Bình Minh", "Cơm Gà Rán đường Lê Lợi",
    "Cơm Gà Rán hẻm 12 Lê Lợi", "Cơm Gà Rán ở 24 Lê Lợi", "Cho mình Cơm Gà Rán tại 24 Lê Lợi",
    "KTX khu B Cơm Gà Rán", "Chung cư Bình Minh Khoai Tây Chiên (Lớn)", "Đường Lê Lợi Cơm Gà Rán",
    "Hẻm 12 Lê Lợi Cơm Gà Rán", "Cơm Gà Rán tại bệnh viện Thử Nghiệm", "Cơm Gà Rán ở 12/3 Đường Thử Nghiệm",
    "com ga ran tai 24 le loi", "Ở KTX khu B Gà Xốt Mắm Tỏi nha",
    "1 Cơm Gà Rán ở KTX khu B", "1 Cơm Gà Rán tại chung cư Bình Minh", "KTX khu B 1 Cơm Gà Rán",
  ];
  for (const line of mixed) {
    const reply = await send(line);
    assert.match(textOf(reply), /gửi riêng/i, line);
    assert.equal(button(reply, "order:"), undefined, line);
    assert.deepEqual((await state()).checkout, waiting.checkout, line);
    assert.deepEqual((await state()).agentUsage, waiting.agentUsage, line);
    assert.deepEqual(await cartOf(id), cart, line);
  }
  const address = "12 Đường Thử Nghiệm, Phường 4";
  const old = button(await send(address), "order:");
  assert.ok(old);
  for (const line of mixed) {
    const before = await state();
    const reply = await send(line);
    const after = await state();
    assert.match(textOf(reply), /gửi riêng/i, line);
    assert.equal(button(reply, "order:"), undefined, line);
    assert.equal(after.checkout.address, address, line);
    assert.notEqual(after.checkout.review.token, before.checkout.review.token, line);
    assert.deepEqual(after.agentUsage, waiting.agentUsage, line);
    assert.deepEqual(await cartOf(id), cart, line);
  }
  await press(old);
  assert.deepEqual(await orders(), []);
  const corrected = "24 Lê Lợi, Phường 5";
  const fresh = button(await send(corrected), "order:");
  assert.ok(fresh);
  assert.deepEqual(await orders(), []);
  await press(fresh);
  const saved = await orders();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].shippingAddress.address, corrected);
});

test("dish name: Telegram still accepts people and places that share words with the menu", async (t) => {
  withKfcNames(t);
  const named = await contactBatch(118);
  await named.send("Trà");
  assert.equal((await named.state()).checkout.customerName ?? "Trà", "Trà");
  const chat = await contactBatch(119);
  await chat.send("Trà My, 0900000419");
  assert.equal((await chat.state()).checkout.customerName, "Trà My");
  for (const line of [
    "24 phố Mai Dịch, Cầu Giấy", "24 pho Mai Dich, Cau Giay", "12 Trà Khúc, Tân Bình", "5 Phan Trung, Biên Hòa", "3 Ga Biên Hòa, Đồng Nai",
    "24 Lê Lợi, cạnh quán Cơm Gà", "10 Lý Thường Kiệt, Quận 10", "7 Bánh Văn Trân, Tân Bình",
    "24 Lê Lợi - Phường 5 - gần chợ", "quán Cơm Gà Rán, 24 Lê Lợi", "24 Lê Lợi, đối diện quán Cơm Gà Rán",
    "quán Cơm Gà Rán 24 Lê Lợi", "24 Lê Lợi đối diện quán Cơm Gà Rán", "24 Lê Lợi gần Cơm Gà Rán",
    "KTX khu B gần quán Cơm Gà Rán", "Chung cư Bình Minh cạnh Khoai Tây Chiên (Lớn)",
    "Đường Lê Lợi đối diện quán Cơm Gà Rán", "Ký túc xá khu B, cổng sau",
  ]) {
    const review = await chat.send(line);
    assert.equal((await chat.state()).checkout.address, line);
    assert.ok(button(review, "order:"), line);
    await reopenAddress(chat);
  }
});

test("name step: Telegram keeps mixed-accent questions out of delivery orders", async () => {
  const { id, send, press, state, orders } = await contactBatch(151);
  const before = await state();
  const cart = await cartOf(id);
  for (const lines of [
    ["phí ship bao nhieu"], ["phí ship bao nhieu ạ"], ["phí ship bao nhieu".normalize("NFD")],
    ["PHÍ SHIP BAO NHIEU, 0900000451"], ["0900000451", "phí ship bao nhieu"],
    ["Phí Ship Bao Nhieu"], ["phí ship bao nhiu ạ"], ["phí giao hàng nhiêu"],
    ["phí ship bnhiu", "0900000451"], ["0900000451, phí ship bnh"], ["bao nhiu tiền ship"],
    ["tiền ship"], ["phí giao hàng"], ["PHI SHIP", "0900000451", "12 Đường Thử Nghiệm"],
    ["0900000451", "Tiền Ship"], ["phi van chuyen, 0900000451, 12 Đường Thử Nghiệm"],
    ["Ship Het Bao Nhieu"], ["Phí Vận Chuyển Bao Nhiêu".normalize("NFD")], ["Giao Hàng Bao Lâu"],
    ["đợi bao lau"], ["quán mấy gio"], ["quán giao khi nao"],
  ]) {
    const reply = await send(...lines);
    const current = await state();
    assert.deepEqual(current.checkout, before.checkout, lines[0]);
    assert.deepEqual(current.agentUsage, before.agentUsage);
    assert.equal(button(reply, "order:"), undefined);
  }
  const old = button(await send("nguyễn thị bảo nhi, 0900000451, 12 Đường Thử Nghiệm"), "order:");
  assert.ok(old);
  const review = (await state()).checkout;
  const reply = await send("Đổi tên người nhận thành phí ship bao nhieu");
  const current = await state();
  assert.equal(current.checkout.customerName, "nguyễn thị bảo nhi");
  assert.equal(current.checkout.step, "review");
  assert.notEqual(current.checkout.review.token, review.review.token);
  assert.equal(button(reply, "order:"), undefined);
  assert.deepEqual(current.agentUsage, before.agentUsage);
  await press(old);
  assert.deepEqual(await orders(), []);
  assert.deepEqual(await cartOf(id), cart);
});

test("name step: Telegram keeps short shipping fees out of pickup and retires the old review button", async () => {
  const { id, send, press, state, orders } = await contactBatch(153, BUTTON.pickup);
  const before = await state();
  const cart = await cartOf(id);
  for (const line of ["tiền ship", "Phi Ship", "tiền   giao hang ạ", "giá ship", "Cước Vận Chuyển".normalize("NFD")]) {
    const reply = await send(line);
    assert.match(textOf(reply), /tên người nhận/);
    assert.equal(button(reply, "order:"), undefined);
    assert.deepEqual((await state()).checkout, before.checkout, line);
  }

  const old = button(await send("Phí Minh Anh, 0900000453"), "order:");
  assert.ok(old);
  const reply = await send("Đổi tên người nhận thành tiền ship");
  assert.equal((await state()).checkout.customerName, "Phí Minh Anh");
  assert.equal(button(reply, "order:"), undefined);
  await press(old);
  assert.deepEqual(await orders(), []);
  assert.deepEqual(await cartOf(id), cart);
  assert.deepEqual((await state()).agentUsage, before.agentUsage);

  const current = button(await send("Đổi tên người nhận thành Nguyễn Tiến"), "order:");
  assert.ok(current);
  assert.deepEqual(await orders(), []);
  await press(current);
  assert.deepEqual((await orders()).map((order) => order.customerName), ["Nguyễn Tiến"]);
});

test("name step: Telegram rejects a shipping question during review and accepts the corrected name", async () => {
  const { send, press, state, orders } = await contactBatch(152);
  const old = button(await send("Phí Bảo Nhi, 0900000452, 12 Đường Thử Nghiệm"), "order:");
  assert.ok(old);
  const before = await state();
  const reply = await send("Đổi tên người nhận thành Phí Ship Bao Tiền");
  const after = await state();
  assert.equal(after.checkout.customerName, "Phí Bảo Nhi");
  assert.notEqual(after.checkout.review.token, before.checkout.review.token);
  assert.deepEqual(after.agentUsage, before.agentUsage);
  assert.equal(button(reply, "order:"), undefined);
  await press(old);
  assert.deepEqual(await orders(), []);

  const current = button(await send("Đổi tên người nhận thành Phí Hải Đăng"), "order:");
  assert.ok(current);
  assert.deepEqual(await orders(), []);
  await press(current);
  assert.deepEqual((await orders()).map((order) => order.customerName), ["Phí Hải Đăng"]);
});

test("name step: Telegram asks for the name again instead of saving a question or a message", async () => {
  const { send, state, orders } = await contactBatch(123);
  const before = await state();
  for (const line of [
    "quán mở cửa mấy giờ vậy bạn", "bao lâu thì có món", "cho mình hỏi có khuyến mãi gì không", "ủa phí ship bao nhiêu", "tới lấy liền được không", "sao phải cần tên",
    "Lấy tên gì bây giờ?", "xong chưa", "bạn là ai", "quan mo cua may gio vay ban", "phi ship bao nhieu", "co can ten that ko",
    "không đặt nữa", "khoan đã", "chờ mình chút", "để mình coi lại", "nhầm rồi", "bạn ơi", "alo", "mình lấy liền", "khong dat nua",
    "dùng tên này", "Đúng rồi", "ok bạn", "tên cũ", "không cần tên", "tên gì cũng được", "không đặt nữa".normalize("NFD"),
  ]) {
    const reply = await send(line);
    const current = await state();
    assert.deepEqual(current.checkout, before.checkout, line);
    assert.deepEqual(current.agentUsage, before.agentUsage, line);
    assert.ok(textOf(reply).includes("tên người nhận"), line);
    assert.equal(button(reply, "order:"), undefined, line);
  }
  await send("Minh Anh, 0900000423, 12 Đường Thử Nghiệm");
  assert.equal((await state()).checkout.customerName, "Minh Anh");
  assert.deepEqual(await orders(), []);
});

test("name step: Telegram still accepts real names that share words with a question", async () => {
  const { send, press, state } = await contactBatch(124, BUTTON.pickup);
  await send("Minh Anh, 0900000424");
  const rename = async (line) => {
    const review = (await state()).checkout.review;
    assert.ok(review, line);
    const id = BUTTON.reviewEdit(review.token, "name"), title = "Đổi tên người nhận";
    await press({ callback_data: id, text: title, id, title });
    await send(line);
    return (await state()).checkout.customerName;
  };
  for (const name of [
    "Nguyễn Văn Được", "nguyễn văn được", "nguyen van duoc", "Sao Mai", "nguyễn thị sao", "Khổng Tú Quỳnh", "khổng đạt", "khong tu quynh",
    "Đậu Thị Lan", "dau thi lan", "nguyen thi may", "Lại Văn Nam", "Nguyễn Văn Hay", "nguyễn văn thế", "Trần Văn Không", "Nguyễn Hữu Đang",
    "Phí Giao", "Phí Văn Chuyển", "Nguyễn Thị Tiền", "Gia Bảo",
    "Huy", "Dũng", "dũng", "chị Dung", "dung anh", "tên Như", "Mình Tên Lan", "mình tên Lan", "em Hoa ạ", "Lan nha", "ghi tên Lan giúp mình", "Tony Ko", "anh K",
  ]) assert.equal(await rename(name), name);
  // Tên ghi sau nhãn luôn được nhận, kể cả khi trùng với một câu nhắn.
  for (const name of ["Không Biết", "nguyễn văn đó", "Dung"]) assert.equal(await rename("Tên: " + name), name);
});

test("name step: Telegram takes a customer called Dũng or Dung at their word and never stops the messages", async () => {
  for (const [index, lines] of [["Dũng"], ["Dung, 0900000427"], ["Dung", "0900000427"], ["Dũng", "0900000427"]].entries()) {
    const { send, state } = await contactBatch(127 + index, BUTTON.pickup);
    await send(...lines);
    const current = await state();
    assert.equal(current.optedOutAt, undefined, lines.join(" / "));
    assert.equal(current.checkout?.customerName, lines[0].split(",")[0], lines.join(" / "));
  }
  // "Đúng" không phải tên và cũng không phải "dừng": bot hỏi lại tên, đơn đang chốt vẫn còn.
  const { send, state } = await contactBatch(131);
  const before = await state();
  for (const line of ["Đúng", "đúng ạ", "dùng"]) {
    const reply = await send(line);
    const current = await state();
    assert.equal(current.optedOutAt, undefined, line);
    assert.deepEqual(current.checkout, before.checkout, line);
    assert.ok(textOf(reply).includes("tên người nhận"), line);
  }
});

test("name step: Telegram keeps a question out of the name when it comes with a phone number or edits the order", async () => {
  const first = await contactBatch(125);
  const empty = await first.state();
  for (const lines of [["bao lâu thì có món, 0900000425"], ["bao lâu thì có món", "0900000425"], ["0900000425", "phi ship bao nhieu"]]) {
    await first.send(...lines);
    assert.deepEqual((await first.state()).checkout, empty.checkout, lines.join(" / "));
  }
  const { send, state, orders } = await contactBatch(126, BUTTON.pickup);
  const old = button(await send("Minh Anh, 0900000426"), "order:");
  assert.ok(old);
  const usage = (await state()).agentUsage;
  for (const line of ["đổi tên người nhận được không", "đổi tên người nhận thành gì cũng được", "Tên người nhận là ai vậy"]) {
    const reply = await send(line);
    const current = await state();
    assert.equal(current.checkout.customerName, "Minh Anh", line);
    assert.equal(current.checkout.step, "review", line);
    assert.deepEqual(current.agentUsage, usage, line);
    assert.equal(button(reply, "order:"), undefined, line);
  }
  assert.deepEqual(await orders(), []);
});

test("dung: Telegram asks a customer who sends only “Dung” at the name step and saves the name after one press", async () => {
  for (const [index, line] of ["Dung", "em Dung", "dung ạ"].entries()) {
    const { send, press, state, orders } = await contactBatch(132 + index, BUTTON.pickup);
    const before = await state();
    const reply = await send(line);
    const asked = await state();
    assert.equal(asked.optedOutAt, undefined, line);
    assert.deepEqual(asked.checkout, before.checkout, line);
    assert.deepEqual(asked.agentUsage, before.agentUsage, line);
    assert.equal(textOf(reply), notices.NAME_OR_STOP, line);
    assert.deepEqual(titlesOf(reply), ["Tên là Dung", "Ngừng nhận tin", "Tiếp tục chốt đơn"], line);
    const yes = button(reply, BUTTON.nameDung);
    assert.ok(textOf(await press(yes)).includes("số điện thoại"), line);
    const named = await state();
    assert.equal(named.checkout.customerName, "Dung", line);
    assert.equal(named.checkout.step, "phone", line);
    assert.equal(named.checkout.startedAt, before.checkout.startedAt, line);
    const review = await send("0900000432");
    assert.ok(button(review, "order:"), line);
    assert.ok(textOf(review).includes("Dung"), line);
    assert.deepEqual(await orders(), [], line);
  }
});

test("dung: Telegram stops, goes on or uses the account name from the question about “Dung”", async () => {
  // Bấm "Ngừng nhận tin": ngừng như gõ "dừng", và nút tên gửi trước đó không mở lại được gì.
  const stop = await contactBatch(135);
  const question = await stop.send("Dung");
  assert.equal(textOf(await stop.press(button(question, "channel:stop"))), notices.OPT_OUT_CONFIRM);
  const stopped = await stop.state();
  assert.ok(stopped.optedOutAt);
  assert.equal(stopped.checkout, null);
  assert.deepEqual(await stop.press(button(question, BUTTON.nameDung)), []);
  assert.deepEqual(await stop.send("dung"), []);
  // "dung" có thể là "dùng" hay "đúng": quay lại câu hỏi tên, nút "Dùng tên này" vẫn còn.
  const again = await promptSession(10);
  await again.ask("name");
  const resumed = await again.press(button(await again.send("dung"), BUTTON.checkout));
  assert.ok(button(resumed, BUTTON.profileName));
  assert.equal((await again.state()).step, "name");
  // Nút "Dùng tên này" ở câu hỏi trước vẫn bấm được.
  const earlier = await promptSession(11);
  const profile = await earlier.ask("name");
  await earlier.send("dung");
  await earlier.press(profile);
  assert.equal((await earlier.state()).customerName, "An");
  // "dừng" có dấu và "stop" vẫn ngừng ngay, không hỏi lại.
  for (const [index, word] of ["dừng", "stop"].entries()) {
    const sure = await contactBatch(136 + index);
    assert.equal(textOf(await sure.send(word)), notices.OPT_OUT_CONFIRM, word);
    assert.ok((await sure.state()).optedOutAt, word);
  }
});

test("dung: Telegram takes the “Tên là Dung” button only for the checkout that asked", async () => {
  const { send, press, state, ask } = await promptSession(12);
  await ask("name");
  const old = button(await send("Dung"), BUTTON.nameDung);
  assert.ok(Buffer.byteLength(old.callback_data) <= 64);
  await send("Huỷ chốt đơn");
  await ask("name");
  const before = await state();
  for (const stale of [old, { ...old, callback_data: BUTTON.nameDung }]) {
    assert.ok(button(await press(stale), BUTTON.checkout));
    assert.deepEqual(await state(), before);
  }
  // Nút đúng lần chốt đơn nhưng đã qua bước tên: không đổi gì, chỉ nhắc quay lại bước hiện tại.
  const current = button(await send("Dung"), BUTTON.nameDung);
  assert.notEqual(current.callback_data, old.callback_data);
  await send("Lan");
  const named = await state();
  assert.equal(named.step, "phone");
  assert.ok(button(await press(current), BUTTON.checkout));
  assert.deepEqual(await state(), named);
});

test("dung: Telegram brings the customer back to the step in progress", async () => {
  const chat = await contactBatch(138);
  // Mỗi nút nằm ở một tin riêng, như ngoài thật, để không bị coi là bấm đúp.
  const press = (entry) => {
    const update = rawTap(chat.id, entry.callback_data, entry.text);
    update.callback_query.message.message_id = update.update_id;
    return deliver(update);
  };
  const check = async (step, words = ["dung", "dung lai", "Dung nha"]) => {
    for (const word of words) {
      const before = await chat.state();
      assert.equal(before.checkout.step, step);
      const reply = await chat.send(word);
      const after = await chat.state();
      assert.equal(after.optedOutAt, undefined, step + " / " + word);
      assert.deepEqual(after.checkout, before.checkout, step + " / " + word);
      assert.deepEqual(after.agentUsage, before.agentUsage, step + " / " + word);
      assert.equal(textOf(reply), notices.CHANNEL_CHOICE, step + " / " + word);
      assert.deepEqual(titlesOf(reply), ["Ngừng nhận tin", "Gặp nhân viên", "Tiếp tục chốt đơn"], step + " / " + word);
      assert.notEqual(textOf(await press(button(reply, BUTTON.checkout))), "", step + " / " + word);
      assert.equal((await chat.state()).checkout.step, step, step + " / " + word);
    }
  };
  await check("name", ["dung lai"]);
  await chat.send("Minh Anh");
  await check("phone");
  await chat.send("0900000438");
  await check("address");
  await chat.send("12 Đường Thử Nghiệm, Phường 4");
  await check("review");
  const review = await press(button(await chat.send("dung"), BUTTON.checkout));
  await press(button(review, "order:"));
  const [order] = await chat.orders();
  assert.equal(order.customerName, "Minh Anh");
  assert.equal(order.shippingAddress.address, "12 Đường Thử Nghiệm, Phường 4");
});

test("dung: Telegram keeps a waiting proposal and takes “em Dung” with a phone number as a name", async () => {
  const shop = await promptSession(13);
  const proposal = await shop.send("Thêm 1 Pepsi");
  const reply = await shop.send("dung");
  assert.equal(textOf(reply), notices.CHANNEL_CHOICE);
  assert.deepEqual(titlesOf(reply), ["Ngừng nhận tin", "Gặp nhân viên", "Tiếp tục đặt món"]);
  await shop.press(button(proposal, "confirm:"));
  assert.equal((await cartOf(shop.id))[0].quantity, 2);
  const named = await contactBatch(139, BUTTON.pickup);
  await named.send("em Dung, 0900000439");
  assert.equal((await named.state()).checkout.customerName, "em Dung");
  const unclear = await contactBatch(140, BUTTON.pickup);
  const before = await unclear.state();
  await unclear.send("dung lai, 0900000440");
  assert.deepEqual((await unclear.state()).checkout, before.checkout);
  assert.equal((await unclear.state()).optedOutAt, undefined);
});

test("dung: Telegram takes the “Tên là Dung” button only while its own name question is open", async () => {
  const chat = await contactBatch(180);
  const press = (entry) => {
    const update = rawTap(chat.id, entry.callback_data, entry.text);
    update.callback_query.message.message_id = update.update_id;
    return deliver(update);
  };
  const choice = (out, end) => buttonsOf(out).find((entry) => entry.callback_data.endsWith(end));
  const old = button(await chat.send("Dung"), BUTTON.nameDung);
  await chat.send("Lan");
  await chat.send("0900000441");
  const review = await chat.send("12 Đường Thử Nghiệm, Phường 4");
  const menu = await press(button(review, "review-edit:"));
  await press(choice(menu, ":name"));
  const before = (await chat.state()).checkout;
  assert.equal(before.step, "name");
  assert.ok(button(await press(old), BUTTON.checkout));
  assert.deepEqual((await chat.state()).checkout, before);
  // Câu hỏi tên mới có nút riêng.
  await press(button(await chat.send("Dung"), BUTTON.nameDung));
  const after = (await chat.state()).checkout;
  assert.deepEqual([after.step, after.customerName], ["review", "Dung"]);
  // Tài khoản không có tên dùng được thì vẫn có nút này.
  const unnamed = await promptSession(14);
  const asked = await unnamed.press(await unnamed.ask("fulfillment"), "🙂");
  assert.equal(button(asked, BUTTON.profileName), undefined);
  await unnamed.press(button(await unnamed.send("Dung"), BUTTON.nameDung));
  assert.equal((await unnamed.state()).customerName, "Dung");
});

test("dung: Telegram does not save a request such as “dung ngay” as the name when a phone number comes with it", async () => {
  for (const [index, words] of ["dung ngay", "dung di", "vui lòng dung", "cho mình dung", "em dung"].entries()) {
    const { send, state } = await contactBatch(181 + index, BUTTON.pickup);
    const before = await state();
    await send(words + ", 0900000442");
    const after = await state();
    assert.deepEqual(after.checkout, before.checkout, words);
    assert.equal(after.optedOutAt, undefined, words);
  }
});

test("dung: Telegram reads messages sent together as one turn", async () => {
  // Chữ trước, nút ngay sau: "dung" có thể là "dùng [tên này]", nên làm theo nút.
  const chosen = await promptSession(15);
  const offer = await chosen.ask("name");
  await deliver([textUpdate(chosen.id, "dung", "An"), rawTap(chosen.id, offer.callback_data, offer.text, "An")]);
  assert.equal((await chosen.state()).customerName, "An");
  // "dừng" nói rõ thì vẫn ngừng, không bị lưu thành tên.
  const sure = await promptSession(16);
  const current = await sure.ask("name");
  assert.equal(textOf(await deliver([textUpdate(sure.id, "dừng", "An"), rawTap(sure.id, current.callback_data, current.text, "An")])), notices.OPT_OUT_CONFIRM);
  assert.equal(await sure.state(), null);
  // Gửi lặp lại cùng một ý.
  const twice = await contactBatch(186);
  assert.equal(textOf(await twice.send("dung", "Dung ạ")), notices.NAME_OR_STOP);
  assert.equal(textOf(await twice.send("dừng", "dừng")), notices.OPT_OUT_CONFIRM);
});

test("address guard: Telegram retires the old order button and repeats the address when a review message goes to the agent", async () => {
  const { send, press, state, orders } = await contactBatch(80);
  const address = "12 Đường Thử Nghiệm, Phường 4";
  await send("Minh Anh", "0900000380", address);
  for (const line of ["mình đang ở chỗ khác rồi bạn ơi", "qua nhà bạn mình nha", "đổi chỗ khác giúp mình", "KTX khu B được không"]) {
    const review = (await state()).checkout.review;
    const reply = await send(line);
    const current = (await state()).checkout;
    assert.equal(current.step, "review", line);
    assert.equal(current.address, address, line);
    assert.notEqual(current.review.token, review.token, line);
    assert.ok(textOf(reply).includes(address), line);
    assert.ok(button(reply, "review-edit:" + current.review.token), line);
    assert.equal(button(reply, "order:"), undefined, line);
    const stale = await press({ callback_data: BUTTON.order(review.token), text: "Đặt đơn", id: BUTTON.order(review.token), title: "Đặt đơn" });
    assert.deepEqual(await orders(), [], line);
    assert.ok(textOf(stale).includes(address), line);
    assert.ok(button(stale, "order:"), line);
  }
  const again = await press({ callback_data: BUTTON.checkout, text: "Xem lại đơn", id: BUTTON.checkout, title: "Xem lại đơn" });
  await press(button(again, "order:"));
  assert.equal((await orders())[0].shippingAddress.address, address);
});

test("address guard: Telegram keeps a new place without a house number out of the agent and asks", async () => {
  const { send, state, orders } = await contactBatch(81);
  await send("Minh Anh", "0900000381", "12 Đường Thử Nghiệm, Phường 4");
  for (const line of ["KTX khu B, Dĩ An, Bình Dương", "bệnh viện Đồng Nai, cổng số 2", "giao qua Vincom Biên Hòa giúp mình"]) {
    const before = await state();
    const reply = await send(line);
    const current = await state();
    assert.notEqual(current.checkout.review.token, before.checkout.review.token, line);
    assert.ok(JSON.stringify(reply).includes("review-edit:"), line);
    assert.deepEqual(current.agentUsage, before.agentUsage, line);
  }
  assert.deepEqual(await orders(), []);
});

test("address guard: Telegram never stores a question or a change of mind as the address", async () => {
  const { send, state, orders } = await contactBatch(82);
  await send("Minh Anh", "0900000382");
  const before = (await state()).checkout;
  assert.equal(before.step, "address");
  for (const line of [
    "bao lâu thì giao tới", "ship bao nhiêu tiền vậy shop", "phí ship bao nhiêu", "thôi không mua nữa", "mình không đặt nữa đâu",
    "có giao tới Long Thành không", "cho xem thực đơn đi", "khi nào có hàng vậy bạn", "co giao toi long thanh khong", "khỏi giao nữa", "thôi huỷ đi",
  ]) {
    const reply = await send(line);
    assert.deepEqual((await state()).checkout, before, line);
    assert.equal(button(reply, "order:"), undefined, line);
  }
  assert.deepEqual(await orders(), []);
});

for (const [index, [line, address]] of [
  ["Giao tới bệnh viện Đồng Nai", "bệnh viện Đồng Nai"],
  ["giao đến Vincom Biên Hòa nhé", "Vincom Biên Hòa nhé"],
  ["12 Trần Phú, xem đơn ở quầy lễ tân", "12 Trần Phú, xem đơn ở quầy lễ tân"],
  ["12 Đường Hàng Không, Phường 4", "12 Đường Hàng Không, Phường 4"],
  ["hẻm 30 ở đầu đường, gần chùa Đại Giác", "hẻm 30 ở đầu đường, gần chùa Đại Giác"],
].entries()) {
  test("address guard: Telegram keeps a real place that resembles a question " + index, async () => {
    const { send, state } = await contactBatch(83 + index);
    await send("Minh Anh", "0900000383");
    await send(line);
    assert.equal((await state()).checkout.address, address);
  });
}

test("review text: Telegram updates only the requested contact, then requires a new confirmation", async () => {
  const { id, send, press, state, orders } = await contactBatch(40);
  let review = await send("An An, 0900000345, 12 Đường Thử Nghiệm");
  const initial = await state();
  const expected = { customerName: "An An", phone: "0900000345", address: "12 Đường Thử Nghiệm" };
  const changes = [
    ["Đổi địa chỉ giao hàng thành 24 Đường Thử Nghiệm", "address", "24 Đường Thử Nghiệm"],
    ["Đổi tên người nhận thành Minh Anh", "customerName", "Minh Anh"],
    ["Đổi số điện thoại thành 0900 000 368", "phone", "0900000368"],
    ["Địa chỉ: 10 Lý Thường Kiệt, Phường 4", "address", "10 Lý Thường Kiệt, Phường 4"],
    ["SĐT: 0900000369", "phone", "0900000369"],
    ["Tên: Ngô Minh An", "customerName", "Ngô Minh An"],
    ["0900000370", "phone", "0900000370"],
    ["26 Đường Thử Nghiệm", "address", "26 Đường Thử Nghiệm"],
  ];
  for (const [line, field, value] of changes) {
    const old = button(review, "order:");
    expected[field] = value;
    review = await send(line);
    const current = await state();
    assert.deepEqual(current.agentUsage, initial.agentUsage);
    assert.equal(current.checkout.step, "review");
    assert.equal(current.checkout.startedAt, initial.checkout.startedAt);
    assert.equal(current.checkout.cancelToken, initial.checkout.cancelToken);
    assert.equal(current.checkout.review.expectedTotal, initial.checkout.review.expectedTotal);
    assert.equal(current.checkout.promotionCode, undefined);
    for (const key of Object.keys(expected)) assert.equal(current.checkout[key], expected[key]);
    assert.ok(textOf(review).includes(value));
    const next = button(review, "order:");
    assert.ok(next);
    assert.notEqual(next.callback_data, old.callback_data);
    const stale = await press(old);
    assert.match(textOf(stale), /bản xem lại cũ/i);
    assert.equal(button(stale, "order:").callback_data, next.callback_data);
    assert.deepEqual(await orders(), []);
  }
  const session = await services.sessionService.getActiveSession(userOf(id));
  const history = JSON.stringify(await services.sessionService.getConversationContext(session.id));
  for (const [line, , value] of changes) assert.ok(!history.includes(line) && !history.includes(value));
  const confirm = button(review, "order:");
  await press(confirm);
  await press(confirm);
  const placed = await orders();
  assert.equal(placed.length, 1);
  assert.equal(placed[0].customerName, expected.customerName);
  assert.equal(placed[0].phone, expected.phone);
  assert.equal(placed[0].shippingAddress.address, expected.address);
});

test("review text: Telegram asks instead of guessing and retires the previous order button", async () => {
  const { send, press, state, orders } = await contactBatch(41);
  let review = await send("An An, 0900000345, 12 Đường Thử Nghiệm");
  const before = await state();
  for (const lines of [
    ["Sửa thông tin"], ["SĐT: 0900000369 hoặc 0900000370"], ["Đổi số điện thoại thành 0901"],
    ["Tên: Minh Anh", "Địa chỉ: 24 Đường Thử Nghiệm"], ["Địa chỉ: 24 Đường Thử Nghiệm, thêm 1 Pepsi"],
    ["Đổi tên người nhận thành An An, bỏ mã CHECK20"], ["Thêm 1 Pepsi, SĐT: 0900000369"],
    ["Địa chỉ: 24 Đường Thử Nghiệm, Tên: Minh Anh"], ["Thêm 1 Pepsi, Địa chỉ: 24 Đường Thử Nghiệm"],
    ["Đừng đổi địa chỉ thành 24 Đường Thử Nghiệm"], ["Địa chỉ: 24 Đường Thử Nghiệm hoặc 18 Đường Thử Nghiệm"],
    ["Thêm 1 Pepsi", "24 Đường Thử Nghiệm"], ["Đổi địa chỉ thành 24 Đường Thử Nghiệm được không?"],
  ]) {
    const old = button(review, "order:");
    const previousToken = (await state()).checkout.review.token;
    const menu = await send(...lines);
    const after = await state();
    assert.deepEqual(after.agentUsage, before.agentUsage);
    assert.equal(button(menu, "order:"), undefined);
    assert.equal(button(menu, "confirm:"), undefined);
    for (const key of ["customerName", "phone", "address", "promotionCode", "startedAt", "cancelToken"])
      assert.equal(after.checkout[key], before.checkout[key]);
    assert.notEqual(after.checkout.review.token, previousToken);
    await press(old);
    assert.deepEqual(await orders(), []);
    review = await press(buttonsOf(menu).find((entry) => entry.callback_data.endsWith(":back")));
    assert.ok(button(review, "order:"));
  }
});

test("review text: Telegram a menu question is not an address and a polite request is not a name", async () => {
  const { send, state, orders } = await contactBatch(45);
  await send("An An, 0900000345, 12 Đường Thử Nghiệm");
  const before = await state();
  const question = await send("2 người ăn gì?");
  assert.equal(button(question, "order:"), undefined);
  const asked = await state();
  assert.deepEqual(asked.checkout, before.checkout);
  assert.notDeepEqual(asked.agentUsage, before.agentUsage);
  await send("Đổi tên người nhận giúp mình");
  const after = await state();
  assert.deepEqual(after.agentUsage, asked.agentUsage);
  assert.equal(after.checkout.step, "name");
  assert.equal(after.checkout.customerName, undefined);
  assert.equal(after.checkout.address, before.checkout.address);
  assert.deepEqual(await orders(), []);
});

test("review text: Telegram requests a missing phone without reusing the order or account number", async () => {
  const { send, press, state, orders } = await contactBatch(42);
  const old = button(await send("An An, 0900000345, 12 Đường Thử Nghiệm"), "order:");
  const before = await state();
  const question = await send("Đổi số điện thoại");
  assert.match(textOf(question), /số điện thoại/i);
  assert.equal((await state()).checkout.step, "phone");
  assert.equal((await state()).checkout.phone, undefined);
  await press(old);
  assert.deepEqual(await orders(), []);
  const review = await send("0900000382");
  assert.ok(button(review, "order:"));
  assert.equal((await state()).checkout.phone, "0900000382");
  assert.deepEqual((await state()).agentUsage, before.agentUsage);
});

test("review text: Telegram keeps pickup separate from a delivery address", async () => {
  const { send, press, state, orders } = await contactBatch(43, BUTTON.pickup);
  const old = button(await send("An An, 0900000345"), "order:");
  const before = await state();
  const reply = await send("Đổi địa chỉ giao thành 24 Đường Thử Nghiệm");
  assert.match(textOf(reply), /nhận tại quán/i);
  await press(old);
  const after = await state();
  assert.equal(after.checkout.fulfillment, "pickup");
  assert.equal(after.checkout.address, undefined);
  assert.deepEqual(after.agentUsage, before.agentUsage);
  assert.deepEqual(await orders(), []);
});

test("review text: Telegram a delayed correction cannot overwrite another draft", async (t) => {
  const { send, state, orders } = await contactBatch(44);
  await send("An An, 0900000345, 12 Đường Thử Nghiệm");
  const replacement = newDraft();
  const interrupted = interruptReviewWrite(t, { checkout: replacement });
  const reply = await send("Đổi địa chỉ giao hàng thành 24 Đường Thử Nghiệm");
  interrupted();
  assert.deepEqual((await state()).checkout, replacement);
  assert.equal(button(reply, "order:"), undefined);
  assert.deepEqual(await orders(), []);
});

test("review pause: Telegram keeps the draft but requires a fresh confirmation after hesitation", async () => {
  for (const [index, method] of [BUTTON.delivery, BUTTON.pickup].entries()) {
    const { id, send, press, state, orders } = await contactBatch(170 + index, method);
    const details = ["Lan", "0900000470"];
    if (method === BUTTON.delivery) details.push("12 Đường Thử Nghiệm");
    let review = await send(...details);
    const cart = await cartOf(id);
    for (const line of [
      "Hủy đơn", "hủy đơn #ABC", "Khoan đặt đơn", "Mình chưa muốn đặt", "Đừng đặt nữa", "khong dat nua",
      "Khoan đặt đơn giúp mình nhé", "Để mình kiểm tra lại", "Khoan đã, đợi chút", "Cho mình suy nghĩ thêm",
    ]) {
      const old = button(review, "order:");
      assert.ok(old);
      const before = await state();
      const reply = await send(line);
      assertReviewRetired(before, await state(), line);
      assert.ok(button(reply, BUTTON.cancelCheckout), line);
      assert.equal(button(reply, "order:"), undefined, line);
      await press(old);
      assert.deepEqual(await orders(), [], line);
      assert.deepEqual(await cartOf(id), cart, line);
      // Each question is a new Telegram message, not a double tap on the same keyboard.
      const resume = button(reply, BUTTON.checkout);
      const tap = rawTap(id, resume.callback_data, resume.text);
      tap.callback_query.message.message_id = tap.update_id;
      review = await deliver(tap);
      assert.ok(button(review, "order:"), line);
      assert.deepEqual(await orders(), [], line);
    }
    const current = button(review, "order:");
    await press(current);
    await press(current);
    assert.equal((await orders()).length, 1);
  }
});

test("review pause: Telegram handles a pause and an old order tap in one turn", async () => {
  for (const [index, line] of ["hủy đơn giúp mình", "Không đặt nữa"].entries()) {
    const { id, send, press, state, orders } = await contactBatch(172 + index, BUTTON.pickup);
    const old = button(await send("Lan", "0900000472"), "order:");
    const before = await state();
    const cart = await cartOf(id);
    const reply = await deliver([textUpdate(id, line), rawTap(id, old.callback_data, old.text)]);
    assert.deepEqual(await orders(), [], line);
    assertReviewRetired(before, await state(), line);
    await press(button(reply, BUTTON.cancelCheckout));
    assert.equal((await state()).checkout, null);
    assert.deepEqual(await cartOf(id), cart);
    assert.deepEqual(await orders(), []);
  }
});

test("review pause: Telegram takes “đúng” and “dùng” as a yes, not as “đừng”", async () => {
  // Bỏ dấu thì cả ba đều thành “dung”. Nút tới cùng lượt với tin hoặc tới sau.
  const lines = ["Đúng, đặt đơn", "đúng đặt đơn nhé", "Đúng, chốt đơn".normalize("NFD"), "dùng mua"];
  for (const [index, line] of [...lines, ...lines].entries()) {
    const { id, send, press, state, orders } = await contactBatch(190 + index, BUTTON.pickup);
    const order = button(await send("Lan", "0900000490"), "order:");
    const { token } = (await state()).checkout.review;
    if (index < lines.length) await deliver([textUpdate(id, line), rawTap(id, order.callback_data, order.text)]);
    else {
      assert.doesNotMatch(textOf(await send(line)), /chưa đặt đơn/, line);
      assert.equal((await state()).checkout.review.token, token, line);
      await press(order);
    }
    assert.equal((await orders()).length, 1, line);
  }
  // Gõ không dấu thì chưa rõ “đúng” hay “đừng”: hỏi lại, chưa đặt.
  const { send, press, state, orders } = await contactBatch(199, BUTTON.pickup);
  const order = button(await send("Lan", "0900000499"), "order:");
  const before = await state();
  assert.match(textOf(await send("dung dat don")), /chưa đặt đơn/);
  assertReviewRetired(before, await state(), "dung dat don");
  await press(order);
  assert.deepEqual(await orders(), []);
});

test("review pause: Telegram asks first when the customer only says “hủy”", async () => {
  const { id, send, press, state, orders } = await contactBatch(198, BUTTON.pickup);
  let review = await send("Lan", "0900000498");
  const cart = await cartOf(id);
  for (const line of ["hủy", "Huỷ nhé", "hủy giúp mình", "thôi hủy đi", "mình muốn hủy bỏ", "huy"]) {
    const before = await state();
    const reply = await send(line);
    assert.match(textOf(reply), /dừng chốt đơn này hay huỷ một đơn đã đặt/, line);
    assertReviewRetired(before, await state(), line);
    assert.ok(button(reply, BUTTON.cancelCheckout), line);
    review = await press(button(review, "order:"));
    assert.deepEqual(await orders(), [], line);
    assert.deepEqual(await cartOf(id), cart, line);
  }
  // Có tên món thì vẫn là yêu cầu sửa giỏ.
  assert.doesNotMatch(textOf(await send("hủy pepsi")), /dừng chốt đơn này/);
  // Đang chờ xác nhận đổi giỏ thì “hủy” là bỏ đề xuất đó.
  const change = button(await send("Thêm 2 Pepsi"), "confirm:");
  assert.ok(change);
  assert.doesNotMatch(textOf(await send("hủy")), /dừng chốt đơn này/);
  await press(change);
  assert.deepEqual(await cartOf(id), cart);
});

test("cancel intent: Telegram ignores old draft buttons and still accepts the current one", async () => {
  const chat = 555000253;
  const send = (value) => deliver(textUpdate(chat, value));
  const state = () => services.channelStateService.get("telegram", userOf(chat));
  const confirm = button(await send("Thêm 1 Pepsi"), "confirm:");
  await deliver(tap(chat, confirm.callback_data, confirm.text));
  const first = await deliver(tap(chat, BUTTON.checkout, "Chốt đơn"));
  const old = button(first, BUTTON.cancelCheckout);
  const again = button(await send("Huỷ chốt đơn"), BUTTON.checkout);
  const start = tap(chat, again.callback_data, again.text);
  start.callback_query.message.message_id = 2;
  const current = button(await deliver(start), BUTTON.cancelCheckout);
  await deliver(tap(chat, BUTTON.delivery, "Giao hàng"));
  await send("Minh Anh");
  await send("0900000253");
  const review = await send("12 Đường Thử Nghiệm");
  const before = await state();
  assert.equal(before.checkout.step, "review");
  for (const id of [old.callback_data, BUTTON.cancelCheckout]) {
    const reply = await deliver(tap(chat, id, old.text));
    const after = await state();
    assert.deepEqual(after.checkout, before.checkout);
    assert.deepEqual(after.agentUsage, before.agentUsage);
    assert.ok(button(reply, BUTTON.checkout));
    assert.doesNotMatch(textOf(reply), /Đã huỷ/);
  }
  assert.notEqual(old.callback_data, current.callback_data);
  assert.ok(Buffer.byteLength(current.callback_data) <= 64);
  assert.equal(button(review, BUTTON.cancelCheckout).callback_data, current.callback_data);
  assert.notEqual(before.checkout.cancelToken, before.checkout.review.token);
  const stopped = await deliver(tap(chat, current.callback_data, current.text));
  assert.match(textOf(stopped), /Đã huỷ bước chốt đơn/);
  assert.equal((await state()).checkout, null);
  assert.equal((await cartOf(chat))[0].quantity, 1);
  assert.deepEqual(await services.orderService.getUserOrders(userOf(chat)), []);
});

test("cancel intent: Telegram distinguishes the draft from a placed order at each contact step", async () => {
  const chat = 555000249;
  const send = (value) => deliver(textUpdate(chat, value));
  const press = (id, title) => deliver(tap(chat, id, title));
  const state = () => services.channelStateService.get("telegram", userOf(chat));
  const confirm = button(await send("Thêm 1 Pepsi"), "confirm:");
  await press(confirm.callback_data, confirm.text);
  await press(BUTTON.checkout, "Chốt đơn");
  await press(BUTTON.delivery, "Giao hàng");
  const clarify = async (message, step) => {
    const before = await state();
    assert.equal(before.checkout.step, step);
    const reply = await send(message);
    assert.match(textOf(reply), /đơn đã đặt/);
    assert.ok(button(reply, BUTTON.cancelCheckout));
    assert.ok(button(reply, BUTTON.checkout));
    assert.equal(button(reply, "order:"), undefined);
    assert.equal(button(reply, "confirm:"), undefined);
    const after = await state();
    if (step === "review") {
      assertReviewRetired(before, after, message);
    } else {
      assert.deepEqual(after.checkout, before.checkout);
      assert.deepEqual(after.agentUsage, before.agentUsage);
    }
  };
  await clarify("Huỷ đơn giúp mình", "name");
  await press(BUTTON.checkout, "Tiếp tục chốt đơn");
  await send("Minh Anh");
  await clarify("huy don", "phone");
  await send("0900000249");
  await clarify("đừng hủy chốt đơn", "address");
  await clarify("hủy đơn #123", "address");
  const unknown = await send("hủy đơn #ABCDE123");
  assert.match(textOf(unknown), /không tìm thấy đơn #ABCDE123/);
  assert.equal((await state()).checkout.address, undefined);
  const review = await send("12 Đường Thử Nghiệm");
  const order = button(review, "order:");
  assert.ok(order);
  await clarify("hủy đơn", "review");
  const cancelled = await send("Huỷ chốt đơn giúp mình nhé!");
  assert.match(textOf(cancelled), /Đã huỷ bước chốt đơn/);
  assert.ok(cancelled.some((entry) => entry.reply_markup?.remove_keyboard));
  assert.equal((await state()).checkout ?? null, null);
  await press(order.callback_data, order.text);
  assert.equal((await services.orderService.getUserOrders(userOf(chat))).length, 0);
  assert.equal((await cartOf(chat))[0].quantity, 1);
});

test("cancel intent: retracting a Telegram cancellation retires the old button and preserves delivery", async () => {
  const chat = 555000252;
  const send = (message) => deliver(textUpdate(chat, message));
  const press = (action) => deliver(tap(chat, action.callback_data, action.text));
  const state = () => services.channelStateService.get("telegram", userOf(chat));
  const orders = () => services.orderService.getUserOrders(userOf(chat));
  const start = async () => {
    await press(button(await send("Thêm 1 Pepsi"), "confirm:"));
    await deliver(tap(chat, BUTTON.checkout, "Chốt đơn"));
    await deliver(tap(chat, BUTTON.delivery, "Giao hàng"));
    await send("Minh Anh");
    await send("0900000252");
  };
  await start();
  await press(button(await send("12 Đường Thử Nghiệm"), "order:"));
  const [first] = await orders();
  const code = first.id.slice(-8);
  await start();
  const proposal = button(await send(`Hủy đơn #${code}`), "confirm:");
  assert.ok(proposal);
  const before = await state();
  assert.equal(before.checkout.step, "address");
  const kept = await send(`Đừng huỷ đơn #${code} nữa`);
  assert.match(textOf(kept), /Đã rút yêu cầu huỷ đơn/);
  assert.ok(button(kept, BUTTON.checkout));
  assert.equal(button(kept, "confirm:"), undefined);
  assert.deepEqual((await state()).agentUsage, before.agentUsage);
  assert.match(textOf(await send("không hủy đơn nữa")), /Không có yêu cầu huỷ đơn/);
  await press(proposal);
  assert.equal((await orders())[0].status, "CONFIRMED");
  assert.ok((await services.adminService.kitchen()).cards.some((card) => card.id === first.id));
  assert.deepEqual((await state()).checkout, before.checkout);
  assert.equal((await cartOf(chat))[0].quantity, 1);
  assert.ok(button(await send("34 Đường Thử Nghiệm"), "order:"));
});

test("first message: greeting notice then a reply, to the same chat", async () => {
  const out = await deliver(textUpdate(555000111, "cho 1 pepsi"));
  assert.equal(out[0].text, TELEGRAM_GREETING_NOTICE);
  assert.ok(out.length >= 2, "a reply follows the notice");
  assert.ok([...out, ...signals].every((body) => body.chat_id === "555000111"), "every message and signal goes to the customer's chat");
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
  const { cancelToken, fulfillmentToken } = (await services.channelStateService.get("telegram", userOf(chat))).checkout;
  assert.ok(cancelToken);
  assert.ok(fulfillmentToken && fulfillmentToken !== cancelToken);
  assert.deepEqual(buttonsOf(start).map((entry) => entry.callback_data),
    [`${BUTTON.pickup}:${fulfillmentToken}`, `${BUTTON.delivery}:${fulfillmentToken}`, `${BUTTON.cancelCheckout}:${cancelToken}`]);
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
  assert.deepEqual([...again, ...signals], [], "a resent update (poller retry) gets no second reply");
});

test("B4: removing a promo keeps the Telegram checkout on the missing contact field", async () => {
  const chat = 555000244;
  const send = (message) => deliver(textUpdate(chat, message));
  const confirm = button(await send("Thêm 1 Pepsi"), "confirm:");
  await deliver(tap(chat, confirm.callback_data, confirm.text));
  await deliver(tap(chat, BUTTON.checkout, "Chốt đơn"));
  await deliver(tap(chat, BUTTON.delivery, "Giao hàng"));
  const removeAt = async (command, prompt) => {
    assert.match(textOf(await send("mã TEST20")), /ghi nhận mã TEST20/);
    const reply = await send(command);
    assert.match(textOf(reply), /Đã bỏ mã giảm giá/);
    assert.match(textOf(reply), prompt);
    assert.equal(button(reply, "order:"), undefined);
    assert.equal((await services.channelStateService.get("telegram", userOf(chat))).checkout.promotionCode, undefined);
  };
  await removeAt("bỏ mã", /Tên người nhận/);
  await removeAt("bỏ mã TEST20", /Tên người nhận/);
  await send("Minh Anh");
  await removeAt("hủy voucher", /số điện thoại/);
  await removeAt("hủy voucher test20 nhé!", /số điện thoại/);
  await send("0900000244");
  await removeAt("không dùng mã nữa", /địa chỉ giao hàng/);
  await removeAt("không dùng mã giảm giá TEST20 nữa nhé", /địa chỉ giao hàng/);
  const review = await send("12 Đường Thử Nghiệm");
  assert.match(textOf(review), /Người nhận: Minh Anh · 0900000244/);
  assert.match(textOf(review), /Giao tới: 12 Đường Thử Nghiệm/);
  assert.doesNotMatch(textOf(review), /TEST20/);
  assert.ok(button(review, "order:"));
  assert.equal((await cartOf(chat))[0].quantity, 1);
  assert.equal((await services.orderService.getUserOrders(userOf(chat))).length, 0);
});

test("B4: Telegram only removes the named code and retires the discounted order button", async () => {
  const chat = 555000247;
  const send = (message) => deliver(textUpdate(chat, message));
  const press = (action) => deliver(tap(chat, action.callback_data, action.text));
  const draft = async () => (await services.channelStateService.get("telegram", userOf(chat))).checkout;
  await services.promotionService.save({
    code: "CHECK-20", title: "Giảm 20%", discountType: "percent", value: 20, minimumSubtotal: 0, maxDiscount: 50000,
    isActive: true, startsAt: new Date(Date.now() - 3600000).toISOString(), endsAt: new Date(Date.now() + 86400000).toISOString(),
  });
  await press(button(await send("Thêm 1 Pepsi"), "confirm:"));
  await deliver(tap(chat, BUTTON.checkout, "Chốt đơn"));
  await deliver(tap(chat, BUTTON.pickup, "Nhận tại quán"));
  await send("mã CHECK-20");
  const other = await send("bỏ mã CHECK20");
  assert.match(textOf(other), /vẫn giữ mã CHECK-20/);
  assert.match(textOf(other), /Tên người nhận/);
  assert.equal((await draft()).customerName, undefined);
  await send("Minh Anh");
  const discounted = button(await send("0900000247"), "order:");
  const previous = (await draft()).review;
  assert.ok(previous.promotionRevision);
  const removed = await send("bỏ mã check-20");
  assert.match(textOf(removed), /Đã bỏ mã giảm giá/);
  const current = button(removed, "order:");
  assert.notEqual(current.callback_data, discounted.callback_data);
  const review = (await draft()).review;
  assert.ok(review.expectedTotal > previous.expectedTotal);
  assert.equal(review.promotionRevision, undefined);
  assert.match(textOf(await press(discounted)), /bản xem lại cũ/);
  assert.equal((await services.orderService.getUserOrders(userOf(chat))).length, 0);
  await press(current);
  const orders = await services.orderService.getUserOrders(userOf(chat));
  assert.equal(orders.length, 1);
  assert.equal(orders[0].discount, 0);
  assert.equal(orders[0].total, review.expectedTotal);
});

// ---- docs/compliance.md 6.1b: the rules shared with WhatsApp, on Telegram, through the real webhook, worker and services ----
/** Everything the local driver has written to disk (one JSON store), as text. */
const onDisk = () => fs.readdirSync(process.env.LOCAL_DATA_DIR, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8")).join("\n");

test("C-WA-3 on Telegram: after \"dừng\" one last message, then silence until \"bắt đầu\"", async () => {
  const chat = 555000441;
  await deliver(textUpdate(chat, "Thêm 1 Pepsi"));
  assert.deepEqual((await deliver(textUpdate(chat, "dừng"))).map((body) => body.text), [notices.OPT_OUT_CONFIRM]);
  assert.deepEqual(await deliver(textUpdate(chat, "Thêm 1 Pepsi")), [], "no reply while opted out");
  assert.deepEqual(signals, [], "not even a typing signal while opted out");
  await deliver(textUpdate(chat, "bắt đầu"));
  assert.ok(button(await deliver(textUpdate(chat, "Thêm 1 Pepsi")), "confirm:"), "the bot answers again");
});

test("C-WA-6 on Telegram: \"gặp nhân viên\" tells the customer and flags the conversation for staff", async () => {
  const chat = 555000442;
  const out = await deliver(textUpdate(chat, "gặp nhân viên"));
  assert.ok(out.some((body) => body.text === notices.HUMAN_HANDOFF));
  const waiting = await deliver(textUpdate(chat, "Thêm 1 Pepsi"));
  assert.equal(button(waiting, "confirm:"), undefined, "the bot does not order while the customer waits for staff");
  assert.ok((await services.channelStateService.get("telegram", userOf(chat))).humanRequestedAt);
});

test("C-WA-6 on Telegram: staff silent for 10 minutes: one notice, and its button gives the chat back to the bot", async () => {
  const chat = 555000449, id = userOf(chat), staff = services.channelStaffService;
  await deliver(textUpdate(chat, "menu có gì"));
  await staff.takeOver(id, "admin", (await services.channelStateService.get("telegram", id)).revision);
  assert.deepEqual(await deliver(textUpdate(chat, "mình muốn đặt đơn")), []);
  const state = await services.channelStateService.get("telegram", id);
  await staff.repository.saveConversationState({ ...state, takenOverAt: new Date(Date.now() - 11 * 60_000).toISOString(), revision: "aged" }, state.revision);
  const told = await deliver(textUpdate(chat, "có ai không"));
  assert.equal(textOf(told), notices.STAFF_SILENT);
  const back = button(told, "channel:");
  assert.equal(back.text, "Tiếp tục với bot");
  const resumed = await deliver(tap(chat, back.callback_data, back.text));
  assert.ok(textOf(resumed).includes(notices.CHANNEL_CONTINUE));
  assert.equal((await services.channelStateService.get("telegram", id)).mode, "AI");
});

test("C-DP-4 on Telegram: a card number is masked before it is stored, and the customer is warned", async () => {
  const chat = 555000443;
  const out = await deliver(textUpdate(chat, "thẻ của mình là 4111 1111 1111 1111 nhé"));
  assert.ok(out.some((body) => body.text === notices.SENSITIVE_DATA_WARNING));
  const stored = onDisk();
  assert.match(stored, /thẻ của mình là \[đã che\]/, "the masked message is in the store");
  assert.doesNotMatch(stored, /4111[ ]?1111/, "the number itself is not");
});

test("C-DP-3 on Telegram: \"xóa dữ liệu\" waits for the running order, then removes the chat, the name, the chat id and the contact", async () => {
  const chat = 7012345678, name = "Khách Thử Xoá", phone = "0900000044", said = "tuần này sinh nhật bé Na";
  await deliver(textUpdate(chat, said, name));
  const confirm = button(await deliver(textUpdate(chat, "Thêm 1 Pepsi", name)), "confirm:");
  await deliver(tap(chat, confirm.callback_data, confirm.text, name));
  await deliver(tap(chat, BUTTON.checkout, "Chốt đơn", name));
  await deliver(tap(chat, BUTTON.pickup, "Nhận tại quán", name));
  await deliver(tap(chat, BUTTON.profileName, "Dùng tên này", name));
  const order = button(await deliver(textUpdate(chat, phone, name)), "order:");
  await deliver(tap(chat, order.callback_data, order.text, name));
  const [placed] = await services.orderService.getUserOrders(userOf(chat));
  assert.equal(placed.phone, phone);
  for (const value of [said, name, phone, String(chat)]) assert.ok(onDisk().includes(value), "stored before the deletion: " + value);

  const ask = async () => button(await deliver(textUpdate(chat, "xóa dữ liệu", name)), "erase:");
  const early = await ask();
  assert.equal(textOf(await deliver(tap(chat, early.callback_data, early.text, name))), notices.ERASURE_BLOCKED_ACTIVE);
  for (const [from, to] of [["CONFIRMED", "PREPARING"], ["PREPARING", "READY"], ["READY", "COMPLETED"]])
    await services.adminService.transition(placed.id, from, to);
  const final = await ask();
  assert.equal(textOf(await deliver(tap(chat, final.callback_data, final.text, name))), notices.ERASURE_DONE);
  assert.equal(await services.channelStateService.get("telegram", userOf(chat)), null);
  const kept = await services.orderService.getOrderById(placed.id);
  assert.match(kept.userId, /^erased_/);
  assert.equal(kept.total, placed.total, "the amounts stay for reporting");
  for (const value of [said, name, phone, String(chat)]) assert.ok(!onDisk().includes(value), "still stored after the deletion: " + value);
});

test("not on the allowlist: nothing stored, nothing sent", async () => {
  const saved = { open: process.env.TELEGRAM_INBOUND_OPEN, list: process.env.TELEGRAM_ALLOWLIST };
  Object.assign(process.env, { TELEGRAM_INBOUND_OPEN: "0", TELEGRAM_ALLOWLIST: "999" });
  delete globalThis.kfcTelegramLocalRuntime;
  runtime = localTelegramRuntime(readTelegramConfig());
  try {
    const out = await deliver(textUpdate(555000222, "cho 2 gà rán"));
    assert.deepEqual([...out, ...signals], []);
    assert.equal(await services.channelStateService.get("telegram", userOf(555000222)), null, "no conversation state");
  } finally {
    Object.assign(process.env, { TELEGRAM_INBOUND_OPEN: saved.open });
    if (saved.list === undefined) delete process.env.TELEGRAM_ALLOWLIST;
    else process.env.TELEGRAM_ALLOWLIST = saved.list;
    delete globalThis.kfcTelegramLocalRuntime;
  }
});
