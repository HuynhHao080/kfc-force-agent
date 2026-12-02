/* eslint-disable @typescript-eslint/no-require-imports -- Offline tests for the WhatsApp compliance rules (docs/compliance.md, issue #16 v2). Synthetic numbers (+84900000xxx), fake Graph API, mock repository, no network. */
require("./offline-network-guard.cjs");
require("./register-typescript.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");
const { ChannelStateService } = require("../src/lib/channels/state-service.ts");
const { MockChannelRepository } = require("../src/lib/db/repositories/implementations/mock-repository.ts");
const { createChannelWorker } = require("../src/lib/channels/worker.ts");
const { createOutboundGuard, asksForSensitiveData, MAX_MESSAGES_PER_TURN } = require("../src/lib/channels/outbound-guard.ts");
const { gateKeyword } = require("../src/lib/channels/compliance-gate.ts");
const notices = require("../src/lib/channels/notices.ts");
const { notifyOrderStatus } = require("../src/lib/channels/order-notifications.ts");
const { readOutboundPolicy } = require("../src/lib/channels/whatsapp/config.ts");
const { channelUserId } = require("../src/lib/channels/whatsapp/identity.ts");
const { normalizeWebhook } = require("../src/lib/channels/whatsapp/normalize.ts");
const { toGraphPayloads, createWhatsAppSender } = require("../src/lib/channels/whatsapp/sender.ts");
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
  for (const word of ["stop", "STOP", "dung", "hủy nhận tin", "huy nhan tin", "unsubscribe"]) assert.equal(gateKeyword(word), "stop", word);
  // Whole-message match only: "dùng" without diacritics is also "dung".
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
  assert.equal(h.asked.at(-1).message, "bắt đầu", "the agent answers again");
  assert.equal(gateKeyword("Start"), "start");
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
  assert.deepEqual(h.texts(), [notices.GREETING_NOTICE], "only the notice (which warns not to send card numbers) was delivered");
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
  assert.doesNotMatch(JSON.stringify(await h.states.events("whatsapp", channelUserId(waId, ID_SECRET))), /\d{12}|4111/);
  // Labelled values and ID numbers; phone numbers and amounts stay.
  assert.equal(redactSensitive("CCCD: 079201001234").text, `CCCD: ${REDACTED}`);
  assert.equal(redactSensitive("stk của mình là 0123456789").text, `stk của mình là ${REDACTED}`);
  assert.equal(redactSensitive("mã OTP 123456").text, `mã OTP ${REDACTED}`);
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

test("C-BR-6: OutboundMessage không có kiểu image", () => {
  const types = require("node:fs").readFileSync(path.resolve(__dirname, "../src/lib/channels/types.ts"), "utf8");
  assert.doesNotMatch(types, /kind:\s*"image"/);
  assert.throws(() => toGraphPayloads("84900000030", { kind: "image", text: "x" }));
});

test("C-BR-7: ngoài câu miễn trừ, không tin cố định nào chứa \"KFC\"", () => {
  for (const [name, text] of Object.entries(notices)) {
    if (typeof text !== "string") continue;
    const lines = text.split("\n").filter((line) => /KFC/.test(line));
    if (name === "GREETING_NOTICE") assert.deepEqual(lines.map((line) => /KHÔNG phải kênh chính thức của KFC Việt Nam/.test(line)), [true], name);
    else assert.equal(lines.length, 0, name);
  }
  assert.match(notices.GREETING_NOTICE, /Force Agent Demo/);
});

// ---- C-SEC: security ----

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
