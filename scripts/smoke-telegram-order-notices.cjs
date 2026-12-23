/* eslint-disable @typescript-eslint/no-require-imports -- Local HTTP smoke fixture for the Telegram Bot API. */
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { createServer } = require("node:http");
const { setTimeout: sleep } = require("node:timers/promises");

const chatId = 555000411;
const token = "100:synthetic-order-notice-fixture";
const webhookSecret = "synthetic-order-notice-webhook";
const preparing = "đang được chuẩn bị";

async function startTelegramSmokeBot() {
  const attempted = [];
  const delivered = [];
  let releasePreparing;
  let fixtureError;
  const preparingResponse = new Promise(resolve => { releasePreparing = resolve; });
  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.method, "POST");
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      response.setHeader("Content-Type", "application/json");
      if (request.url === `/bot${token}/answerCallbackQuery`) {
        response.end(JSON.stringify({ ok: true, result: true }));
        return;
      }
      const method = request.url.startsWith(`/bot${token}/`) ? request.url.slice(`/bot${token}/`.length) : "";
      assert.ok(["sendMessage", "editMessageText", "sendChatAction", "editMessageReplyMarkup"].includes(method),
        "the fixture only handles Bot API methods");
      assert.equal(body.chat_id, String(chatId), "the notification must go to the customer who placed the order");
      if (method === "sendChatAction" || method === "editMessageReplyMarkup") { // "typing…" and removed buttons carry no text
        response.end(JSON.stringify({ ok: true, result: true }));
        return;
      }
      attempted.push(body);
      if (body.text.includes(preparing)) await preparingResponse;
      delivered.push(body);
      response.end(JSON.stringify({ ok: true, result: { message_id: delivered.length } }));
    } catch (error) {
      fixtureError = error;
      response.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: false, error_code: 400 }));
    }
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  return {
    env: {
      TELEGRAM_BOT_TOKEN: token,
      TELEGRAM_WEBHOOK_SECRET: webhookSecret,
      TELEGRAM_API_BASE: `http://127.0.0.1:${server.address().port}`,
      TELEGRAM_INBOUND_OPEN: "0",
      TELEGRAM_ALLOWLIST: String(chatId),
    },
    attempted,
    delivered,
    releasePreparing,
    async waitFor(find, label) {
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        if (fixtureError) throw fixtureError;
        const result = find();
        if (result) return result;
        await sleep(30);
      }
      assert.fail(`Telegram smoke timed out waiting for ${label}`);
    },
    async close() {
      releasePreparing();
      const closed = once(server, "close");
      server.close();
      await closed;
    },
  };
}

const inlineButton = (message, prefix) =>
  message.reply_markup?.inline_keyboard?.flat().find(button => button.callback_data.startsWith(prefix));

async function smokeTelegramOrderNotices({ base, request, adminPassword, bot }) {
  let seq = 0;
  const person = { id: chatId, is_bot: false, first_name: "Vy" };
  async function send(input, findReply, label) {
    const start = bot.delivered.length;
    const id = ++seq;
    const message = {
      message_id: id, chat: { id: chatId, type: "private" }, date: Math.floor(Date.now() / 1000),
    };
    const update = typeof input === "string"
      ? { update_id: id, message: { ...message, from: person, text: input } }
      : { update_id: id, callback_query: { id: `synthetic-${id}`, from: person, data: input.callback_data, message } };
    const response = await fetch(base + "/api/channels/telegram/webhook", {
      method: "POST",
      body: JSON.stringify(update),
      headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": webhookSecret },
      signal: AbortSignal.timeout(10_000),
    });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "OK");
    return bot.waitFor(() => bot.delivered.slice(start).find(findReply), label);
  }
  async function buttonAfter(input, prefix) {
    const message = await send(input, reply => inlineButton(reply, prefix), prefix);
    return inlineButton(message, prefix);
  }

  const auth = await request("", "/api/admin/auth", "POST", { password: adminPassword });
  assert.equal(auth.status, 200);
  const staff = auth.cookie;
  const kitchen = async () => {
    const response = await request(staff, "/api/admin/kitchen");
    assert.equal(response.status, 200);
    return response.data.cards;
  };
  const existing = new Set((await kitchen()).map(({ id }) => id));
  const proposal = await buttonAfter("Thêm 1 Pepsi", "confirm:");
  const checkout = await buttonAfter(proposal, "checkout:start");
  const pickup = await buttonAfter(checkout, "fulfillment:pickup");
  const profile = await buttonAfter(pickup, "name:profile");
  await send(profile, reply => /số điện thoại/.test(reply.text), "request for contact");
  const place = await buttonAfter("0900000411", "order:");
  const placedAt = bot.delivered.length;
  const receipt = await send(place, reply => /Đặt đơn thành công/.test(reply.text), "order receipt");
  // The offer to remember the delivery details is the last message of the turn; the status notices come after it.
  await bot.waitFor(() => bot.delivered.slice(placedAt).find(reply => inlineButton(reply, "contact:save")), "the offer to save details");
  const cards = (await kitchen()).filter(({ id }) => !existing.has(id));
  assert.equal(cards.length, 1);
  const [order] = cards;
  const code = `#${order.id.slice(-8).toUpperCase()}`;
  assert.ok(receipt.text.includes(code));
  assert.equal(order.status, "CONFIRMED");
  assert.equal(order.fulfillment, "pickup");

  const deliveryStart = bot.delivered.length;
  const attemptStart = bot.attempted.length;
  const transitions = [
    ["CONFIRMED", "PREPARING", `Đơn ${code} ${preparing}.`],
    ["PREPARING", "READY", `Đơn ${code} đã sẵn sàng, mời bạn đến quầy nhận món.`],
    ["READY", "COMPLETED", `Đơn ${code} đã hoàn tất. Cảm ơn bạn đã đặt món!`],
  ];
  const transition = async ([expectedStatus, nextStatus]) => {
    const response = await request(staff, "/api/admin/orders", "PATCH", { orderId: order.id, expectedStatus, nextStatus });
    assert.equal(response.status, 200);
    assert.equal(response.data.status, nextStatus);
    return response.data;
  };
  try {
    await transition(transitions[0]);
    await bot.waitFor(() => bot.attempted.at(attemptStart), "the held PREPARING notification");
    await transition(transitions[1]);
    await transition(transitions[1]); // A request retry must not schedule a second notification.
    assert.equal((await kitchen()).find(card => card.id === order.id)?.status, "READY");
    const completed = await transition(transitions[2]);
    assert.ok(!(await kitchen()).some(card => card.id === order.id), "completed order is already off the board");
    assert.deepEqual(completed.events.filter(event => event.metadata?.actor === "admin").map(event => event.type).sort(),
      ["COMPLETED", "PREPARING", "READY"]);
    // Let any independently launched sends reach the fixture while PREPARING still has no response.
    await sleep(250);
    assert.deepEqual(bot.attempted.slice(attemptStart).map(message => message.text), [transitions[0][2]],
      "a later notification must wait for the previous Bot API response");
  } finally {
    bot.releasePreparing();
  }
  await bot.waitFor(() => bot.delivered.length >= deliveryStart + transitions.length, "the three status notifications");
  assert.deepEqual(bot.delivered.slice(deliveryStart).map(message => message.text), transitions.map(step => step[2]));
}

module.exports = { startTelegramSmokeBot, smokeTelegramOrderNotices };
