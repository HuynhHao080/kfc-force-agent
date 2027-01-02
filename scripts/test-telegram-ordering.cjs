/* eslint-disable @typescript-eslint/no-require-imports -- Offline end-to-end tests: ordering inside Telegram with buttons (telegram-ordering-harness.cjs). */
const { hooks, calls, services, notices, runtime, customer, texts, openPepsi, addPepsi, finish, onDisk, captureLogs } = require("./telegram-ordering-harness.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");

let agentCalls = 0, refuseEdits = false;
Object.assign(hooks, { refuseEdits: () => refuseEdits, onAgentCall: () => { agentCalls++; } });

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
  assert.deepEqual(vy.labels(), ["Chốt đơn", "Thêm món", "Bỏ món"]);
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

const contactLabels = ["Dùng thông tin này", "Nhập thông tin khác", "Xóa thông tin đã lưu"];
async function contactPrompt(vy) {
  await vy.tap("Chốt đơn");
  await vy.tap("Nhận tại quán");
  assert.equal((await vy.state()).checkout.step, "contact");
  return contactLabels.map((label) => vy.press(vy.find(label)));
}

test("12.1 saved contact choices cannot follow a customer into a new checkout", async () => {
  const id = 700000253, vy = customer(id);
  await addPepsi(vy);
  await orderWithSharedPhone(vy, id);
  await vy.tap("Lưu cho lần sau");
  await addPepsi(vy);
  const old = await contactPrompt(vy);
  await vy.say("Huỷ chốt đơn");
  const fresh = await contactPrompt(vy);
  const before = await vy.state();
  for (const action of old) {
    await vy.post([action]);
    const after = await vy.state();
    assert.deepEqual(after.savedContact, before.savedContact);
    assert.deepEqual(after.checkout, before.checkout);
    assert.deepEqual(after.agentUsage, before.agentUsage);
  }
  for (const [i, action] of fresh.entries()) {
    const data = action.callback_query.data;
    assert.notEqual(data, old[i].callback_query.data);
    assert.match(data, /^contact:(use|new|forget):[0-9a-f-]{36}$/);
    assert.ok(Buffer.byteLength(data) <= 64);
    assert.ok(!data.includes(before.savedContact.phone) && !data.includes(before.savedContact.customerName));
  }
  assert.deepEqual(await vy.cart(), ["1 × Pepsi (Lon)"]);
  const other = customer(700000257);
  await addPepsi(other);
  await orderWithSharedPhone(other, 700000257);
  await other.tap("Lưu cho lần sau");
  await addPepsi(other);
  const [, , otherForget] = await contactPrompt(other);
  const foreign = vy.press({ entry: vy.last(), button: { callback_data: otherForget.callback_query.data } });
  await vy.post([foreign]);
  assert.deepEqual((await vy.state()).savedContact, before.savedContact);
  assert.deepEqual((await vy.state()).checkout, before.checkout);
  await vy.post([fresh[2]]);
  assert.equal((await vy.state()).savedContact, undefined);
  assert.equal((await vy.state()).checkout.step, "name");
  assert.equal((await vy.orders()).length, 1);
  const saved = (await other.state()).savedContact;
  const expired = { ...(await other.state()).checkout, startedAt: new Date(Date.now() - 31 * 60_000).toISOString() };
  await services.channelStateService.update("telegram", other.userId, () => ({ checkout: expired }));
  await other.post([otherForget]);
  assert.deepEqual((await other.state()).savedContact, saved);
  assert.ok(other.find("Chốt đơn"));
});

test("12.2 an offer from another order can replace the saved details while the question is open", async () => {
  const vy = customer(700000254);
  async function offer(name, phone) {
    await addPepsi(vy);
    await vy.tap("Chốt đơn");
    await vy.tap("Nhận tại quán");
    await vy.say(name);
    await vy.say(phone);
    await vy.tap("Đặt đơn");
    return vy.press(vy.find("Lưu cho lần sau"));
  }
  const a = await offer("Minh Anh", "0900000253");
  const b = await offer("Minh Trang", "0900000254");
  await vy.post([a]);
  await addPepsi(vy);
  const old = await contactPrompt(vy);
  await vy.post([b]);
  const before = await vy.state();
  assert.equal(before.savedContact.customerName, "Minh Trang");
  for (const action of old) {
    await vy.post([action]);
    const after = await vy.state();
    assert.deepEqual(after.checkout, before.checkout);
    assert.deepEqual(after.savedContact, before.savedContact);
  }
  await vy.tap("Tiếp tục chốt đơn");
  const prompt = vy.find("Dùng thông tin này");
  assert.match(prompt.entry.text, /Minh Trang/);
  await vy.post([vy.press(prompt)]);
  const current = await vy.state();
  assert.equal(current.checkout.step, "review");
  assert.equal(current.checkout.customerName, before.savedContact.customerName);
  assert.equal(current.checkout.phone, before.savedContact.phone);
  assert.equal((await vy.orders()).length, 2);
});

test("12.3 legacy contact choices cannot change saved data, even if an old draft has no token", async () => {
  const vy = customer(700000255);
  await addPepsi(vy);
  const startedAt = new Date().toISOString();
  const savedContact = { customerName: "Minh Anh", phone: "0900000255", savedAt: startedAt };
  const checkout = { step: "contact", fulfillment: "pickup", startedAt };
  await services.channelStateService.update("telegram", vy.userId, () => ({ savedContact, checkout }));
  for (const id of ["contact:forget:bad", "contact:forget", "contact:use", "contact:new"]) {
    await vy.post([vy.press({ entry: vy.last(), button: { callback_data: id } })]);
    const state = await vy.state();
    assert.deepEqual(state.savedContact, savedContact);
    assert.deepEqual(state.checkout, checkout);
  }
  await vy.tap("Tiếp tục chốt đơn");
  await vy.tap("Nhập thông tin khác");
  const after = await vy.state();
  assert.equal(after.checkout.step, "name");
  assert.equal(after.checkout.startedAt, startedAt);
  assert.deepEqual(after.savedContact, savedContact);
});

test("12.4 a concurrent update before the write prevents deletion and a false success receipt", async (t) => {
  const id = 700000256, vy = customer(id);
  await addPepsi(vy);
  await orderWithSharedPhone(vy, id);
  await vy.tap("Lưu cho lần sau");
  await addPepsi(vy);
  const [, , forget] = await contactPrompt(vy);
  const before = await vy.state();
  const savedContact = { customerName: "Minh Trang", phone: "0900000256", savedAt: new Date().toISOString() };
  const service = services.channelStateService, update = service.update.bind(service);
  t.mock.method(service, "update", async (channel, customerId, change) => {
    await update(channel, customerId, () => ({ savedContact }));
    return update(channel, customerId, change);
  }, { times: 1 });
  await vy.post([forget]);
  const after = await vy.state();
  assert.deepEqual(after.savedContact, savedContact);
  assert.deepEqual(after.checkout, before.checkout);
  assert.doesNotMatch(vy.last().text, /Đã xóa/);
  assert.ok(vy.find("Tiếp tục chốt đơn"));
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
test("12c \"dung\" without accents while choosing how to receive the food or reusing saved details asks first, then returns to the same question", async () => {
  const id = 700000112, vy = customer(id);
  await addPepsi(vy);
  const first = await orderWithSharedPhone(vy, id);
  await vy.tap("Lưu cho lần sau");
  await finish(vy, first.id);
  const { savedContact } = await vy.state();
  await addPepsi(vy);
  await vy.tap("Chốt đơn");
  const asksFirst = async (word, question) => {
    await vy.say(word);
    assert.deepEqual(vy.labels(), ["Ngừng nhận tin", "Gặp nhân viên", "Tiếp tục chốt đơn"], word);
    await vy.tap("Tiếp tục chốt đơn");
    assert.match(vy.last().text, question, word);
    assert.equal((await vy.state()).optedOutAt, undefined, word);
  };
  for (const word of ["dung", "dung lai"]) await asksFirst(word, /nhận món thế nào/);
  await vy.tap("Nhận tại quán");
  for (const word of ["dung", "dung lai"]) await asksFirst(word, /Vy · 0901234567/);
  await vy.tap("Dùng thông tin này");
  assert.ok(vy.find("Đặt đơn"));
  assert.deepEqual((await vy.state()).savedContact, savedContact);
  assert.equal(agentCalls, 0, "no AI call");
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

test("15b typing bắt đầu after dừng gives the /start invitation without the AI and keeps the cart", async () => {
  const vy = customer(700000915);
  await addPepsi(vy);
  await vy.say("/start");
  const invitation = vy.last().text, labels = vy.labels();
  const cart = await vy.cart();
  assert.equal(cart.length, 1);
  agentCalls = 0;
  for (const word of ["bắt đầu", "start"]) {
    await vy.say("dừng");
    const before = vy.screen().messages.length, usage = (await vy.state()).agentUsage;
    await vy.say(word);
    assert.equal((await vy.state()).optedOutAt, undefined, word);
    assert.equal(vy.last().text, invitation, word);
    assert.deepEqual(vy.labels(), labels, word);
    assert.equal(vy.screen().messages.length, before + 1, "one answer");
    assert.deepEqual((await vy.state()).agentUsage, usage, word);
  }
  assert.equal(agentCalls, 0);
  assert.deepEqual(await vy.cart(), cart);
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

test("19b the day's AI calls are used up: the same buttons at once, staff after the second message (#265)", async () => {
  const fs = require("node:fs"), path = require("node:path");
  const { ToolAgent } = require("../src/lib/agent/tool-agent/agent.ts");
  const { BedrockService } = require("../src/lib/aws/bedrock.ts");
  const saved = { AWS_REGION: process.env.AWS_REGION, BEDROCK_DAILY_REQUEST_LIMIT: process.env.BEDROCK_DAILY_REQUEST_LIMIT };
  const usage = path.join(process.env.LOCAL_DATA_DIR, "bedrock-usage.json");
  Object.assign(process.env, { AWS_REGION: "ap-southeast-1", BEDROCK_DAILY_REQUEST_LIMIT: "40" });
  fs.writeFileSync(usage, JSON.stringify({ day: new Date().toISOString().slice(0, 10), used: 40 }));
  let sent = 0;
  const service = new BedrockService({ modelId: "global.anthropic.claude-haiku-4-5-20251001-v1:0" });
  // Replaced after construction, so the real daily budget still stands in front of it.
  service.client = { send: async () => { sent++; throw new Error("no call may leave this test"); } };
  const errorButtons = ["Xem thực đơn", "Giỏ hàng"], errorText = /Bạn vẫn chọn món và chốt đơn được bằng nút bên dưới/;
  try {
    services.toolAgent = new ToolAgent(service);
    const vy = customer(700000028);
    const logs = await captureLogs(async () => {
      await vy.say("cho mình món gì ngon");
      assert.match(vy.last().text, errorText);
      assert.deepEqual(vy.labels(), errorButtons, "an empty cart leaves no other button to go on with");
      assert.ok(!texts(vy).includes(notices.HUMAN_OFFER), "one failure is not enough");
      await vy.say("2 người ăn gì được");
      assert.equal(vy.last().text, notices.HUMAN_OFFER, "the second failure in a row offers a person");
      // The buttons need no AI: menu, item, confirm, then the cart.
      await addPepsi(vy);
      assert.deepEqual(await vy.cart(), ["1 × Pepsi (Lon)"]);
      await vy.say("thêm gì nữa cho ngon");
      assert.match(vy.last().text, errorText);
      assert.deepEqual(vy.labels(), errorButtons, "the same answer with something in the cart");
      await vy.tap("Giỏ hàng");
      assert.ok(vy.labels().includes("Chốt đơn"));
    });
    assert.doesNotMatch(logs, /700000028|món gì ngon/);
    assert.equal(sent, 0);

    // An answered message starts the count again.
    const an = customer(700000029);
    await captureLogs(async () => { await an.say("cho mình món gì ngon"); });
    assert.equal((await an.state()).failedTurns, 1);
    services.toolAgent = new ToolAgent({ invokeWithTools: async () => ({ success: true, response: { content: [{ type: "text", text: "Bạn muốn ăn gì nè?" }], stopReason: "end_turn" } }) });
    await captureLogs(async () => { await an.say("tư vấn giúp mình"); });
    assert.equal(an.last().text, "Bạn muốn ăn gì nè?");
    assert.equal((await an.state()).failedTurns, undefined);
  } finally {
    services.toolAgent = null;
    for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    fs.unlinkSync(usage);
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

/** Items straight into the cart, as if added earlier. */
async function fill(who, lines) {
  const menu = await services.menuService.getMenuItems();
  for (const [name, quantity] of lines) await services.cartService.addMenuItem(who.userId, menu.find((entry) => entry.name === name), quantity);
}
/** Staff mark one item sold out while `run` is going on. */
async function whileSoldOut(name, run) {
  const { menuService } = services, saved = { getMenuItems: menuService.getMenuItems, getMenuItemById: menuService.getMenuItemById };
  const off = (entry) => (entry?.name === name ? { ...entry, isAvailable: false } : entry);
  menuService.getMenuItems = async () => (await saved.getMenuItems.call(menuService)).map(off);
  menuService.getMenuItemById = async (id) => off(await saved.getMenuItemById.call(menuService, id));
  try { await run(); } finally { Object.assign(menuService, saved); }
}

test("21 a cart line goes by button: a proposal first, no AI, no dead end", async () => {
  const vy = customer(700000031);
  agentCalls = 0;
  await fill(vy, [["Burger Tôm", 1], ["Pepsi (Lon)", 1]]);
  await vy.say("/giohang");
  assert.deepEqual(vy.labels(), ["Chốt đơn", "Thêm món", "Bỏ Burger Tôm", "Bỏ Pepsi (Lon)"]);
  const sent = vy.screen().messages.length;
  await vy.tap("Bỏ Pepsi (Lon)");
  assert.match(vy.last().text, /Xoá Pepsi \(Lon\) khỏi giỏ hàng/);
  assert.match(vy.last().text, /Giỏ sau khi đổi: 45\.000/);
  assert.match(vy.last().text, /Giá demo, chưa thanh toán/);
  assert.deepEqual(vy.labels(), ["Xác nhận thao tác", "Bỏ qua"]);
  assert.deepEqual(await vy.cart(), ["1 × Burger Tôm", "1 × Pepsi (Lon)"], "only a proposal so far");
  await vy.tap("Bỏ qua");
  assert.deepEqual(await vy.cart(), ["1 × Burger Tôm", "1 × Pepsi (Lon)"]);
  assert.deepEqual(vy.labels(), ["Chốt đơn", "Thêm món", "Bỏ món"], "the way back to the cart");
  await vy.tap("Bỏ món");
  await vy.tap("Bỏ Pepsi (Lon)");
  await vy.tap("Xác nhận thao tác");
  assert.deepEqual(await vy.cart(), ["1 × Burger Tôm"]);
  assert.match(vy.last().text, /45\.000/);
  await vy.tap("Bỏ món");
  await vy.tap("Bỏ Burger Tôm");
  assert.match(vy.last().text, /Giỏ sau khi đổi: 0/);
  await vy.tap("Xác nhận thao tác");
  assert.deepEqual(await vy.cart(), []);
  assert.deepEqual(vy.labels(), ["Xem thực đơn"], "an empty cart still leads somewhere");
  assert.equal(vy.screen().messages.length, sent, "all of it in one message");
  assert.equal(agentCalls, 0);
});

test("22 several of one item: drop them all or keep some, never more than there are", async () => {
  const vy = customer(700000032);
  await fill(vy, [["Pepsi (Lon)", 3]]);
  await vy.say("/giohang");
  await vy.tap("Bỏ Pepsi (Lon)");
  assert.match(vy.last().text, /Giỏ đang có 3 × Pepsi \(Lon\)/);
  assert.deepEqual(vy.labels(), ["• Bỏ hết •", "Giữ 1", "Giữ 2", "Xác nhận thao tác", "Bỏ qua"]);
  const keepTwo = vy.press(vy.find("Giữ 2"));
  await vy.tap("Giữ 1");
  assert.match(vy.last().text, /Đổi Pepsi \(Lon\) thành 1 phần: 20\.000/);
  assert.match(vy.last().text, /Giỏ sau khi đổi: 20\.000/);
  assert.deepEqual(vy.labels(), ["Bỏ hết", "• Giữ 1 •", "Giữ 2", "Xác nhận thao tác", "Bỏ qua"]);
  assert.deepEqual(await vy.cart(), ["3 × Pepsi (Lon)"]);
  await vy.tap("Xác nhận thao tác");
  assert.deepEqual(await vy.cart(), ["1 × Pepsi (Lon)"]);
  await vy.post([keepTwo]);
  assert.match(vy.last().text, /Giỏ hàng đã thay đổi/, "“Giữ 2” of the earlier card must not raise 1 to 2");
  assert.equal(vy.find("Xác nhận thao tác"), null);
  assert.deepEqual(await vy.cart(), ["1 × Pepsi (Lon)"]);
});

test("23 old, foreign or forged line buttons propose nothing", async () => {
  const vy = customer(700000033), thief = customer(700000043);
  await fill(vy, [["Burger Tôm", 1], ["Pepsi (Lon)", 2]]);
  await vy.say("/giohang");
  const drop = vy.find("Bỏ Pepsi (Lon)"), lineId = drop.button.callback_data.split(":")[1];
  await thief.say("/start");
  await thief.post([thief.press({ entry: thief.last(), button: drop.button })]);
  assert.equal(thief.find("Xác nhận thao tác"), null, "another customer's line");
  assert.deepEqual(await vy.cart(), ["1 × Burger Tôm", "2 × Pepsi (Lon)"]);
  for (const data of [`line:${lineId}:2`, `line:${lineId}:99`, `line:${lineId}:-1`, `line:${lineId}`, "line:khong_co:0", "cart:x", "cart:-1"]) {
    await vy.post([vy.press({ entry: vy.last(), button: { callback_data: data } })]);
    assert.ok(vy.last().text.length > 5, data);
    assert.equal(vy.find("Xác nhận thao tác"), null, data);
  }
  await vy.say("/giohang");
  await vy.tap("Bỏ Pepsi (Lon)");
  await vy.tap("Xác nhận thao tác");
  await vy.post([vy.press({ entry: vy.last(), button: drop.button })]);
  assert.match(vy.last().text, /Giỏ hàng đã thay đổi/, "the line is already gone");
  assert.equal(vy.find("Xác nhận thao tác"), null);
  assert.deepEqual(await vy.cart(), ["1 × Burger Tôm"]);
});

test("24 an item sold out in the cart is named, goes by button, and the order continues", async () => {
  const vy = customer(700000034);
  agentCalls = 0;
  await fill(vy, [["Burger Tôm", 1], ["Pepsi (Lon)", 1]]);
  await whileSoldOut("Pepsi (Lon)", async () => {
    await vy.say("/giohang");
    assert.match(vy.last().text, /chưa đặt được: .*Pepsi \(Lon\)/);
    await vy.tap("Chốt đơn");
    assert.match(vy.last().text, /chưa đặt được: .*Pepsi \(Lon\)/);
    assert.deepEqual(vy.labels(), ["Bỏ món"], "a customer who only uses buttons is not stuck here");
    await vy.tap("Bỏ món");
    await vy.tap("Bỏ Pepsi (Lon)");
    await vy.tap("Xác nhận thao tác");
    assert.deepEqual(await vy.cart(), ["1 × Burger Tôm"]);
    await vy.tap("Chốt đơn");
    assert.match(vy.last().text, /nhận món thế nào/);
  });
  assert.equal(agentCalls, 0);
});

test("25 a long cart: every line has its button, eight at a time", async () => {
  const vy = customer(700000035);
  const names = [...new Set((await services.menuService.getAvailableMenuItems()).map((entry) => entry.name))].slice(0, 10);
  await fill(vy, names.map((name) => [name, 1]));
  await vy.say("/giohang");
  const sent = vy.screen().messages.length, offered = () => vy.labels().filter((label) => /^Bỏ /.test(label)).map((label) => label.slice(3));
  const firstPage = offered();
  assert.equal(firstPage.length, 8);
  await vy.tap("Sau");
  assert.deepEqual([...firstPage, ...offered()], names);
  for (const name of names) assert.ok(vy.last().text.includes(name), "the text always lists the whole cart");
  assert.equal(vy.find("Sau"), null);
  await vy.tap("Trước");
  assert.deepEqual(offered(), firstPage);
  await vy.post([vy.press({ entry: vy.last(), button: { callback_data: "cart:9" } })]);
  assert.deepEqual(offered(), names.slice(8), "an old page number opens the last page there is, never an empty one");
  assert.equal(vy.screen().messages.length, sent);

  await openPepsi(vy);
  await vy.say("/giohang");
  const reminders = () => vy.screen().messages.filter((entry) => /đề xuất đang chờ, giỏ chưa đổi/.test(entry.text)).length;
  assert.equal(reminders(), 1);
  await vy.tap("Sau");
  assert.equal(reminders(), 1, "turning a page does not repeat the reminder");
});

test("25b a reduction is allowed even while the cart is over the stated budget", async () => {
  const vy = customer(700000045);
  await vy.say("/start");
  await openPepsi(vy);
  await vy.tap("Bỏ qua");
  await fill(vy, [["Pepsi (Lon)", 5]]);
  const session = await services.sessionService.getActiveSession(vy.userId);
  const saved = await services.sessionService.getConversationContext(session.id);
  await services.sessionService.saveConversationContext({ sessionId: session.id, updatedAt: new Date().toISOString(), context: { ...saved?.context,
    shoppingTask: { id: "11111111-1111-4111-8111-111111111111", maxCartTotalVnd: 50_000, selection: [], status: "planning", updatedAt: new Date().toISOString() } } });
  await vy.say("/giohang");
  await vy.tap("Bỏ Pepsi (Lon)");
  await vy.tap("Giữ 4");
  assert.match(vy.last().text, /Giỏ sau khi đổi: 80\.000/, "still over 50.000, but it goes down");
  await vy.tap("Xác nhận thao tác");
  assert.deepEqual(await vy.cart(), ["4 × Pepsi (Lon)"]);
});

test("25c many of one item: the numbers just below are offered, so “one less” is one tap", async () => {
  const vy = customer(700000055);
  await fill(vy, [["Pepsi (Lon)", 10]]);
  await vy.say("/giohang");
  await vy.tap("Bỏ Pepsi (Lon)");
  assert.deepEqual(vy.labels(), ["• Bỏ hết •", "Giữ 6", "Giữ 7", "Giữ 8", "Giữ 9", "Xác nhận thao tác", "Bỏ qua"]);
});

test("25d taking an item out during the review: the old total cannot be ordered", async () => {
  const id = 700000065, vy = customer(id);
  await fill(vy, [["Burger Tôm", 1], ["Pepsi (Lon)", 1]]);
  await vy.say("/giohang");
  await vy.tap("Chốt đơn");
  await vy.tap("Nhận tại quán");
  await vy.tap("Dùng tên này");
  await vy.contact({ phone_number: "84900000165", first_name: "Vy", user_id: id });
  assert.match(vy.last().text, /Tổng: 65\.000/);
  const oldOrder = vy.find("Đặt đơn");
  await vy.say("/giohang");
  await vy.tap("Bỏ Pepsi (Lon)");
  await vy.post([vy.press(oldOrder)]);
  assert.equal((await vy.orders()).length, 0, "a waiting reduction is settled first");
  await vy.tap("Xác nhận thao tác");
  await vy.post([vy.press(oldOrder)]);
  assert.equal((await vy.orders()).length, 0, "the reviewed total is no longer the cart's");
  assert.match(vy.last().text, /Tổng: 45\.000/);
  await vy.tap("Đặt đơn");
  assert.deepEqual((await vy.orders()).map((order) => order.total), [45_000]);
});

test("26 the completed notice offers the same order again: six taps, and the notice stays", async () => {
  const id = 700000036, vy = customer(id);
  await addPepsi(vy);
  const order = await orderWithSharedPhone(vy, id);
  await vy.tap("Lưu cho lần sau");
  await finish(vy, order.id);
  const notify = (status) => runtime.notifyOrder({ id: order.id, userId: vy.userId, status, fulfillment: "pickup" });
  assert.equal(await notify("READY"), "sent");
  assert.deepEqual(vy.labels(), [], "nothing to press while the order is still going on");
  assert.equal(await notify("COMPLETED"), "sent");
  const notice = vy.last();
  assert.match(notice.text, /đã hoàn tất/);
  assert.deepEqual(vy.labels(), ["Đặt lại đơn này"]);
  agentCalls = 0;
  let taps = 1;
  const again = vy.press(vy.find("Đặt lại đơn này"));
  await vy.post([again, again]);
  assert.match(notice.text, /đã hoàn tất/, "the notice is not replaced by the card");
  assert.deepEqual(notice.inline, [], "its button is used up");
  assert.equal(vy.screen().messages.filter((entry) => /theo giá hiện tại/.test(entry.text)).length, 1, "a double tap makes one card");
  for (const label of ["Xác nhận thao tác", "Chốt đơn", "Nhận tại quán", "Dùng thông tin này", "Đặt đơn"]) { taps++; await vy.tap(label); }
  assert.equal((await vy.orders()).length, 2);
  assert.equal(taps, 6);
  assert.equal(agentCalls, 0);

  const thief = customer(700000046);
  await thief.say("/start");
  await thief.post([thief.press({ entry: thief.last(), button: { callback_data: again.callback_query.data } })]);
  assert.match(thief.last().text, /Không tìm thấy đơn/);
});

test("27 only Telegram gets the reorder button: WhatsApp has no ordering by buttons", async () => {
  const { orderStatusMessage } = require("../src/lib/channels/order-notifications.ts");
  const done = { id: "order_00000000-0000-4000-8000-000000000001", userId: "x", status: "COMPLETED", fulfillment: "pickup" };
  assert.deepEqual(orderStatusMessage(done, "whatsapp"), { kind: "text", text: "Đơn #00000001 đã hoàn tất. Cảm ơn bạn đã đặt món!" });
  assert.equal(orderStatusMessage(done, "telegram").kind, "buttons");
  assert.equal(orderStatusMessage({ ...done, status: "CANCELLED" }, "telegram").kind, "text", "a cancelled order is not offered again");
  const long = orderStatusMessage({ ...done, id: "order_" + "x".repeat(80) }, "telegram");
  assert.equal(long.kind, "text", "an id too long for a button leaves the button out, it is never cut");
});
