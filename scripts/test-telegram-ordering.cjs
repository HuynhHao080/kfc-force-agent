/* eslint-disable @typescript-eslint/no-require-imports -- Offline end-to-end tests: ordering inside Telegram with buttons. Mock AI, bundled catalogue, fake Bot API that keeps every message, no network. */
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
const { test } = require("node:test");
const assert = require("node:assert/strict");

/** Fake Telegram: keeps each message as the customer sees it now (text, inline buttons, reply keyboard) and every call. */
const chats = new Map(), calls = [];
let nextMessageId = 100, refuseEdits = false;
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
    if (!message || refuseEdits) return json(400, { ok: false, error_code: 400, description: "Bad Request: message can't be edited" });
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
let agentCalls = 0;
const processChat = services.chatService.processChat.bind(services.chatService);
services.chatService.processChat = (request) => { if (!request.confirm) agentCalls++; return processChat(request); };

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

test("01 /start: the notice once, then what the customer can do; no AI", async () => {
  const vy = customer(700000001);
  agentCalls = 0;
  await vy.say("/start");
  assert.equal(vy.screen().messages[0].text, notices.TELEGRAM_GREETING_NOTICE);
  assert.equal(vy.screen().messages.length, 2);
  assert.deepEqual(vy.labels(), ["Xem thực đơn", "Giỏ hàng"], "nothing about earlier orders for a new customer");
  await vy.say("/start");
  assert.equal(vy.screen().messages.filter((entry) => entry.text === notices.TELEGRAM_GREETING_NOTICE).length, 1);
  await vy.say("/khongco");
  assert.match(vy.last().text, /gặp nhân viên/);
  assert.match(vy.last().text, /xóa dữ liệu/);
  assert.equal(agentCalls, 0);
  assert.doesNotMatch(texts(vy).replace(notices.TELEGRAM_GREETING_NOTICE, ""), /kfc/i, "C-BR-7");
});

test("02 menu: categories, pages and prices from the server, in one message", async () => {
  const vy = customer(700000002);
  await vy.say("/menu");
  const menuMessage = vy.last();
  assert.equal(vy.labels().length, 9);
  const sent = vy.screen().messages.length;
  await vy.tap(/Thức Uống/);
  const seen = new Set();
  for (;;) {
    for (const label of vy.labels()) if (/₫/.test(label)) seen.add(label);
    if (!vy.find("Sau")) break;
    await vy.tap("Sau");
  }
  const items = (await services.menuService.getAvailableMenuItems()).filter((item) => item.categoryId === "kfc_cat_20006");
  assert.equal(seen.size, items.length, "every item of the category is reachable");
  assert.ok([...seen].some((label) => /^Pepsi \(Lon\) · 20\.000/.test(label)));
  await vy.tap("Trước");
  await vy.tap("Nhóm món");
  assert.equal(vy.labels().length, 9);
  assert.equal(vy.screen().messages.length, sent, "browsing edits one message instead of sending new ones");
  assert.equal(vy.last().id, menuMessage.id);
});

test("03 picking an item is a proposal: the cart changes only on Xác nhận thao tác", async () => {
  const vy = customer(700000003);
  agentCalls = 0;
  const card = await openPepsi(vy);
  assert.match(card.text, /Thêm 1 × Pepsi \(Lon\): 20\.000/);
  assert.match(card.text, /Giá demo, chưa thanh toán/);
  assert.deepEqual(await vy.cart(), []);
  const first = vy.find("Xác nhận thao tác");
  await vy.tap("2");
  assert.match(vy.last().text, /Thêm 2 × Pepsi \(Lon\): 40\.000/);
  assert.ok(vy.labels().includes("• 2 •"));
  assert.deepEqual(await vy.cart(), []);
  await vy.post([vy.press(first)]);
  assert.deepEqual(await vy.cart(), [], "the confirm button of the earlier quantity no longer works");
  await vy.tap("Xác nhận thao tác");
  assert.deepEqual(await vy.cart(), ["2 × Pepsi (Lon)"]);
  assert.match(vy.last().text, /40\.000/);
  assert.deepEqual(vy.labels(), ["Chốt đơn", "Thêm món"]);
  assert.equal(vy.find("Xác nhận thao tác"), null, "no used confirm button stays on screen");
  assert.equal(agentCalls, 0, "ordering with buttons never calls the AI");
});

test("04 a double tap adds once and keeps the result on screen", async () => {
  const vy = customer(700000004);
  await openPepsi(vy);
  const confirm = vy.press(vy.find("Xác nhận thao tác"));
  await vy.post([confirm, confirm]);
  assert.deepEqual(await vy.cart(), ["1 × Pepsi (Lon)"]);
  assert.match(vy.last().text, /Pepsi \(Lon\)/);
  assert.doesNotMatch(texts(vy), /Không có thao tác đang chờ/);
});

test("05 sold out between the card and the tap: named, nothing proposed", async () => {
  const vy = customer(700000005);
  await openPepsi(vy);
  const item = (await services.menuService.getMenuItems()).find((entry) => entry.name === "Pepsi (Lon)");
  const getItems = services.menuService.getMenuItems, getItem = services.menuService.getMenuItemById;
  services.menuService.getMenuItems = async () => (await getItems.call(services.menuService)).map((entry) => entry.id === item.id ? { ...entry, isAvailable: false } : entry);
  services.menuService.getMenuItemById = async (id) => { const entry = await getItem.call(services.menuService, id); return entry && id === item.id ? { ...entry, isAvailable: false } : entry; };
  try {
    await vy.tap("3");
    assert.match(vy.last().text, /Pepsi \(Lon\)/);
    assert.match(vy.last().text, /hết/);
    assert.equal(vy.find("Xác nhận thao tác"), null);
  } finally {
    services.menuService.getMenuItems = getItems;
    services.menuService.getMenuItemById = getItem;
  }
  await vy.say("/giohang");
  assert.match(vy.last().text, /trống/, "a refused pick leaves no proposal waiting");
});

test("06 the rules for the AI's proposals also hold for buttons: 100 per item, stated budget", async () => {
  const vy = customer(700000006);
  const pepsi = (await services.menuService.getMenuItems()).find((entry) => entry.name === "Pepsi (Lon)");
  await services.cartService.addMenuItem(vy.userId, pepsi, 99);
  await openPepsi(vy);
  await vy.tap("2");
  assert.match(vy.last().text, /tối đa 100 phần/);
  assert.equal(vy.find("Xác nhận thao tác"), null);

  const an = customer(700000016);
  await an.say("/start");
  await openPepsi(an);
  const session = await services.sessionService.getActiveSession(an.userId);
  const saved = await services.sessionService.getConversationContext(session.id);
  await services.sessionService.saveConversationContext({ sessionId: session.id, updatedAt: new Date().toISOString(), context: { ...saved?.context,
    shoppingTask: { id: "11111111-1111-4111-8111-111111111111", maxCartTotalVnd: 50_000, selection: [], status: "planning", updatedAt: new Date().toISOString() } } });
  await an.tap("3");
  assert.match(an.last().text, /vượt ngân sách/);
  assert.equal(an.find("Xác nhận thao tác"), null);
  assert.deepEqual(await an.cart(), []);
});

test("07 leaving a card drops its proposal, so checkout is not blocked by it", async () => {
  const vy = customer(700000007);
  await addPepsi(vy);
  await openPepsi(vy);
  await vy.tap("Chọn món khác");
  assert.equal(vy.labels().length, 9);
  await vy.say("/giohang");
  assert.match(vy.last().text, /1 × Pepsi \(Lon\)/);
  assert.match(vy.last().text, /20\.000/);
  await vy.tap("Chốt đơn");
  assert.match(vy.last().text, /nhận món thế nào/);
});

test("08 a pick replaces the AI's waiting proposal; only looking does not", async () => {
  const vy = customer(700000008);
  await vy.say("Thêm 1 Pepsi (Đại)");
  const proposal = vy.find("Xác nhận thao tác");
  assert.ok(proposal);
  await vy.say("/menu");
  await vy.say("/giohang");
  assert.match(texts(vy), /đề xuất đang chờ/i, "the waiting proposal is shown with the cart");
  await openPepsi(vy);
  await vy.post([vy.press(proposal)]);
  assert.deepEqual(await vy.cart(), [], "the replaced proposal cannot be confirmed any more");
});

/** Checkout with a shared phone number; returns the order. */
async function orderWithSharedPhone(who, id, { save = false } = {}) {
  await who.tap("Chốt đơn");
  await who.tap("Nhận tại quán");
  await who.tap("Dùng tên này");
  await who.contact({ phone_number: "84901234567", first_name: "Vy", user_id: id });
  await who.tap("Đặt đơn");
  if (save) await who.tap("Lưu cho lần sau");
  return (await who.orders()).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

test("09 a whole order without typing: shared phone, receipt kept, one order on a double tap", async () => {
  const vy = customer(700000009);
  agentCalls = 0;
  await vy.say("/start");
  await vy.tap("Xem thực đơn");
  await addPepsi(vy);
  await vy.tap("Chốt đơn");
  await vy.tap("Nhận tại quán");
  await vy.tap("Dùng tên này");
  assert.deepEqual(vy.screen().keyboard, [[{ text: "Gửi số điện thoại của tôi", request_contact: true }], [{ text: "Huỷ chốt đơn" }]]);
  await vy.contact({ phone_number: "+84901234567", first_name: "Vy", user_id: 700000009 });
  assert.equal(vy.screen().keyboard, null, "the phone keyboard goes away");
  assert.match(vy.last().text, /Người nhận: Vy · 0901234567/);
  const review = vy.last(), order = vy.press(vy.find("Đặt đơn"));
  await vy.post([order, order]);
  assert.equal((await vy.orders()).length, 1);
  assert.match(review.text, /Tổng: 20\.000/, "the review stays as the receipt");
  assert.deepEqual(review.inline, [], "without its buttons");
  assert.match(texts(vy), /Đặt đơn thành công/);
  assert.equal(agentCalls, 0);
});

test("10 a contact that is not the customer's own Vietnamese number is refused and never stored", async () => {
  const vy = customer(700000010);
  await addPepsi(vy);
  await vy.tap("Chốt đơn");
  await vy.tap("Nhận tại quán");
  await vy.tap("Dùng tên này");
  await vy.contact({ phone_number: "84977777777", first_name: "Bạn", user_id: 1 });
  assert.match(vy.last().text, /số của chính bạn/);
  assert.ok(vy.screen().keyboard, "the phone step is still open");
  await vy.contact({ phone_number: "14155550100", first_name: "Vy", user_id: 700000010 });
  assert.match(vy.last().text, /số Việt Nam/);
  await vy.say("0901234567");
  assert.match(vy.last().text, /0901234567/);

  const an = customer(700000020);
  await an.say("/start");
  const logs = await captureLogs(() => an.contact({ phone_number: "84988888888", first_name: "Vy", user_id: 700000020 }));
  assert.match(an.last().text, /không lưu/);
  assert.doesNotMatch(onDisk(), /977777777|4155550100|988888888/);
  assert.doesNotMatch(logs, /988888888/);
});

test("11 huỷ chốt đơn typed or pressed on the keyboard cancels instead of becoming the name", async () => {
  const vy = customer(700000011);
  await addPepsi(vy);
  await vy.tap("Chốt đơn");
  await vy.tap("Nhận tại quán");
  await vy.say("hủy chốt đơn");
  assert.match(texts(vy), /Đã huỷ bước chốt đơn/);
  assert.equal((await vy.state()).checkout ?? null, null);
  await vy.tap("Chốt đơn");
  await vy.tap("Nhận tại quán");
  await vy.tap("Dùng tên này");
  await vy.say("Huỷ chốt đơn");
  assert.equal(vy.screen().keyboard, null);
  assert.deepEqual(await vy.cart(), ["1 × Pepsi (Lon)"], "the cart is kept");
  assert.ok(vy.find("Chốt đơn"));
});

test("12 delivery details are saved only on the button, reused, and removable", async () => {
  const id = 700000012, vy = customer(id);
  await addPepsi(vy);
  const first = await orderWithSharedPhone(vy, id);
  assert.ok(vy.find("Lưu cho lần sau"));
  assert.equal((await vy.state()).savedContact, undefined, "not saved without the tap");
  await vy.tap("Lưu cho lần sau");
  assert.equal(vy.find("Lưu cho lần sau"), null);
  const { savedContact } = await vy.state();
  assert.deepEqual([savedContact.customerName, savedContact.phone, savedContact.address], ["Vy", "0901234567", undefined]);
  await finish(vy, first.id);

  await addPepsi(vy);
  await vy.tap("Chốt đơn");
  await vy.tap("Giao hàng");
  assert.match(vy.last().text, /Vy · 0901234567/);
  await vy.tap("Dùng thông tin này");
  assert.match(vy.last().text, /địa chỉ giao hàng/, "no address was saved, so it is asked");
  await vy.say("12 Nguyễn Văn Thử, phường Demo, quận 1");
  await vy.tap("Đặt đơn");
  await vy.tap("Lưu cho lần sau");
  assert.equal((await vy.state()).savedContact.address, "12 Nguyễn Văn Thử, phường Demo, quận 1");

  await addPepsi(vy);
  await vy.tap("Chốt đơn");
  await vy.tap("Giao hàng");
  await vy.tap("Dùng thông tin này");
  assert.match(vy.last().text, /Giao tới: 12 Nguyễn Văn Thử/, "one tap to the review");
  await vy.tap("Huỷ chốt đơn");
  await vy.tap("Chốt đơn");
  await vy.tap("Nhận tại quán");
  await vy.tap("Nhập thông tin khác");
  assert.match(vy.last().text, /Tên người nhận/);
  await vy.tap("Huỷ chốt đơn");
  await vy.tap("Chốt đơn");
  await vy.tap("Nhận tại quán");
  await vy.tap("Xóa thông tin đã lưu");
  assert.equal((await vy.state()).savedContact, undefined);
  assert.match(vy.last().text, /Tên người nhận/, "checkout goes on without the saved details");
});

test("12b each offer saves the details of its own order, never those of a newer one", async () => {
  const id = 700000025, vy = customer(id);
  await addPepsi(vy);
  const first = await orderWithSharedPhone(vy, id);
  const oldOffer = vy.find("Lưu cho lần sau");
  await addPepsi(vy);
  await vy.tap("Chốt đơn");
  await vy.tap("Giao hàng");
  await vy.say("An");
  await vy.say("0900000155");
  await vy.say("34 Trần Văn Thử, phường Demo, quận 3");
  await vy.tap("Đặt đơn");
  const newOffer = vy.find("Lưu cho lần sau");
  assert.notEqual(oldOffer.entry.id, newOffer.entry.id);
  const saved = async () => { const { savedContact: contact } = await vy.state(); return contact && [contact.customerName, contact.phone, contact.address]; };

  await vy.post([vy.press(oldOffer)]);
  assert.deepEqual(await saved(), ["Vy", "0901234567", undefined], "the order this offer was shown for");
  const answered = vy.screen().messages.find((entry) => entry.id === oldOffer.entry.id);
  assert.ok(answered.text.includes("#" + first.id.slice(-8).toUpperCase()), "the reply takes the offer's place and names that order");
  await vy.post([vy.press(newOffer)]);
  assert.deepEqual(await saved(), ["An", "0900000155", "34 Trần Văn Thử, phường Demo, quận 3"]);
  // Another person's address never stays under a new name.
  await vy.post([vy.press(oldOffer)]);
  assert.deepEqual(await saved(), ["Vy", "0901234567", undefined]);

  const thief = customer(700000026);
  await thief.say("/start");
  for (const data of [oldOffer.button.callback_data, "contact:save", "contact:save:order_khong_co"])
    await thief.post([thief.press({ entry: thief.last(), button: { callback_data: data } })]);
  assert.equal((await thief.state()).savedContact, undefined);
  assert.doesNotMatch(texts(thief), /0901234567|0900000155/);
});
test("13 orders: status and reorder at today's price, only the customer's own", async () => {
  const id = 700000013, vy = customer(id);
  await vy.say("/donhang");
  assert.match(vy.last().text, /chưa có đơn/);
  await addPepsi(vy);
  const order = await orderWithSharedPhone(vy, id);
  const code = "#" + order.id.slice(-8).toUpperCase();
  await vy.say("/donhang");
  assert.match(vy.last().text, new RegExp(`${code}.*Đã ghi nhận.*20\\.000`));
  await vy.say("/start");
  assert.ok(vy.find("Đặt lại đơn gần nhất"));
  await vy.tap("Đặt lại đơn gần nhất");
  assert.match(vy.last().text, /Thêm 1 × Pepsi \(Lon\): 20\.000/);
  assert.deepEqual(await vy.cart(), []);
  await vy.tap("Xác nhận thao tác");
  assert.deepEqual(await vy.cart(), ["1 × Pepsi (Lon)"]);
  await vy.say("/donhang");
  await vy.tap(`Đặt lại ${code}`);
  assert.match(vy.last().text, /Giỏ đang có món/);

  const thief = customer(700000023);
  await thief.say("/start");
  await thief.post([thief.press({ entry: thief.last(), button: { callback_data: "reorder:" + order.id } })]);
  assert.match(thief.last().text, /Không tìm thấy đơn/);
  assert.equal(thief.find("Xác nhận thao tác"), null);
});

test("14 xóa dữ liệu also removes the saved details", async () => {
  const id = 700000014, vy = customer(id, "Khách Lưu Thông Tin");
  await addPepsi(vy);
  await vy.tap("Chốt đơn");
  await vy.tap("Nhận tại quán");
  await vy.tap("Dùng tên này");
  await vy.say("0900000144");
  await vy.tap("Đặt đơn");
  await vy.tap("Lưu cho lần sau");
  assert.match(onDisk(), /"savedContact":\{[^}]*0900000144/);
  await finish(vy, (await vy.orders())[0].id);
  await vy.say("xóa dữ liệu");
  await vy.tap("Xóa dữ liệu");
  assert.equal(vy.last().text, notices.ERASURE_DONE);
  assert.doesNotMatch(onDisk(), /0900000144|Khách Lưu Thông Tin/);
});

test("15 dừng silences old buttons; /start opts in again", async () => {
  const vy = customer(700000015);
  await vy.say("/menu");
  await vy.say("dừng");
  const before = vy.screen().messages.length;
  await vy.tap(/Thức Uống/);
  assert.equal(calls.filter((call) => call.method !== "answerCallbackQuery").length, 0, "no reply, no edit, no typing while opted out");
  await vy.say("/start");
  assert.equal(vy.screen().messages.length, before + 1);
  assert.equal((await vy.state()).optedOutAt, undefined);
  assert.ok(vy.find("Xem thực đơn"));
});

test("16 typing shows only while the AI is asked", async () => {
  const vy = customer(700000017);
  await vy.say("/menu");
  assert.equal(calls.some((call) => call.method === "sendChatAction"), false);
  await vy.say("Thêm 1 Pepsi (Lon)");
  const typing = calls.findIndex((call) => call.method === "sendChatAction");
  assert.ok(typing >= 0 && typing < calls.findIndex((call) => call.method === "sendMessage"));
  await vy.say("gặp nhân viên");
  await vy.say("còn ai không");
  assert.equal(calls.some((call) => call.method === "sendChatAction"), false, "waiting for staff: the AI is not asked");
});

test("17 when Telegram refuses an edit the answer arrives as a new message", async () => {
  const vy = customer(700000018);
  await vy.say("/menu");
  const before = vy.screen().messages.length;
  refuseEdits = true;
  try { await vy.tap(/Thức Uống/); } finally { refuseEdits = false; }
  assert.equal(vy.screen().messages.length, before + 1);
  assert.ok(vy.find(/₫/));
});

test("18 forged or outdated button ids are answered, never guessed", async () => {
  const vy = customer(700000019);
  await vy.say("/start");
  for (const data of ["cat:khong_co:0", "cat:kfc_cat_20006:99", "item:khong_co:1", "item:kfc_cat_20006:0", "item:x:-1", "reorder:order_khong_co", "nav:admin", "contact:save"]) {
    await vy.post([vy.press({ entry: vy.last(), button: { callback_data: data } })]);
    assert.ok(vy.last().text.length > 5, data);
    assert.equal(vy.find("Xác nhận thao tác"), null, data);
  }
  assert.deepEqual(await vy.cart(), []);
});

test("19 when the AI cannot answer, the customer still orders with buttons", async () => {
  const vy = customer(700000020);
  const answer = services.chatService.processChat;
  services.chatService.processChat = async () => { throw new Error("Daily Bedrock limit reached"); };
  try {
    const logs = await captureLogs(async () => { await vy.say("cho mình món gì ngon"); });
    assert.doesNotMatch(logs, /700000020|món gì ngon/);
    assert.match(vy.last().text, /Bạn vẫn chọn món và chốt đơn được bằng nút bên dưới/);
    assert.deepEqual(vy.labels(), ["Xem thực đơn", "Giỏ hàng"]);
    // Browsing and picking a dish never ask the AI, so the outage does not stop the order.
    await vy.tap("Xem thực đơn");
    await vy.tap(/Thức Uống/);
    assert.ok(vy.find(/₫/));
  } finally {
    services.chatService.processChat = answer;
  }
});

test("20 asking for discount codes: listed at any point, while the order in progress stays where it was", async () => {
  const at = (hours) => new Date(Date.now() + hours * 3600000).toISOString();
  await services.promotionService.save({ code: "BOT5K", title: "Đặt qua chat", discountType: "fixed", value: 5000, minimumSubtotal: 0, maxDiscount: 0, isActive: true, startsAt: at(-1), endsAt: at(24) });
  const vy = customer(700000021);
  await vy.say("/start");
  await vy.say("mình muốn xem mã giảm giá");
  assert.match(vy.last().text, /- BOT5K \(Đặt qua chat\): giảm 5\.000/);
  assert.match(vy.last().text, /bấm “Chốt đơn”, rồi nhắn “mã” kèm mã, ví dụ “mã BOT5K”/);

  await addPepsi(vy);
  await vy.tap("Chốt đơn");
  await vy.tap("Giao hàng");
  await vy.say("có mã giảm giá không");
  assert.match(vy.last().text, /BOT5K[^]*Tên người nhận: Vy/, "answered, and the name is still asked");
  await vy.tap("Dùng tên này");
  await vy.say("voucher nào dùng được vậy");
  assert.match(texts(vy), /ngay tại đây, ví dụ “mã BOT5K”\.\nBạn nhắn số điện thoại/);
  await vy.say("0900000155");
  await vy.say("cho mình xem các mã giảm giá đang có nhé");
  assert.match(vy.last().text, /BOT5K[^]*địa chỉ giao hàng/, "a question is never stored as the address");
  await vy.say("34 Trần Văn Thử, phường Demo, quận 3");
  assert.doesNotMatch(vy.last().text, /GIAM20/);
  await vy.say("vậy mình có thể sử dụng mã giảm giá nào");
  assert.match(vy.last().text, /BOT5K[^]*Bạn kiểm tra lại đơn nhé/);
  await vy.say("mã BOT5K");
  await vy.tap("Đặt đơn");
  const [order] = await vy.orders();
  assert.equal(order.discount, 5000);
  assert.equal(order.promotion.code, "BOT5K");
  assert.deepEqual([order.customerName, order.phone, order.shippingAddress.address], ["Vy", "0900000155", "34 Trần Văn Thử, phường Demo, quận 3"]);
});
