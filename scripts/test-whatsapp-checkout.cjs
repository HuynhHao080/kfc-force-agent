/* eslint-disable @typescript-eslint/no-require-imports -- Offline tests for WhatsApp confirmation buttons and chat checkout (issue #16, phase 4). Mock AI, demo catalog, fake Graph API, no network. */
require("./offline-network-guard.cjs");
const os = require("node:os"), fs = require("node:fs"), path = require("node:path");
Object.assign(process.env, {
  // Main flow: orders go to the kitchen (no redirect to the KFC website).
  AI_PROVIDER: "mock", PERSISTENCE_DRIVER: "local", KFC_PURCHASE_ASSISTANT: "0",
  LOCAL_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "kfc-whatsapp-checkout-")),
  SESSION_SECRET: "synthetic-whatsapp-checkout-signing-secret-2026",
  WHATSAPP_VERIFY_TOKEN: "verify-me", WHATSAPP_APP_SECRET: "synthetic-app-secret-for-offline-tests",
  WHATSAPP_ACCESS_TOKEN: "synthetic-access-token-do-not-log", WHATSAPP_PHONE_NUMBER_ID: "200000000000001", WHATSAPP_GRAPH_VERSION: "v21.0",
  CHANNEL_ID_SECRET: "synthetic-channel-id-secret-32-chars-min", CHANNEL_QUEUE_DRIVER: "local",
  // Functional tests send to many synthetic numbers; the test-number allowlist (C-WA-2) is tested in test-compliance.cjs.
  WHATSAPP_ENV: "live", WHATSAPP_INBOUND_OPEN: "1", CHANNEL_DEBOUNCE_MS: "20",
});
require("./register-typescript.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

// Fake Graph API: records every outbound payload.
const graph = [];
global.fetch = async (url, init) => {
  graph.push(JSON.parse(init.body));
  return new Response(JSON.stringify({ messages: [{ id: "wamid.OUT" + graph.length }] }), { status: 200, headers: { "content-type": "application/json" } });
};
const { services } = require("../src/lib/agent/agent-core.ts");
const route = require("../src/app/api/channels/whatsapp/webhook/route.ts");
const { localWhatsAppRuntime } = require("../src/lib/channels/whatsapp/local-runtime.ts");
const { readWhatsAppConfig } = require("../src/lib/channels/whatsapp/config.ts");
const { channelUserId } = require("../src/lib/channels/whatsapp/identity.ts");
const { parseButton, proposalMessage, BUTTON } = require("../src/lib/channels/messages.ts");
const notices = require("../src/lib/channels/notices.ts");
const { notifyOrderStatus, orderStatusMessage } = require("../src/lib/channels/order-notifications.ts");
const { startCheckout, CHECKOUT_TTL_MS } = require("../src/lib/channels/checkout-flow.ts");
const { agentCoreChatPort } = require("../src/channels/lambda/channel-worker.ts");

const runtime = localWhatsAppRuntime(readWhatsAppConfig());
let seq = 0;
/**
 * Sends customer messages through the signed webhook. Use {id, title, list: true} for a list reply.
 * An array delivers several webhooks before any of them is processed (e.g. a double tap).
 */
async function say(waId, input, name = "Khách Test") {
  for (const one of Array.isArray(input) ? input : [input]) {
    const replyType = one.list ? "list_reply" : "button_reply";
    const message = typeof one === "string"
      ? { type: "text", text: { body: one } }
      : { type: "interactive", interactive: { type: replyType, [replyType]: { id: one.id, title: one.title ?? "nút" } } };
    const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "1", changes: [{ field: "messages", value: {
      messaging_product: "whatsapp", metadata: { display_phone_number: "15550000000", phone_number_id: "200000000000001" },
      contacts: [{ profile: { name }, wa_id: waId }],
      messages: [{ from: waId, id: "wamid.C" + (++seq), timestamp: String(Math.floor(Date.now() / 1000)), ...message }] } }] }] });
    const response = await route.POST(new Request("http://localhost/api/channels/whatsapp/webhook", { method: "POST", body: raw,
      headers: { "x-hub-signature-256": "sha256=" + crypto.createHmac("sha256", process.env.WHATSAPP_APP_SECRET).update(raw).digest("hex") } }));
    assert.equal(response.status, 200);
  }
  await runtime.drain();
  return graph.splice(0);
}
const textOf = (out) => out.map((p) => p.text?.body ?? p.interactive?.body?.text ?? "").join("\n");
const buttonsOf = (out) => out.flatMap((p) => p.interactive?.action?.buttons?.map((b) => b.reply) ?? []);
const titlesOf = (out) => buttonsOf(out).map((entry) => entry.title);
const button = (out, prefix) => buttonsOf(out).find((b) => b.id.startsWith(prefix));
const rowsOf = (out) => out.flatMap((p) => p.interactive?.action?.sections?.flatMap((section) => section.rows) ?? []);
function choose(waId, out, prefix, name) {
  const entry = button(out, prefix + ":");
  assert.ok(entry, "expected an offered choice " + prefix);
  return say(waId, entry, name);
}
async function chooseMethod(waId, method, name) {
  const methods = await say(waId, { id: BUTTON.checkout, title: "Chốt đơn" });
  return choose(waId, methods, method, name);
}
async function pickupWithProfile(waId) {
  const recipient = await chooseMethod(waId, BUTTON.pickup);
  return choose(waId, recipient, BUTTON.profileName);
}
function reviewChoice(out, choice) {
  const row = rowsOf(out).find((row) => row.id.endsWith(":" + choice));
  assert.ok(row, "review edit choice: " + choice);
  return { ...row, list: true };
}
const cartOf = async (waId) => (await services.cartService.getCartView(channelUserId(waId, process.env.CHANNEL_ID_SECRET)))?.items ?? [];
const userOf = (waId) => channelUserId(waId, process.env.CHANNEL_ID_SECRET);
const pepsi = async () => (await services.menuService.getAvailableMenuItems()).find((item) => /pepsi/i.test(item.name));

/** Puts one Pepsi in the customer's cart through a confirmed proposal. */
async function cartWithPepsi(waId) {
  const proposed = await say(waId, "Thêm 1 Pepsi");
  const confirm = button(proposed, "confirm:");
  assert.ok(confirm, "the proposal comes with a confirm button");
  await say(waId, { id: confirm.id, title: confirm.title });
  assert.equal((await cartOf(waId)).length, 1);
}

// Use buttons from the actual replies so an old tap cannot silently get the newest token.
async function promptSession(index) {
  const id = String(84900000280 + index);
  const state = async () => (await services.channelStateService.get("whatsapp", userOf(id))).checkout;
  const send = (value) => say(id, value, "An");
  const press = (entry, name = "An") => say(id, entry, name);
  const start = () => press({ id: BUTTON.checkout, title: "Chốt đơn" });
  await cartWithPepsi(id);
  const ask = async (step) => {
    const pickup = button(await start(), BUTTON.pickup);
    return step === "fulfillment" ? pickup : button(await press(pickup), BUTTON.profileName);
  };
  return { id, state, send, press, ask };
}

for (const [index, step] of ["fulfillment", "name"].entries()) {
  test(`prompt: WhatsApp ignores an old ${step} button on a new draft and accepts the current one`, async () => {
    const { id, state, send, press, ask } = await promptSession(index);
    const old = await ask(step);
    await send("Huỷ chốt đơn");
    const fresh = await ask(step);
    const before = await state();
    assert.equal(before.step, step);
    const legacy = { ...old, id: step === "name" ? BUTTON.profileName : BUTTON.pickup };
    for (const stale of [old, legacy]) {
      const reply = await press(stale);
      assert.deepEqual(await state(), before);
      assert.ok(button(reply, BUTTON.checkout));
      assert.equal(button(reply, "order:"), undefined);
    }
    assert.notEqual(old.id, fresh.id);
    assert.ok(Buffer.byteLength(fresh.id) <= 64);
    await press(fresh);
    const next = await state();
    assert.equal(next.step, step === "fulfillment" ? "name" : "review");
    assert.equal(next.startedAt, before.startedAt);
    if (step === "name") assert.equal(next.profileOffer, undefined);
    else assert.notEqual(next.profileOffer.token, before.fulfillmentToken);
    assert.equal((await cartOf(id))[0].quantity, 1);
    assert.equal((await services.orderService.getUserOrders(userOf(id))).length, 0);
  });

  test(`prompt: WhatsApp preserves a replacement draft just before the ${step} write`, async (t) => {
    const { state, press, ask } = await promptSession(index + 2);
    const current = await ask(step);
    const service = services.channelStateService;
    const update = service.update.bind(service);
    const replacement = { step: "fulfillment", startedAt: new Date().toISOString(), cancelToken: crypto.randomUUID() };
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

test("prompt: WhatsApp rejects a replaced question, even at the same step or at review", async () => {
  const { state, send, ask, press } = await promptSession(5);
  const old = await ask("fulfillment");
  const fresh = button(await send("bỏ mã"), BUTTON.pickup);
  const pending = await state();
  assert.notEqual(old.id, fresh.id);
  await press(old);
  assert.deepEqual(await state(), pending);
  const profile = button(await press(fresh), BUTTON.profileName);
  await press(profile);
  const review = await state();
  assert.equal(review.step, "review");
  const stale = await press(old);
  assert.deepEqual(await state(), review);
  assert.ok(button(stale, BUTTON.checkout));
  assert.equal(button(stale, "order:"), undefined);
});

test("prompt: WhatsApp shows the changed profile name before accepting it", async () => {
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
  assert.notEqual(fresh.id, old.id);
  assert.ok(!fresh.id.includes("Bình"));
  await press(old, "Bình");
  assert.deepEqual(await state(), pending);
  await press(fresh, "Bình");
  assert.equal((await state()).customerName, "Bình");
});

async function reviewSession(index) {
  const session = await promptSession(index);
  const { ask, press } = session;
  const review = await press(await ask("name"));
  return { ...session, edit: button(review, "review-edit:"), order: button(review, "order:") };
}

test("review: WhatsApp old edit and order buttons keep the current delivery and name choices usable", async () => {
  const { id, send, press, state, edit, order } = await reviewSession(6);
  await send("Huỷ chốt đơn");
  const methods = await press({ id: BUTTON.checkout, title: "Chốt đơn" });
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
  assert.equal((await state()).step, "address");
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

test("review: WhatsApp a delayed edit cannot overwrite the next checkout on retry", async (t) => {
  const { id, press, state, edit } = await reviewSession(7);
  const menu = await press(edit);
  const rename = reviewChoice(menu, "name");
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
  test(`review: WhatsApp returns the receipt without losing a newer ${newerReceipt ? "receipt" : "draft"}`, async (t) => {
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
    const { lastOrder } = await services.channelStateService.get("whatsapp", userOf(id));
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
  const id = "84900000" + (300 + index);
  const send = (...lines) => say(id, lines);
  const press = (entry) => say(id, entry);
  await cartWithPepsi(id);
  await chooseMethod(id, method);
  const state = () => services.channelStateService.get("whatsapp", userOf(id));
  const orders = () => services.orderService.getUserOrders(userOf(id));
  assert.equal((await state()).checkout.step, "name");
  return { id, send, press, state, orders };
}

test("batch: WhatsApp keeps the explicit delivery details separate and waits for confirmation", async () => {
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

test("batch: WhatsApp accepts a multiline pickup without silently keeping a delivery address", async () => {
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

test("batch: WhatsApp does not guess between two phones or mix commands into contact details", async () => {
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

test("batch: WhatsApp separates a name with Vietnamese accents from the ward", async () => {
  const { send, state, orders } = await contactBatch(8);
  const review = await send("Phương Anh", "0900000328", "12 Đường Thử Nghiệm", "Phường 4");
  assert.ok(button(review, "order:"));
  const { checkout } = await state();
  assert.equal(checkout.customerName, "Phương Anh");
  assert.equal(checkout.address, "12 Đường Thử Nghiệm Phường 4");
  assert.deepEqual(await orders(), []);
});

test("batch: WhatsApp keeps a separate address when the phone is missing", async () => {
  const { send, state, orders } = await contactBatch(4);
  const address = "12 Đường Thử Nghiệm";
  await send("Minh Anh", address);
  const { checkout } = await state();
  assert.equal(checkout.customerName, "Minh Anh");
  assert.equal(checkout.address, address);
  assert.equal(checkout.step, "review");
  assert.equal(checkout.phone, "0900000304");
  assert.deepEqual(await orders(), []);
});

test("batch: WhatsApp address lines cannot absorb a promo command or a second phone", async () => {
  const { send, state, orders } = await contactBatch(5);
  await send("Minh Anh");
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

test("batch: WhatsApp retries on the current draft before writing contact details", async (t) => {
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

for (const [index, fields] of [
  "Minh Anh, 0900 000 312, 12 Đường Thử Nghiệm, Phường 4",
  "Tên: Minh Anh, SĐT: 0900000312, Địa chỉ: 12 Đường Thử Nghiệm, Phường 4",
  "Minh Anh 0900000312 Địa chỉ: 12 Đường Thử Nghiệm, Phường 4",
].entries()) {
  test(`inline: WhatsApp splits contact format ${index + 1} without losing address punctuation`, async () => {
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

test("inline: WhatsApp refuses ambiguous or mixed details locally and keeps the prompt", async () => {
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

test("inline: WhatsApp keeps a Vietnamese family name and separates a one-digit house number", async () => {
  const { send, state, orders } = await contactBatch(17);
  const review = await send("Dương Minh Anh 0900000317 5 Đường Thử Nghiệm");
  assert.ok(button(review, "order:"));
  const { checkout } = await state();
  assert.equal(checkout.customerName, "Dương Minh Anh");
  assert.equal(checkout.phone, "0900000317");
  assert.equal(checkout.address, "5 Đường Thử Nghiệm");
  assert.deepEqual(await orders(), []);
});

test("inline: WhatsApp a cart change at the name step waits for approval and preserves checkout", async () => {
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

test("inline: WhatsApp cart requests at the address step never submit the order or change the draft", async () => {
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

test("inline: WhatsApp changing a dish while entering the address never fills the address", async () => {
  const { id, send, press, state, orders } = await contactBatch(15);
  await send("Minh Anh");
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

test("vi: WhatsApp keeps action words out of the name and address until the customer supplies both", async () => {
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
  test("vi: WhatsApp separates Vietnamese names and streets from commands " + index, async () => {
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

test("vi: WhatsApp does not mistake quantities or a mixed request for a street", async () => {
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

for (const [index, line] of [
  "2 người ăn gì?", "Kiểm tra đơn hàng", "Địa chỉ: Có combo nào ngon không?",
].entries()) {
  test("address intent: WhatsApp stays at the address prompt for a question " + index, async () => {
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
  test("address intent: WhatsApp confirms only the revised destination " + index, async () => {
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
    assert.notEqual(current.id, old.id);
    assert.match(textOf(await press(old)), /bản xem lại cũ/i);
    assert.deepEqual(await orders(), []);
    await press(current);
    await press(current);
    const placed = await orders();
    assert.equal(placed.length, 1);
    assert.equal(placed[0].shippingAddress.address, address);
  });
}

test("address intent: WhatsApp asks for a single destination and retires the old order button", async () => {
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

test("mixed delivery: WhatsApp separates cart commands before and after the address", async () => {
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

test("mixed swap: WhatsApp keeps delivery details out of the agent and retires the order button", async () => {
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

test("mixed swap: WhatsApp accepts polite item-only swaps while waiting for an address", async () => {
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

test("mixed swap: WhatsApp keeps bare quantity corrections separate from delivery instructions", async () => {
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

test("address intent: WhatsApp still routes a drink substitution to the agent", async () => {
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

test("address intent: WhatsApp rejects questions in a batch and keeps mixed directions private", async () => {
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

test("address intent: WhatsApp does not switch pickup to delivery on a typed destination", async () => {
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

test("location change: WhatsApp asks for an address instead of saving a change of location", async () => {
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

test("location change: WhatsApp keeps an incomplete move private and confirms only the new address", async () => {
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

test("location change: WhatsApp clarifies rejected addresses and references to a previous delivery", async () => {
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

test("location change: WhatsApp keeps pickup and leaves an explicit delivery correction usable", async () => {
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

test("clear address: WhatsApp keeps notes and place names that resemble a change of location", async () => {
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

test("clear address: WhatsApp still asks when a message rejects a place or gives no usable one", async () => {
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

test("clear address: WhatsApp saves a written address at review without cutting its name", async () => {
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

test("clear request: WhatsApp hands a cart request to the agent unless it carries a delivery place", async () => {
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

test("clear request: WhatsApp asks which order to cancel instead of asking for an address", async () => {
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

test("dish name: WhatsApp sends a dish typed at the address step to the agent instead of saving it", async (t) => {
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

test("dish name: WhatsApp keeps the address when a dish is typed at review", async (t) => {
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

test("dish name: WhatsApp asks again when a dish and an address share one message", async (t) => {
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

test("dish name: WhatsApp finds a dish joined to an address without a comma or a quantity", async (t) => {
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

test("dish name: WhatsApp separates an uncounted dish from a street address in either order", async (t) => {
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

test("dish name: WhatsApp still accepts people and places that share words with the menu", async (t) => {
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

test("name step: WhatsApp keeps mixed-accent questions out of delivery orders", async () => {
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

test("name step: WhatsApp keeps short shipping fees out of pickup and retires the old review button", async () => {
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

test("name step: WhatsApp rejects a shipping question during review and accepts the corrected name", async () => {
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

test("name step: WhatsApp asks for the name again instead of saving a question or a message", async () => {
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

test("name step: WhatsApp still accepts real names that share words with a question", async () => {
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

test("name step: WhatsApp takes a customer called Dũng or Dung at their word and never stops the messages", async () => {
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

test("name step: WhatsApp keeps a question out of the name when it comes with a phone number or edits the order", async () => {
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

test("dung: WhatsApp asks a customer who sends only “Dung” at the name step and saves the name after one press", async () => {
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
    // WhatsApp đã biết số của khách nên sau tên là bản xem lại.
    const review = await press(yes);
    const named = await state();
    assert.equal(named.checkout.customerName, "Dung", line);
    assert.equal(named.checkout.step, "review", line);
    assert.equal(named.checkout.startedAt, before.checkout.startedAt, line);
    assert.ok(button(review, "order:"), line);
    assert.ok(textOf(review).includes("Dung"), line);
    assert.deepEqual(await orders(), [], line);
  }
});

test("dung: WhatsApp stops, goes on or uses the account name from the question about “Dung”", async () => {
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

test("dung: WhatsApp takes the “Tên là Dung” button only for the checkout that asked", async () => {
  const { send, press, state, ask } = await promptSession(12);
  await ask("name");
  const old = button(await send("Dung"), BUTTON.nameDung);
  assert.ok(Buffer.byteLength(old.id) <= 64);
  await send("Huỷ chốt đơn");
  await ask("name");
  const before = await state();
  for (const stale of [old, { ...old, id: BUTTON.nameDung }]) {
    assert.ok(button(await press(stale), BUTTON.checkout));
    assert.deepEqual(await state(), before);
  }
  // Nút đúng lần chốt đơn nhưng đã qua bước tên: không đổi gì, chỉ nhắc quay lại bước hiện tại.
  const current = button(await send("Dung"), BUTTON.nameDung);
  assert.notEqual(current.id, old.id);
  await send("Lan");
  const named = await state();
  assert.equal(named.step, "review");
  assert.ok(button(await press(current), BUTTON.checkout));
  assert.deepEqual(await state(), named);
});

test("dung: WhatsApp brings the customer back to the step in progress", async () => {
  const chat = await contactBatch(138);
  const { press } = chat;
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
  // WhatsApp đã biết số của khách nên sau tên là địa chỉ.
  await chat.send("Minh Anh");
  await check("address");
  await chat.send("12 Đường Thử Nghiệm, Phường 4");
  await check("review");
  const review = await press(button(await chat.send("dung"), BUTTON.checkout));
  await press(button(review, "order:"));
  const [order] = await chat.orders();
  assert.equal(order.customerName, "Minh Anh");
  assert.equal(order.shippingAddress.address, "12 Đường Thử Nghiệm, Phường 4");
});

test("dung: WhatsApp keeps a waiting proposal and takes “em Dung” with a phone number as a name", async () => {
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

test("dung: WhatsApp takes the “Tên là Dung” button only while its own name question is open", async () => {
  const chat = await contactBatch(180);
  const press = (entry) => chat.press(entry);
  const choice = (out, end) => reviewChoice(out, end.slice(1));
  const old = button(await chat.send("Dung"), BUTTON.nameDung);
  await chat.send("Lan");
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

test("dung: WhatsApp does not save a request such as “dung ngay” as the name when a phone number comes with it", async () => {
  for (const [index, words] of ["dung ngay", "dung di", "vui lòng dung", "cho mình dung", "em dung"].entries()) {
    const { send, state } = await contactBatch(181 + index, BUTTON.pickup);
    const before = await state();
    await send(words + ", 0900000442");
    const after = await state();
    assert.deepEqual(after.checkout, before.checkout, words);
    assert.equal(after.optedOutAt, undefined, words);
  }
});

test("dung: WhatsApp reads messages sent together as one turn", async () => {
  // Chữ trước, nút ngay sau: "dung" có thể là "dùng [tên này]", nên làm theo nút.
  const chosen = await promptSession(15);
  const offer = await chosen.ask("name");
  await say(chosen.id, ["dung", offer], "An");
  assert.equal((await chosen.state()).customerName, "An");
  // "dừng" nói rõ thì vẫn ngừng, không bị lưu thành tên.
  const sure = await promptSession(16);
  const current = await sure.ask("name");
  assert.equal(textOf(await say(sure.id, ["dừng", current], "An")), notices.OPT_OUT_CONFIRM);
  assert.equal(await sure.state(), null);
  // Gửi lặp lại cùng một ý.
  const twice = await contactBatch(186);
  assert.equal(textOf(await twice.send("dung", "Dung ạ")), notices.NAME_OR_STOP);
  assert.equal(textOf(await twice.send("dừng", "dừng")), notices.OPT_OUT_CONFIRM);
});

test("address guard: WhatsApp retires the old order button and repeats the address when a review message goes to the agent", async () => {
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

test("address guard: WhatsApp keeps a new place without a house number out of the agent and asks", async () => {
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

test("address guard: WhatsApp never stores a question or a change of mind as the address", async () => {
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
  test("address guard: WhatsApp keeps a real place that resembles a question " + index, async () => {
    const { send, state } = await contactBatch(83 + index);
    await send("Minh Anh", "0900000383");
    await send(line);
    assert.equal((await state()).checkout.address, address);
  });
}

test("review text: WhatsApp updates only the requested contact, then requires a new confirmation", async () => {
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
    assert.notEqual(next.id, old.id);
    const stale = await press(old);
    assert.match(textOf(stale), /bản xem lại cũ/i);
    assert.equal(button(stale, "order:").id, next.id);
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

test("review text: WhatsApp asks instead of guessing and retires the previous order button", async () => {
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
    review = await press(reviewChoice(menu, "back"));
    assert.ok(button(review, "order:"));
  }
});

test("review text: WhatsApp a menu question is not an address and a polite request is not a name", async () => {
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

test("review text: WhatsApp requests a missing phone without reusing the order or account number", async () => {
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

test("review text: WhatsApp keeps pickup separate from a delivery address", async () => {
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

test("review text: WhatsApp a delayed correction cannot overwrite another draft", async (t) => {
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

test("01 a proposal arrives with confirm/skip buttons and the server summary; typing 'xác nhận' never executes; the button does", async () => {
  const waId = "84900000101";
  const proposed = await say(waId, "Thêm 1 Pepsi");
  const confirm = button(proposed, "confirm:"), skip = button(proposed, "skip:");
  assert.equal(confirm.title, "Xác nhận thao tác");
  assert.equal(skip.title, "Bỏ qua");
  assert.equal(confirm.id.slice(8), skip.id.slice(5), "both buttons point to the same proposal");
  assert.match(textOf(proposed), /Pepsi/);
  const pending = await services.sessionService.getConversationContext((await services.sessionService.getActiveSession(userOf(waId))).id);
  for (const line of pending.context.pendingConfirmation.summary) assert.ok(textOf(proposed).includes(line), "server summary shown: " + line);

  const typed = await say(waId, "xác nhận");
  assert.equal((await cartOf(waId)).length, 0, "typed assent does not change the cart");
  assert.equal(button(typed, "confirm:")?.id, confirm.id, "the same proposal's buttons are shown again");

  const done = await say(waId, { id: confirm.id, title: confirm.title });
  assert.equal((await cartOf(waId))[0].quantity, 1);
  assert.equal(button(done, BUTTON.checkout)?.title, "Chốt đơn", "a non-empty cart offers checkout");
  const again = await say(waId, { id: confirm.id, title: confirm.title });
  assert.equal((await cartOf(waId))[0].quantity, 1, "a second press does not repeat the change");
  assert.match(textOf(again), /Không có thao tác đang chờ xác nhận/);
});

test("02 stale buttons: a superseded proposal shows the latest one; a cart changed elsewhere blocks the old proposal", async () => {
  const waId = "84900000102";
  const first = button(await say(waId, "Thêm 1 Pepsi"), "confirm:");
  const latest = await say(waId, "Thêm 2 Pepsi");
  const second = button(latest, "confirm:");
  assert.notEqual(first.id, second.id);
  const stale = await say(waId, { id: first.id, title: first.title });
  assert.equal((await cartOf(waId)).length, 0, "the superseded proposal is not executed");
  assert.equal(button(stale, "confirm:")?.id, second.id, "the latest preview is sent again with its own buttons");

  // The cart changes outside this proposal (e.g. the web tab): the proposal's cart signature no longer matches.
  await services.cartService.addMenuItem(userOf(waId), await pepsi(), 5);
  const blocked = await say(waId, { id: second.id, title: second.title });
  assert.match(textOf(blocked), /Giỏ hàng hoặc giá đã thay đổi/);
  assert.equal((await cartOf(waId))[0].quantity, 5, "only the outside change is in the cart");
});

test("03 skip: drops exactly the shown proposal; an old skip button shows the current proposal instead", async () => {
  const waId = "84900000103";
  const old = button(await say(waId, "Thêm 1 Pepsi"), "skip:");
  const current = await say(waId, "Thêm 3 Pepsi");
  const changed = await say(waId, { id: old.id, title: "Bỏ qua" });
  assert.match(textOf(changed), /Đề xuất đã thay đổi/);
  assert.equal(button(changed, "skip:")?.id, button(current, "skip:").id);
  const skipped = await say(waId, { id: button(current, "skip:").id, title: "Bỏ qua" });
  assert.match(textOf(skipped), /Đã bỏ qua đề xuất/);
  assert.equal((await cartOf(waId)).length, 0);
  const confirmAfterSkip = await say(waId, { id: button(current, "confirm:").id, title: "Xác nhận thao tác" });
  assert.equal((await cartOf(waId)).length, 0, "a skipped proposal cannot be confirmed later");
  assert.match(textOf(confirmAfterSkip), /Không có thao tác đang chờ/);
});

test("04 checkout (pickup, Vietnamese number): one order on the kitchen board; pressing 'Đặt đơn' twice gives one order", async () => {
  const waId = "84900000104";
  await cartWithPepsi(waId);
  const start = await say(waId, { id: BUTTON.checkout, title: "Chốt đơn" });
  const { cancelToken, fulfillmentToken } = (await services.channelStateService.get("whatsapp", userOf(waId))).checkout;
  assert.ok(cancelToken);
  assert.ok(fulfillmentToken && fulfillmentToken !== cancelToken);
  assert.deepEqual(buttonsOf(start).map((b) => b.id),
    [`${BUTTON.pickup}:${fulfillmentToken}`, `${BUTTON.delivery}:${fulfillmentToken}`, `${BUTTON.cancelCheckout}:${cancelToken}`]);
  const named = await choose(waId, start, BUTTON.pickup);
  assert.match(textOf(named), /Tên người nhận: Khách Test/);
  const review = await choose(waId, named, BUTTON.profileName);
  const text = textOf(review);
  assert.match(text, /Nhận tại quán/);
  assert.match(text, /Người nhận: Khách Test · 0900000104/, "phone taken from the WhatsApp number");
  assert.doesNotMatch(text, /Phí giao/);
  assert.match(text, /Giá demo, chưa thanh toán\./, "C-BR-5: the order review says the price is a demo and nothing is paid");
  const order = button(review, "order:");
  assert.equal(order.title, "Đặt đơn");
  const item = await pepsi();
  assert.match(text, new RegExp(`Tổng: ${new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 }).format(item.price).replace(/\s/g, "\\s")}`));

  // Double tap: both presses are delivered before either is processed. One order, then "already placed".
  const both = await say(waId, [{ id: order.id, title: "Đặt đơn" }, { id: order.id, title: "Đặt đơn" }]);
  assert.match(textOf(both), /Đặt đơn thành công\. Mã đơn #[0-9A-Z_-]{8}/);
  assert.match(textOf(both), /đã được đặt rồi/);
  assert.equal((textOf(both).match(/Đặt đơn thành công/g) ?? []).length, 1);
  const later = await say(waId, { id: order.id, title: "Đặt đơn" });
  assert.match(textOf(later), /đã được đặt rồi/);
  const orders = await services.orderService.getUserOrders(userOf(waId));
  assert.equal(orders.length, 1, "the same idempotency key never creates a second order");
  assert.equal(orders[0].status, "CONFIRMED");
  assert.equal(orders[0].fulfillment, "pickup");
  assert.equal(orders[0].phone, "0900000104");
  // C-DP-2: a pickup order asks for no address and stores only the minimal fields (name, phone from WhatsApp, note).
  assert.doesNotMatch(textOf(named) + textOf(review), /[Đđ]ịa chỉ/, "pickup never asks for an address");
  assert.equal(orders[0].shippingAddress, undefined);
  const allowed = new Set(["id", "userId", "cartId", "status", "subtotal", "discount", "promotion", "deliveryFee", "total", "currency",
    "shippingAddress", "customerName", "phone", "fulfillment", "note", "paymentMethod", "store", "feedback", "createdAt", "updatedAt"]);
  assert.deepEqual(Object.keys(orders[0]).filter((key) => !allowed.has(key)), [], "C-DP-2: no email, birthday or other personal field");
  const board = await services.adminService.kitchen();
  assert.ok(board.cards.some((card) => card.id === orders[0].id), "the order reaches the kitchen board");
  assert.equal((await cartOf(waId)).length, 0, "the checked-out cart is closed");
  const state = await services.channelStateService.get("whatsapp", userOf(waId));
  assert.equal(state.checkout, null);
  assert.equal(state.lastOrder.orderId, orders[0].id);
});

test("04b old checkout and order buttons return the pending item change without placing an order", async () => {
  const waId = "84900000124";
  const userId = userOf(waId);
  await cartWithPepsi(waId);
  const review = await pickupWithProfile(waId);
  const oldOrder = button(review, "order:");
  assert.ok(oldOrder);

  const proposed = await say(waId, "Đổi Pepsi thành hai");
  const confirm = button(proposed, "confirm:");
  assert.ok(confirm);
  const blocked = await say(waId, oldOrder);
  assert.equal((await services.orderService.getUserOrders(userId)).length, 0, "the previously reviewed cart must not become an order");
  assert.equal(button(blocked, "confirm:")?.id, confirm.id);
  assert.ok(button(blocked, "skip:"));
  const oldCheckout = await say(waId, { id: BUTTON.checkout });
  assert.equal(button(oldCheckout, "confirm:")?.id, confirm.id);
  assert.equal(button(oldCheckout, "order:"), undefined);
  assert.equal((await cartOf(waId))[0].quantity, 1);

  await say(waId, confirm);
  assert.equal((await cartOf(waId))[0].quantity, 2);
  const refreshed = await say(waId, oldOrder);
  const newOrder = button(refreshed, "order:");
  assert.ok(newOrder && newOrder.id !== oldOrder.id);
  assert.equal((await services.orderService.getUserOrders(userId)).length, 0);
  await say(waId, newOrder);
  assert.equal((await services.orderService.getUserOrders(userId)).length, 1);
});

test("05 checkout (delivery, foreign number): typed name, phone and address are validated; the fee is shown and charged", async () => {
  const waId = "15550001105";
  await cartWithPepsi(waId);
  const askName = await chooseMethod(waId, BUTTON.delivery, "A");
  assert.match(textOf(askName), /Tên người nhận|tên người nhận/);
  const badName = await say(waId, "1");
  assert.match(textOf(badName), /Tên cần từ 2 đến 100 ký tự/);
  const askPhone = await say(waId, "Trần Thị B");
  assert.match(textOf(askPhone), /số điện thoại Việt Nam/);
  const badPhone = await say(waId, "12345");
  assert.match(textOf(badPhone), /chưa hợp lệ/);
  const askAddress = await say(waId, "0901 234 567");
  assert.match(textOf(askAddress), /địa chỉ giao hàng/);
  assert.match(textOf(await say(waId, "ngắn")), /từ 10 đến 300 ký tự/);
  const review = await say(waId, "12 Đường Số 3, Phường 4, Quận 5, TP.HCM");
  assert.match(textOf(review), /Phí giao: 15\.000/);
  assert.match(textOf(review), /Giao tới: 12 Đường Số 3/);
  const placed = await say(waId, { id: button(review, "order:").id, title: "Đặt đơn" });
  assert.match(textOf(placed), /Đặt đơn thành công/);
  const [order] = await services.orderService.getUserOrders(userOf(waId));
  assert.equal(order.fulfillment, "delivery");
  assert.equal(order.phone, "0901234567");
  assert.equal(order.customerName, "Trần Thị B");
  assert.equal(order.deliveryFee, 15000);
  assert.equal(order.total, (await pepsi()).price + 15000);
});

test("06 the cart changes after the review: the old 'Đặt đơn' is refused and a fresh review is shown; nothing stale is ordered", async () => {
  const waId = "84900000106";
  await cartWithPepsi(waId);
  const review = await pickupWithProfile(waId);
  const oldOrder = button(review, "order:");
  await services.cartService.addMenuItem(userOf(waId), await pepsi(), 2); // another tab adds 2 more
  const refreshed = await say(waId, { id: oldOrder.id, title: "Đặt đơn" });
  assert.match(textOf(refreshed), /Giỏ hàng đã thay đổi/);
  assert.match(textOf(refreshed), /- 3 × /, "the new review shows the current cart");
  const newOrder = button(refreshed, "order:");
  assert.notEqual(newOrder.id, oldOrder.id);
  assert.equal((await services.orderService.getUserOrders(userOf(waId))).length, 0);
  const stalePress = await say(waId, { id: oldOrder.id, title: "Đặt đơn" });
  assert.match(textOf(stalePress), /bản xem lại cũ/);
  assert.equal((await services.orderService.getUserOrders(userOf(waId))).length, 0);
  assert.equal(button(stalePress, "order:").id, newOrder.id, "a stale press re-shows the current button without replacing it");
  const restarted = await say(waId, [{ id: oldOrder.id, title: "Đặt đơn" }, { id: BUTTON.checkout, title: "Chốt đơn" }]);
  assert.ok(buttonsOf(restarted).filter((entry) => entry.id.startsWith("order:")).every((entry) => entry.id === newOrder.id));
  assert.equal(button(restarted, "order:").id, newOrder.id);
  await say(waId, [{ id: newOrder.id, title: "Đặt đơn" }, { id: newOrder.id, title: "Đặt đơn" }]);
  const orders = await services.orderService.getUserOrders(userOf(waId));
  assert.equal(orders.length, 1);
  assert.equal(orders[0].total, 3 * (await pepsi()).price);
});

test("06b resuming delivery preserves contact, expiry and the review when an old pickup button is pressed", async () => {
  const waId = "84900000113";
  const userId = userOf(waId);
  await cartWithPepsi(waId);
  const methods = await say(waId, { id: BUTTON.checkout, title: "Chốt đơn" });
  const recipient = await choose(waId, methods, BUTTON.delivery);
  await choose(waId, recipient, BUTTON.profileName);
  const started = await services.channelStateService.get("whatsapp", userId);
  assert.equal(started.checkout.step, "address");
  const resumeAddress = await say(waId, { id: BUTTON.checkout, title: "Chốt đơn" });
  assert.match(textOf(resumeAddress), /địa chỉ giao hàng/);
  assert.equal((await services.channelStateService.get("whatsapp", userId)).checkout.startedAt, started.checkout.startedAt);

  const address = "12 Đường Số 3, Phường 4, Quận 5, TP.HCM";
  const review = await say(waId, address);
  const orderButton = button(review, "order:");
  const stalePickup = await choose(waId, methods, BUTTON.pickup);
  assert.equal(button(stalePickup, "order:").id, orderButton.id);
  assert.match(textOf(stalePickup), /Phí giao: 15\.000/);
  assert.ok(textOf(stalePickup).includes(address));
  const state = await services.channelStateService.get("whatsapp", userId);
  assert.equal(state.checkout.fulfillment, "delivery");
  assert.equal(state.checkout.startedAt, started.checkout.startedAt);
  assert.equal((await services.orderService.getUserOrders(userId)).length, 0, "neither stale buttons nor resume can place an order");

  await say(waId, { id: orderButton.id, title: "Đặt đơn" });
  const [order] = await services.orderService.getUserOrders(userId);
  assert.equal(order.fulfillment, "delivery");
  assert.equal(order.shippingAddress.address, address);
});

test("07 cancel and empty cart: cancelling keeps the cart; checkout needs items; text after cancel goes back to the agent", async () => {
  const empty = await say("84900000107", { id: BUTTON.checkout, title: "Chốt đơn" });
  assert.match(textOf(empty), /Giỏ hàng đang trống/);
  const waId = "84900000108";
  await cartWithPepsi(waId);
  const start = await say(waId, { id: BUTTON.checkout, title: "Chốt đơn" });
  await choose(waId, start, BUTTON.delivery);
  const cancelled = await say(waId, button(start, BUTTON.cancelCheckout));
  assert.match(textOf(cancelled), /Đã huỷ bước chốt đơn/);
  assert.equal((await cartOf(waId)).length, 1);
  assert.equal((await services.channelStateService.get("whatsapp", userOf(waId))).checkout, null);
  // The name step no longer swallows text: this goes to the agent and proposes.
  const afterCancel = await say(waId, "Thêm 1 Pepsi");
  assert.ok(button(afterCancel, "confirm:"));
  const stale = await choose(waId, start, BUTTON.pickup);
  assert.match(textOf(stale), /hết hạn hoặc đã thay đổi/);
  const unknown = await say(waId, { id: "confirm:not-a-uuid", title: "x" });
  assert.match(textOf(unknown), /không còn dùng được/);
});

test("review pause: WhatsApp keeps the draft but requires a fresh confirmation after hesitation", async () => {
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
      review = await press(button(reply, BUTTON.checkout));
      assert.ok(button(review, "order:"), line);
      assert.deepEqual(await orders(), [], line);
    }
    const current = button(review, "order:");
    await press(current);
    await press(current);
    assert.equal((await orders()).length, 1);
  }
});

test("review pause: WhatsApp handles a pause and an old order tap in one turn", async () => {
  for (const [index, line] of ["hủy đơn giúp mình", "Không đặt nữa"].entries()) {
    const { id, send, press, state, orders } = await contactBatch(172 + index, BUTTON.pickup);
    const old = button(await send("Lan", "0900000472"), "order:");
    const before = await state();
    const cart = await cartOf(id);
    const reply = await say(id, [line, old]);
    assert.deepEqual(await orders(), [], line);
    assertReviewRetired(before, await state(), line);
    await press(button(reply, BUTTON.cancelCheckout));
    assert.equal((await state()).checkout, null);
    assert.deepEqual(await cartOf(id), cart);
    assert.deepEqual(await orders(), []);
  }
});

test("review pause: WhatsApp takes “đúng” and “dùng” as a yes, not as “đừng”", async () => {
  // Bỏ dấu thì cả ba đều thành “dung”. Nút tới cùng lượt với tin hoặc tới sau.
  const lines = ["Đúng, đặt đơn", "đúng đặt đơn nhé", "Đúng, chốt đơn".normalize("NFD"), "dùng mua"];
  for (const [index, line] of [...lines, ...lines].entries()) {
    const { id, send, press, state, orders } = await contactBatch(190 + index, BUTTON.pickup);
    const order = button(await send("Lan", "0900000490"), "order:");
    const { token } = (await state()).checkout.review;
    if (index < lines.length) await say(id, [line, order]);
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

test("review pause: WhatsApp asks first when the customer only says “hủy”", async () => {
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

test("cancel intent: WhatsApp rejects an earlier checkout button without losing the new review", async () => {
  const waId = "84900000253";
  const state = () => services.channelStateService.get("whatsapp", userOf(waId));
  const start = () => say(waId, { id: BUTTON.checkout, title: "Chốt đơn" });
  await cartWithPepsi(waId);
  const old = button(await start(), BUTTON.cancelCheckout);
  await say(waId, "Huỷ chốt đơn");
  const methods = await start();
  const current = button(methods, BUTTON.cancelCheckout);
  await choose(waId, methods, BUTTON.delivery);
  await say(waId, "Minh Anh");
  const review = await say(waId, "12 Đường Thử Nghiệm");
  const before = await state();
  assert.equal(before.checkout.step, "review");
  for (const stale of [old, { id: BUTTON.cancelCheckout, title: old.title }]) {
    const reply = await say(waId, stale);
    const after = await state();
    assert.deepEqual(after.checkout, before.checkout);
    assert.deepEqual(after.agentUsage, before.agentUsage);
    assert.ok(button(reply, BUTTON.checkout));
    assert.doesNotMatch(textOf(reply), /Đã huỷ/);
  }
  assert.notEqual(old.id, current.id);
  assert.equal(button(review, BUTTON.cancelCheckout).id, current.id);
  assert.equal((await cartOf(waId))[0].quantity, 1);
  assert.deepEqual(await services.orderService.getUserOrders(userOf(waId)), []);
  const place = button(review, "order:");
  await say(waId, place);
  await say(waId, place);
  assert.equal((await services.orderService.getUserOrders(userOf(waId))).length, 1);
  assert.doesNotMatch(textOf(await say(waId, current)), /Đã huỷ/);
});

test("cancel intent: a legacy WhatsApp draft gets a new button without extending its lifetime", async () => {
  const waId = "84900000254";
  const state = () => services.channelStateService.get("whatsapp", userOf(waId));
  await cartWithPepsi(waId);
  const startedAt = new Date(Date.now() - 60_000).toISOString();
  const checkout = { step: "name", fulfillment: "delivery", startedAt };
  await services.channelStateService.update("whatsapp", userOf(waId), () => ({ checkout }));
  const stale = await say(waId, { id: BUTTON.cancelCheckout, title: "Huỷ chốt đơn" });
  assert.deepEqual((await state()).checkout, checkout);
  const resumed = await say(waId, button(stale, BUTTON.checkout));
  const fresh = button(resumed, BUTTON.cancelCheckout);
  const migrated = (await state()).checkout;
  assert.equal(migrated.startedAt, startedAt);
  assert.ok(migrated.cancelToken);
  assert.equal(fresh.id, `${BUTTON.cancelCheckout}:${migrated.cancelToken}`);
  assert.equal(parseButton(fresh.id + ":extra"), null);
  const expired = { ...migrated, startedAt: new Date(Date.now() - CHECKOUT_TTL_MS - 1000).toISOString() };
  await services.channelStateService.update("whatsapp", userOf(waId), () => ({ checkout: expired }));
  assert.doesNotMatch(textOf(await say(waId, fresh)), /Đã huỷ/);
  assert.equal((await cartOf(waId))[0].quantity, 1);
});

test("cancel intent: WhatsApp rechecks the draft if it changes just before the write", async (t) => {
  const waId = "84900000255";
  await cartWithPepsi(waId);
  const start = await say(waId, { id: BUTTON.checkout, title: "Chốt đơn" });
  const service = services.channelStateService;
  const update = service.update.bind(service);
  const replacement = { step: "fulfillment", startedAt: new Date().toISOString(), cancelToken: crypto.randomUUID() };
  t.mock.method(service, "update", async (channel, customerId, change) => {
    await update(channel, customerId, () => ({ checkout: replacement }));
    return update(channel, customerId, change);
  }, { times: 1 });
  const reply = await say(waId, button(start, BUTTON.cancelCheckout));
  assert.deepEqual((await service.get("whatsapp", userOf(waId))).checkout, replacement);
  assert.ok(button(reply, BUTTON.checkout));
  assert.doesNotMatch(textOf(reply), /Đã huỷ/);
});

test("cancel intent: a withdrawal cannot consume a pending WhatsApp cart change", async () => {
  const waId = "84900000252";
  const proposal = button(await say(waId, "Thêm 1 Pepsi"), "confirm:");
  assert.ok(proposal);
  const reply = await say(waId, "không muốn hủy đơn nữa");
  assert.match(textOf(reply), /Không có yêu cầu huỷ đơn/);
  assert.equal(button(reply, "confirm:"), undefined);
  assert.equal((await cartOf(waId)).length, 0);
  await say(waId, proposal);
  assert.equal((await cartOf(waId))[0].quantity, 1);
});

test("cancel intent: polite WhatsApp cancellation ends only the draft, never fills contact fields", async () => {
  const waId = "84900000249";
  await cartWithPepsi(waId);
  for (const [step, command] of [["name", "Hủy chốt đơn giúp mình"], ["address", "cho minh huy chot don nhe"]]) {
    const recipient = await chooseMethod(waId, BUTTON.delivery);
    if (step === "address") await choose(waId, recipient, BUTTON.profileName);
    const response = await say(waId, command);
    assert.match(textOf(response), /Đã huỷ bước chốt đơn/);
    assert.equal(button(response, "order:"), undefined);
    assert.equal((await services.channelStateService.get("whatsapp", userOf(waId))).checkout ?? null, null);
    assert.equal((await cartOf(waId))[0].quantity, 1);
    assert.equal((await services.orderService.getUserOrders(userOf(waId))).length, 0);
  }
});

test("cancel intent: an existing order needs its own code and confirmation during WhatsApp checkout", async () => {
  const waId = "84900000250";
  const place = async (id) => {
    await cartWithPepsi(id);
    const review = await pickupWithProfile(id);
    await say(id, button(review, "order:"));
    const [order] = await services.orderService.getUserOrders(userOf(id));
    return order.id.slice(-8).toUpperCase();
  };
  const code = await place(waId);
  const foreign = await place("84900000251");
  const orders = () => services.orderService.getUserOrders(userOf(waId));
  const draft = async () => (await services.channelStateService.get("whatsapp", userOf(waId))).checkout;
  for (const message of ["hủy đơn #123", `huỷ đơn #${code} hay #${foreign}`]) {
    const rejected = await say(waId, message);
    assert.match(textOf(rejected), /đúng một mã đơn/);
    assert.equal(button(rejected, "confirm:"), undefined);
  }
  await cartWithPepsi(waId);
  await chooseMethod(waId, BUTTON.delivery);
  await say(waId, "Huỷ chốt đơn giúp mình");
  assert.equal(await draft() ?? null, null);
  assert.equal((await orders())[0].status, "CONFIRMED");
  assert.equal((await cartOf(waId))[0].quantity, 1);
  const recipient = await chooseMethod(waId, BUTTON.delivery);
  const name = await draft();
  assert.equal(name.step, "name");
  const ambiguous = await say(waId, "hủy đơn giúp mình");
  assert.match(textOf(ambiguous), /đơn đã đặt/);
  assert.equal(button(ambiguous, "confirm:"), undefined);
  assert.deepEqual(await draft(), name);
  await choose(waId, recipient, BUTTON.profileName);
  const address = await draft();
  assert.equal(address.step, "address");
  for (const message of [`hủy đơn ${foreign}`, `hủy đơn #${foreign}`, `hủy đơn #${foreign} hay #${code}`, `hủy đơn #${code} hay #123`, `đừng hủy đơn #${code}`]) {
    const result = await say(waId, message);
    assert.equal(button(result, "confirm:"), undefined, message);
    assert.equal(button(result, "order:"), undefined, message);
    assert.deepEqual(await draft(), address);
  }
  const asked = await say(waId, `hủy đơn #${code}`);
  assert.ok(textOf(asked).includes("#" + code));
  const previous = button(asked, "confirm:");
  assert.ok(previous);
  assert.equal((await orders())[0].status, "CONFIRMED");
  assert.deepEqual(await draft(), address);
  const pending = async () => {
    const session = await services.sessionService.getActiveSession(userOf(waId));
    return (await services.sessionService.getConversationContext(session.id)).context;
  };
  const outstanding = await pending();
  for (const message of [`đừng hủy đơn #${foreign}`, "đừng hủy đơn #123", `đừng hủy đơn #${code} hay #${foreign}`]) {
    const response = await say(waId, message);
    assert.doesNotMatch(textOf(response), /Đã rút/);
    assert.deepEqual((await pending()).pendingOrderCancel, outstanding.pendingOrderCancel);
    assert.deepEqual((await pending()).pendingConfirmation, outstanding.pendingConfirmation);
  }
  const withdrawn = await say(waId, "Thôi, không hủy đơn nữa");
  assert.match(textOf(withdrawn), /Đã rút yêu cầu huỷ đơn/);
  assert.equal((await pending()).pendingOrderCancel, null);
  assert.equal((await pending()).pendingConfirmation, null);
  await say(waId, previous);
  assert.equal((await orders())[0].status, "CONFIRMED");
  assert.deepEqual(await draft(), address);
  const confirm = button(await say(waId, `hủy đơn #${code}`), "confirm:");
  assert.ok(confirm);
  assert.notEqual(confirm.id, previous.id);
  await say(waId, previous);
  assert.equal((await orders())[0].status, "CONFIRMED");
  const done = await say(waId, confirm);
  assert.match(textOf(done), /Đã huỷ đơn/);
  assert.match(textOf(await say(waId, `đừng hủy đơn #${code}`)), /Không có yêu cầu huỷ đơn/);
  assert.equal((await orders())[0].status, "CANCELLED");
  assert.equal((await services.orderService.getUserOrders(userOf("84900000251")))[0].status, "CONFIRMED");
  assert.deepEqual(await draft(), address);
  assert.equal((await cartOf(waId))[0].quantity, 1);
  const review = await say(waId, "12 Đường Thử Nghiệm");
  assert.match(textOf(review), /Giao tới: 12 Đường Thử Nghiệm/);
  assert.ok(button(review, "order:"));
});

test("08 invalid quantities (0, negative, decimal) never reach the cart through WhatsApp", async () => {
  const waId = "84900000109";
  for (const message of ["Thêm 0 Pepsi", "Thêm -1 Pepsi", "Thêm 1.5 Pepsi", "Thêm 1,5 Pepsi"]) {
    const out = await say(waId, message);
    // The same policy as the web blocks it: no proposal to confirm, the customer is told why.
    assert.equal(button(out, "confirm:"), undefined, `${message}: no confirm button`);
    assert.match(textOf(out), /chưa thể thực hiện/, `${message}: the refusal is explained`);
    assert.equal((await cartOf(waId)).length, 0, `${message}: cart unchanged`);
  }
});

test("09 order status messages: sent inside the 24-hour window only, WhatsApp customers only; failures never throw", async () => {
  const waId = "84900000110";
  await cartWithPepsi(waId);
  const review = await pickupWithProfile(waId);
  await say(waId, { id: button(review, "order:").id, title: "Đặt đơn" });
  const [order] = await services.orderService.getUserOrders(userOf(waId));
  const preparing = await services.adminService.transition(order.id, "CONFIRMED", "PREPARING");
  assert.equal(await runtime.notifyOrder({ id: preparing.id, userId: preparing.userId, status: preparing.status, fulfillment: preparing.fulfillment }), "sent");
  const [notice] = graph.splice(0);
  assert.equal(notice.to, waId);
  assert.match(notice.text.body, new RegExp(`Đơn #${order.id.slice(-8).toUpperCase()} đang được chuẩn bị`));

  const sent = [];
  const deps = { states: services.channelStateService, sender: { send: async (to, m) => { sent.push(m); return { ok: true }; } } };
  const later = { ...deps, now: () => new Date(Date.now() + 25 * 60 * 60 * 1000) };
  assert.equal(await notifyOrderStatus(later, { ...order, status: "READY" }), "outside_window");
  assert.equal(await notifyOrderStatus(deps, { ...order, userId: "web-user", status: "READY" }), "other_channel");
  assert.equal(await notifyOrderStatus(deps, { ...order, status: "CONFIRMED" }), "no_message");
  assert.equal(sent.length, 0);
  const failing = { states: services.channelStateService, sender: { send: async () => { throw new Error("graph down"); } } };
  assert.equal(await notifyOrderStatus(failing, { ...order, status: "READY" }), "failed");
  assert.match(orderStatusMessage({ id: order.id, userId: "wa_x", status: "READY", fulfillment: "pickup" }).text, /mời bạn đến quầy/);
  assert.match(orderStatusMessage({ id: order.id, userId: "wa_x", status: "CANCELLED", cancellationReason: "Hết nguyên liệu" }).text, /đã bị huỷ: Hết nguyên liệu/);
});

test("10 buttons, the purchase-assistant mode, checkout expiry and the AgentCore port", async () => {
  const id = crypto.randomUUID();
  assert.deepEqual(parseButton(`confirm:${id}`), { kind: "confirm", id });
  assert.deepEqual(parseButton(`order:${id}`), { kind: "order", token: id });
  for (const prefix of [BUTTON.pickup, BUTTON.delivery, BUTTON.profileName]) {
    assert.equal(parseButton(`${prefix}:${id}`).token, id);
    assert.equal(parseButton(`${prefix}:`), null);
    assert.equal(parseButton(`${prefix}:not-a-token`), null);
    assert.equal(parseButton(`${prefix}:${id}:extra`), null);
  }
  for (const bad of [undefined, "", "confirm:", "confirm:abc", "order:1", "skip:" + id + "x", "fulfillment:boat", "checkout:start:x"])
    assert.equal(parseButton(bad), null, String(bad));
  const message = proposalMessage("Mình đề xuất thêm Pepsi.", { id, summary: ["Thêm 1 × Pepsi: 17.000 ₫"] });
  assert.match(message.text, /Đề xuất đang chờ bạn xác nhận:\n- Thêm 1 × Pepsi: 17\.000 ₫/);
  assert.equal(proposalMessage("Thêm 1 × Pepsi: 17.000 ₫", { id, summary: ["Thêm 1 × Pepsi: 17.000 ₫"] }).text, "Thêm 1 × Pepsi: 17.000 ₫\nGiá demo, chưa thanh toán.", "no duplicate summary; the demo price note is always there (C-BR-5)");

  const commerce = { orderingEnabled: () => false, cart: async () => ({ lines: [], subtotal: 1 }) };
  const state = { externalUserId: "84900000111", profileName: "A" };
  assert.match((await startCheckout({ userId: "wa_x", state, commerce })).replies[0].text, /chưa nhận đặt đơn qua WhatsApp/);

  // An abandoned checkout expires: typed text goes to the agent again.
  const waId = "84900000112";
  await cartWithPepsi(waId);
  await chooseMethod(waId, BUTTON.delivery);
  await services.channelStateService.update("whatsapp", userOf(waId), (current) => ({
    checkout: { ...current.checkout, startedAt: new Date(Date.now() - CHECKOUT_TTL_MS - 1000).toISOString() } }));
  const out = await say(waId, "Thêm 1 Pepsi");
  assert.ok(button(out, "confirm:"), "not taken as a name");

  const payloads = [];
  const port = agentCoreChatPort(async (payload) => { payloads.push(payload); return { status: "success", reply: "ok", pendingConfirmation: { id, summary: ["Thêm 1 × Pepsi"] } }; });
  assert.deepEqual(await port.chat({ userId: "wa_x", message: "Xác nhận", confirm: true, confirmationId: id }), { reply: "ok", pendingConfirmation: { id, summary: ["Thêm 1 × Pepsi"] } });
  assert.deepEqual(payloads[0], { userId: "wa_x", message: "Xác nhận", platform: "whatsapp", confirm: true, confirmationId: id });
});

test("11 the kitchen marks an item sold out: a waiting proposal names it; 'Chốt đơn' and an old 'Đặt đơn' stop with its name, no loop, no order", async () => {
  const pendingItem = async (waId) => {
    const session = await services.sessionService.getActiveSession(userOf(waId));
    const action = (await services.sessionService.getConversationContext(session.id)).context.pendingActions[0];
    return services.menuService.getMenuItemById(action.parameters.itemId ?? action.parameters.menuItemId);
  };
  const soldOutLine = (name) => new RegExp(name.replace(/[()]/g, "\\$&") + " vừa tạm hết");
  let item, inCart;
  try {
    // 1. A proposal waits behind the button while the kitchen taps "Hết món".
    const waId = "84900000111";
    const proposed = await say(waId, "Thêm 1 Pepsi");
    item = await pendingItem(waId);
    await services.adminService.setAvailability(item.id, false);
    const confirm = button(proposed, "confirm:");
    const stale = textOf(await say(waId, { id: confirm.id, title: confirm.title })).normalize("NFC");
    assert.match(stale, soldOutLine(item.name.normalize("NFC")));
    assert.match(stale, /chưa thay đổi giỏ hàng/);
    assert.equal((await cartOf(waId)).length, 0, "nothing of the proposal is executed");
    await services.adminService.setAvailability(item.id, true);

    // 2. The item is already in the cart when it goes out: "Chốt đơn" says so before asking anything.
    const buyer = "84900000112";
    await cartWithPepsi(buyer);
    inCart = await services.menuService.getMenuItemById((await cartOf(buyer))[0].menuItemId);
    await services.adminService.setAvailability(inCart.id, false);
    const start = await say(buyer, { id: BUTTON.checkout, title: "Chốt đơn" });
    assert.match(textOf(start).normalize("NFC"), /^Giỏ có món chưa đặt được: /);
    assert.match(textOf(start).normalize("NFC"), soldOutLine(inCart.name.normalize("NFC")));
    assert.equal(button(start, "order:"), undefined, "no 'Đặt đơn' for this cart");
    assert.equal(button(start, BUTTON.pickup), undefined, "no fulfillment question either");
    assert.equal(button(start, "nav:"), undefined, "WhatsApp has no cart screen to open");
    assert.equal((await services.channelStateService.get("whatsapp", userOf(buyer))).checkout, null);

    // 3. Back on sale, the customer reaches the review; it goes out again before "Đặt đơn" is pressed.
    await services.adminService.setAvailability(inCart.id, true);
    const review = await pickupWithProfile(buyer);
    const order = button(review, "order:");
    assert.ok(order, "review with 'Đặt đơn'");
    await services.adminService.setAvailability(inCart.id, false);
    const refused = await say(buyer, { id: order.id, title: "Đặt đơn" });
    assert.match(textOf(refused).normalize("NFC"), soldOutLine(inCart.name.normalize("NFC")));
    assert.equal(button(refused, "order:"), undefined, "the same review is not sent again (no loop)");
    const pressedAgain = await say(buyer, { id: order.id, title: "Đặt đơn" });
    assert.equal(button(pressedAgain, "order:"), undefined);
    assert.equal((await services.orderService.getUserOrders(userOf(buyer))).length, 0, "no order with a sold-out item");

    // 4. On sale again: the normal path still places exactly one order.
    await services.adminService.setAvailability(inCart.id, true);
    const fresh = button(await pickupWithProfile(buyer), "order:");
    assert.match(textOf(await say(buyer, { id: fresh.id, title: "Đặt đơn" })), /Đặt đơn thành công/);
    const orders = await services.orderService.getUserOrders(userOf(buyer));
    assert.equal(orders.length, 1);
    assert.equal(orders[0].status, "CONFIRMED");
  } finally {
    for (const one of [item, inCart]) if (one) await services.adminService.setAvailability(one.id, true);
  }
});

test("11b editing contact and address requires a new review without losing the current draft or calling the agent", async () => {
  const waId = "84900000117";
  const userId = userOf(waId);
  const state = () => services.channelStateService.get("whatsapp", userId);
  await cartWithPepsi(waId);
  await chooseMethod(waId, BUTTON.delivery);
  await say(waId, "Khách Kiểm Thử");
  const initial = await say(waId, "12 Đường Thử Nghiệm, Phường 4, TP.HCM");
  const originalOrder = button(initial, "order:");
  const originalEdit = button(initial, "review-edit:");
  assert.equal(originalEdit?.title, "Sửa thông tin");
  const original = await state();
  assert.equal(original.checkout.phone, "0900000117", "initial review uses the customer's WhatsApp number");

  const menu = await say(waId, originalEdit);
  const phone = reviewChoice(menu, "phone");
  assert.equal(parseButton(phone.id + ":extra"), null, "malformed review actions are rejected");
  const other = await say("84900000119", phone);
  assert.match(textOf(other), /Phiên chốt đơn đã hết hạn hoặc đã thay đổi/);
  assert.doesNotMatch(textOf(other), /Khách Kiểm Thử|Đường Thử Nghiệm/);
  assert.match(textOf(await say(waId, phone)), /Bạn nhắn số điện thoại Việt Nam/);
  assert.match(textOf(await say(waId, originalOrder)), /bản xem lại cũ[\s\S]*nhắn số điện thoại/);
  const editing = await state();
  assert.equal(editing.checkout.step, "phone");
  assert.equal(editing.checkout.phone, undefined, "editing the number does not autofill it again");
  assert.equal(editing.checkout.review, undefined, "the old confirmation is invalidated immediately");
  assert.equal(editing.checkout.address, original.checkout.address);
  assert.equal(editing.checkout.startedAt, original.checkout.startedAt);
  assert.equal((await services.orderService.getUserOrders(userId)).length, 0);
  assert.match(textOf(await say(waId, "12345")), /chưa hợp lệ/);
  const phoneReview = await say(waId, "0900 000 717");
  assert.match(textOf(phoneReview), /Người nhận: Khách Kiểm Thử · 0900000717/);
  assert.notEqual(button(phoneReview, "order:").id, originalOrder.id);

  const outdated = await say(waId, phone);
  assert.match(textOf(outdated), /Lựa chọn này thuộc bản xem lại cũ/);
  assert.equal(button(outdated, "order:").id, button(phoneReview, "order:").id);
  const addressMenu = await say(waId, button(phoneReview, "review-edit:"));
  await say(waId, reviewChoice(addressMenu, "address"));
  const newAddress = "34 Đường Giả Lập, Phường 6, TP.HCM";
  const finalReview = await say(waId, newAddress);
  assert.ok(textOf(finalReview).includes(newAddress));
  const finalOrder = button(finalReview, "order:");
  assert.notEqual(finalOrder.id, button(phoneReview, "order:").id);
  assert.deepEqual((await state()).agentUsage, original.agentUsage);
  await say(waId, [finalOrder, finalOrder]);
  const orders = await services.orderService.getUserOrders(userId);
  assert.equal(orders.length, 1);
  assert.equal(orders[0].customerName, "Khách Kiểm Thử");
  assert.equal(orders[0].phone, "0900000717");
  assert.ok(JSON.stringify(orders[0].shippingAddress).includes(newAddress));
  assert.equal(orders[0].total, (await pepsi()).price + orders[0].deliveryFee);
});

test("11c editing the recipient and changing delivery to pickup recalculates the review and drops the address", async () => {
  const waId = "84900000118";
  const userId = userOf(waId);
  await cartWithPepsi(waId);
  const recipient = await chooseMethod(waId, BUTTON.delivery);
  await choose(waId, recipient, BUTTON.profileName);
  const initial = await say(waId, "55 Đường Giả Lập, Phường 6, TP.HCM");
  const initialToken = button(initial, "order:").id;
  const menu = await say(waId, button(initial, "review-edit:"));
  const back = await say(waId, reviewChoice(menu, "back"));
  assert.equal(button(back, "order:").id, initialToken, "returning without editing preserves the valid review");
  assert.match(textOf(await say(waId, reviewChoice(menu, "name"))), /Tên người nhận/);
  const nameReview = await say(waId, "Khách Đổi Cách Nhận");
  assert.notEqual(button(nameReview, "order:").id, initialToken);
  const newMenu = await say(waId, button(nameReview, "review-edit:"));
  const methods = await say(waId, reviewChoice(newMenu, "fulfillment"));
  const pickup = await choose(waId, methods, BUTTON.pickup);
  assert.match(textOf(pickup), /Nhận tại quán\nNgười nhận: Khách Đổi Cách Nhận/);
  assert.doesNotMatch(textOf(pickup), /Phí giao|Đường Giả Lập/);
  const pickupMenu = await say(waId, button(pickup, "review-edit:"));
  assert.ok(rowsOf(pickupMenu).length > 0 && !rowsOf(pickupMenu).some((row) => row.id.endsWith(":address")));
  const draft = (await services.channelStateService.get("whatsapp", userId)).checkout;
  assert.equal(draft.address, undefined);
  assert.equal(draft.review.expectedTotal, (await pepsi()).price);
  await say(waId, button(pickup, "order:"));
  const [order] = await services.orderService.getUserOrders(userId);
  assert.equal(order.fulfillment, "pickup");
  assert.equal(order.deliveryFee, 0);
  assert.equal(order.total, (await pepsi()).price);
});

test("11d an expired edit button cannot extend a checkout or clear its cart", async () => {
  const waId = "84900000120";
  const userId = userOf(waId);
  await cartWithPepsi(waId);
  const review = await pickupWithProfile(waId);
  const edit = button(review, "review-edit:");
  assert.ok(edit);
  await services.channelStateService.update("whatsapp", userId, (state) => ({
    checkout: { ...state.checkout, startedAt: new Date(Date.now() - CHECKOUT_TTL_MS - 1000).toISOString() },
  }));
  const expired = await say(waId, edit);
  assert.match(textOf(expired), /Phiên chốt đơn đã hết hạn/);
  assert.equal(rowsOf(expired).length, 0);
  assert.equal((await services.channelStateService.get("whatsapp", userId)).checkout, null);
  assert.equal((await cartOf(waId))[0].quantity, 1);
  assert.equal((await services.orderService.getUserOrders(userId)).length, 0);
});

test("12 resuming refreshes the review when shop terms change even if the cart and total are unchanged", async () => {
  const waId = "84900000114";
  const userId = userOf(waId);
  await cartWithPepsi(waId);
  const review = await pickupWithProfile(waId);
  const oldOrder = button(review, "order:");
  const previous = { ...(await services.shopService.view()).settings };
  delete previous.updatedAt;
  const updated = await services.shopService.save({ ...previous, name: "Cửa hàng thử nghiệm cập nhật" });
  try {
    const refreshed = await say(waId, { id: BUTTON.checkout, title: "Chốt đơn" });
    const newOrder = button(refreshed, "order:");
    assert.notEqual(newOrder.id, oldOrder.id, "a shop revision change requires a fresh review");
    const stale = await say(waId, { id: oldOrder.id, title: "Đặt đơn" });
    assert.equal(button(stale, "order:").id, newOrder.id, "the newer review remains usable");
    assert.equal((await services.orderService.getUserOrders(userId)).length, 0);
    await say(waId, { id: newOrder.id, title: "Đặt đơn" });
    const [order] = await services.orderService.getUserOrders(userId);
    assert.equal(order.total, (await pepsi()).price);
    assert.equal(order.store.revision, updated.settings.revision);
  } finally {
    await services.shopService.save({ ...previous, revision: updated.settings.revision });
  }
});

test("13 one swap proposal coalesces quantities, then one confirmed order reaches the kitchen", async () => {
  const waId = "84900000126";
  const userId = userOf(waId);
  const source = await pepsi();
  const target = (await services.menuService.getAvailableMenuItems()).find((item) => item.name === "Khoai Tây Chiên");
  await services.cartService.addMenuItem(userId, source, 2);
  await services.cartService.addMenuItem(userId, target, 1);
  const before = await services.cartService.getCartView(userId);
  const request = await say(waId, "Đổi Pepsi sang khoai tây chiên");
  const confirm = button(request, "confirm:");
  assert.equal(buttonsOf(request).filter((entry) => entry.id.startsWith("confirm:")).length, 1);
  assert.match(textOf(request), /Đổi 2 × Pepsi.* sang 2 × Khoai Tây Chiên/);
  assert.match(textOf(request), /Tổng giỏ sau khi đổi/);
  const otherResult = await say("84900000127", { id: confirm.id });
  assert.match(textOf(otherResult), /Không có thao tác đang chờ/);
  assert.equal(button(await say(waId, "xác nhận"), "confirm:").id, confirm.id);
  assert.equal((await services.cartService.getCartView(userId)).cart.revision, before.cart.revision);

  const done = await say(waId, [{ id: confirm.id }, { id: confirm.id }]);
  assert.equal((textOf(done).match(/Đã đổi 2 × Pepsi/g) ?? []).length, 1);
  const swapped = await services.cartService.getCartView(userId);
  assert.notEqual(swapped.cart.revision, before.cart.revision);
  assert.deepEqual(swapped.items.map((line) => [line.menuItemId, line.quantity, line.unitPrice]), [[target.id, 3, target.price]]);

  const review = await pickupWithProfile(waId);
  assert.match(textOf(review), /3 × Khoai Tây Chiên/);
  assert.doesNotMatch(textOf(review), /Pepsi/);
  const orderButton = button(review, "order:");
  const sent = await say(waId, [{ id: orderButton.id }, { id: orderButton.id }]);
  assert.equal((textOf(sent).match(/Đặt đơn thành công/g) ?? []).length, 1);
  const orders = await services.orderService.getUserOrders(userId);
  assert.equal(orders.length, 1);
  assert.equal(orders[0].status, "CONFIRMED");
  assert.equal(orders[0].total, target.price * 3);
  const cards = (await services.adminService.kitchen()).cards.filter((card) => card.id === orders[0].id);
  assert.equal(cards.length, 1);
  assert.deepEqual(cards[0].items, [{ menuItemId: target.id, name: target.name, quantity: 3 }]);
});

test("14 a stale price or sold-out replacement leaves the original cart revision intact", async () => {
  const waId = "84900000128";
  const userId = userOf(waId);
  await cartWithPepsi(waId);
  const target = (await services.menuService.getAvailableMenuItems()).find((item) => item.name === "Khoai Tây Chiên");
  const before = await services.cartService.getCartView(userId);
  const propose = () => say(waId, "Doi Pepsi sang khoai tay chien.");
  try {
    const oldPrice = button(await propose(), "confirm:");
    assert.ok(oldPrice);
    await services.adminService.saveMenu({ ...target, price: target.price + 1000 }, target.id);
    const repriced = await say(waId, { id: oldPrice.id });
    assert.match(textOf(repriced), /Giỏ hàng hoặc giá đã thay đổi/);
    assert.equal(button(repriced, "confirm:"), undefined);

    const revised = button(await propose(), "confirm:");
    assert.ok(revised);
    await services.adminService.setAvailability(target.id, false);
    const soldOut = await say(waId, { id: revised.id });
    assert.match(textOf(soldOut), /Khoai Tây Chiên vừa tạm hết/u);
    assert.equal(button(soldOut, "confirm:"), undefined);
    const unavailableProposal = await propose();
    assert.match(textOf(unavailableProposal), /Khoai Tây Chiên vừa tạm hết/u);
    assert.equal(button(unavailableProposal, "confirm:"), undefined);
    const after = await services.cartService.getCartView(userId);
    assert.equal(after.cart.revision, before.cart.revision);
    assert.deepEqual(after.items, before.items);
    assert.deepEqual(await services.orderService.getUserOrders(userId), []);
  } finally {
    await services.adminService.saveMenu(target, target.id);
  }
});

test("15 a swap over the quantity cap or saved budget is refused in the preview", async () => {
  const waId = "84900000129";
  const userId = userOf(waId);
  await cartWithPepsi(waId);
  const target = (await services.menuService.getAvailableMenuItems()).find((item) => item.name === "Khoai Tây Chiên");
  await services.cartService.addMenuItem(userId, target, 100);
  const before = await services.cartService.getCartView(userId);
  const limit = await say(waId, "Đổi Pepsi sang khoai tây chiên");
  assert.match(textOf(limit), /Mỗi món tối đa 100 phần/);
  assert.equal(button(limit, "confirm:"), undefined);
  const after = await services.cartService.getCartView(userId);
  assert.equal(after.cart.revision, before.cart.revision);
  assert.deepEqual(after.items, before.items);

  await services.cartService.updateItemQuantity(userId, before.items.find((line) => line.menuItemId === target.id).id, 1);
  const { id: sessionId } = await services.sessionService.getActiveSession(userId);
  const conversation = await services.sessionService.getConversationContext(sessionId);
  await services.sessionService.saveConversationContext({
    ...conversation,
    context: {
      ...conversation.context,
      shoppingTask: {
        id: crypto.randomUUID(), maxCartTotalVnd: target.price, selection: [],
        status: "approved", updatedAt: new Date().toISOString(),
      },
    },
  });
  const budget = await say(waId, "Đổi Pepsi sang khoai tây chiên");
  assert.match(textOf(budget), /vượt ngân sách/);
  assert.equal(button(budget, "confirm:"), undefined);
  assert.deepEqual((await cartOf(waId)).map((line) => line.quantity), [1, 1]);
});

test("16 promotion codes (B4): checked by the server at the review, shown in the total, re-checked when ordering; the model never applies a code", async () => {
  const promotions = services.promotionService;
  const window = { startsAt: new Date(Date.now() - 3600000).toISOString(), endsAt: new Date(Date.now() + 86400000).toISOString() };
  const kfc20 = await promotions.save({ code: "KFC20", title: "Giảm 20%", discountType: "percent", value: 20, minimumSubtotal: 0, maxDiscount: 50000, isActive: true, ...window });
  await promotions.save({ code: "MIN200K", title: "Giảm 15k cho đơn từ 200k", discountType: "fixed", value: 15000, minimumSubtotal: 200000, maxDiscount: 0, isActive: true, ...window });
  const vnd = (n) => new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 }).format(n).replace(/\s/g, " ");
  const flat = (out) => textOf(out).replace(/\s/g, " ");
  const item = await pepsi();
  const waId = "84900000116";
  await cartWithPepsi(waId);

  // A code sent mid-chat: the server checks it (read only) and says where to enter it. Nothing is applied.
  const hint = flat(await say(waId, "mình có mã KFC20 được không"));
  assert.match(hint, new RegExp(`Mã KFC20 \\(Giảm 20%\\) dùng được với giỏ hiện tại, giảm ${vnd(Math.floor(item.price * 0.2))}`));
  assert.match(hint, /bước xem lại đơn/);
  const unknown = flat(await say(waId, "mã NOPE99"));
  assert.match(unknown, /Mã NOPE99 chưa dùng được: Mã giảm giá không có sẵn/);
  assert.doesNotMatch(unknown, /Đã áp mã/, "a refused code is never announced as applied");

  const plain = await pickupWithProfile(waId);
  assert.match(textOf(plain), /Có mã giảm giá\? Nhắn “mã” kèm mã/);
  const plainOrder = button(plain, "order:");

  const tooSmall = await say(waId, "mã MIN200K");
  assert.match(flat(tooSmall), /Mã MIN200K chưa dùng được: Giỏ chưa đạt giá trị tối thiểu 200\.000đ\./);
  assert.doesNotMatch(flat(tooSmall), /Đã áp mã/);
  assert.match(flat(tooSmall), new RegExp(`Tổng: ${vnd(item.price)}`), "a refused code leaves the total unchanged");

  const applied = await say(waId, "KFC20");
  const discount = Math.floor(item.price * 0.2);
  assert.match(flat(applied), /Đã áp mã KFC20/);
  assert.match(flat(applied), new RegExp(`Mã KFC20 \\(Giảm 20%\\): -${vnd(discount)}`));
  assert.match(flat(applied), new RegExp(`Tổng: ${vnd(item.price - discount)}`), "the total is the server's, after the discount");
  assert.match(textOf(applied), /Nhắn “bỏ mã”/);
  const appliedOrder = button(applied, "order:");
  assert.notEqual(appliedOrder.id, plainOrder.id, "a new total needs a new order button");

  assert.match(textOf(await say(waId, { id: plainOrder.id, title: "Đặt đơn" })), /bản xem lại cũ/, "the button of the review without the code cannot order");
  assert.equal((await services.orderService.getUserOrders(userOf(waId))).length, 0);

  // Staff changes the code after the customer saw the review: checkout refuses, the customer sees the new discount first.
  await promotions.save({ code: "KFC20", title: "Giảm 10%", discountType: "percent", value: 10, minimumSubtotal: 0, maxDiscount: 50000, isActive: true, ...window }, kfc20.revision);
  const changed = await say(waId, { id: appliedOrder.id, title: "Đặt đơn" });
  const newDiscount = Math.floor(item.price * 0.1);
  assert.match(flat(changed), /Mã giảm giá đã thay đổi/);
  assert.match(flat(changed), new RegExp(`Mã KFC20 \\(Giảm 10%\\): -${vnd(newDiscount)}`));
  assert.equal((await services.orderService.getUserOrders(userOf(waId))).length, 0, "nothing is ordered at the old discount");
  const placed = await say(waId, { id: button(changed, "order:").id, title: "Đặt đơn" });
  assert.match(textOf(placed), /Đặt đơn thành công/);
  const [order] = await services.orderService.getUserOrders(userOf(waId));
  assert.equal(order.discount, newDiscount);
  assert.equal(order.promotion.code, "KFC20");
  assert.equal(order.total, item.price - newDiscount);

  // A code typed while the name is asked is kept as a code, not taken as the name; "bỏ mã" removes it at the review.
  const other = "84900000245";
  await cartWithPepsi(other);
  await chooseMethod(other, BUTTON.pickup);
  const noted = await say(other, "mã KFC20");
  assert.match(textOf(noted), /Mình ghi nhận mã KFC20/);
  assert.match(textOf(noted), /Tên người nhận/, "the name is still asked");
  const review = await choose(other, noted, BUTTON.profileName);
  assert.match(flat(review), /Người nhận: Khách Test/);
  assert.match(flat(review), new RegExp(`Mã KFC20 \\(Giảm 10%\\): -${vnd(newDiscount)}`));
  const wrongCode = await say(other, "bỏ mã KFC30");
  assert.match(flat(wrongCode), /vẫn giữ mã KFC20/);
  assert.match(flat(wrongCode), new RegExp(`Tổng: ${vnd(item.price - newDiscount)}`));
  assert.equal(button(wrongCode, "order:").id, button(review, "order:").id);
  const named = await say(other, "bỏ mã kfc20 giúp mình");
  assert.match(flat(named), /Đã bỏ mã giảm giá/);
  assert.match(flat(named), new RegExp(`Tổng: ${vnd(item.price)}`));
  assert.notEqual(button(named, "order:").id, button(review, "order:").id);
  assert.match(textOf(await say(other, button(review, "order:"))), /bản xem lại cũ/);
  assert.equal((await services.orderService.getUserOrders(userOf(other))).length, 0);
  const reapplied = await say(other, "mã KFC20");
  assert.match(flat(reapplied), /Đã áp mã KFC20/);
  const removed = await say(other, "bỏ mã");
  assert.match(flat(removed), /Đã bỏ mã giảm giá\./);
  assert.match(flat(removed), new RegExp(`Tổng: ${vnd(item.price)}`));
  assert.doesNotMatch(flat(removed), /Mã KFC20 \(/);
  const current = button(removed, "order:");
  const stale = button(reapplied, "order:");
  assert.notEqual(current.id, stale.id);
  assert.match(textOf(await say(other, stale)), /bản xem lại cũ/);
  assert.equal((await services.orderService.getUserOrders(userOf(other))).length, 0);
  await say(other, current);
  await say(other, current);
  const orders = await services.orderService.getUserOrders(userOf(other));
  assert.equal(orders.length, 1);
  assert.equal(orders[0].total, item.price);
  assert.equal(orders[0].discount, 0);
  assert.equal(orders[0].promotion, undefined);
});

test("16a removal commands preserve code boundaries and exclude names, addresses and mixed requests", () => {
  const { parsePromotionRemoval } = require("../src/lib/promotions/promotion-mention.ts");
  for (const command of ["bỏ mã", "không dùng mã nữa nhé", "bỏ mã giảm giá giúp mình", "thoi khong dung ma khuyen mai nua"])
    assert.deepEqual(parsePromotionRemoval(command), {}, command);
  for (const [command, code] of [["xóa mã:check20!", "CHECK20"], ["hủy voucher summer", "SUMMER"],
    ["bỏ mã NHE", "NHE"], ["hủy mã NHA đi nhé", "NHA"], ["bỏ mã NUA", "NUA"],
    ["bỏ mã CHECK20, giúp mình nhé!", "CHECK20"], ["bỏ mã CHECK20 được không?", "CHECK20"],
    ["bỏ mã giup_minh", "GIUP_MINH"], ["bo ma giam gia check-20 nhe", "CHECK-20"]])
    assert.deepEqual(parsePromotionRemoval(command), { code }, command);
  for (const other of ["Trần Văn Mã", "12 Đường Mã Mây", "mã CHECK20", "đừng bỏ mã CHECK20", "bỏ mã CHECK20 rồi thêm Pepsi",
    "bỏ mã CHECK20 hay CHECK30", "bỏ mã CHECK20 không?", "bỏ mã CHECK20/30", "bỏ mã đơn hàng"])
    assert.equal(parsePromotionRemoval(other), null, other);
});

test("16a removing a promo before WhatsApp review never fills in the name or address", async () => {
  const waId = "84900000244";
  await cartWithPepsi(waId);
  await chooseMethod(waId, BUTTON.delivery);
  await say(waId, "mã TEST20");
  const name = await say(waId, "bỏ mã");
  assert.match(textOf(name), /Đã bỏ mã giảm giá/);
  assert.match(textOf(name), /Tên người nhận/);
  assert.equal(button(name, "order:"), undefined);
  await say(waId, "mã CHECK20");
  const named = await say(waId, "bỏ mã CHECK20");
  assert.match(textOf(named), /Đã bỏ mã giảm giá/);
  assert.match(textOf(named), /Tên người nhận/);
  await say(waId, "Trần Văn Mã");
  await say(waId, "mã TEST20");
  const address = await say(waId, "không dùng mã nữa");
  assert.match(textOf(address), /Đã bỏ mã giảm giá/);
  assert.match(textOf(address), /địa chỉ giao hàng/);
  assert.equal(button(address, "order:"), undefined);
  const repeated = await say(waId, "bo ma giam gia");
  assert.match(textOf(repeated), /chưa áp mã giảm giá/);
  assert.match(textOf(repeated), /địa chỉ giao hàng/);
  await say(waId, "mã CHECK20");
  for (const command of ["bỏ mã CHECK_20", "bỏ mã NHE"]) {
    const mismatch = await say(waId, command);
    assert.match(textOf(mismatch), /vẫn giữ mã CHECK20/);
    assert.match(textOf(mismatch), /địa chỉ giao hàng/);
  }
  const cleared = await say(waId, "bỏ mã CHECK20, giúp mình nhé");
  assert.match(textOf(cleared), /Đã bỏ mã giảm giá/);
  assert.match(textOf(cleared), /địa chỉ giao hàng/);
  const again = await say(waId, "bỏ mã CHECK20");
  assert.match(textOf(again), /chưa áp mã giảm giá/);
  assert.match(textOf(again), /địa chỉ giao hàng/);
  const review = await say(waId, "12 Đường Thử Nghiệm");
  assert.match(textOf(review), /Người nhận: Trần Văn Mã · 0900000244/);
  assert.match(textOf(review), /Giao tới: 12 Đường Thử Nghiệm/);
  assert.doesNotMatch(textOf(review), /TEST20/);
  assert.ok(button(review, "order:"));
  assert.equal((await services.orderService.getUserOrders(userOf(waId))).length, 0);
});
test("16b asking which codes there are: the server lists the running ones and says where to type them; an order in the same message still goes to the AI", async () => {
  const { asksAboutPromotions } = require("../src/lib/promotions/promotion-mention.ts");
  for (const question of ["mình muốn xem mã giảm giá", "vậy mình có thể sử dụng mã giảm giá nào", "Có mã giảm giá không?", "có voucher không shop", "xem mã",
    "co ma giam gia khong", "shop còn mã nào dùng được không ạ", "mã giảm giá", "đơn này áp được mã khuyến mãi nào", "sao mã giảm giá không dùng được vậy"])
    assert.equal(asksAboutPromotions(question), true, question);
  for (const other of ["cho mình 2 pepsi, có mã giảm giá không", "mã KFC20", "mình có mã KFC20 được không", "bỏ mã giảm giá", "xem mã đơn", "mà không có gì", "có combo nào giảm giá không",
    "Trần Văn Mã", "gặp nhân viên", "xóa dữ liệu", "có mã QR không"])
    assert.equal(asksAboutPromotions(other), false, other);

  const flat = (out) => textOf(out).replace(/\s/g, " ");
  const at = (hours) => new Date(Date.now() + hours * 3600000).toISOString();
  const code = (fields) => ({ title: "Thử", discountType: "fixed", value: 5000, minimumSubtotal: 0, maxDiscount: 0, isActive: true, startsAt: at(-1), endsAt: at(24), ...fields });
  for (const entry of await services.promotionService.list()) await services.promotionService.save(code({ code: entry.code, isActive: false }), entry.revision);
  const waId = "84900000118";
  await cartWithPepsi(waId);
  assert.match(flat(await say(waId, "mình muốn xem mã giảm giá")), /Hiện chưa có mã giảm giá nào đang chạy/);

  await services.promotionService.save(code({ code: "TRUA20", title: "Bữa trưa", discountType: "percent", value: 20, maxDiscount: 30000, minimumSubtotal: 100000, endsAt: "2099-12-31T16:59:00.000Z" }));
  await services.promotionService.save(code({ code: "BOT5K", title: "Đặt qua chat" }));
  await services.promotionService.save(code({ code: "HETHAN", startsAt: at(-3), endsAt: at(-1) }));
  await services.promotionService.save(code({ code: "SAPTOI", startsAt: at(1) }));
  const listed = flat(await say(waId, "mình muốn xem mã giảm giá"));
  assert.match(listed, /- TRUA20 \(Bữa trưa\): giảm 20%, tối đa 30\.000 ₫, đơn từ 100\.000 ₫, tới 23:59 31\/12\/2099/);
  assert.match(listed, /- BOT5K \(Đặt qua chat\): giảm 5\.000 ₫, tới \d\d:\d\d /);
  assert.doesNotMatch(listed, /HETHAN|SAPTOI|KFC20|MIN200K/, "only codes that work now");
  assert.match(listed, /bấm “Chốt đơn”, rồi nhắn “mã” kèm mã, ví dụ “mã BOT5K”/);

  // At the name step the question is answered, never stored as the recipient's name.
  await chooseMethod(waId, BUTTON.pickup);
  const asked = await say(waId, "có mã giảm giá không");
  assert.match(flat(asked), /- BOT5K .*Muốn dùng, bạn nhắn “mã” kèm mã ngay tại đây, ví dụ “mã BOT5K”\. Tên người nhận: Khách Test/);
  const review = await choose(waId, asked, BUTTON.profileName);
  assert.match(flat(review), /Người nhận: Khách Test/);
  assert.match(flat(review), /Có mã giảm giá\? Nhắn “mã” kèm mã của bạn, hoặc “xem mã” để xem mã đang chạy\./);
  assert.doesNotMatch(flat(review), /GIAM20/, "no code that may not exist");

  // At the review the same order button stays valid after the answer.
  const again = await say(waId, "vậy mình có thể sử dụng mã giảm giá nào");
  assert.match(flat(again), /- TRUA20 .*- BOT5K |- BOT5K .*- TRUA20 /);
  assert.equal(button(again, "order:").id, button(review, "order:").id);
  assert.match(flat(await say(waId, "mã BOT5K")), /Đã áp mã BOT5K/);

  // On the website the code box is on the checkout page.
  const web = await services.chatService.processChat({ platform: "web", userId: "web-codes", sessionId: "web-codes", message: "có mã giảm giá nào không" });
  assert.match(web.reply, /BOT5K/);
  assert.match(web.reply, /ô “Mã giảm giá” trên trang thanh toán/);
  assert.equal(web.requiresConfirmation, false);

  for (let i = 1; i <= 5; i++) await services.promotionService.save(code({ code: "THEM0" + i }));
  const many = flat(await say(waId, "xem mã"));
  assert.equal((many.match(/- [A-Z0-9]+ \(/g) ?? []).length, 5);
  assert.match(many, /và 2 mã khác/);
});
