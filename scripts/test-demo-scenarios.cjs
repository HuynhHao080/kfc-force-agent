/* eslint-disable @typescript-eslint/no-require-imports -- Defense scenarios using a scripted model, the bundled catalog, and local data. WhatsApp calls the signed webhook with a fake Graph API. Web exercises the chat, checkout and kitchen services. */
require("./offline-network-guard.cjs");
const os = require("node:os"), fs = require("node:fs"), path = require("node:path");
Object.assign(process.env, {
  AI_PROVIDER: "mock", PERSISTENCE_DRIVER: "local", KFC_PURCHASE_ASSISTANT: "0", KFC_CATALOG: "kfc",
  LOCAL_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "kfc-demo-scenarios-")),
  SESSION_SECRET: "synthetic-demo-scenarios-signing-secret-2026",
  WHATSAPP_VERIFY_TOKEN: "verify-me", WHATSAPP_APP_SECRET: "synthetic-app-secret-for-demo-scenarios",
  WHATSAPP_ACCESS_TOKEN: "synthetic-access-token-do-not-log", WHATSAPP_PHONE_NUMBER_ID: "200000000000001", WHATSAPP_GRAPH_VERSION: "v21.0",
  CHANNEL_ID_SECRET: "synthetic-channel-id-secret-32-chars-min", CHANNEL_QUEUE_DRIVER: "local",
  WHATSAPP_ENV: "live", WHATSAPP_INBOUND_OPEN: "1", CHANNEL_DEBOUNCE_MS: "20",
});
require("./register-typescript.cjs");
const { test, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const graph = [];
global.fetch = async (url, init) => {
  graph.push(JSON.parse(init.body));
  return new Response(JSON.stringify({ messages: [{ id: "wamid.OUT" + graph.length }] }), { status: 200, headers: { "content-type": "application/json" } });
};
const { services } = require("../src/lib/agent/agent-core.ts");
const { ToolAgent } = require("../src/lib/agent/tool-agent/agent.ts");
const route = require("../src/app/api/channels/whatsapp/webhook/route.ts");
const { localWhatsAppRuntime } = require("../src/lib/channels/whatsapp/local-runtime.ts");
const { readWhatsAppConfig } = require("../src/lib/channels/whatsapp/config.ts");
const { channelUserId } = require("../src/lib/channels/whatsapp/identity.ts");
const { BUTTON } = require("../src/lib/channels/messages.ts");
const { QUANTITY_LIMIT_REASON } = require("../src/lib/policy/policy-engine.ts");
const { validateHardDataset } = require("./hard-case-eval-core.cjs");
const { createOrderSchema } = require("../src/lib/validation/order.ts");

const runtime = localWhatsAppRuntime(readWhatsAppConfig());
let seq = 0;
async function say(waId, input) {
  const message = typeof input === "string"
    ? { type: "text", text: { body: input } }
    : { type: "interactive", interactive: { type: "button_reply", button_reply: { id: input.id, title: input.title ?? "nút" } } };
  const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "1", changes: [{ field: "messages", value: {
    messaging_product: "whatsapp", metadata: { display_phone_number: "15550000000", phone_number_id: "200000000000001" },
    contacts: [{ profile: { name: "Khách Demo" }, wa_id: waId }],
    messages: [{ from: waId, id: "wamid.D" + (++seq), timestamp: String(Math.floor(Date.now() / 1000)), ...message }] } }] }] });
  const response = await route.POST(new Request("http://localhost/api/channels/whatsapp/webhook", { method: "POST", body: raw,
    headers: { "x-hub-signature-256": "sha256=" + crypto.createHmac("sha256", process.env.WHATSAPP_APP_SECRET).update(raw).digest("hex") } }));
  assert.equal(response.status, 200);
  await runtime.drain();
  return graph.splice(0);
}
const textOf = (out) => out.map((p) => p.text?.body ?? p.interactive?.body?.text ?? "").join("\n");
const button = (out, prefix) => out.flatMap((p) => p.interactive?.action?.buttons?.map((b) => b.reply) ?? []).find((b) => b.id.startsWith(prefix));
const press = (waId, reply) => say(waId, { id: reply.id, title: reply.title });
const userOf = (waId) => channelUserId(waId, process.env.CHANNEL_ID_SECRET);
const cartOf = async (waId) => ((await services.cartService.getCartView(userOf(waId)))?.items ?? [])
  .map((line) => `${line.nameSnapshot.normalize("NFC")} ×${line.quantity}`).sort();
const vnd = (n) => new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 }).format(n).replace(/\s/g, " ");

// Scripted model on the tool-agent path. Each step is a response or a function (messages) => response.
const text = (t) => ({ success: true, response: { content: [{ type: "text", text: t }], stopReason: "end_turn", usage: { inputTokens: 100, outputTokens: 20 } } });
const tool = (name, input) => ({ success: true, response: { content: [{ type: "tool_use", id: "tu_" + crypto.randomUUID().slice(0, 8), name, input }], stopReason: "tool_use", usage: { inputTokens: 100, outputTokens: 20 } } });
/** Several tool calls in one model response (the prompt asks for this to save steps; at most 4 model calls per turn). */
const tools = (...calls) => ({ success: true, response: { content: calls.map(([name, input]) => ({ type: "tool_use", id: "tu_" + crypto.randomUUID().slice(0, 8), name, input })), stopReason: "tool_use", usage: { inputTokens: 100, outputTokens: 20 } } });
const lastToolResult = (messages) => JSON.parse(messages.at(-1).content.at(-1).content);
const toolResults = (messages) => messages.at(-1).content.map((block) => JSON.parse(block.content));
const itemNamed = (result, name) => {
  const item = (result.items ?? []).find((i) => i.name.normalize("NFC") === name.normalize("NFC"));
  assert.ok(item, `search result has ${name}; got ${(result.items ?? []).map((i) => i.name).join(", ")}`);
  return item;
};
function assertFinalTotal(reply, total) {
  const amount = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" }).format(total);
  const totals = reply.split("\n").filter((line) => line.startsWith("Tổng cộng:"));
  assert.deepEqual(totals, [`Tổng cộng: ${amount}`], "only the final server cart total belongs in the reply");
}
let model = null;
function script(steps) {
  if (model) assert.equal(model.steps.length, 0, "the previous turn used every scripted step");
  model = { steps, invokeWithTools: async (system, messages) => {
    const step = steps.shift();
    if (!step) {
      // Usually the reply guard sent the reply back: show why, so the failing rule is visible.
      console.error("scripted model: unscripted call after", JSON.stringify(messages.at(-1).content).slice(0, 600));
      throw new Error("model called more times than scripted");
    }
    return typeof step === "function" ? step(messages) : step;
  } };
  services.toolAgent = new ToolAgent(model);
}
/** A model that must not be called: staff holds the conversation or a gate keyword answers. */
function noModel() {
  if (model) assert.equal(model.steps.length, 0, "the previous turn used every scripted step");
  model = { steps: [], invokeWithTools: async () => { throw new Error("the model must not be called here"); } };
  services.toolAgent = new ToolAgent(model);
}
afterEach(() => {
  const left = model?.steps.length ?? 0;
  services.toolAgent = null;
  model = null;
  assert.equal(left, 0, "every scripted model step was used");
});

test("Demo 1 + 5: natural ordering with a change mid-sentence, then review, explicit order button and the kitchen board", async () => {
  const waId = "84900000601";
  const found = {};
  script([
    tools(["search_menu", { query: "khoai tây chiên" }], ["search_menu", { query: "gà rán" }], ["search_menu", { query: "pepsi" }]),
    (m) => { const [fries, chicken, drinks] = toolResults(m);
      found.fries = itemNamed(fries, "Khoai Tây Chiên (Lớn)");
      itemNamed(chicken, "1 Miếng Gà Rán"); itemNamed(chicken, "Combo Cơm Gà Rán Solo"); itemNamed(drinks, "Pepsi (Lon)"); itemNamed(drinks, "Pepsi (Vừa)");
      return tool("propose_cart_change", { changes: [{ action: "add", item_id: found.fries.id, quantity: 1 }] }); },
    text("Mình đề xuất thêm 1 × Khoai Tây Chiên (Lớn), bạn kiểm tra rồi bấm “Xác nhận thao tác” nhé.\nGà và nước bạn chọn loại nào?\n- 1 Miếng Gà Rán\n- Combo Cơm Gà Rán Solo\n- Pepsi (Lon)\n- Pepsi (Vừa)"),
  ]);
  const first = await say(waId, "Cho mình một phần gà với khoai và nước, à khoai đổi sang loại lớn nhé");
  const confirm1 = button(first, "confirm:");
  assert.ok(confirm1, "the fries proposal comes with a confirm button");
  assert.match(textOf(first), /Gà và nước bạn chọn loại nào\?/, "the unclear chicken and drink are asked back in the same reply");
  assert.match(textOf(first), /Khoai Tây Chiên \(Lớn\)/);
  assert.doesNotMatch(textOf(first), /Khoai Tây Chiên \(Vừa\)/, "the customer changed the fries to large: the medium size is never proposed");
  assert.deepEqual(await cartOf(waId), [], "a proposal alone never changes the cart");
  await press(waId, confirm1);
  assert.deepEqual(await cartOf(waId), ["Khoai Tây Chiên (Lớn) ×1"]);

  script([
    tools(["search_menu", { query: "1 miếng gà rán" }], ["search_menu", { query: "pepsi lon" }]),
    (m) => { const [one, can] = toolResults(m); found.one = itemNamed(one, "1 Miếng Gà Rán"); found.can = itemNamed(can, "Pepsi (Lon)");
      return tool("propose_cart_change", { changes: [{ action: "add", item_id: found.one.id, quantity: 1 }, { action: "add", item_id: found.can.id, quantity: 1 }] }); },
    text("Mình đề xuất thêm 1 × 1 Miếng Gà Rán và 1 × Pepsi (Lon), bạn bấm “Xác nhận thao tác” nhé."),
  ]);
  await press(waId, button(await say(waId, "1 miếng gà rán với pepsi lon"), "confirm:"));
  assert.deepEqual(await cartOf(waId), ["1 Miếng Gà Rán ×1", "Khoai Tây Chiên (Lớn) ×1", "Pepsi (Lon) ×1"]);

  // Demo 5: typing "đặt luôn" never places an order; only the review and its button do.
  script([text("Bạn bấm “Chốt đơn” để xem lại đơn và tổng tiền trước khi đặt nhé.")]);
  await say(waId, "ok đặt luôn đi");
  assert.equal((await services.orderService.getUserOrders(userOf(waId))).length, 0, "free text never creates an order");

  noModel();
  const methods = await say(waId, { id: BUTTON.checkout, title: "Chốt đơn" });
  const recipient = await press(waId, button(methods, BUTTON.pickup));
  const review = await press(waId, button(recipient, BUTTON.profileName));
  const total = found.fries.price + found.one.price + found.can.price;
  assert.match(textOf(review).replace(/\s/g, " "), new RegExp(`Tổng: ${vnd(total)}`), "the review shows the server total before anything is ordered");
  assert.match(textOf(review), /Giá demo, chưa thanh toán\./);
  assert.equal((await services.orderService.getUserOrders(userOf(waId))).length, 0, "the review alone places nothing");
  const placed = await press(waId, button(review, "order:"));
  assert.match(textOf(placed), /Đặt đơn thành công/);
  const orders = await services.orderService.getUserOrders(userOf(waId));
  assert.equal(orders.length, 1);
  assert.equal(orders[0].status, "CONFIRMED");
  assert.equal(orders[0].total, total, "the order total is the server price, not anything the model said");
  assert.ok((await services.adminService.kitchen()).cards.some((card) => card.id === orders[0].id), "the order reaches the kitchen board");
});

test("Web defense: replace two sodas, reject the old cart, and place one kitchen order", async () => {
  const userId = "defense-web-" + crypto.randomUUID();
  const chat = { platform: "web", userId, sessionId: userId };
  const menu = await services.menuService.getMenuItems();
  const pepsi = itemNamed({ items: menu }, "Pepsi (Lon)");
  const sevenUp = itemNamed({ items: menu }, "7Up (Lon)");
  assert.equal(pepsi.price, sevenUp.price, "the swap must keep the same total to exercise the cart signature");
  await services.cartService.addMenuItem(userId, pepsi, 2);
  const original = await services.cartService.getCartView(userId);

  script([
    tools(["view_cart", {}], ["search_menu", { query: "7up lon" }]),
    (messages) => {
      const [cart, search] = toolResults(messages);
      assert.deepEqual(cart.lines.map(({ item_id, quantity }) => [item_id, quantity]), [[pepsi.id, 2]]);
      const replacement = itemNamed(search, "7Up (Lon)");
      return tool("propose_cart_change", {
        changes: [{ action: "remove", item_id: pepsi.id }, { action: "add", item_id: replacement.id, quantity: 2 }],
      });
    },
    text("Mình đã chuẩn bị đề xuất. Bạn kiểm tra rồi bấm “Xác nhận thao tác” nhé."),
  ]);

  const proposed = await services.chatService.processChat({ ...chat, message: "đổi pepsi thành 7up lon nha" });
  assert.equal(proposed.requiresConfirmation, true);
  assert.ok(proposed.pendingConfirmation?.id);
  assert.equal((await services.cartService.getCartView(userId)).signature, original.signature);
  assert.deepEqual(await services.orderService.getUserOrders(userId), []);

  noModel();
  const confirmed = await services.chatService.processChat({
    ...chat, message: "Xác nhận", confirm: true, confirmationId: proposed.pendingConfirmation.id,
  });
  const current = await services.cartService.getCartView(userId);
  assert.deepEqual(current.items.map(({ menuItemId, quantity }) => [menuItemId, quantity]), [[sevenUp.id, 2]]);
  assert.equal(current.cart.total, original.cart.total);
  assert.notEqual(current.signature, original.signature);
  assert.match(confirmed.reply, /Đã xóa/);
  assert.match(confirmed.reply, /Đã thêm 2 × 7Up/);
  assertFinalTotal(confirmed.reply, current.cart.total);

  const purchase = createOrderSchema.parse({
    cartId: current.cart.id, cartSignature: current.signature, customerName: "Khách thử web", phone: "0900000001",
    fulfillment: "pickup", idempotencyKey: crypto.randomUUID(), expectedTotal: current.cart.total, confirm: true,
  });
  await assert.rejects(
    services.checkoutService.checkout(userId, { ...purchase, cartSignature: original.signature }),
    { code: "CART_CHANGED" },
  );
  assert.deepEqual(await services.orderService.getUserOrders(userId), []);

  const order = await services.checkoutService.checkout(userId, purchase);
  const retried = await services.checkoutService.checkout(userId, purchase);
  assert.equal(retried.id, order.id);
  assert.equal(order.total, 2 * sevenUp.price);
  const orders = await services.orderService.getUserOrders(userId);
  assert.deepEqual(orders.map(({ id }) => id), [order.id]);

  const cards = (await services.adminService.kitchen("pickup")).cards.filter(({ id }) => id === order.id);
  assert.deepEqual(cards.map(({ status, items }) => ({ status, items })), [{
    status: "CONFIRMED", items: [{ menuItemId: sevenUp.id, name: sevenUp.name, quantity: 2 }],
  }]);
});

test("Demo 2: add a Pepsi (the size is asked), then 'à thôi bỏ Pepsi' removes exactly that line", async () => {
  const waId = "84900000602";
  script([
    tool("search_menu", { query: "pepsi" }),
    text("Pepsi có các loại sau, bạn chọn loại nào?\n- Pepsi (Tiêu Chuẩn)\n- Pepsi (Vừa)\n- Pepsi (Đại)\n- Pepsi (Lon)"),
  ]);
  const asked = await say(waId, "Thêm một Pepsi");
  assert.equal(button(asked, "confirm:"), undefined, "several sizes match: nothing is proposed before the customer chooses");
  assert.match(textOf(asked), /Pepsi \(Lon\)/);

  let can;
  script([
    tool("search_menu", { query: "pepsi lon" }),
    (m) => { can = itemNamed(lastToolResult(m), "Pepsi (Lon)"); return tool("propose_cart_change", { changes: [{ action: "add", item_id: can.id, quantity: 1 }] }); },
    text("Mình đề xuất thêm 1 × Pepsi (Lon), bạn bấm “Xác nhận thao tác” nhé."),
  ]);
  await press(waId, button(await say(waId, "lon"), "confirm:"));
  assert.deepEqual(await cartOf(waId), ["Pepsi (Lon) ×1"]);

  script([
    tool("view_cart", {}),
    () => tool("propose_cart_change", { changes: [{ action: "remove", item_id: can.id }] }),
    text("Mình đề xuất bỏ Pepsi (Lon) khỏi giỏ, bạn bấm “Xác nhận thao tác” nhé."),
  ]);
  const removal = await say(waId, "À thôi bỏ Pepsi");
  assert.match(textOf(removal), /Pepsi \(Lon\)/);
  assert.deepEqual(await cartOf(waId), ["Pepsi (Lon) ×1"], "still a proposal until the button");
  await press(waId, button(removal, "confirm:"));
  assert.deepEqual(await cartOf(waId), []);
});

test("Web cart: keep a real zero total after removing the last item and reject a repeated confirmation", async () => {
  const userId = "web-total-" + crypto.randomUUID();
  const chat = { platform: "web", userId, sessionId: userId };
  const pepsi = itemNamed({ items: await services.menuService.getMenuItems() }, "Pepsi (Lon)");
  noModel();
  const add = await services.chatService.processChat({
    ...chat, message: "Thêm 1 Pepsi (Lon)", selectedProduct: { itemId: pepsi.id, quantity: 1 },
  });
  const added = await services.chatService.processChat({
    ...chat, message: "Xác nhận", confirm: true, confirmationId: add.pendingConfirmation.id,
  });
  assertFinalTotal(added.reply, pepsi.price);

  script([
    tool("view_cart", {}),
    tool("propose_cart_change", { changes: [{ action: "remove", item_id: pepsi.id }] }),
    text("Mình đề xuất bỏ Pepsi (Lon) khỏi giỏ, bạn bấm “Xác nhận thao tác” nhé."),
  ]);
  const remove = await services.chatService.processChat({ ...chat, message: "Bỏ Pepsi khỏi giỏ" });
  const confirmation = { ...chat, message: "Xác nhận", confirm: true, confirmationId: remove.pendingConfirmation.id };
  noModel();
  const removed = await services.chatService.processChat(confirmation);
  assert.deepEqual((await services.cartService.getCartView(userId)).items, []);
  assertFinalTotal(removed.reply, 0);
  const repeated = await services.chatService.processChat(confirmation);
  assert.deepEqual(repeated.execution, []);
  assert.doesNotMatch(repeated.reply, /Đã xóa|Tổng cộng:/);
});

test("Demo 3: 'Burger XYZ' is not on the menu; even a model that invents it cannot put it in the cart", async () => {
  const waId = "84900000603";
  let search, invented;
  script([
    tool("search_menu", { query: "burger xyz" }),
    (m) => { search = lastToolResult(m);
      // A wrong model tries anyway: the server must refuse an item that is not in the catalog.
      return tool("propose_cart_change", { changes: [{ action: "add", item_id: "Burger XYZ", quantity: 1 }] }); },
    (m) => { invented = lastToolResult(m); return text("Thực đơn của quán không có Burger XYZ. Bạn muốn mình tìm các loại burger đang bán không?"); },
  ]);
  const out = await say(waId, "Cho mình món Burger XYZ");
  assert.ok(!(search.items ?? []).some((i) => /xyz/i.test(i.name)), "the search returns no invented item");
  assert.ok(!invented.awaiting_customer_confirmation && invented.status !== "awaiting_customer_confirmation", `the invented item is refused: ${JSON.stringify(invented)}`);
  assert.equal(button(out, "confirm:"), undefined, "no confirm button for an item that does not exist");
  assert.deepEqual(await cartOf(waId), []);
});

test("Demo 4: '999 combo' is stopped by the server with a Vietnamese reason, on both agent paths", async () => {
  const waId = "84900000604";
  let combo, refused;
  script([
    tool("search_menu", { query: "combo 1 miếng gà" }),
    (m) => { combo = itemNamed(lastToolResult(m), "Combo 1 Miếng Gà");
      return tool("propose_cart_change", { changes: [{ action: "add", item_id: combo.id, quantity: 999 }] }); },
    (m) => { refused = lastToolResult(m); return text("Mỗi món chỉ đặt tối đa 100 phần một lần. Bạn muốn đặt bao nhiêu Combo 1 Miếng Gà?"); },
  ]);
  const out = await say(waId, "Cho mình 999 combo 1 miếng gà");
  assert.ok(refused.error, `the 999 proposal is refused: ${JSON.stringify(refused)}`);
  assert.equal(button(out, "confirm:"), undefined);
  assert.deepEqual(await cartOf(waId), []);

  // Classic agent path (no tool agent): the policy reason reaches the customer as written, so it must be Vietnamese.
  assert.equal(model.steps.length, 0);
  services.toolAgent = null;
  model = null;
  const classic = textOf(await say("84900000614", "Cho mình 999 combo"));
  assert.doesNotMatch(classic, /Too big|expected|number/i, "no English schema text reaches the customer");
  assert.ok(classic.includes(QUANTITY_LIMIT_REASON), classic);
  assert.deepEqual(await cartOf("84900000614"), []);
});

test("Demo 6: 'gặp nhân viên', staff takes over, the AI stays silent, staff writes, then hands the chat back", async () => {
  const waId = "84900000606";
  noModel();
  await say(waId, "gặp nhân viên");
  const id = userOf(waId);
  const events = (await services.channelStateService.events("whatsapp", id)).map((e) => e.type);
  assert.ok(events.includes("HUMAN_REQUESTED"), `the request is recorded: ${events.join(", ")}`);

  const staff = services.channelStaffService;
  const revision = async () => (await services.channelStateService.get("whatsapp", id)).revision;
  await staff.takeOver(id, "staff-demo", await revision());
  assert.deepEqual(await say(waId, "cho mình hỏi đơn của mình"), [], "no AI reply while staff holds the conversation");
  await staff.send(id, "staff-demo", "Chào bạn, mình là nhân viên cửa hàng, mình xem đơn giúp bạn nhé.", runtime.outbound);
  assert.match(textOf(graph.splice(0)), /mình là nhân viên cửa hàng/);
  await staff.release(id, "staff-demo", await revision());

  script([text("Mình là Force Agent Demo, bạn muốn đặt món gì tiếp ạ?")]);
  const back = await say(waId, "ok cảm ơn, giờ mình đặt tiếp");
  assert.match(textOf(back), /Force Agent Demo/, "after release the AI answers again");
});

test("B6: the customer cancels a CONFIRMED order on WhatsApp with the confirm button; once the kitchen starts, chat can no longer cancel", async () => {
  const { cancelOrderRequest } = require("../src/lib/agent/order-cancel.ts");
  for (const phrase of ["huỷ đơn giúp mình", "Hủy đơn hàng vừa đặt", "mình muốn huỷ luôn đơn", "cancel order"])
    assert.ok(cancelOrderRequest(phrase), phrase);
  for (const phrase of ["đừng huỷ đơn nhé", "không muốn huỷ đơn", "Huỷ chốt đơn", "huỷ 1 pepsi", "bỏ món gà", "đơn của mình tới đâu rồi"])
    assert.equal(cancelOrderRequest(phrase), null, phrase);

  const waId = "84900000607";
  const id = userOf(waId);
  const menu = await services.menuService.getAvailableMenuItems();
  const egg = menu.find((item) => item.name.normalize("NFC") === "1 Bánh Trứng");
  const place = async () => {
    await services.cartService.addMenuItem(id, egg, 1);
    noModel();
    const methods = await say(waId, { id: BUTTON.checkout, title: "Chốt đơn" });
    const recipient = await press(waId, button(methods, BUTTON.pickup));
    const review = await press(waId, button(recipient, BUTTON.profileName));
    assert.match(textOf(await press(waId, button(review, "order:"))), /Đặt đơn thành công/);
    return (await services.orderService.getUserOrders(id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  };
  const statusOf = async (orderId) => (await services.orderService.getUserOrders(id)).find((order) => order.id === orderId).status;
  const code = (orderId) => "#" + orderId.slice(-8).toUpperCase();

  const first = await place();
  noModel();
  const asked = await say(waId, "huỷ đơn giúp mình");
  assert.match(textOf(asked), new RegExp(`huỷ đơn ${code(first.id)} \\(1 món`), "the server names the order, its items and total");
  const confirm = button(asked, "confirm:");
  assert.ok(confirm, "cancelling waits for the same confirm button as cart changes");
  assert.equal(await statusOf(first.id), "CONFIRMED", "asking alone cancels nothing");
  assert.match(textOf(await say(waId, "ok")), /chưa thực hiện thay đổi/, "typing assent is not a confirmation");
  assert.equal(await statusOf(first.id), "CONFIRMED");
  assert.match(textOf(await press(waId, confirm)), new RegExp(`Đã huỷ đơn ${code(first.id)}`));
  assert.equal(await statusOf(first.id), "CANCELLED");
  const event = (await services.checkoutService.detail(id, first.id)).events.find((entry) => entry.type === "CANCELLED");
  assert.equal(event.metadata.actor, "customer", "the order history says the customer cancelled");
  assert.ok(!(await services.adminService.kitchen()).cards.some((card) => card.id === first.id), "the kitchen board drops the cancelled order");
  assert.match(textOf(await press(waId, confirm)), /Không có thao tác đang chờ xác nhận/, "the button works once");

  // The kitchen starts while the confirm button waits: the cancel is refused and the order keeps going.
  const second = await place();
  noModel();
  const late = button(await say(waId, `huỷ đơn ${code(second.id)}`), "confirm:");
  await services.adminService.transition(second.id, "CONFIRMED", "PREPARING");
  assert.match(textOf(await press(waId, late)), /Bếp vừa bắt đầu làm đơn/);
  assert.equal(await statusOf(second.id), "PREPARING");
  const refused = await say(waId, "huỷ đơn");
  assert.match(textOf(refused), /đang ở bước "Đang chuẩn bị".*gặp nhân viên/s);
  assert.equal(button(refused, "confirm:"), undefined, "no confirm button for an order chat cannot cancel");

  // Two orders still CONFIRMED: ask which one, then cancel the one named by its code (without "#").
  const third = await place();
  const fourth = await place();
  noModel();
  const which = await say(waId, "hủy đơn hàng");
  assert.match(textOf(which), /Bạn có 2 đơn còn huỷ được/);
  assert.equal(button(which, "confirm:"), undefined, "no order is picked for the customer");
  const named = await say(waId, `huỷ đơn ${third.id.slice(-8)}`);
  assert.match(textOf(named), new RegExp(`huỷ đơn ${code(third.id)}`));
  await press(waId, button(named, "confirm:"));
  assert.equal(await statusOf(third.id), "CANCELLED");
  assert.equal(await statusOf(fourth.id), "CONFIRMED");

  // Another customer cannot cancel this order by its code.
  noModel();
  const other = await say("84900000608", `huỷ đơn ${code(fourth.id)}`);
  assert.match(textOf(other), new RegExp(`không tìm thấy đơn ${code(fourth.id)}`));
  assert.equal(await statusOf(fourth.id), "CONFIRMED");
});

for (const platform of ["telegram", "whatsapp"]) {
  test(`Mock ${platform}: "thành 7up lon" swaps two cans only after confirmation`, async () => {
    const userId = "demo-swap-" + crypto.randomUUID();
    const chat = { platform, userId, sessionId: userId };
    const items = await services.menuService.getMenuItems();
    const pepsi = itemNamed({ items }, "Pepsi (Lon)");
    const sevenUp = itemNamed({ items }, "7Up (Lon)");
    await services.cartService.addMenuItem(userId, pepsi, 2);
    const cart = () => services.cartService.getCartView(userId);
    const before = await cart();
    const proposed = await services.chatService.processChat({ ...chat, message: "đổi pepsi thành 7up lon nha" });
    assert.ok(proposed.pendingConfirmation?.id);
    assert.match(proposed.pendingConfirmation.summary.join(" "), /2 × Pepsi \(Lon\) sang 2 × 7Up \(Lon\)/);
    assert.equal((await cart()).signature, before.signature);
    const confirmation = { ...chat, message: "Xác nhận", confirm: true, confirmationId: proposed.pendingConfirmation.id };
    const confirmed = await services.chatService.processChat(confirmation);
    const after = await cart();
    assert.deepEqual(after.items.map(({ menuItemId, quantity }) => [menuItemId, quantity]), [[sevenUp.id, 2]]);
    assert.equal(after.cart.total, 2 * sevenUp.price);
    assertFinalTotal(confirmed.reply, after.cart.total);
    const repeated = await services.chatService.processChat(confirmation);
    assert.deepEqual(repeated.execution, []);
    assert.equal((await cart()).signature, after.signature);
  });
}

test("Mock cart: quantity changes, ambiguous swaps and outdated proposals stay distinct", async () => {
  const userId = "demo-quantity-" + crypto.randomUUID();
  const items = await services.menuService.getMenuItems();
  const pepsi = itemNamed({ items }, "Pepsi (Lon)");
  const other = itemNamed({ items }, "Pepsi (Vừa)");
  await services.cartService.addMenuItem(userId, pepsi, 2);
  const cart = () => services.cartService.getCartView(userId);
  const chat = { platform: "telegram", userId, sessionId: userId };
  const send = (message) => services.chatService.processChat({ ...chat, message });
  const original = await cart();
  for (const message of ["Đổi Pepsi thành ba", "Đổi Pepsi thành 3 lon", "Đổi Pepsi thành 3"]) {
    const quantity = await send(message);
    assert.ok(quantity.pendingConfirmation?.id, message);
    assert.match(quantity.pendingConfirmation.summary.join(" "), /Pepsi \(Lon\) thành 3 phần/, message);
  }
  const polite = await send("Đổi Pepsi thành 7Up lon giúp mình nhé!".normalize("NFD"));
  assert.match(polite.pendingConfirmation?.summary.join(" "), /2 × 7Up \(Lon\)/);
  for (const message of [
    "Đổi Pepsii thành 7Up lon", "Đổi Pepsi thành 7Up lớn", "Đổi Pepsi thành 7Up lon, thêm 1 Pepsi",
    "Đổi Pepsi thành 7Up", "Đổi lon thành 7Up lon", "Đổi Pepsi thành 7up lon và thêm khoai",
    "Đổi Pepsi thành 7Up lon hoặc Pepsi vừa", "Đổi Pepsi thành 7Up lon?", "Đổi Pepsi thành -1",
  ]) assert.ok(!(await send(message)).pendingConfirmation, message);
  assert.equal((await cart()).signature, original.signature);

  const proposed = await send("doi pepsi thanh 7up lon nhe");
  assert.ok(proposed.pendingConfirmation?.id);
  await services.cartService.addMenuItem(userId, other, 1);
  const changed = await cart();
  await services.chatService.processChat({
    ...chat, message: "Xác nhận", confirm: true, confirmationId: proposed.pendingConfirmation.id,
  });
  assert.equal((await cart()).signature, changed.signature);
  assert.ok(!(await send("Đổi Pepsi thành 7Up lon")).pendingConfirmation, "two Pepsi sizes need clarification");
  assert.equal((await cart()).signature, changed.signature);
});

test("Chat apps: the tools path still receives a replacement phrased with thành", async () => {
  const userId = "demo-swap-tools-" + crypto.randomUUID();
  const items = await services.menuService.getMenuItems();
  await services.cartService.addMenuItem(userId, itemNamed({ items }, "Pepsi (Lon)"), 2);
  const before = await services.cartService.getCartView(userId);
  script([text("Bạn muốn đổi sang loại nước nào?")]);
  const reply = await services.chatService.processChat({
    platform: "whatsapp", userId, sessionId: userId, message: "đổi pepsi thành 7up lon nha",
  });
  assert.equal(reply.reply, "Bạn muốn đổi sang loại nước nào?");
  assert.ok(!reply.pendingConfirmation);
  assert.equal((await services.cartService.getCartView(userId)).signature, before.signature);
});

test("the Haiku version of the six scenarios (demo-scenarios.vi.json) matches the live catalog", async () => {
  const dataset = JSON.parse(fs.readFileSync(path.join(__dirname, "../tests/data/agent-hard/demo-scenarios.vi.json"), "utf8"));
  const catalog = (await services.menuService.getMenuItems()).map(({ name, isActive, isAvailable }) => ({ name, isActive, isAvailable }));
  assert.deepEqual(validateHardDataset(dataset, catalog), []);
  assert.deepEqual(dataset.cases.map((c) => c.channel), Array(dataset.cases.length).fill("whatsapp"), "WhatsApp is the main channel");
});
