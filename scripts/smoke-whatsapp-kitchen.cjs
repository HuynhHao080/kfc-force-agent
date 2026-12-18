/* eslint-disable @typescript-eslint/no-require-imports -- WhatsApp smoke fixture and test-only Graph transport. */
const assert = require("node:assert/strict");
const { appendFileSync, existsSync, readFileSync } = require("node:fs");
const { createHmac } = require("node:crypto");
const { setTimeout: sleep } = require("node:timers/promises");

const recipient = "84900000125";
const appSecret = "synthetic-whatsapp-kitchen-smoke-app-secret";
const accessToken = "synthetic-whatsapp-kitchen-smoke-access-token";
const profileName = "Khách Kiểm Thử Bếp";
const phoneNumberId = "200000000000001";
const graphVersion = "v21.0";

function whatsAppSmokeEnv(graphFile) {
  return {
    KFC_SMOKE_GRAPH_FILE: graphFile,
    WHATSAPP_VERIFY_TOKEN: "synthetic-whatsapp-kitchen-smoke-verify",
    WHATSAPP_APP_SECRET: appSecret,
    WHATSAPP_ACCESS_TOKEN: accessToken,
    WHATSAPP_PHONE_NUMBER_ID: phoneNumberId,
    WHATSAPP_GRAPH_VERSION: graphVersion,
    CHANNEL_ID_SECRET: "synthetic-whatsapp-kitchen-smoke-channel-identity",
    CHANNEL_QUEUE_DRIVER: "local",
    CHANNEL_DEBOUNCE_MS: "10",
    WHATSAPP_ENV: "test",
    WHATSAPP_TEST_RECIPIENT_ALLOWLIST: recipient,
    WHATSAPP_PILOT_ALLOWLIST: "",
    WHATSAPP_INBOUND_OPEN: "0",
    WHATSAPP_ALLOW_TEMPLATES: "0",
  };
}

// Loaded with --require in the Next child using only the fixture credentials above.
// Intercept Graph at its existing fetch boundary, without an application toggle or an outgoing request.
if (process.env.KFC_SMOKE_GRAPH_FILE && process.env.WHATSAPP_APP_SECRET === appSecret &&
    process.env.WHATSAPP_ACCESS_TOKEN === accessToken) {
  const originalFetch = global.fetch;
  global.fetch = async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname !== "graph.facebook.com") return originalFetch(input, options);
    assert.equal(url.href, `https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages`);
    assert.equal(new Headers(options.headers).get("authorization"), `Bearer ${accessToken}`);
    assert.equal(options.method, "POST");
    const payload = JSON.parse(options.body);
    assert.equal(payload.to, recipient);
    appendFileSync(process.env.KFC_SMOKE_GRAPH_FILE, JSON.stringify(payload) + "\n", "utf8");
    return Response.json({ messages: [{ id: `wamid.synthetic.${crypto.randomUUID()}` }] });
  };
}

const messageText = (payload) => payload.text?.body ?? payload.interactive?.body?.text ?? "";
function replyButton(payload, prefix) {
  return payload.interactive?.action?.buttons?.find(({ reply }) => reply.id.startsWith(prefix))?.reply;
}

async function smokeWhatsAppKitchen({ base, request, adminPassword, graphFile }) {
  let seq = 0;
  let readCount = 0;
  const readMessages = () => existsSync(graphFile)
    ? readFileSync(graphFile, "utf8").split("\n").slice(0, -1).map((line) => JSON.parse(line))
    : [];
  async function waitForReply(match, label) {
    const until = Date.now() + 10_000;
    while (Date.now() < until) {
      const messages = readMessages();
      const index = messages.findIndex((message, position) => position >= readCount && match(message));
      if (index !== -1) {
        readCount = index + 1;
        return messages[index];
      }
      await sleep(40);
    }
    assert.fail(`WhatsApp did not send the expected reply: ${label}`);
  }

  async function send(input, match, label) {
    const message = typeof input === "string"
      ? { type: "text", text: { body: input } }
      : { type: "interactive", interactive: { type: "button_reply", button_reply: input } };
    const raw = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [{ changes: [{ field: "messages", value: {
        contacts: [{ wa_id: recipient, profile: { name: profileName } }],
        messages: [{ from: recipient, timestamp: String(Math.floor(Date.now() / 1000)), id: `wamid.kitchen.${++seq}`, ...message }],
      } }] }],
    });
    const signature = createHmac("sha256", appSecret).update(raw).digest("hex");
    const response = await fetch(base + "/api/channels/whatsapp/webhook", {
      method: "POST",
      body: raw,
      headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=" + signature },
      signal: AbortSignal.timeout(10_000),
    });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "EVENT_RECEIVED");
    return waitForReply(match, label);
  }
  async function buttonAfter(input, prefix) {
    return replyButton(await send(input, (payload) => replyButton(payload, prefix), prefix), prefix);
  }

  const auth = await request("", "/api/admin/auth", "POST", { password: adminPassword });
  assert.equal(auth.status, 200);
  assert.ok(auth.cookie);
  const staff = auth.cookie;
  const kitchen = async () => {
    const board = await request(staff, "/api/admin/kitchen");
    assert.equal(board.status, 200);
    return board.data.cards;
  };
  assert.equal((await request("", "/api/admin/kitchen")).status, 401);
  const initial = new Set((await kitchen()).map(({ id }) => id));
  const newCards = async () => (await kitchen()).filter(({ id }) => !initial.has(id));
  const products = (await request("", "/api/menu")).data.items;
  const replacement = products.find((item) => item.name === "Khoai Tây Chiên");
  assert.ok(replacement, "the replacement item must be present in the smoke catalog");

  const addPepsi = await buttonAfter("Thêm hai Pepsi", "confirm:");
  const checkout = await buttonAfter(addPepsi, "checkout:start");
  const pickup = await buttonAfter(checkout, "fulfillment:pickup");
  const name = await buttonAfter(pickup, "name:profile");
  const original = await send(name, (reply) => replyButton(reply, "order:"), "initial order review");
  assert.match(messageText(original), /2 × Pepsi/);
  const oldOrder = replyButton(original, "order:");
  const addReplacement = await buttonAfter("Thêm một khoai tây chiên", "confirm:");
  const blocked = await send(oldOrder, (reply) => replyButton(reply, "confirm:") || /Đặt đơn thành công/.test(messageText(reply)), "pending replacement blocks the old order");
  assert.deepEqual(await newCards(), [], "no order before the latest cart change is confirmed");
  assert.equal(replyButton(blocked, "confirm:")?.id, addReplacement.id);
  await buttonAfter(addReplacement, "checkout:start");
  const removePepsi = await buttonAfter("Bỏ Pepsi khỏi giỏ", "confirm:");
  const sameProposal = await buttonAfter("Xác nhận", "confirm:");
  assert.equal(sameProposal.id, removePepsi.id, "typed assent preserves the pending proposal");
  const resume = await buttonAfter(removePepsi, "checkout:start");
  const revised = await send(resume, (reply) => replyButton(reply, "order:"), "updated order review");
  assert.match(messageText(revised), /1 × Khoai Tây Chiên/);
  assert.doesNotMatch(messageText(revised), /Pepsi/);
  const freshOrder = replyButton(revised, "order:");
  assert.notEqual(freshOrder.id, oldOrder.id);
  assert.equal((await buttonAfter(oldOrder, "order:")).id, freshOrder.id);
  assert.deepEqual(await newCards(), [], "replaying an old order button cannot create an order");

  const receipt = await send(freshOrder, (reply) => /Đặt đơn thành công/.test(messageText(reply)), "receipt after final confirmation");
  await send(freshOrder, (reply) => /đã được đặt rồi/.test(messageText(reply)), "duplicate confirmation");
  const cards = await newCards();
  assert.equal(cards.length, 1);
  const [card] = cards;
  const code = "#" + card.id.slice(-8).toUpperCase();
  assert.ok(messageText(receipt).includes(code));
  assert.equal(card.status, "CONFIRMED");
  assert.equal(card.fulfillment, "pickup");
  assert.deepEqual(card.items, [{ menuItemId: replacement.id, name: replacement.name, quantity: 1 }]);
  assert.ok(!JSON.stringify(card).includes(profileName));
  const order = await request(staff, "/api/admin/orders?orderId=" + card.id);
  assert.equal(order.status, 200);
  assert.equal(order.data.total, replacement.price);
  assert.equal(order.data.items[0].unitPrice, replacement.price);

  const updated = await request(staff, "/api/admin/orders", "PATCH", {
    orderId: card.id, expectedStatus: "CONFIRMED", nextStatus: "PREPARING",
  });
  assert.equal(updated.status, 200);
  await waitForReply((reply) => messageText(reply).includes(code) && /đang được chuẩn bị/.test(messageText(reply)), "kitchen status notification");
  assert.equal((await newCards())[0].status, "PREPARING");
}

module.exports = { smokeWhatsAppKitchen, whatsAppSmokeEnv };
