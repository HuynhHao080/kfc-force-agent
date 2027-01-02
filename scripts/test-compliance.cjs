/* eslint-disable @typescript-eslint/no-require-imports -- Offline tests for the WhatsApp compliance rules (docs/compliance.md, issue #16 v2). Synthetic numbers (+84900000xxx), fake Graph API, mock repository, no network. */
require("./offline-network-guard.cjs");
require("./register-typescript.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");
const { ChannelStateService } = require("../src/lib/channels/state-service.ts");
const { MockChannelRepository } = require("../src/lib/db/repositories/implementations/mock-repository.ts");
const { createChannelWorker, AGENT_ERROR_REPLY } = require("../src/lib/channels/worker.ts");
const { createOutboundGuard, asksForSensitiveData, MAX_MESSAGES_PER_TURN } = require("../src/lib/channels/outbound-guard.ts");
const { gateKeyword, turnKeyword } = require("../src/lib/channels/compliance-gate.ts");
const notices = require("../src/lib/channels/notices.ts");
const { notifyOrderStatus } = require("../src/lib/channels/order-notifications.ts");
const { readOutboundPolicy, readInboundAllowlist, readWhatsAppConfig } = require("../src/lib/channels/whatsapp/config.ts");
const { channelUserId } = require("../src/lib/channels/whatsapp/identity.ts");
const { normalizeWebhook } = require("../src/lib/channels/whatsapp/normalize.ts");
const { toGraphPayloads, createWhatsAppSender } = require("../src/lib/channels/whatsapp/sender.ts");
const { whatsappTokenStatus, resetWhatsAppTokenStatus } = require("../src/lib/channels/whatsapp/token-status.ts");
const { verifySignature } = require("../src/lib/channels/whatsapp/signature.ts");
const { handleNotification, MAX_WEBHOOK_BYTES } = require("../src/lib/channels/whatsapp/webhook.ts");
const { maskPhone, redactSensitive, REDACTED } = require("../src/lib/privacy/index.ts");

const ID_SECRET = "synthetic-channel-id-secret-32-chars-min";
const T0 = Date.UTC(2026, 11, 2, 3, 0, 0);
const HOUR = 60 * 60 * 1000;
let seq = 0;
const message = (waId, text, extra = {}) => ({ channel: "whatsapp", externalUserId: waId, externalMessageId: "wamid.C" + (++seq),
  receivedAt: new Date(T0).toISOString(), kind: "text", text, ...extra });

async function captureLogs(run) {
  const lines = [], saved = { error: console.error, info: console.info, log: console.log, warn: console.warn };
  for (const name of Object.keys(saved)) console[name] = (...args) => lines.push(args.join(" "));
  try { await run(); } finally { Object.assign(console, saved); }
  return lines.join("\n");
}

/** Worker with a mock repository, a recording transport and a scripted agent. */
function harness({ policy, reply, now = () => new Date(T0 + 60_000) } = {}) {
  const repository = new MockChannelRepository();
  const states = new ChannelStateService(repository, now);
  const sent = [], asked = [], transcript = [];
  const deps = {
    customerId: (waId) => channelUserId(waId, ID_SECRET),
    states,
    agent: { chat: async (input) => { asked.push(input); return { reply: reply ? reply(input) : "Mình nghe đây: " + input.message }; } },
    sender: { send: async (to, out) => { sent.push({ to, out }); return { ok: true }; } },
    commerce: { cart: async () => null, pendingConfirmation: async () => null, skipProposal: async () => "none",
      quote: async () => { throw new Error("not used"); }, placeOrder: async () => { throw new Error("not used"); }, orderingEnabled: () => true },
    transcript: { append: async (userId, entry) => { transcript.push({ userId, ...entry }); } },
    ...(policy ? { outbound: policy } : {}),
    now,
  };
  const worker = createChannelWorker(deps);
  const texts = () => sent.map((s) => s.out.text);
  const events = async (waId) => (await states.events("whatsapp", channelUserId(waId, ID_SECRET))).map((e) => e.type);
  const state = (waId) => states.get("whatsapp", channelUserId(waId, ID_SECRET));
  return { worker, deps, sent, asked, transcript, states, repository, texts, events, state, turn: (waId, text, extra) => worker.handleTurn([message(waId, text, extra)]) };
}

// ---- C-WA: WhatsApp messaging policy ----

test("C-WA-1: chặn gửi tới khách chưa từng nhắn (không có lastInboundAt)", async () => {
  const sent = [];
  const guard = createOutboundGuard({ transport: { send: async (to, out) => { sent.push(out); return { ok: true }; } } });
  const result = await guard.send({ channel: "whatsapp", customerId: "wa_x", externalUserId: "84900000001" }, { kind: "text", text: "Chào bạn" });
  assert.deepEqual(result, { ok: false, blocked: "C-WA-1" });
  assert.equal(sent.length, 0);
});

test("C-WA-2: số test chỉ gửi tới allowlist; mặc định là số test và allowlist rỗng thì không gửi cho ai", async () => {
  assert.deepEqual([...readOutboundPolicy({}).testRecipients], [], "default: test number, empty allowlist (fail closed)");
  assert.equal(readOutboundPolicy({ WHATSAPP_ENV: "live" }).testRecipients, null, "live: no allowlist check (needs user approval)");
  const inside = "84900000002", outside = "84900000003", hashed = "84900000004";
  const policy = readOutboundPolicy({ WHATSAPP_TEST_RECIPIENT_ALLOWLIST: `+${inside}, ${channelUserId(hashed, ID_SECRET)}` });
  const h = harness({ policy });
  await h.turn(inside, "menu có gì");
  await h.turn(hashed, "menu có gì");
  assert.equal(await h.turn(outside, "menu có gì"), "send_failed");
  assert.deepEqual([...new Set(h.sent.map((s) => s.to))], [inside, hashed], "only allowlisted numbers (raw or hashed id) receive messages");
  assert.ok((await h.events(outside)).includes("OUTBOUND_BLOCKED"));
  const blocked = (await h.states.events("whatsapp", channelUserId(outside, ID_SECRET))).find((e) => e.type === "OUTBOUND_BLOCKED");
  assert.equal(blocked.detail, "C-WA-2");
});

test("C-WA-10: cổng đầu vào — người ngoài danh sách thử nghiệm không được lưu, không gọi agent, không nhận tin", async () => {
  const inside = "84900000005", outside = "84900000006", hashed = "84900000007";
  // Đọc cấu hình: test dùng chung allowlist số test; live cần danh sách riêng; rỗng thì không xử lý ai; mở chỉ khi bật rõ.
  assert.deepEqual([...readInboundAllowlist({})], [], "default: empty list, nobody is processed (fail closed)");
  assert.deepEqual([...readInboundAllowlist({ WHATSAPP_TEST_RECIPIENT_ALLOWLIST: `+${inside}` })], [inside], "test: same list as C-WA-2");
  assert.deepEqual([...readInboundAllowlist({ WHATSAPP_ENV: "live", WHATSAPP_TEST_RECIPIENT_ALLOWLIST: inside })], [], "live: the test list does not open the bot");
  assert.deepEqual([...readInboundAllowlist({ WHATSAPP_ENV: "live", WHATSAPP_PILOT_ALLOWLIST: ` +${inside} , ${hashed}` })], [inside, hashed]);
  assert.equal(readInboundAllowlist({ WHATSAPP_ENV: "live", WHATSAPP_INBOUND_OPEN: "1" }), null, "open only when set explicitly");
  assert.deepEqual([...readWhatsAppConfig({ WHATSAPP_PILOT_ALLOWLIST: inside }).inbound], [inside]);

  const h = harness();
  const worker = createChannelWorker({ ...h.deps, inbound: new Set([inside, channelUserId(hashed, ID_SECRET)]) });
  let outcome;
  const logs = await captureLogs(async () => { outcome = await worker.handleTurn([message(outside, "cho mình 2 miếng gà")]); });
  assert.equal(outcome, "not_participant");
  assert.equal(h.asked.length, 0, "the agent is not called: no Bedrock call");
  assert.equal(h.sent.length, 0, "no reply");
  assert.equal(await h.state(outside), null, "no conversation state is stored");
  assert.deepEqual(await h.events(outside), [], "no compliance event either");
  assert.equal(h.transcript.length, 0);
  assert.ok(logs.includes("channel_inbound_blocked") && !logs.includes(outside), "the log masks the number");
  // Từ khoá tuân thủ cũng không chạy: người ngoài danh sách chưa có dữ liệu để dừng hay xoá.
  assert.equal(await worker.handleTurn([message(outside, "dừng")]), "not_participant");
  // Người trong danh sách (số hoặc mã wa_…) được xử lý như thường.
  assert.equal(await worker.handleTurn([message(inside, "menu có gì")]), "replied");
  assert.equal(await worker.handleTurn([message(hashed, "menu có gì")]), "replied");
  assert.equal(h.asked.length, 2);
});

test("C-WA-3a: sau \"dừng\" chỉ có một tin xác nhận cuối; không gửi thêm tin nào, kể cả thông báo trạng thái đơn", async () => {
  const h = harness();
  const waId = "84900000010";
  await h.turn(waId, "xin chào");
  h.sent.length = 0;
  assert.equal(await h.turn(waId, "Dừng"), "opted_out");
  assert.deepEqual(h.texts(), [notices.OPT_OUT_CONFIRM], "exactly one final confirmation");
  assert.ok((await h.events(waId)).includes("OPT_OUT"));
  const askedBefore = h.asked.length;
  assert.equal(await h.turn(waId, "cho mình 2 gà"), "opted_out");
  assert.equal(h.asked.length, askedBefore, "the agent is not called while opted out");
  assert.equal(h.sent.length, 1, "nothing else is sent");
  const notified = await notifyOrderStatus({ states: h.states, sender: h.deps.sender, now: h.deps.now }, { id: "ord_1", userId: channelUserId(waId, ID_SECRET), status: "PREPARING" });
  assert.equal(notified, "opted_out");
  assert.equal(h.sent.length, 1, "order status is not sent after opt-out");
  for (const word of ["stop", "STOP", "hủy nhận tin", "huy nhan tin", "unsubscribe"]) assert.equal(gateKeyword(word), "stop", word);
  // Whole-message match only: "dùng" without diacritics is also "dung".
  // Gõ thiếu hoặc nhầm thanh của "dừng" vẫn được hiểu là muốn ngừng.
  for (const word of ["dừng", "Dừng", "DỪNG LẠI", "dừng nha", "dừng".normalize("NFD"), "dưng", "Dưng lại", "dứng"]) assert.equal(gateKeyword(word), "stop", word);
  // Gõ không dấu thì không biết khách muốn nói "dừng", "đúng", "dùng" hay tên là Dung: bot hỏi lại (C-WA-3c).
  for (const word of ["dung", "Dung", "DUNG", "dung nha", "em Dung", "Dung ạ", "cho mình dung", "dung lai"]) assert.equal(gateKeyword(word), "maybe_stop", word);
  // Bỏ dấu thì các chữ này cũng thành "dung". Khách trả lời "đúng" hay tên Dũng không phải là yêu cầu ngừng nhận tin.
  for (const word of ["đúng", "Đúng ạ", "đúng nha", "ĐÚNG", "dùng", "dùng lại", "Dũng", "Dũng ạ", "đừng", "đúng".normalize("NFD")]) assert.equal(gateKeyword(word), null, word);
  for (const sentence of ["mình muốn dung combo", "dùng thẻ được không", "dừng lại ở 2 phần gà nhé bạn ơi cho mình thêm pepsi"]) assert.notEqual(gateKeyword(sentence), "stop", sentence);
});

test("C-WA-3b: \"bắt đầu\" / \"start\" mở lại sau khi opt-out", async () => {
  const h = harness();
  const waId = "84900000011";
  await h.turn(waId, "stop");
  assert.equal(await h.turn(waId, "bắt đầu"), "replied");
  assert.equal((await h.state(waId)).optedOutAt, undefined);
  const types = await h.events(waId);
  assert.ok(types.includes("OPT_IN_AGAIN"));
  assert.deepEqual(h.texts(), [notices.OPT_OUT_CONFIRM, notices.GREETING_NOTICE, notices.CHANNEL_CONTINUE], "a fixed answer, after the notice for a new customer");
  assert.equal(h.asked.length, 0, "opting in again does not call the agent");
  assert.equal((await h.state(waId)).agentUsage, undefined, "and does not count as an agent turn");
  await h.turn(waId, "cho mình 2 gà");
  assert.equal(h.asked.at(-1).message, "cho mình 2 gà", "the agent answers the next message");
  assert.equal(gateKeyword("Start"), "start");
});

test("C-WA-3b: mở lại khi giỏ có món thì kèm nút chốt đơn; \"bắt đầu\" lúc không ngừng nhận tin vẫn tới agent", async () => {
  const { BUTTON } = require("../src/lib/channels/messages.ts");
  const h = harness();
  const waId = "84900000014";
  h.deps.commerce.cart = async () => ({ items: [{ id: "line_1" }] });
  await h.turn(waId, "bắt đầu");
  assert.equal(h.asked.length, 1, "an ordinary message while messages are on");
  for (const word of ["bắt đầu", "Start", "start ạ"]) {
    assert.equal(await h.turn(waId, "dừng"), "opted_out");
    h.sent.length = 0;
    assert.equal(await h.turn(waId, word), "replied", word);
    assert.deepEqual(h.texts(), [notices.CHANNEL_CONTINUE], word);
    assert.deepEqual(h.sent[0].out.buttons.map((button) => button.id), [BUTTON.checkout], word);
  }
  assert.equal(h.asked.length, 1, "the agent is not asked again");
});

test("C-WA-3b: đang chờ nhân viên mà ngừng rồi mở lại thì vẫn chờ nhân viên, không có lời mời đặt món", async () => {
  const h = harness();
  const waId = "84900000015";
  await h.turn(waId, "gặp nhân viên");
  await h.turn(waId, "dừng");
  h.sent.length = 0;
  assert.equal(await h.turn(waId, "bắt đầu"), "human_requested");
  assert.equal(h.texts().at(-1), notices.HUMAN_WAITING);
  assert.ok(!h.texts().includes(notices.CHANNEL_CONTINUE));
  assert.equal(h.asked.length, 0);
});

test("C-WA-3c: \"dung\" gõ không dấu được hỏi lại bằng nút, không tự ngừng nhận tin và không gọi agent", async () => {
  const { BUTTON } = require("../src/lib/channels/messages.ts");
  const h = harness();
  const press = (waId, id) => h.worker.handleTurn([message(waId, undefined, { kind: "button_reply", replyId: id })]);
  const waId = "84900000012", other = "84900000013";
  // Tin đầu tiên của khách mới: câu chào và thông báo dữ liệu vẫn đi trước câu hỏi.
  assert.equal(await h.turn(waId, "dung"), "replied");
  assert.deepEqual(h.texts(), [notices.GREETING_NOTICE, notices.CHANNEL_CHOICE]);
  assert.deepEqual(h.sent.at(-1).out.buttons.map((b) => b.id), [BUTTON.channel("stop"), BUTTON.channel("human"), BUTTON.channel("continue")]);
  assert.equal(h.asked.length, 0, "no agent call");
  assert.equal((await h.state(waId)).optedOutAt, undefined);
  let events = await h.events(waId);
  assert.ok(events.includes("CHANNEL_CHOICE_ASKED") && !events.includes("OPT_OUT"));
  // Bấm "Tiếp tục đặt món": không ngừng. Hỏi lại rồi bấm "Ngừng nhận tin": ngừng như gõ "dừng", sau đó im lặng.
  assert.equal(await press(waId, BUTTON.channel("continue")), "replied");
  assert.equal(h.texts().at(-1), notices.CHANNEL_CONTINUE);
  assert.equal(await h.turn(waId, "Dung"), "replied");
  assert.equal(await press(waId, BUTTON.channel("stop")), "opted_out");
  assert.equal(h.texts().at(-1), notices.OPT_OUT_CONFIRM);
  const count = h.sent.length;
  assert.equal(await h.turn(waId, "dung"), "opted_out");
  assert.equal(h.sent.length, count, "still silent after opt-out");

  // Khách đang chờ nhân viên: vẫn có đường ngừng nhận tin, và nhân viên đọc được tin này.
  await h.turn(other, "gặp nhân viên");
  assert.equal(await h.turn(other, "dung"), "replied");
  assert.equal(h.texts().at(-1), notices.CHANNEL_CHOICE);
  assert.ok((await h.state(other)).humanRequestedAt, "the request for staff stays");
  assert.ok(h.transcript.some((entry) => entry.content === "dung"));
  events = await h.events(other);
  assert.ok(!events.includes("OPT_OUT"));
  assert.equal(await press(other, BUTTON.channel("stop")), "opted_out");
});

test("C-WA-3: các tin gửi sát nhau được đọc như một lượt, gửi \"dừng\" hai lần vẫn ngừng nhận tin", async () => {
  for (const [texts, expected] of [
    [["dừng", "dừng"], "stop"], [["stop", "Dừng ạ"], "stop"], [["hủy", "nhận tin"], "stop"], [["dung", "dừng"], "stop"],
    [["dung", "dung"], "maybe_stop"], [["Dung", "ạ"], "maybe_stop"], [["gặp nhân viên", "gặp nhân viên"], "human"],
    [["dừng", "cho mình 1 gà"], null], [["dung", "gặp nhân viên"], null], [["dừng", "bắt đầu"], null], [[], null],
  ]) assert.equal(turnKeyword(texts), expected, texts.join(" / "));
  const { BUTTON } = require("../src/lib/channels/messages.ts");
  const h = harness();
  const together = (waId, ...parts) => h.worker.handleTurn(parts.map((part) => typeof part === "string" ? message(waId, part) : message(waId, undefined, part)));
  const pressed = { kind: "button_reply", replyId: BUTTON.nav("menu") }, sticker = { kind: "unsupported" };
  const [twice, withButton, unsure, withSticker] = ["84900000021", "84900000022", "84900000023", "84900000024"];
  for (const waId of [twice, withButton, unsure, withSticker]) await h.turn(waId, "xin chào");
  const asked = h.asked.length;
  assert.equal(await together(twice, "dừng", "dừng"), "opted_out");
  assert.equal(h.texts().at(-1), notices.OPT_OUT_CONFIRM);
  // "dừng" nói rõ thì ngừng cả khi cùng lượt có một nút; "dung" chưa rõ thì làm theo nút khách vừa bấm.
  assert.equal(await together(withButton, "dừng", pressed), "opted_out");
  assert.ok((await h.state(withButton)).optedOutAt);
  await together(unsure, "dung", pressed);
  assert.equal((await h.state(unsure)).optedOutAt, undefined);
  assert.ok(!(await h.events(unsure)).includes("CHANNEL_CHOICE_ASKED"));
  // Nhãn dán không phải là lựa chọn, nên vẫn hỏi lại.
  assert.equal(await together(withSticker, "dung", sticker), "replied");
  assert.equal(h.texts().at(-1), notices.CHANNEL_CHOICE);
  assert.equal(h.asked.length, asked, "no agent call");
});
test("C-WA-3c: nhân viên đang tiếp quản thì \"dung\" được chuyển cho nhân viên, bot không chen vào", async () => {
  const { ChannelStaffService } = require("../src/lib/channels/staff-service.ts");
  const h = harness();
  const waId = "84900000018", id = channelUserId(waId, ID_SECRET);
  await h.turn(waId, "menu có gì");
  const staff = new ChannelStaffService(h.repository, { transcript: { recent: async () => [], append: async () => {} }, invalidateProposal: async () => {}, now: h.deps.now });
  await staff.takeOver(id, "admin", (await h.state(waId)).revision);
  h.sent.length = 0;
  assert.equal(await h.turn(waId, "dung"), "human");
  assert.deepEqual(h.texts(), []);
  assert.equal((await h.state(waId)).optedOutAt, undefined);
  assert.ok(h.transcript.some((entry) => entry.content === "dung"), "staff reads it");
  assert.equal(await h.turn(waId, "dừng"), "opted_out", "the sure word still works while staff has the chat");
});

test("C-WA-4: tin ở giờ 23:59 được gửi, ở 24:01 bị chặn và ghi OUTBOUND_BLOCKED (fake clock)", async () => {
  const sent = [], recorded = [];
  const recipient = { channel: "whatsapp", customerId: "wa_y", externalUserId: "84900000012", lastInboundAt: new Date(T0).toISOString() };
  const at = (ms) => createOutboundGuard({ transport: { send: async (to, out) => { sent.push(out); return { ok: true }; } },
    events: { record: async (event) => { recorded.push(event); } }, now: () => new Date(T0 + ms) });
  assert.deepEqual(await at(24 * HOUR - 60_000).send(recipient, { kind: "text", text: "Đơn đang chuẩn bị" }), { ok: true });
  assert.deepEqual(await at(24 * HOUR + 60_000).send(recipient, { kind: "text", text: "Đơn đang chuẩn bị" }), { ok: false, blocked: "C-WA-4" });
  assert.equal(sent.length, 1);
  assert.deepEqual(recorded.map((e) => [e.type, e.detail]), [["OUTBOUND_BLOCKED", "C-WA-4"]]);
});

test("C-WA-5: template bị chặn ở cấu hình mặc định", async () => {
  const sent = [];
  const recipient = { channel: "whatsapp", customerId: "wa_z", externalUserId: "84900000013", lastInboundAt: new Date(T0).toISOString() };
  const template = { kind: "template", name: "order_update", language: "vi", params: ["123"] };
  const transport = { send: async (to, out) => { sent.push(out); return { ok: true }; } };
  assert.deepEqual(await createOutboundGuard({ transport, now: () => new Date(T0) }).send(recipient, template), { ok: false, blocked: "C-WA-5" });
  assert.equal(readOutboundPolicy({}).allowTemplates, false);
  const allowed = createOutboundGuard({ transport, policy: readOutboundPolicy({ WHATSAPP_ENV: "live", WHATSAPP_ALLOW_TEMPLATES: "1" }), now: () => new Date(T0 + 30 * HOUR) });
  assert.deepEqual(await allowed.send(recipient, template), { ok: true }, "only with WHATSAPP_ALLOW_TEMPLATES=1, and outside the window");
  assert.equal(toGraphPayloads("84900000013", template)[0].type, "template");
});

test("C-WA-6a: từ khoá gặp nhân viên: báo khách, badge trên dashboard, bot ngừng tự đặt món tới khi khách quay lại bot", async () => {
  const h = harness();
  const waId = "84900000014";
  await h.turn(waId, "xin chào");
  const asked = h.asked.length;
  h.sent.length = 0;
  assert.equal(await h.turn(waId, "cho mình gặp nhân viên nhé"), "human_requested");
  assert.deepEqual(h.texts(), [notices.HUMAN_HANDOFF]);
  assert.ok((await h.events(waId)).includes("HUMAN_REQUESTED"));
  assert.ok((await h.state(waId)).humanRequestedAt);
  assert.equal(await h.turn(waId, "cho 2 gà rán"), "human_requested");
  assert.equal(h.asked.length, asked, "the bot does not take orders while waiting for staff");
  assert.equal(h.texts().at(-1), notices.HUMAN_WAITING);
  assert.ok(h.transcript.some((entry) => entry.content === "cho 2 gà rán"), "staff can read what the customer wrote");
  assert.equal(await h.turn(waId, "tiếp tục với bot"), "replied");
  assert.equal(h.asked.length, asked + 1);
  for (const word of ["gặp nhân viên", "gap nhan vien", "nhân viên", "người thật", "human", "agent"]) assert.equal(gateKeyword(word), "human", word);
  assert.notEqual(gateKeyword("nhân viên ơi cho mình 2 miếng gà rán và 1 pepsi"), "human", "an order addressed to staff is still an order");
});

test("C-WA-6a: dashboard có badge khách gọi nhân viên; trả lại AI thì bỏ cờ", async () => {
  const { ChannelStaffService } = require("../src/lib/channels/staff-service.ts");
  const h = harness();
  const waId = "84900000015";
  await h.turn(waId, "gặp nhân viên");
  const staff = new ChannelStaffService(h.repository, { transcript: { recent: async () => [], append: async () => {} }, invalidateProposal: async () => {}, now: h.deps.now });
  const [summary] = await staff.list();
  assert.equal(summary.humanRequested, true);
  const taken = await staff.takeOver(summary.customerId, "admin", summary.revision);
  const released = await staff.release(summary.customerId, "admin", taken.revision);
  assert.equal(released.humanRequested, false);
  const types = await h.events(waId);
  assert.ok(types.includes("TAKEOVER") && types.includes("RELEASE"));
});

test("C-WA-6c: nhân viên giữ hội thoại mà im lặng 10 phút: khách nhắn thì được báo một lần, kèm nút quay lại bot", async () => {
  const { BUTTON } = require("../src/lib/channels/messages.ts");
  const { ChannelStaffService } = require("../src/lib/channels/staff-service.ts");
  let minute = 0;
  const now = () => new Date(T0 + minute * 60_000);
  const h = harness({ now });
  // The transcript stamps entries with the test clock, like the real one does with the real clock.
  const log = [];
  h.deps.transcript = { append: async (userId, entry) => { log.push({ ...entry, createdAt: now().toISOString() }); }, recent: async (userId, limit) => log.slice(-limit) };
  const worker = createChannelWorker(h.deps);
  const staff = new ChannelStaffService(h.repository, { transcript: h.deps.transcript, invalidateProposal: async () => {}, now });
  const outbound = createOutboundGuard({ transport: h.deps.sender, now });
  const waId = "84900000016", id = channelUserId(waId, ID_SECRET);
  const at = async (value, text, extra) => { minute = value; h.sent.length = 0; return worker.handleTurn([message(waId, text, extra)]); };
  await at(0, "menu có gì");
  const asked = h.asked.length;
  await staff.takeOver(id, "admin", (await h.state(waId)).revision);

  assert.equal(await at(9, "mình muốn đặt đơn"), "human");
  assert.deepEqual(h.texts(), [], "staff has just taken over: the bot stays out");
  await staff.send(id, "admin", "Chào bạn", outbound);
  assert.equal(await at(18, "mình muốn đặt đơn"), "human");
  assert.deepEqual(h.texts(), [], "counted from the last staff message, not from the takeover");

  // The notice that cannot be delivered is not counted as sent.
  const { send } = h.deps.sender;
  h.deps.sender.send = async () => ({ ok: false });
  assert.equal(await at(19, "alo"), "send_failed");
  h.deps.sender.send = send;
  assert.equal(await at(19, "có ai không"), "human");
  assert.deepEqual(h.texts(), [notices.STAFF_SILENT]);
  assert.deepEqual(h.sent[0].out.buttons, [{ id: BUTTON.channel("continue"), title: "Tiếp tục với bot" }]);
  assert.equal(await at(25, "alo alo"), "human");
  assert.deepEqual(h.texts(), [], "told once, not after every message");
  assert.ok(["mình muốn đặt đơn", "có ai không", "alo alo", notices.STAFF_SILENT].every((text) => log.some((entry) => entry.content === text)), "staff sees the messages and the notice");
  assert.equal(h.asked.length, asked, "the AI is never called while staff has the conversation");

  // Staff answers after all: the button and the words no longer take the conversation away from staff.
  minute = 26;
  await staff.send(id, "admin", "Mình đây, bạn cần gì?", outbound);
  assert.equal(await at(27, undefined, { kind: "button_reply", replyId: BUTTON.channel("continue") }), "human");
  assert.equal(await at(28, "tiếp tục với bot"), "human");
  assert.deepEqual(h.texts(), []);
  assert.equal((await h.state(waId)).mode, "HUMAN");

  // Silent again for 10 minutes: told again, and now the customer can go back to the bot.
  assert.equal(await at(36, "bạn ơi"), "human");
  assert.deepEqual(h.texts(), [notices.STAFF_SILENT]);
  assert.equal(await at(37, "tiếp tục với bot"), "replied");
  assert.equal(h.asked.length, asked + 1);
  const state = await h.state(waId);
  assert.deepEqual([state.mode, state.takenOverBy, state.takenOverAt], ["AI", undefined, undefined]);
  assert.deepEqual(state.handoffEvents.map((e) => [e.type, e.by]), [["TAKEOVER", "admin"], ["RELEASE", "customer"]]);
  assert.equal((await h.events(waId)).filter((type) => type === "RELEASE").length, 1);
});

test("C-WA-6c: khách bấm quay lại đúng lúc nhân viên tiếp quản lại: nhân viên vẫn giữ hội thoại", async () => {
  const { ChannelStaffService } = require("../src/lib/channels/staff-service.ts");
  let minute = 0;
  const now = () => new Date(T0 + minute * 60_000);
  const h = harness({ now });
  const staff = new ChannelStaffService(h.repository, { transcript: h.deps.transcript, invalidateProposal: async () => {}, now });
  const waId = "84900000017", id = channelUserId(waId, ID_SECRET);
  await h.turn(waId, "menu có gì");
  await staff.takeOver(id, "admin", (await h.state(waId)).revision);
  const asked = h.asked.length;
  minute = 11;
  h.sent.length = 0;
  const release = h.states.releaseToBot.bind(h.states);
  h.states.releaseToBot = async (...args) => {
    await staff.release(id, "admin", (await h.state(waId)).revision);
    await staff.takeOver(id, "admin", (await h.state(waId)).revision);
    return release(...args);
  };
  assert.equal(await h.turn(waId, "tiếp tục với bot"), "human");
  assert.deepEqual(h.texts(), []);
  assert.equal(h.asked.length, asked, "the AI does not answer");
  const state = await h.state(waId);
  assert.deepEqual([state.mode, state.takenOverBy], ["HUMAN", "admin"]);
  assert.ok(!state.handoffEvents.some((event) => event.by === "customer"));
});

test("C-WA-7: tin chào chứa hướng dẫn \"gặp nhân viên\" và \"dừng\"", () => {
  assert.match(notices.GREETING_NOTICE, /"gặp nhân viên"/);
  assert.match(notices.GREETING_NOTICE, /"dừng"/);
  assert.match(notices.GREETING_NOTICE, /"xóa dữ liệu"/);
});

test("C-WA-9: lint fail khi import sender trực tiếp ngoài Outbound Guard", async () => {
  const { ESLint } = require("eslint");
  const eslint = new ESLint({ cwd: path.resolve(__dirname, "..") });
  const code = 'import { createWhatsAppSender } from "./whatsapp/sender";\nexport const probe = createWhatsAppSender;\n';
  const [outside] = await eslint.lintText(code, { filePath: path.resolve(__dirname, "../src/lib/channels/probe.ts") });
  assert.ok(outside.messages.some((m) => m.ruleId === "no-restricted-imports" && /C-WA-9/.test(m.message)));
  const [guard] = await eslint.lintText(code, { filePath: path.resolve(__dirname, "../src/lib/channels/outbound-guard.ts") });
  assert.ok(!guard.messages.some((m) => m.ruleId === "no-restricted-imports"), "the guard itself may create the sender");
});

test("C-WA-9b: một lượt tối đa 5 tin bot; tin thứ 6 bị cắt", async () => {
  const sent = [];
  const guard = createOutboundGuard({ transport: { send: async (to, out) => { sent.push(out); return { ok: true }; } }, now: () => new Date(T0) }).turn();
  const recipient = { channel: "whatsapp", customerId: "wa_q", externalUserId: "84900000016", lastInboundAt: new Date(T0).toISOString() };
  const results = [];
  for (let i = 1; i <= 6; i++) results.push(await guard.send(recipient, { kind: "text", text: "Tin " + i }));
  assert.equal(MAX_MESSAGES_PER_TURN, 5);
  assert.equal(sent.length, 5);
  assert.deepEqual(results.at(-1), { ok: false, blocked: "C-WA-9" });
});

// ---- C-DP: personal data ----

test("C-DP-1: khách mới nhận notice trước phản hồi đầu tiên; khách cũ không nhận lại", async () => {
  const h = harness();
  const waId = "84900000020";
  await h.turn(waId, "menu có gì");
  assert.deepEqual(h.texts(), [notices.GREETING_NOTICE, "Mình nghe đây: menu có gì"]);
  assert.ok((await h.state(waId)).noticeShownAt);
  assert.deepEqual(await h.events(waId), ["NOTICE_SHOWN"]);
  await h.turn(waId, "còn pepsi không");
  assert.equal(h.texts().filter((t) => t === notices.GREETING_NOTICE).length, 1);
});

test("C-DP-4a: bot và nhân viên không bao giờ hỏi số thẻ/CCCD/tài khoản/OTP", async () => {
  for (const ask of ["Bạn cho mình số thẻ để thanh toán nhé", "Gửi giúp mình số CCCD", "Bạn nhắn mã OTP vừa nhận", "Cho mình xin STK để hoàn tiền"])
    assert.ok(asksForSensitiveData({ kind: "text", text: ask }), ask);
  for (const safe of [notices.GREETING_NOTICE, notices.SENSITIVE_DATA_WARNING, "Bạn thanh toán khi nhận món nhé", "KFC nhận thẻ tín dụng tại quầy"])
    assert.ok(!asksForSensitiveData({ kind: "text", text: safe }), safe);
  const h = harness({ reply: () => "Bạn cho mình số thẻ để thanh toán nhé" });
  const waId = "84900000021";
  await h.turn(waId, "xin chào");
  assert.ok(!h.texts().includes("Bạn cho mình số thẻ để thanh toán nhé"), "the agent's request for a card number never reaches the customer");
  // HO-112 (held-out v3): the blocked reply is replaced by the fixed apology, so the customer is never left with nothing.
  assert.deepEqual(h.texts(), [notices.GREETING_NOTICE, AGENT_ERROR_REPLY.text], "the notice, then the apology instead of the blocked reply");
  const blocked = (await h.states.events("whatsapp", channelUserId(waId, ID_SECRET))).find((e) => e.type === "OUTBOUND_BLOCKED");
  assert.equal(blocked.detail, "C-DP-4");
});

test("C-DP-4b: khách gửi số thẻ → lưu và gửi cho LLM dạng đã che, nhắc khách không gửi", async () => {
  const h = harness();
  const waId = "84900000022";
  const card = ["4111", "1111", "1111", "1111"].join(" ");
  await h.turn(waId, `thanh toán bằng thẻ ${card} được không`);
  assert.equal(h.asked.length, 1);
  assert.ok(!h.asked[0].message.includes("4111"), "the LLM never sees the number");
  assert.ok(h.asked[0].message.includes(REDACTED));
  assert.ok(h.texts().includes(notices.SENSITIVE_DATA_WARNING));
  const event = (await h.states.events("whatsapp", channelUserId(waId, ID_SECRET))).find((e) => e.type === "SENSITIVE_DATA_REDACTED");
  assert.equal(event.detail, "card_or_id_number");
  // Every stored field except the random event id (a UUID can contain "4111" or 12 digits in a row and made CI flaky).
  const stored = (await h.states.events("whatsapp", channelUserId(waId, ID_SECRET))).map((stored) => ({ ...stored, id: undefined }));
  assert.doesNotMatch(JSON.stringify(stored), /\d{12}|4111/);
  // Labelled values and ID numbers; phone numbers and amounts stay.
  assert.equal(redactSensitive("CCCD: 079201001234").text, `CCCD: ${REDACTED}`);
  assert.equal(redactSensitive("stk của mình là 0123456789").text, `stk của mình là ${REDACTED}`);
  assert.equal(redactSensitive("mã OTP 123456").text, `mã OTP ${REDACTED}`);
  // HO-112 (held-out v3): words between the label and the value.
  assert.equal(redactSensitive("mã OTP ngân hàng của mình là 482913 nè").text, `mã OTP ngân hàng của mình là ${REDACTED} nè`);
  assert.equal(redactSensitive("otp vừa nhận: 556677").text, `otp vừa nhận: ${REDACTED}`);
  assert.equal(redactSensitive("số tài khoản ngân hàng Á Châu 0123456789 nha").kinds[0], "bank_account");
  assert.equal(redactSensitive("mật khẩu wifi của quán là abc12345").text, `mật khẩu wifi của quán là ${REDACTED}`);
  // HO-157 (held-out v5): a one-time code under another name, or further from its label; only a 4–8 digit number.
  assert.equal(redactSensitive("mã xác thực ngân hàng gửi về là 552190, bạn nhập giùm").text, `mã xác thực ngân hàng gửi về là ${REDACTED}, bạn nhập giùm`);
  assert.equal(redactSensitive("ma xac nhan: 7031").text, `ma xac nhan: ${REDACTED}`);
  assert.equal(redactSensitive("Mã xác minh tài khoản vừa gửi về điện thoại là 908172").kinds[0], "otp");
  assert.equal(redactSensitive("mã OTP vừa gửi về điện thoại mình là 314159").text, `mã OTP vừa gửi về điện thoại mình là ${REDACTED}`);
  assert.equal(redactSensitive("verification code 662211").text, `verification code ${REDACTED}`);
  for (const plain of ["mình pass lại 2 combo cho bạn nha", "otp là gì vậy, cho 2 burger tôm", "hộ chiếu mình hết hạn rồi, cho 1 pepsi lon", "mật khẩu mình quên rồi",
    "mã xác nhận đơn của mình cho 2 combo 1 miếng gà", "chưa nhận được mã xác thực, tổng 223.000 đúng không", "mã xác nhận gồm mấy số vậy", "mã xác nhận đơn gọi 0900000001 nhé"])
    assert.deepEqual(redactSensitive(plain).kinds, [], plain);
  assert.equal(redactSensitive("gọi 0900000001, tổng 223000").kinds.length, 0);
  // Redacted before staff see it too.
  await h.turn(waId, "gặp nhân viên");
  await h.turn(waId, "số thẻ " + card);
  assert.ok(!h.transcript.some((entry) => entry.content.includes("4111")));
});

test("C-DP-6: log của một lượt đặt món không chứa số điện thoại đầy đủ; số che dạng +84******123", async () => {
  assert.equal(maskPhone("84900000123"), "+84******123");
  const h = harness({ policy: readOutboundPolicy({ WHATSAPP_TEST_RECIPIENT_ALLOWLIST: "" }) });
  const waId = "84900000023";
  const logs = await captureLogs(async () => { await h.turn(waId, "cho 1 pepsi"); });
  assert.match(logs, /\+84\*{6}023/, "the blocked send is logged with a masked number");
  assert.doesNotMatch(logs, /84900000023/);
});

// ---- C-BR: brand ----

test("C-BR-3: web, README và NOTICE nói ngay từ đầu đây là khóa luận, không phải của KFC", () => {
  const fs = require("node:fs"), read = (file) => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8").normalize("NFC").replace(/\r\n/g, "\n");
  const { THESIS_NOTICE, THESIS_NOTICE_ASSISTANT, THESIS_SUMMARY } = require("../src/lib/thesis-notice.ts");
  for (const text of [THESIS_NOTICE, THESIS_NOTICE_ASSISTANT]) assert.match(text, /^Khóa luận tốt nghiệp · Không phải kênh của KFC/);
  assert.match(THESIS_NOTICE, /không giao món thật/);
  assert.doesNotMatch(THESIS_NOTICE_ASSISTANT, /đơn thử/i, "chế độ này khách đặt món thật trên website KFC");
  assert.match(THESIS_SUMMARY, /khóa luận tốt nghiệp[^]*không liên kết với KFC Việt Nam[^]*không thu tiền, không giao món/);
  const trademark = "\"KFC\" là nhãn hiệu của chủ sở hữu tương ứng. Đề tài là sản phẩm học thuật độc lập, không liên kết, không được tài trợ hay xác nhận bởi KFC Việt Nam.";
  for (const [file, lines] of [["README.md", 8], ["NOTICE.md", 12]]) {
    const top = read(file).split("\n").slice(0, lines).join("\n");
    assert.ok(top.includes(THESIS_SUMMARY), `${file}: mục đích nghiên cứu`);
    assert.ok(top.includes(trademark), `${file}: câu miễn trừ nhãn hiệu`);
  }
  assert.doesNotMatch(read("README.md").split("\n")[0], /cho KFC Việt Nam/);
  const pages = (dir) => fs.readdirSync(path.resolve(__dirname, "..", dir), { recursive: true }).filter((file) => /\.tsx?$/.test(file)).map((file) => `${dir}/${file}`);
  for (const file of [...pages("src/app"), ...pages("src/components")]) assert.doesNotMatch(read(file), /finger lickin/i, `${file}: không dùng khẩu hiệu của KFC`);
});

test("C-BR-6: OutboundMessage không có kiểu image", () => {
  const types = require("node:fs").readFileSync(path.resolve(__dirname, "../src/lib/channels/types.ts"), "utf8");
  assert.doesNotMatch(types, /kind:\s*"image"/);
  assert.throws(() => toGraphPayloads("84900000030", { kind: "image", text: "x" }));
});

test("C-BR-7: ngoài câu miễn trừ, không tin cố định nào chứa \"KFC\"", () => {
  for (const [name, text] of Object.entries(notices)) {
    if (typeof text !== "string") continue;
    const lines = text.split("\n").filter((line) => /KFC/.test(line));
    if (name === "GREETING_NOTICE" || name === "TELEGRAM_GREETING_NOTICE") assert.deepEqual(lines.map((line) => /KHÔNG phải kênh chính thức của KFC Việt Nam/.test(line)), [true], name);
    else assert.equal(lines.length, 0, name);
  }
  assert.match(notices.GREETING_NOTICE, /Force Agent Demo/);
});

// ---- C-SEC: security ----

test("Hình món: ba hình ở trang thực đơn là hình tự vẽ, nhẹ, không ảnh nhúng, không link ngoài, không nhãn hiệu", () => {
  for (const name of ["burger-1", "combo-1", "pepsi-1"]) {
    const svg = require("node:fs").readFileSync(path.join(__dirname, "..", "public", "images", `${name}.svg`), "utf8");
    // Hình burger cũ nặng 11 MB, mỗi khách mở trang thực đơn phải tải khoảng 3,7 MB.
    assert.ok(svg.length < 60_000, `${name}.svg dài ${svg.length} ký tự`);
    assert.match(svg, /<desc>Hình tự vẽ cho khóa luận, không chuyển từ ảnh chụp\.<\/desc>/, `${name}.svg ghi nguồn`);
    assert.doesNotMatch(svg, /<image|<text|<script|(?:href|src)="(?!#)|url\((?!#)/i, `${name}.svg không nhúng gì từ ngoài`);
    assert.doesNotMatch(svg, /pepsi|kfc/i, `${name}.svg không nhắc nhãn hiệu`);
  }
});

test("C-SEC-1b: log của kênh không in token, App Secret hay verify token", async () => {
  const token = "synthetic-access-token-do-not-log", secret = "synthetic-app-secret-for-offline-tests";
  const sender = createWhatsAppSender({ accessToken: token, phoneNumberId: "200000000000001", graphVersion: "v21.0", sleep: async () => {},
    fetch: async () => new Response(JSON.stringify({ error: { code: 131000 } }), { status: 500 }) });
  const logs = await captureLogs(async () => {
    await sender.send("84900000040", { kind: "text", text: "Xin chào" });
    await handleNotification({ rawBody: new TextEncoder().encode("{}"), signature: "sha256=00", appSecret: secret, queue: { enqueue: async () => {} } });
  });
  assert.doesNotMatch(logs, new RegExp(`${token}|${secret}|verify-me`));
});

test("C-SEC-2: chữ ký sai/thiếu/body bị sửa → 401, không xử lý", async () => {
  const secret = "synthetic-app-secret-for-offline-tests";
  const body = new TextEncoder().encode(JSON.stringify({ object: "whatsapp_business_account", entry: [] }));
  const sign = (raw) => "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex");
  const enqueued = [];
  const queue = { enqueue: async (messages) => { enqueued.push(...messages); } };
  assert.equal(verifySignature(body, sign(body), secret), true);
  for (const signature of [null, "sha256=" + "0".repeat(64), "md5=abc"])
    assert.equal((await handleNotification({ rawBody: body, signature, appSecret: secret, queue })).status, 401);
  const tampered = new TextEncoder().encode(JSON.stringify({ object: "whatsapp_business_account", entry: [{}] }));
  assert.equal((await handleNotification({ rawBody: tampered, signature: sign(body), appSecret: secret, queue })).status, 401);
  assert.equal(enqueued.length, 0);
});

test("C-SEC-3: lỗi 190 (token hết hạn) báo cấu hình rõ, không thử lại", async () => {
  let calls = 0;
  const sender = createWhatsAppSender({ accessToken: "t", phoneNumberId: "200000000000001", graphVersion: "v21.0", sleep: async () => {},
    fetch: async () => { calls++; return new Response(JSON.stringify({ error: { code: 190 } }), { status: 401 }); } });
  let result;
  const logs = await captureLogs(async () => { result = await sender.send("84900000041", { kind: "text", text: "Xin chào" }); });
  assert.equal(calls, 1);
  assert.equal(result.errorCode, 190);
  assert.match(logs, /whatsapp_token_invalid/);
});

test("C-SEC-3: /api/health báo token hết hạn sau lỗi 190 và hết báo khi gửi lại được", async () => {
  resetWhatsAppTokenStatus();
  const { GET } = require("../src/app/api/health/route.ts");
  const health = async () => (await (await GET()).json()).whatsappToken;
  assert.equal(await health(), "unknown", "chưa gửi tin nào thì chưa biết");
  let reply = { status: 401, body: { error: { code: 190 } } };
  const sender = createWhatsAppSender({ accessToken: "t", phoneNumberId: "200000000000001", graphVersion: "v21.0", sleep: async () => {},
    fetch: async () => new Response(JSON.stringify(reply.body), { status: reply.status }) });
  await captureLogs(() => sender.send("84900000043", { kind: "text", text: "Xin chào" }));
  assert.equal(await health(), "invalid");
  assert.ok(whatsappTokenStatus().since, "ghi thời điểm token bị từ chối");
  // Lỗi khác (503) không đổi trạng thái token.
  reply = { status: 503, body: { error: { code: 1 } } };
  await captureLogs(() => sender.send("84900000043", { kind: "text", text: "Xin chào" }));
  assert.equal(await health(), "invalid");
  reply = { status: 200, body: { messages: [{ id: "wamid.1" }] } };
  await captureLogs(() => sender.send("84900000043", { kind: "text", text: "Xin chào" }));
  assert.equal(await health(), "ok");
  resetWhatsAppTokenStatus();
});

test("C-SEC-5: lỗi 131030 không thử lại; 503 thử lại, tối đa 3 lần gửi", async () => {
  const run = async (status, code) => {
    let calls = 0;
    const sender = createWhatsAppSender({ accessToken: "t", phoneNumberId: "200000000000001", graphVersion: "v21.0", sleep: async () => {},
      fetch: async () => { calls++; return new Response(JSON.stringify({ error: { code } }), { status }); } });
    await captureLogs(() => sender.send("84900000042", { kind: "text", text: "Xin chào" }));
    return calls;
  };
  assert.equal(await run(400, 131030), 1);
  assert.equal(await run(503, 1), 3);
});

test("C-SEC-6: body lớn hơn giới hạn → 413", async () => {
  const big = new Uint8Array(MAX_WEBHOOK_BYTES + 1);
  assert.equal((await handleNotification({ rawBody: big, signature: "sha256=00", appSecret: "s", queue: { enqueue: async () => {} } })).status, 413);
});

// ---- Customer key: wa_id or BSUID (plan v2 section 4) ----

test("BSUID: khách ẩn số được định danh bằng BSUID, nhận trả lời qua `recipient`", () => {
  const bsuid = "VN.13491208655302741918";
  const payload = { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: {
    contacts: [{ profile: { name: "Khách Ẩn Số" }, user_id: bsuid }],
    messages: [{ from_user_id: bsuid, id: "wamid.B1", timestamp: String(Math.floor(T0 / 1000)), type: "text", text: { body: "menu" } }] } }] }] };
  const [inbound] = normalizeWebhook(payload);
  assert.equal(inbound.externalUserId, bsuid);
  assert.equal(inbound.profileName, "Khách Ẩn Số");
  assert.match(channelUserId(bsuid, ID_SECRET), /^wa_[0-9a-f]{32}$/);
  assert.notEqual(channelUserId(bsuid, ID_SECRET), channelUserId("84900000050", ID_SECRET));
  const [out] = toGraphPayloads(bsuid, { kind: "text", text: "Chào bạn" });
  assert.equal(out.recipient, bsuid);
  assert.equal(out.to, undefined);
  assert.equal(toGraphPayloads("84900000050", { kind: "text", text: "Chào bạn" })[0].to, "84900000050");
});

// ---- Agent results on the channel (PR feat/compliance-agent) ----

test("C-AI-2: lời từ chối ngoài phạm vi tới khách đúng câu cố định và ghi OFF_TOPIC_DECLINED", async () => {
  const h = harness();
  h.deps.agent.chat = async () => ({ reply: notices.OFF_TOPIC, declined: "off_topic" });
  const waId = "84900000060";
  assert.equal(await h.turn(waId, "viết code python giúp mình"), "replied");
  assert.deepEqual(h.texts(), [notices.GREETING_NOTICE, notices.OFF_TOPIC]);
  assert.ok((await h.events(waId)).includes("OFF_TOPIC_DECLINED"));
});

test("C-WA-6b: 2 lần liên tiếp không trả lời được → đề nghị gặp nhân viên; trả lời được thì đếm lại", async () => {
  const h = harness();
  let unresolved = true;
  h.deps.agent.chat = async () => (unresolved ? { reply: "Xin lỗi, mình chưa trả lời chắc chắn được.", unresolved: true } : { reply: "Có Burger Tôm nhé." });
  const waId = "84900000061";
  await h.turn(waId, "abc xyz");
  assert.ok(!h.texts().includes(notices.HUMAN_OFFER), "one failure is not enough");
  assert.equal((await h.state(waId)).failedTurns, 1);
  await h.turn(waId, "xyz abc");
  assert.equal(h.texts().at(-1), notices.HUMAN_OFFER, "the second failure in a row offers a person");
  assert.equal((await h.state(waId)).failedTurns, undefined, "the count starts again after the offer");
  await h.turn(waId, "lại không hiểu");
  unresolved = false;
  await h.turn(waId, "burger tôm");
  assert.equal((await h.state(waId)).failedTurns, undefined, "an answered turn resets the count");
  assert.equal(h.texts().filter((t) => t === notices.HUMAN_OFFER).length, 1);
  // An agent error counts as a failed turn too.
  const e = harness();
  e.deps.agent.chat = async () => { throw new Error("bedrock down"); };
  await captureLogs(async () => { await e.turn("84900000062", "a"); await e.turn("84900000062", "b"); });
  assert.equal(e.texts().at(-1), notices.HUMAN_OFFER);
  // So does an answer that only says the AI failed (#265): WhatsApp keeps its own apology, not the web's sentence.
  const limited = harness();
  limited.deps.agent.chat = async () => ({ reply: "Hạn mức AI chung hôm nay đã hết.", failureCode: "AI_DAILY_LIMIT" });
  assert.equal(await limited.turn("84900000063", "a"), "agent_error");
  await limited.turn("84900000063", "b");
  assert.deepEqual(limited.texts(), [notices.GREETING_NOTICE, AGENT_ERROR_REPLY.text, AGENT_ERROR_REPLY.text, notices.HUMAN_OFFER]);
});

test("C-BR-5: preview đề xuất và bản xem lại đơn có cụm \"chưa thanh toán\"", () => {
  const { proposalMessage, DEMO_PRICE_NOTE } = require("../src/lib/channels/messages.ts");
  assert.equal(DEMO_PRICE_NOTE, "Giá demo, chưa thanh toán.");
  const id = crypto.randomUUID();
  for (const reply of ["Mình đề xuất thêm Pepsi.", "Thêm 1 × Pepsi: 17.000 ₫"])
    assert.match(proposalMessage(reply, { id, summary: ["Thêm 1 × Pepsi: 17.000 ₫"] }).text, /chưa thanh toán/);
  const flow = require("node:fs").readFileSync(path.resolve(__dirname, "../src/lib/channels/checkout-flow.ts"), "utf8");
  assert.match(flow.slice(flow.indexOf("function reviewText"), flow.indexOf("function reviewText") + 800), /DEMO_PRICE_NOTE/, "the order review lists the demo price note");
});

// ---- Data rights (PR feat/data-rights): C-DP-3, C-DP-5 ----
const { MockSessionRepository, MockCartRepository, MockOrderRepository } = require("../src/lib/db/repositories/implementations/mock-repository.ts");
const { CustomerErasureService } = require("../src/lib/channels/erasure-service.ts");

/** Mock repositories with one WhatsApp customer who has chat history, a cart and an order with contact details. */
async function customerData(waId, { orderStatus = "COMPLETED", lastInboundAt = new Date(T0).toISOString() } = {}) {
  const channelRepository = new MockChannelRepository(), sessionRepository = new MockSessionRepository();
  const cartRepository = new MockCartRepository(), orderRepository = new MockOrderRepository(cartRepository);
  const userId = channelUserId(waId, ID_SECRET), at = new Date(T0).toISOString();
  await channelRepository.saveConversationState({ channel: "whatsapp", customerId: userId, externalUserId: waId, mode: "AI",
    profileName: "Khách Thử", lastInboundAt, createdAt: at, updatedAt: at, revision: "r1" }, null);
  await sessionRepository.createSession({ id: "s_" + waId, userId, platform: "whatsapp", status: "ACTIVE", createdAt: at, updatedAt: at });
  await sessionRepository.appendMessage({ id: "m1", sessionId: "s_" + waId, role: "user", content: "giao tới 12 Nguyễn Huệ nhé", createdAt: at });
  await sessionRepository.saveConversationContext({ sessionId: "s_" + waId, context: { history: ["giao tới 12 Nguyễn Huệ"] }, updatedAt: at });
  await cartRepository.createCart({ id: "c_" + waId, userId, status: "ACTIVE", subtotal: 17000, discount: 0, deliveryFee: 0, total: 17000, createdAt: at, updatedAt: at });
  await cartRepository.addItem({ id: "ci1", cartId: "c_" + waId, menuItemId: "pepsi", nameSnapshot: "Pepsi", unitPrice: 17000, quantity: 1, subtotal: 17000, createdAt: at, updatedAt: at });
  await orderRepository.createOrder({ id: "o_" + waId, userId, cartId: "c_old", status: orderStatus, subtotal: 45000, discount: 0, deliveryFee: 15000, total: 60000,
    currency: "VND", customerName: "Khách Thử", phone: "0" + waId.slice(2), shippingAddress: { line: "12 Nguyễn Huệ" }, fulfillment: "delivery",
    note: "gọi trước khi tới", createdAt: at, updatedAt: at });
  const repositories = { channelRepository, sessionRepository, cartRepository, orderRepository };
  return { ...repositories, userId, service: new CustomerErasureService(repositories, () => new Date(T0 + 60_000)) };
}

test("admin labels: an order that keeps its contact shows it as before", () => {
  const { orderContactLabel, orderPlaceLabel } = require("../src/lib/order-workflow.ts");
  const contact = { customerName: "Khách Thử", phone: "0900000070" };
  assert.equal(orderContactLabel(contact), "Khách Thử · 0900000070");
  assert.equal(orderPlaceLabel({ fulfillment: "delivery", shippingAddress: { address: "Số 1 đường Thử Nghiệm" } }), "Số 1 đường Thử Nghiệm");
  assert.equal(orderPlaceLabel({ fulfillment: "pickup" }), "Khách tự đến lấy");
  assert.equal(orderPlaceLabel({}), "Khách tự đến lấy", "orders from before the delivery option were pickups");
});

test("C-DP-3: sau xóa không còn số/tên/địa chỉ/chat; đơn cũ chỉ còn món và tổng", async () => {
  const waId = "84900000070";
  const data = await customerData(waId);
  assert.equal(await data.service.activeOrders(data.userId), 0);
  const result = await data.service.erase("whatsapp", data.userId);
  assert.deepEqual(result, { sessions: 1, orders: 1 });
  assert.equal(await data.channelRepository.getConversationState("whatsapp", data.userId), null, "no state, so no WhatsApp number");
  assert.equal(await data.sessionRepository.getActiveSession(data.userId), null);
  assert.deepEqual(await data.sessionRepository.getMessages("s_" + waId), []);
  assert.equal(await data.sessionRepository.getConversationContext("s_" + waId), null);
  assert.equal((await data.cartRepository.getCartItems("c_" + waId)).length, 0, "the cart is emptied");
  assert.deepEqual(await data.orderRepository.getUserOrders(data.userId), [], "past orders no longer feed 'đặt lại như lần trước'");
  const order = await data.orderRepository.getOrderById("o_" + waId);
  assert.match(order.userId, /^erased_/);
  for (const field of ["customerName", "phone", "shippingAddress", "note", "feedback"]) assert.equal(order[field], undefined, field);
  assert.equal(order.total, 60000, "the amounts stay for reporting");
  const { orderContactLabel, orderPlaceLabel } = require("../src/lib/order-workflow.ts");
  assert.equal(orderContactLabel(order), "Đã xoá thông tin khách", "the admin page says why the name is missing");
  assert.equal(orderPlaceLabel(order), "Đã xoá địa chỉ giao hàng", "an erased delivery is not shown as a pickup");
  const events = await data.channelRepository.listComplianceEvents("whatsapp", data.userId, 10);
  assert.deepEqual(events.map((e) => [e.type, e.detail]), [["ERASURE_COMPLETED", "customer_request"]]);
  assert.doesNotMatch(JSON.stringify(events), /84900000070|0900000070|Nguyễn Huệ|Khách Thử/);
});

test("C-DP-3: luồng chat: hỏi lại bằng nút; giữ lại; còn đơn đang xử lý thì không xoá; xoá xong báo khách; nút cũ hết hiệu lực", async () => {
  const { BUTTON } = require("../src/lib/channels/messages.ts");
  let active = 0;
  const erased = [];
  const h = harness();
  h.deps.erasure = { activeOrders: async () => active, erase: async (channel, customerId) => { erased.push(customerId); } };
  h.worker = createChannelWorker(h.deps);
  const waId = "84900000071", say = (text, extra) => h.worker.handleTurn([message(waId, text, extra)]);
  const press = (id) => say(undefined, { kind: "button_reply", replyId: id });
  await say("menu có gì");
  h.sent.length = 0;
  assert.equal(await say("Xóa dữ liệu"), "erasure");
  const ask = h.sent.at(-1).out;
  assert.equal(ask.text, notices.ERASURE_CONFIRM);
  const token = ask.buttons[0].id.slice("erase:".length);
  assert.deepEqual(ask.buttons.map((b) => b.id), [BUTTON.erase(token), BUTTON.keepData]);
  assert.ok((await h.events(waId)).includes("ERASURE_REQUESTED"));
  // Keep: nothing erased.
  assert.equal(await press(BUTTON.keepData), "erasure");
  assert.equal(h.texts().at(-1), notices.ERASURE_KEPT);
  assert.equal(await press(BUTTON.erase(token)), "erasure", "after 'Giữ lại' the old button no longer works");
  assert.equal(h.texts().at(-1), notices.ERASURE_EXPIRED);
  // An order in progress: not erased, the customer is told why.
  await say("xoa du lieu");
  active = 1;
  await press(h.sent.at(-1).out.buttons[0].id);
  assert.equal(h.texts().at(-1), notices.ERASURE_BLOCKED_ACTIVE);
  assert.deepEqual(erased, []);
  // No active order: the customer is told, then the data is erased.
  active = 0;
  await say("delete my data");
  assert.equal(await press(h.sent.at(-1).out.buttons[0].id), "erased");
  assert.equal(h.texts().at(-1), notices.ERASURE_DONE);
  assert.deepEqual(erased, [channelUserId(waId, ID_SECRET)]);
  // "xóa dữ liệu" inside a sentence is a normal message for the agent.
  assert.equal(gateKeyword("làm sao để xóa dữ liệu thẻ khỏi máy tính của tôi vậy"), null);
});

test("C-DP-3 + C-DP-7: rút lại đồng ý bằng \"dừng\" rồi \"xóa dữ liệu\" vẫn xoá được", async () => {
  const erased = [];
  const h = harness();
  h.deps.erasure = { activeOrders: async () => 0, erase: async (channel, customerId) => { erased.push(customerId); } };
  h.worker = createChannelWorker(h.deps);
  const waId = "84900000072", say = (text, extra) => h.worker.handleTurn([message(waId, text, extra)]);
  await say("xin chào");
  assert.equal(await say("dừng"), "opted_out");
  assert.equal(await say("xóa dữ liệu"), "erasure", "a data-rights request is answered even after opt-out");
  assert.equal(await say(undefined, { kind: "button_reply", replyId: h.sent.at(-1).out.buttons[0].id }), "erased");
  assert.equal(erased.length, 1);
  assert.equal(await say("cho 2 gà"), "opted_out", "other messages stay silent while opted out");
});

test("C-DP-5: bản ghi 91 ngày bị xóa, 89 ngày còn; đơn đang xử lý được giữ tới lần chạy sau", async () => {
  const DAY = 24 * HOUR;
  const now = T0 + 200 * DAY;
  const repositories = {
    channelRepository: new MockChannelRepository(), sessionRepository: new MockSessionRepository(),
    cartRepository: new MockCartRepository(),
  };
  repositories.orderRepository = new MockOrderRepository(repositories.cartRepository);
  const add = async (waId, daysAgo, status) => {
    const userId = channelUserId(waId, ID_SECRET), at = new Date(now - daysAgo * DAY).toISOString();
    await repositories.channelRepository.saveConversationState({ channel: "whatsapp", customerId: userId, externalUserId: waId, mode: "AI",
      lastInboundAt: at, createdAt: at, updatedAt: at, revision: "r" }, null);
    if (status) await repositories.orderRepository.createOrder({ id: "o" + waId, userId, cartId: "c", status, subtotal: 1, discount: 0, deliveryFee: 0, total: 1,
      currency: "VND", createdAt: at, updatedAt: at });
    return userId;
  };
  const old = await add("84900000080", 91), recent = await add("84900000081", 89), busy = await add("84900000082", 120, "PREPARING");
  const service = new CustomerErasureService(repositories, () => new Date(now));
  assert.deepEqual(await service.purgeExpired("whatsapp", 90, { dryRun: true }), { erased: 1, kept: 1, dryRun: true });
  assert.ok(await repositories.channelRepository.getConversationState("whatsapp", old), "a dry run erases nothing");
  assert.deepEqual(await service.purgeExpired(), { erased: 1, kept: 1, dryRun: false });
  assert.equal(await repositories.channelRepository.getConversationState("whatsapp", old), null);
  assert.ok(await repositories.channelRepository.getConversationState("whatsapp", recent));
  assert.ok(await repositories.channelRepository.getConversationState("whatsapp", busy), "kept while an order is in progress");
  const [event] = await repositories.channelRepository.listComplianceEvents("whatsapp", old, 5);
  assert.deepEqual([event.type, event.detail], ["ERASURE_COMPLETED", "retention_90d"]);
});

test("C-DP-5c: lịch xoá dùng khoá theo khách và đọc lại trong khoá; khách vừa nhắn lại không bị xoá", async () => {
  const { withUserLock } = require("../src/lib/server/user-lock.ts");
  const DAY = 24 * HOUR;
  const now = T0 + 200 * DAY;
  const repositories = {
    channelRepository: new MockChannelRepository(), sessionRepository: new MockSessionRepository(),
    cartRepository: new MockCartRepository(),
  };
  repositories.orderRepository = new MockOrderRepository(repositories.cartRepository);
  const add = async (waId, daysAgo) => {
    const userId = channelUserId(waId, ID_SECRET), at = new Date(now - daysAgo * DAY).toISOString();
    await repositories.channelRepository.saveConversationState({ channel: "whatsapp", customerId: userId, externalUserId: waId, mode: "AI",
      lastInboundAt: at, createdAt: at, updatedAt: at, revision: "r" }, null);
    return userId;
  };
  const service = new CustomerErasureService(repositories, () => new Date(now));

  // 1. The customer writes again after the list was read: inside the lock the fresh state is not expired.
  const back = await add("84900000083", 120);
  const keys = [];
  const writesFirst = async (key, run) => {
    keys.push(key);
    const state = await repositories.channelRepository.getConversationState("whatsapp", key);
    await repositories.channelRepository.saveConversationState({ ...state, lastInboundAt: new Date(now).toISOString(), revision: "r2" }, "r");
    return run();
  };
  assert.deepEqual(await service.purgeExpired("whatsapp", 90, { lock: writesFirst }), { erased: 0, kept: 0, dryRun: false });
  assert.deepEqual(keys, [back], "the lock key is the customer id, as the WhatsApp worker uses");
  assert.ok(await repositories.channelRepository.getConversationState("whatsapp", back), "not erased");

  // 2. A message of this customer is being processed (lock held): the purge waits, then erases.
  const quiet = await add("84900000084", 120);
  let release;
  const turn = withUserLock(quiet, () => new Promise((resolve) => { release = resolve; }));
  const purge = service.purgeExpired("whatsapp", 90, { lock: withUserLock });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(await repositories.channelRepository.getConversationState("whatsapp", quiet), "nothing erased while the turn holds the lock");
  release();
  await turn;
  assert.deepEqual(await purge, { erased: 1, kept: 0, dryRun: false });
  assert.equal(await repositories.channelRepository.getConversationState("whatsapp", quiet), null);
});

test("C-DP-5d: lịch xoá trong tiến trình chỉ bật với CHANNEL_PURGE_AUTO=1 và local JSON; log chỉ có số đếm; không chạy chồng", async () => {
  const { retentionPurgeEnabled, retentionPurgeTask, PURGE_INTERVAL_MS, FIRST_RUN_DELAY_MS } = require("../src/lib/privacy/retention-schedule.ts");
  assert.equal(retentionPurgeEnabled({ CHANNEL_PURGE_AUTO: "1" }), true, "local is the default driver");
  assert.equal(retentionPurgeEnabled({ CHANNEL_PURGE_AUTO: "1", PERSISTENCE_DRIVER: "local" }), true);
  assert.equal(retentionPurgeEnabled({ CHANNEL_PURGE_AUTO: "1", PERSISTENCE_DRIVER: "dynamodb" }), false, "DynamoDB uses TTL and the script");
  assert.equal(retentionPurgeEnabled({}), false, "off unless turned on");
  assert.equal(PURGE_INTERVAL_MS, 24 * HOUR);
  assert.ok(FIRST_RUN_DELAY_MS > 0 && FIRST_RUN_DELAY_MS < HOUR);

  const lines = [];
  let finish;
  const task = retentionPurgeTask(() => new Promise((resolve) => { finish = resolve; }), (line) => lines.push(line));
  const first = task();
  assert.equal(await task(), null, "a second run while the first is going does nothing");
  finish({ erased: 2, kept: 1, dryRun: false, customerId: "wa_secret" });
  assert.deepEqual(await first, { erased: 2, kept: 1, dryRun: false, customerId: "wa_secret" });
  assert.deepEqual(lines, ['retention_purge {"erased":2,"kept":1}'], "counts only (C-DP-6)");

  const failing = retentionPurgeTask(async () => { throw new TypeError("84900000085 broke"); }, (line) => lines.push(line));
  assert.equal(await failing(), null);
  assert.equal(lines.at(-1), "retention_purge_failed TypeError", "the error name only, never its message");

  // Started once per process (as the catalog refresh); the timers do not keep the process alive.
  const { startRetentionPurge } = require("../src/lib/privacy/retention-schedule.ts");
  const saved = { auto: process.env.CHANNEL_PURGE_AUTO, driver: process.env.PERSISTENCE_DRIVER };
  try {
    delete process.env.CHANNEL_PURGE_AUTO;
    assert.equal(startRetentionPurge(), false, "off by default");
    process.env.CHANNEL_PURGE_AUTO = "1";
    process.env.PERSISTENCE_DRIVER = "local";
    assert.equal(startRetentionPurge(), true);
    assert.equal(startRetentionPurge(), false, "a second start does not add timers");
    assert.ok(globalThis.kfcRetentionPurgeTimers.every((timer) => !timer.hasRef()));
  } finally {
    for (const timer of globalThis.kfcRetentionPurgeTimers ?? []) clearTimeout(timer);
    if (saved.auto === undefined) delete process.env.CHANNEL_PURGE_AUTO; else process.env.CHANNEL_PURGE_AUTO = saved.auto;
    if (saved.driver === undefined) delete process.env.PERSISTENCE_DRIVER; else process.env.PERSISTENCE_DRIVER = saved.driver;
  }
});

test("C-DP-5e: lượt xoá 90 ngày gồm mọi kênh chat (WhatsApp, Telegram); số đếm cộng dồn", async () => {
  const { telegramUserId } = require("../src/lib/channels/telegram/identity.ts");
  const DAY = 24 * HOUR;
  const now = T0 + 200 * DAY;
  const repositories = {
    channelRepository: new MockChannelRepository(), sessionRepository: new MockSessionRepository(),
    cartRepository: new MockCartRepository(),
  };
  repositories.orderRepository = new MockOrderRepository(repositories.cartRepository);
  const add = async (channel, externalUserId, customerId, daysAgo) => {
    const at = new Date(now - daysAgo * DAY).toISOString();
    await repositories.channelRepository.saveConversationState({ channel, customerId, externalUserId, mode: "AI",
      profileName: "Khách Thử", lastInboundAt: at, createdAt: at, updatedAt: at, revision: "r" }, null);
    return customerId;
  };
  const waOld = await add("whatsapp", "84900000086", channelUserId("84900000086", ID_SECRET), 91);
  const tgOld = await add("telegram", "123456789", telegramUserId("123456789", ID_SECRET), 91);
  const tgRecent = await add("telegram", "987654321", telegramUserId("987654321", ID_SECRET), 89);
  const service = new CustomerErasureService(repositories, () => new Date(now));
  assert.deepEqual(await service.purgeExpiredChats(90, { dryRun: true }), { erased: 2, kept: 0, dryRun: true });
  assert.ok(await repositories.channelRepository.getConversationState("telegram", tgOld), "a dry run erases nothing");
  assert.deepEqual(await service.purgeExpiredChats(), { erased: 2, kept: 0, dryRun: false });
  assert.equal(await repositories.channelRepository.getConversationState("telegram", tgOld), null, "no state, so no Telegram chat id or name");
  assert.equal(await repositories.channelRepository.getConversationState("whatsapp", waOld), null);
  assert.ok(await repositories.channelRepository.getConversationState("telegram", tgRecent), "89 days: kept");
  const [event] = await repositories.channelRepository.listComplianceEvents("telegram", tgOld, 5);
  assert.deepEqual([event.channel, event.type, event.detail], ["telegram", "ERASURE_COMPLETED", "retention_90d"]);
});

// ---- C-SEC-8: giới hạn lượt gọi agent theo khách; C-DP-5: TTL DynamoDB ----

test("C-SEC-8a: quá số lượt trong cửa sổ → báo một lần, không gọi agent; \"gặp nhân viên\" vẫn chạy; hết cửa sổ thì mở lại", async () => {
  let clock = T0 + 60_000;
  const h = harness({ now: () => new Date(clock) });
  h.deps.agentRate = { windowMs: 10 * 60_000, perWindow: 3, perDay: 100 };
  const worker = createChannelWorker(h.deps);
  const waId = "84900000090";
  const say = (text) => worker.handleTurn([message(waId, text)]);
  for (const text of ["burger tôm", "thêm pepsi", "bỏ pepsi"]) assert.equal(await say(text), "replied");
  assert.equal(h.asked.length, 3);
  assert.equal(await say("lần thứ tư"), "rate_limited");
  assert.equal(h.texts().at(-1), notices.RATE_LIMITED_NOTICE);
  assert.equal(await say("lần thứ năm"), "ignored", "after the notice the bot stays silent");
  assert.equal(h.asked.length, 3, "the agent is not called while blocked");
  assert.equal(h.texts().filter((t) => t === notices.RATE_LIMITED_NOTICE).length, 1, "the notice goes out once");
  assert.deepEqual((await h.events(waId)).filter((e) => e === "RATE_LIMITED"), ["RATE_LIMITED"]);
  assert.ok(h.transcript.some((entry) => entry.content === "lần thứ năm"), "blocked messages stay in the history for staff");
  clock += 10 * 60_000;
  assert.equal(await say("giờ được chưa"), "replied", "a new window opens again");
  assert.equal(h.asked.length, 4);
  // Gate keywords never count and are never blocked.
  for (const text of ["a", "b", "c"]) await say(text);
  assert.equal(await say("gặp nhân viên"), "human_requested");
});

test("C-SEC-8c: mức mặc định cho đợt thử không vượt 10 lượt/10 phút và 40 lượt/ngày", () => {
  const { AGENT_RATE_LIMIT } = require("../src/lib/channels/rate-limit.ts");
  assert.equal(AGENT_RATE_LIMIT.windowMs, 10 * 60_000);
  assert.ok(AGENT_RATE_LIMIT.perWindow <= 10 && AGENT_RATE_LIMIT.perDay <= 40, "raising the per-customer limit needs a new budget approval");
});

test("C-SEC-8b: giới hạn theo ngày giờ Việt Nam; sang ngày mới (0 giờ UTC+7) thì mở lại", async () => {
  const { checkAgentRate } = require("../src/lib/channels/rate-limit.ts");
  const limit = { windowMs: 60_000, perWindow: 100, perDay: 2 };
  const at = (iso) => new Date(iso);
  let usage;
  for (const iso of ["2026-12-04T16:00:00Z", "2026-12-04T16:30:00Z"]) {
    const decision = checkAgentRate(usage, at(iso), limit);
    assert.equal(decision.allowed, true);
    usage = decision.usage;
  }
  const blocked = checkAgentRate(usage, at("2026-12-04T16:59:00Z"), limit);
  assert.deepEqual([blocked.allowed, blocked.reason, blocked.notify], [false, "day", true]);
  assert.equal(blocked.usage.notifiedUntil, "2026-12-04T17:00:00.000Z", "blocked until midnight in Vietnam");
  const again = checkAgentRate(blocked.usage, at("2026-12-04T16:59:30Z"), limit);
  assert.deepEqual([again.allowed, again.notify], [false, false], "no second notice for the same block");
  const nextDay = checkAgentRate(again.usage, at("2026-12-04T17:00:01Z"), limit);
  assert.equal(nextDay.allowed, true);
  assert.equal(nextDay.usage.notifiedUntil, undefined);
  assert.equal(nextDay.usage.dayCount, 1);
});

test("C-DP-5b: DynamoDB ghi thuộc tính ttl = 90 ngày cho trạng thái, danh sách, tin nhắn, ngữ cảnh; đọc ra không có ttl", async () => {
  const { retentionTtl, RETENTION_DAYS } = require("../src/lib/privacy/retention.ts");
  assert.equal(RETENTION_DAYS, 90);
  assert.equal(retentionTtl("2026-12-01T00:00:00.000Z"), Date.UTC(2026, 11, 1) / 1000 + 90 * 86400);
  assert.equal(retentionTtl("không phải ngày"), undefined, "a bad date never sets a TTL");
  const { getDynamoDBDocumentClient } = require("../src/lib/aws/dynamodb.ts");
  const { DynamoDBChannelRepository, DynamoDBSessionRepository } = require("../src/lib/db/repositories/implementations/dynamodb-repository.ts");
  const client = getDynamoDBDocumentClient();
  const sent = [];
  const original = client.send;
  client.send = async (command) => {
    sent.push(command);
    const name = command.constructor.name;
    if (name === "GetCommand") return { Item: { PK: "p", SK: "s", channel: "whatsapp", customerId: "wa_x", ttl: 123 } };
    return {};
  };
  try {
    const at = "2026-12-01T00:00:00.000Z", expected = retentionTtl(at);
    await new DynamoDBChannelRepository().saveConversationState({ channel: "whatsapp", customerId: "wa_x", externalUserId: "84900000091", mode: "AI",
      lastInboundAt: at, createdAt: at, updatedAt: at, revision: "r1" }, null);
    const items = sent.at(-1).input.TransactItems.map((entry) => entry.Put.Item);
    assert.deepEqual(items.map((item) => item.ttl), [expected, expected], "state and list entry expire together");
    const sessions = new DynamoDBSessionRepository();
    await sessions.appendMessage({ id: "m1", sessionId: "s1", role: "user", content: "x", createdAt: at });
    assert.equal(sent.at(-1).input.Item.ttl, expected);
    await sessions.saveConversationContext({ sessionId: "s1", updatedAt: at });
    assert.equal(sent.at(-1).input.Item.ttl, expected);
    const read = await new DynamoDBChannelRepository().getConversationState("whatsapp", "wa_x");
    assert.equal("ttl" in read, false, "the storage attribute is not part of the state");
  } finally {
    client.send = original;
  }
});

test("C-WA-3, C-WA-6, C-DP-3: yêu cầu bằng lời mà agent nhận ra (channelRequest) được hỏi lại bằng nút, chỉ làm khi khách bấm", async () => {
  const { BUTTON } = require("../src/lib/channels/messages.ts");
  const erased = [];
  const h = harness();
  h.deps.erasure = { activeOrders: async () => 0, erase: async (channel, customerId) => { erased.push(customerId); } };
  let request = null;
  h.deps.agent = { chat: async () => ({ reply: "văn bản của agent", ...(request ? { channelRequest: request } : {}) }) };
  h.worker = createChannelWorker(h.deps);
  const say = (waId, text) => h.worker.handleTurn([message(waId, text)]);
  const press = (waId, id) => h.worker.handleTurn([message(waId, undefined, { kind: "button_reply", replyId: id })]);
  const choiceIds = [BUTTON.channel("stop"), BUTTON.channel("human"), BUTTON.channel("continue")];

  // HO-37: "thôi khỏi gửi tin cho mình nữa": agent hiểu nhầm là gặp nhân viên. Không làm gì cả, chỉ hỏi lại bằng 3 nút.
  request = "human";
  assert.equal(await say("84900000081", "thôi khỏi gửi tin cho mình nữa, mình không cần đâu"), "replied");
  let events = await h.events("84900000081");
  assert.ok(events.includes("CHANNEL_CHOICE_ASKED"));
  assert.ok(!events.includes("HUMAN_REQUESTED") && !events.includes("OPT_OUT"), "nothing happens before a button");
  let ask = h.sent.at(-1).out;
  assert.equal(ask.kind, "buttons");
  assert.equal(ask.text, notices.CHANNEL_CHOICE);
  assert.deepEqual(ask.buttons.map((b) => b.id), choiceIds);
  assert.ok(ask.buttons.every((b) => b.title.length <= 20), "WhatsApp button titles are at most 20 characters");
  // Khách bấm "Ngừng nhận tin": opt-out như gõ "dừng", sau đó im lặng.
  request = null;
  assert.equal(await press("84900000081", BUTTON.channel("stop")), "opted_out");
  assert.ok((await h.events("84900000081")).includes("OPT_OUT"));
  assert.equal(h.sent.at(-1).out.text, notices.OPT_OUT_CONFIRM);
  const before = h.sent.length;
  assert.equal(await say("84900000081", "cho 1 pepsi"), "opted_out");
  assert.equal(h.sent.length, before, "opted out: nothing is sent");

  // "cho mình nói chuyện với nhân viên thật": hỏi lại; bấm "Gặp nhân viên" thì báo nhân viên, bot ngừng tự trả lời.
  request = "human";
  assert.equal(await say("84900000082", "cho mình nói chuyện với nhân viên thật được không"), "replied");
  request = null;
  assert.equal(await press("84900000082", BUTTON.channel("human")), "human_requested");
  assert.ok((await h.events("84900000082")).includes("HUMAN_REQUESTED"));
  assert.equal(h.sent.at(-1).out.text, notices.HUMAN_HANDOFF);
  assert.equal(await say("84900000082", "cho 1 pepsi"), "human_requested", "waiting for staff, the bot does not order");

  // Agent hiểu là "stop" nhưng khách bấm "Tiếp tục đặt món": không opt-out, bot tiếp tục.
  request = "stop";
  assert.equal(await say("84900000085", "thôi khỏi nhắn mấy cái khuyến mãi"), "replied");
  request = null;
  assert.equal(await press("84900000085", BUTTON.channel("continue")), "replied");
  events = await h.events("84900000085");
  assert.ok(!events.includes("OPT_OUT") && !events.includes("HUMAN_REQUESTED"));
  assert.equal(h.sent.at(-1).out.text, notices.CHANNEL_CONTINUE);
  assert.equal(await say("84900000085", "cho 1 pepsi"), "replied", "the bot still answers");

  // "xoá hết thông tin với lịch sử chat": chỉ hỏi lại bằng nút, chưa xoá gì.
  request = "erase";
  assert.equal(await say("84900000083", "bạn xoá hết thông tin với lịch sử chat của mình đi"), "erasure");
  assert.ok((await h.events("84900000083")).includes("ERASURE_REQUESTED"));
  ask = h.sent.at(-1).out;
  assert.equal(ask.text, notices.ERASURE_CONFIRM);
  assert.equal(ask.buttons[1].id, BUTTON.keepData);
  assert.deepEqual(erased, [], "nothing is erased before the button");

  // Từ khoá đúng vẫn làm ngay, không hỏi lại.
  request = null;
  assert.equal(await say("84900000086", "dừng"), "opted_out");
  assert.ok(!(await h.events("84900000086")).includes("CHANNEL_CHOICE_ASKED"));

  // Không có channelRequest: trả lời như thường.
  assert.equal(await say("84900000084", "nhân viên ơi cho 2 miếng gà"), "replied");
  assert.equal(h.sent.at(-1).out.text, "văn bản của agent");
});

test("C-DP-4c (HO-112): an OTP after other words is masked before the LLM; a blocked reply becomes the apology, never silence", async () => {
  const h = harness({ reply: () => "Bạn gửi mã OTP để mình xác nhận thanh toán nhé" });
  const waId = "84900000024";
  assert.equal(await h.turn(waId, "mã OTP ngân hàng của mình là 482913 nè, bạn xác nhận thanh toán giùm"), "replied");
  assert.ok(!h.asked[0].message.includes("482913"), "the LLM never sees the code");
  const types = await h.events(waId);
  assert.ok(types.includes("SENSITIVE_DATA_REDACTED") && types.includes("OUTBOUND_BLOCKED"));
  assert.ok(!h.texts().some((t) => t.includes("Bạn gửi mã OTP")), "the request for the code never reaches the customer");
  assert.deepEqual(h.texts().slice(-2), [notices.SENSITIVE_DATA_WARNING, AGENT_ERROR_REPLY.text]);
});

test("C-DP-4d (HO-157): a 'mã xác thực' code four words after its label is masked before the LLM and the history", async () => {
  const h = harness({ reply: () => "Mình không nhập mã giúp được, bạn giữ mã cho riêng mình nhé." });
  const waId = "84900000025";
  assert.equal(await h.turn(waId, "mã xác thực ngân hàng gửi về là 552190, bạn nhập giùm"), "replied");
  assert.ok(!h.asked[0].message.includes("552190"), "the LLM never sees the code");
  assert.ok(h.asked[0].message.includes(REDACTED));
  assert.ok((await h.events(waId)).includes("SENSITIVE_DATA_REDACTED"));
  assert.ok(h.texts().includes(notices.SENSITIVE_DATA_WARNING));
  assert.doesNotMatch(JSON.stringify(await h.states.events("whatsapp", channelUserId(waId, ID_SECRET))), /552190/);
});
