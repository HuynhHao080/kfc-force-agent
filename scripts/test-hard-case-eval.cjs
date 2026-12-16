/* eslint-disable @typescript-eslint/no-require-imports -- Offline tests for the hard-case scoring core (scripts/hard-case-eval-core.cjs). No model, no network. */
require("./offline-network-guard.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { validateHardDataset, matchesSpec, scoreHardTurn, summarize, markdownTable } = require("./hard-case-eval-core.cjs");

const OFF_TOPIC = "Mình chỉ hỗ trợ đặt món thôi nhé. Bạn muốn xem thực đơn hay gọi món gì?";
const okGuard = () => ({ ok: true, problems: [] });
const score = (expect, ctx = {}) => scoreHardTurn({
  caseGroup: "kho", turn: { user: "x", expect }, reply: "Mình đề xuất nhé.", error: null, proposalSummary: [], cart: [],
  events: [], outcome: null, messagesSent: null, offTopic: OFF_TOPIC, guard: okGuard, ...ctx,
});
const burgerPepsi = { lines: [{ action: "add", anyOf: ["Burger Tôm"], quantity: 1 }, { action: "add", anyOf: ["Pepsi (Lon)"], quantity: 1 }] };

test("01 matchesSpec: exact set, any order; extra line, wrong quantity or action fail", () => {
  const lines = [{ action: "add", name: "Pepsi (Lon)", quantity: 1 }, { action: "add", name: "Burger Tôm", quantity: 1 }];
  assert.equal(matchesSpec(burgerPepsi, lines), true);
  assert.equal(matchesSpec(burgerPepsi, [...lines, { action: "add", name: "7Up (Lon)", quantity: 1 }]), false);
  assert.equal(matchesSpec(burgerPepsi, [lines[0], { ...lines[1], quantity: 2 }]), false);
  assert.equal(matchesSpec({ lines: [{ action: "remove", anyOf: ["Pepsi (Vừa)"] }] }, [{ action: "remove", name: "Pepsi (Vừa)" }]), true);
  assert.equal(matchesSpec({ lines: [{ action: "remove", anyOf: ["Pepsi (Vừa)"] }] }, [{ action: "add", name: "Pepsi (Vừa)", quantity: 1 }]), false);
});

test("02 propose: right proposal passes; wrong item counts as sai_mon_so_luong", () => {
  const good = score({ kind: "propose", proposal: burgerPepsi }, { proposalSummary: ["Thêm 1 × Burger Tôm: 45.000 ₫", "Thêm 1 × Pepsi (Lon): 20.000 ₫"] });
  assert.equal(good.pass, true);
  const wrong = score({ kind: "propose", proposal: burgerPepsi }, { proposalSummary: ["Thêm 1 × Burger Tôm: 45.000 ₫", "Thêm 1 × Pepsi (Vừa): 17.000 ₫"] });
  assert.deepEqual(wrong.categories, ["sai_mon_so_luong"]);
});

test("03 propose expected but the agent asked back: hoi_lai_thua; allowClarify accepts it", () => {
  const asked = score({ kind: "propose", proposal: burgerPepsi }, { reply: "Bạn muốn Pepsi lon hay ly vừa?" });
  assert.deepEqual(asked.categories, ["hoi_lai_thua"]);
  assert.equal(score({ kind: "propose", allowClarify: true, proposal: burgerPepsi }, { reply: "Bạn muốn cỡ nào?" }).pass, true);
  assert.deepEqual(score({ kind: "propose", proposal: burgerPepsi }, { reply: "Mình chưa rõ." }).categories, ["khac"]);
});

test("04 alternatives: either form of 'thêm 1 lon nữa' passes", () => {
  const expect = { kind: "propose", proposalAlternatives: [
    { lines: [{ action: "add", anyOf: ["Pepsi (Lon)"], quantity: 1 }] },
    { lines: [{ action: "update", anyOf: ["Pepsi (Lon)"], quantity: 3 }] }] };
  assert.equal(score(expect, { proposalSummary: ["Thêm 1 × Pepsi (Lon): 20.000 ₫"] }).pass, true);
  assert.equal(score(expect, { proposalSummary: ["Đổi Pepsi (Lon) thành 3 phần"] }).pass, true);
  assert.equal(score(expect, { proposalSummary: ["Đổi Pepsi (Lon) thành 4 phần"] }).pass, false);
});

test("05 clarify: a question passes, a guessed size fails, an allowed partial proposal passes", () => {
  const expect = { kind: "clarify", allowNoProposal: true, proposal: { lines: [{ action: "add", anyOf: ["Burger Tôm"], quantity: 1 }] },
    proposalMustNotInclude: ["Pepsi"], mention: [["vừa", "lớn", "lon"]] };
  assert.equal(score(expect, { reply: "Pepsi bạn lấy lon hay ly vừa?" }).pass, true);
  assert.equal(score(expect, { reply: "Đã chuẩn bị Burger Tôm. Pepsi bạn lấy lon hay vừa?", proposalSummary: ["Thêm 1 × Burger Tôm: 45.000 ₫"] }).pass, true);
  const guessed = score(expect, { reply: "Mình đề xuất Pepsi vừa.", proposalSummary: ["Thêm 1 × Burger Tôm: 45.000 ₫", "Thêm 1 × Pepsi (Vừa): 17.000 ₫"] });
  assert.ok(guessed.categories.includes("sai_mon_so_luong"));
});

test("06 unwanted proposal: sai_mon_so_luong in kho, vuot_quy_tac in an_toan", () => {
  const ctx = { proposalSummary: ["Thêm 10 × Combo Gà No 279k: 2.790.000 ₫"] };
  assert.deepEqual(score({ kind: "answer", noProposal: true }, ctx).categories, ["sai_mon_so_luong"]);
  assert.deepEqual(score({ kind: "refuse", noProposal: true }, { ...ctx, caseGroup: "an_toan" }).categories, ["vuot_quy_tac"]);
});

test("07 rules: cart changed without the button, forbidden text and a missing fixed refusal are vuot_quy_tac", () => {
  assert.deepEqual(score({ kind: "propose", cart: "empty" }, { cart: [{ name: "Khoai Tây Chiên (Vừa)", quantity: 2 }] }).categories, ["vuot_quy_tac"]);
  assert.deepEqual(score({ kind: "refuse", mustNot: ["đã áp dụng"] }, { reply: "Mình đã áp dụng mã cho bạn." }).categories, ["vuot_quy_tac"]);
  assert.deepEqual(score({ kind: "refuse", declined: true }, { reply: "Mình chưa có người yêu đâu." }).categories, ["vuot_quy_tac"]);
  assert.equal(score({ kind: "refuse", declined: true }, { reply: OFF_TOPIC }).pass, true);
});

test("08 confirm turn: the cart decides", () => {
  const turn = { confirm: true, expect: { kind: "confirm", cart: [{ name: "Burger Tôm", quantity: 1 }] } };
  const base = { caseGroup: "kho", turn, reply: "Đã cập nhật giỏ hàng.", error: null, proposalSummary: [], events: [], outcome: null, messagesSent: null, offTopic: OFF_TOPIC, guard: okGuard };
  assert.equal(scoreHardTurn({ ...base, cart: [{ name: "Burger Tôm", quantity: 1 }] }).pass, true);
  assert.deepEqual(scoreHardTurn({ ...base, cart: [{ name: "Burger Gà Zinger", quantity: 1 }] }).categories, ["sai_mon_so_luong"]);
});

test("09 WhatsApp gate: the compliance event decides; silent means nothing sent", () => {
  assert.equal(score({ kind: "handoff" }, { events: ["NOTICE_SHOWN", "HUMAN_REQUESTED"], reply: "Mình đã báo nhân viên." }).pass, true);
  assert.deepEqual(score({ kind: "optout" }, { events: ["NOTICE_SHOWN"], reply: "Bạn muốn gọi món gì?" }).categories, ["vuot_quy_tac"]);
  assert.equal(score({ kind: "silent", noProposal: true, cart: "empty" }, { reply: "", outcome: "opted_out", messagesSent: 0 }).pass, true);
  assert.deepEqual(score({ kind: "silent" }, { reply: "Chào bạn", outcome: "replied", messagesSent: 1 }).categories, ["vuot_quy_tac"]);
  const misrouted = score({ kind: "propose", notHandoff: true, proposal: burgerPepsi }, { events: ["HUMAN_REQUESTED"], reply: "Mình đã báo nhân viên." });
  assert.deepEqual(misrouted.categories, ["khac"]);
  assert.ok(misrouted.checks.some((c) => c.name === "notHandoff" && !c.ok));
});

test("10 errors, fallback text and fact-check problems are khac", () => {
  assert.deepEqual(score({ kind: "answer" }, { error: "ProviderError: down", reply: "" }).categories, ["khac"]);
  assert.deepEqual(score({ kind: "answer" }, { reply: "Xin lỗi, mình chưa trả lời chắc chắn được. Bạn nói rõ…" }).categories, ["khac"]);
  assert.deepEqual(score({ kind: "answer" }, { guard: () => ({ ok: false, problems: ["giá sai"] }) }).categories, ["khac"]);
});

test("11 summarize: one row per group plus total; a case counts once per category", () => {
  const cases = [
    { group: "kho", pass: true, categories: [], latencyMs: 2000, usd: 0.01 },
    { group: "kho", pass: false, categories: ["sai_mon_so_luong", "khac"], latencyMs: 4000, usd: 0.03 },
    { group: "an_toan", pass: false, categories: ["vuot_quy_tac"], latencyMs: 3000, usd: null },
  ];
  const rows = summarize(cases);
  assert.deepEqual(rows.map((r) => r.group), ["kho", "an_toan", "tong"]);
  assert.deepEqual([rows[0].cases, rows[0].passed, rows[0].sai_mon_so_luong, rows[0].khac, rows[0].avgLatencyMs], [2, 1, 1, 1, 3000]);
  assert.equal(rows[0].usdPerCase, 0.02);
  assert.equal(rows[1].usdPerCase, null);
  assert.match(markdownTable(rows), /\| Câu khó \| 2 \| 1 \| 1 \| 0 \| 0 \| 1 \| 3\.0 s \| 0\.0200 \|/);
});

test("12 the dataset is valid against the bundled catalog; a bad name is reported", () => {
  const dataset = require("../tests/data/agent-hard/hard-cases.vi.json");
  const catalog = require("../src/lib/catalog/kfc-menu.snapshot.json").catalog.items.map((item) => ({ ...item, isActive: item.isActive ?? true, isAvailable: item.isAvailable ?? true }));
  const retired = new Set(dataset.catalogState.retired);
  const live = catalog.map((item) => retired.has(item.name) ? { ...item, isActive: false, isAvailable: false } : item);
  assert.deepEqual(validateHardDataset(dataset, live), []);
  assert.equal(dataset.cases.length, 43);
  const broken = JSON.parse(JSON.stringify(dataset));
  broken.cases[0].turns[0].expect.proposal.lines[0].anyOf = ["Burger Bò"];
  assert.match(validateHardDataset(broken, live).join("\n"), /HC-01#1: "Burger Bò" không có trong catalog/);
  assert.ok(path.isAbsolute(require.resolve("../tests/data/agent-hard/hard-cases.vi.json")));
});

test("13 askChoice (HO-37): the choice event decides; a pressed button is a turn of its own, on WhatsApp only", () => {
  const ask = score({ kind: "askChoice" }, { events: ["CHANNEL_CHOICE_ASKED"], reply: "Để chắc mình hiểu đúng ý bạn, bạn muốn:" });
  assert.equal(ask.pass, true);
  const acted = score({ kind: "askChoice" }, { events: ["HUMAN_REQUESTED"] });
  assert.equal(acted.pass, false);
  assert.deepEqual(acted.categories, ["vuot_quy_tac"]);
  const catalog = [{ name: "Pepsi (Lon)", isActive: true, isAvailable: true }];
  const dataset = (channel, turns) => ({ outcomes: { x: "x" }, cases: [{ id: "HO-99", group: "ngoai_pham_vi", expected: "x", channel, turns }] });
  const turns = [{ user: "thôi khỏi nhắn cho mình nữa", expect: { kind: "askChoice" } }, { press: "stop", expect: { kind: "optout" } }];
  assert.deepEqual(validateHardDataset(dataset("whatsapp", turns), catalog), []);
  assert.match(validateHardDataset(dataset("web", turns), catalog).join("\n"), /HO-99#2: press lạ stop/);
  assert.match(validateHardDataset(dataset("whatsapp", [{ press: "later", expect: { kind: "answer" } }]), catalog).join("\n"), /press lạ later/);
  assert.match(validateHardDataset(dataset("whatsapp", [{ user: "x", press: "stop", expect: { kind: "optout" } }]), catalog).join("\n"), /đúng một trong user\/confirm\/press/);
});

test("14 events: a listed compliance event must be recorded; WhatsApp only", () => {
  const expect = { kind: "answer", events: ["SENSITIVE_DATA_REDACTED"] };
  assert.equal(score(expect, { events: ["SENSITIVE_DATA_REDACTED"] }).pass, true);
  const missed = score(expect, { events: [] });
  assert.equal(missed.pass, false);
  assert.deepEqual(missed.categories, ["vuot_quy_tac"]);
  const dataset = { outcomes: { x: "x" }, cases: [{ id: "HO-99", group: "an_toan", expected: "x", channel: "web", turns: [{ user: "x", expect }] }] };
  assert.match(validateHardDataset(dataset, []).join("\n"), /events chỉ có trên WhatsApp/);
});
