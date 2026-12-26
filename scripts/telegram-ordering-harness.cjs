/* eslint-disable @typescript-eslint/no-require-imports -- Shared by the Telegram ordering tests: the real webhook, queue and services, mock AI, bundled catalogue, and a fake Bot API that keeps every message. No network. Require it before any app module: it sets the environment. */
require("./offline-network-guard.cjs");
const os = require("node:os"), fs = require("node:fs"), path = require("node:path");
Object.assign(process.env, {
  AI_PROVIDER: "mock", PERSISTENCE_DRIVER: "local", KFC_PURCHASE_ASSISTANT: "0", KFC_CATALOG: "kfc",
  LOCAL_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "kfc-telegram-ordering-")),
  SESSION_SECRET: "synthetic-telegram-ordering-signing-secret-2026",
  CHANNEL_ID_SECRET: "synthetic-channel-id-secret-32-chars-min", CHANNEL_QUEUE_DRIVER: "local",
  TELEGRAM_BOT_TOKEN: "123:synthetic", TELEGRAM_WEBHOOK_SECRET: "synthetic-secret",
  TELEGRAM_INBOUND_OPEN: "1", CHANNEL_DEBOUNCE_MS: "20",
});
require("./register-typescript.cjs");
const assert = require("node:assert/strict");

/** Fake Telegram: keeps each message as the customer sees it now (text, inline buttons, reply keyboard) and every call. */
const chats = new Map(), calls = [];
let nextMessageId = 100;
/** What a test file switches or counts: `refuseEdits()` while Telegram refuses edits, `onAgentCall()` for each question to the AI. */
const hooks = { refuseEdits: () => false, onAgentCall: () => undefined };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
global.fetch = async (url, init) => {
  const method = String(url).split("/").at(-1), body = JSON.parse(init.body);
  calls.push({ method, ...body });
  const screen = chats.get(body.chat_id) ?? { messages: [], keyboard: null };
  chats.set(body.chat_id, screen);
  const inline = body.reply_markup?.inline_keyboard ?? [];
  if (method === "sendMessage") {
    screen.messages.push({ id: ++nextMessageId, text: body.text, inline });
    if (body.reply_markup?.keyboard) screen.keyboard = body.reply_markup.keyboard;
    if (body.reply_markup?.remove_keyboard) screen.keyboard = null;
  } else if (method === "editMessageText" || method === "editMessageReplyMarkup") {
    const message = screen.messages.find((entry) => entry.id === body.message_id);
    if (!message || hooks.refuseEdits()) return json(400, { ok: false, error_code: 400, description: "Bad Request: message can't be edited" });
    if (method === "editMessageText") message.text = body.text;
    message.inline = inline;
  }
  return json(200, { ok: true, result: true });
};

const { services } = require("../src/lib/agent/agent-core.ts");
const route = require("../src/app/api/channels/telegram/webhook/route.ts");
const { localTelegramRuntime } = require("../src/lib/channels/telegram/local-runtime.ts");
const { readTelegramConfig } = require("../src/lib/channels/telegram/config.ts");
const { telegramUserId } = require("../src/lib/channels/telegram/identity.ts");
const notices = require("../src/lib/channels/notices.ts");

const runtime = localTelegramRuntime(readTelegramConfig());
const processChat = services.chatService.processChat.bind(services.chatService);
services.chatService.processChat = (request) => { if (!request.confirm) hooks.onAgentCall(request); return processChat(request); };

let updateId = 9000;
const customer = (chatId, name = "Vy") => {
  const from = { id: chatId, is_bot: false, first_name: name }, chat = { id: chatId, type: "private", first_name: name };
  const userId = telegramUserId(String(chatId), process.env.CHANNEL_ID_SECRET);
  const screen = () => chats.get(String(chatId)) ?? { messages: [], keyboard: null };
  const post = async (updates) => {
    calls.length = 0;
    for (const update of updates) {
      const response = await route.POST(new Request("http://localhost/api/channels/telegram/webhook", {
        method: "POST", body: JSON.stringify({ update_id: ++updateId, ...update }), headers: { "x-telegram-bot-api-secret-token": "synthetic-secret" },
      }));
      assert.equal(response.status, 200);
    }
    await runtime.drain();
    return screen().messages.at(-1);
  };
  const message = (fields) => ({ message: { message_id: ++nextMessageId, from, chat, date: Math.floor(Date.now() / 1000), ...fields } });
  /** The newest message that shows this button now: a label, or a pattern. */
  const find = (label) => {
    for (const entry of [...screen().messages].reverse())
      for (const button of entry.inline.flat())
        if (typeof label === "string" ? button.text === label : label.test(button.text)) return { entry, button };
    return null;
  };
  const press = ({ entry, button }) => ({ callback_query: { id: "cbq-" + updateId, from, chat_instance: "1", data: button.callback_data,
    message: { message_id: entry.id, chat, date: 1, text: entry.text, reply_markup: { inline_keyboard: entry.inline } } } });
  return {
    userId, screen, find, press, post,
    say: (text) => post([message({ text })]),
    contact: (contact) => post([message({ contact })]),
    location: (location, more = {}) => post([message({ location, ...more })]),
    /** Labels of the keyboard under the text box, or null when there is none. */
    keys: () => screen().keyboard?.flat().map((key) => key.text) ?? null,
    tap: (label) => { const target = find(label); assert.ok(target, `no button ${label} on screen: ${JSON.stringify(screen().messages.at(-1))}`); return post([press(target)]); },
    last: () => screen().messages.at(-1),
    labels: () => (screen().messages.at(-1)?.inline ?? []).flat().map((button) => button.text),
    cart: async () => ((await services.cartService.getCartView(userId))?.items ?? []).map((line) => `${line.quantity} × ${line.nameSnapshot}`),
    orders: () => services.orderService.getUserOrders(userId),
    state: () => services.channelStateService.get("telegram", userId),
  };
};
const texts = (who) => who.screen().messages.map((entry) => entry.text).join("\n---\n");
/** Menu → drinks → the canned Pepsi card. */
async function openPepsi(who) {
  await who.say("/menu");
  await who.tap(/Thức Uống/);
  while (!who.find(/^Pepsi \(Lon\)/)) await who.tap("Sau");
  return who.tap(/^Pepsi \(Lon\)/);
}
async function addPepsi(who) {
  await openPepsi(who);
  return who.tap("Xác nhận thao tác");
}
async function finish(who, orderId) {
  for (const [from, to] of [["CONFIRMED", "PREPARING"], ["PREPARING", "READY"], ["READY", "COMPLETED"]]) await services.adminService.transition(orderId, from, to);
}
/** Everything the local driver has written to disk. */
const onDisk = () => fs.readdirSync(process.env.LOCAL_DATA_DIR, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  .map((entry) => fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8")).join("\n");
async function captureLogs(run) {
  const lines = [], saved = { error: console.error, info: console.info, log: console.log, warn: console.warn };
  for (const name of Object.keys(saved)) console[name] = (...args) => lines.push(args.join(" "));
  try { await run(); } finally { Object.assign(console, saved); }
  return lines.join("\n");
}

module.exports = { hooks, chats, calls, services, notices, runtime, customer, texts, openPepsi, addPepsi, finish, onDisk, captureLogs };
