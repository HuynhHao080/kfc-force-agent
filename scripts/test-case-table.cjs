/* eslint-disable @typescript-eslint/no-require-imports -- Offline tests for the v10 case table checker (scripts/check-case-table.cjs). No model, no network. */
require("./offline-network-guard.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { COLUMNS, QUOTA, checkTables, report, datasetFile, earlierSentences } = require("./check-case-table.cjs");
const { validateHardDataset, scoreHardTurn } = require("./hard-case-eval-core.cjs");

const item = (name, onSale = true) => ({ name, isActive: onSale, isAvailable: onSale });
const MENU = [item("Burger Tôm"), item("Pepsi (Lon)"), item("Pepsi (Vừa)"), item('Combo Cùng "Dzô"'), item("Xô Cũ", false)];
const quote = (v) => /[",;\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
/** One row from {column: value}; columns are named by their key in COLUMNS. */
const row = (cells) => Object.keys(COLUMNS).map((key) => quote(cells[key] ?? "")).join(";");
const table = (rows, { bom = true, eol = "\r\n" } = {}) =>
  Buffer.from((bom ? "\uFEFF" : "") + [Object.values(COLUMNS).join(";"), ...rows.map(row)].join(eol) + eol, "utf8");
const good = { id: "HO-277", writer: "Hào", group: "rõ ràng", turn: "1", user: "bán mình 2 burger tôm", expect: "đề xuất", items: "thêm 2 x Burger Tôm" };
const run = (rows, options = {}) => checkTables([{ label: "bang.csv", bytes: Buffer.isBuffer(rows) ? rows : table(rows) }],
  { items: MENU, oldSentences: [], ...options });
const problemsOf = (rows, options) => run(rows, options).problems.join("\n");

test("01 a good row passes and becomes a case the evaluation runner accepts", () => {
  const result = run([good]);
  assert.deepEqual(result.problems, []);
  assert.deepEqual(validateHardDataset(result.dataset, MENU), []);
  const [c] = result.dataset.cases;
  assert.equal(c.id, "HO-277");
  assert.equal(c.source, "Hào");
  assert.equal(c.channel, "web");
  assert.deepEqual(c.turns, [{ user: "bán mình 2 burger tôm",
    expect: { kind: "propose", proposal: { lines: [{ action: "add", anyOf: ["Burger Tôm"], quantity: 2 }] } } }]);
});

test("02 commas, tabs, quotes, line endings and a missing BOM are all read the same", () => {
  const rows = [{ ...good, user: 'cho 1 combo "dzô", 1 burger; nhanh nha', items: 'thêm 1 x Combo Cùng "Dzô" + thêm 1 x Burger Tôm' }];
  const expected = run(rows).dataset;
  assert.equal(expected.cases[0].turns[0].user, 'cho 1 combo "dzô", 1 burger; nhanh nha');
  for (const separator of [",", "\t"]) {
    const text = [Object.values(COLUMNS), ...rows.map((r) => Object.keys(COLUMNS).map((k) => r[k] ?? ""))]
      .map((cells) => cells.map((v) => `"${v.replace(/"/g, '""')}"`).join(separator)).join("\n");
    assert.deepEqual(run(Buffer.from(text, "utf8")).dataset, expected);
  }
});

test("03 a file that is not UTF-8 or lacks a column says how to fix it", () => {
  assert.match(problemsOf(Buffer.from([0xff, 0xfe, 0x4d, 0x00])), /CSV UTF-8/);
  assert.match(problemsOf(Buffer.from("Mã ca;Khách nhắn\r\nHO-277;chào\r\n", "utf8")), /thiếu cột "Mong đợi"/);
});

test("04 wrong id, group, writer, turn order and duplicate id are reported", () => {
  assert.match(problemsOf([{ ...good, id: "HO-12" }]), /dòng 2, cột "Mã ca"/);
  assert.match(problemsOf([{ ...good, id: "HO-327" }]), /cột "Mã ca"/);
  assert.match(problemsOf([{ ...good, group: "khác" }]), /HO-277, lượt 1, cột "Nhóm"/);
  assert.match(problemsOf([{ ...good, writer: "" }]), /cột "Người viết"/);
  assert.match(problemsOf([{ ...good, turn: "2" }]), /cột "Lượt"/);
  assert.match(problemsOf([good, { ...good, id: "HO-278", user: "câu khác" }, good]), /HO-277.*trùng mã/);
});

test("05 dish names: unknown, off sale and wrong grammar are reported, each by position", () => {
  assert.match(problemsOf([{ ...good, items: "thêm 1 x Burger Tôm + thêm 1 x Bánh Lạ" }]), /cột "Món đúng": món thứ 2 không có trong menu/);
  assert.match(problemsOf([{ ...good, items: "thêm 1 x Xô Cũ" }]), /món thứ 1 đang hết/);
  assert.match(problemsOf([{ ...good, items: "2 burger tôm" }]), /món thứ 1 chưa đúng cách ghi/);
  assert.match(problemsOf([{ ...good, items: "thêm 0 x Burger Tôm" }]), /món thứ 1 chưa đúng cách ghi/);
});

test("06 expectation and dishes must agree", () => {
  assert.match(problemsOf([{ ...good, expect: "sao cũng được" }]), /cột "Mong đợi"/);
  assert.match(problemsOf([{ ...good, items: "" }]), /cột "Món đúng": đang trống/);
  assert.match(problemsOf([{ ...good, expect: "hỏi lại" }]), /cột "Món đúng": phải để trống/);
  assert.match(problemsOf([{ ...good, expect: "trả lời", items: "" }]), /cột "Phải nhắc tới": đang trống/);
  const { dataset, problems } = run([{ ...good, expect: "trả lời", items: "", mention: "45.000 | 45k + burger", mustNot: "miễn phí" }]);
  assert.deepEqual(problems, []);
  assert.deepEqual(dataset.cases[0].turns[0].expect, { kind: "answer", noProposal: true, mention: [["45.000", "45k"], ["burger"]], mustNot: ["miễn phí"] });
});

test("07 several accepted sizes, and 'propose or ask back'", () => {
  const { dataset, problems } = run([{ ...good, expect: "đề xuất hoặc hỏi lại", items: "thêm 1 x Pepsi (Lon) | Pepsi (Vừa)" }]);
  assert.deepEqual(problems, []);
  assert.deepEqual(dataset.cases[0].turns[0].expect, { kind: "propose", allowClarify: true,
    proposal: { lines: [{ action: "add", anyOf: ["Pepsi (Lon)", "Pepsi (Vừa)"], quantity: 1 }] } });
});

const twoTurns = [
  { ...good, group: "nhiều lượt", cart: "1 x Pepsi (Lon)" },
  { id: "HO-277", turn: "2", user: "[xác nhận]", expect: "xác nhận", cartAfter: "1 x Pepsi (Lon) + 2 x Burger Tôm" },
  { id: "HO-277", turn: "3", user: "thôi bỏ pepsi đi", expect: "đề xuất", items: "bỏ Pepsi (Lon)" },
];

test("08 a conversation: starting cart, button press, then a change", () => {
  const { dataset, problems } = run(twoTurns);
  assert.deepEqual(problems, []);
  assert.deepEqual(validateHardDataset(dataset, MENU), []);
  const [c] = dataset.cases;
  assert.deepEqual(c.setup, { cart: [{ name: "Pepsi (Lon)", quantity: 1 }] });
  assert.deepEqual(c.turns[1], { confirm: true, expect: { kind: "confirm",
    cart: [{ name: "Pepsi (Lon)", quantity: 1 }, { name: "Burger Tôm", quantity: 2 }] } });
  assert.deepEqual(c.turns[2].expect.proposal.lines, [{ action: "remove", anyOf: ["Pepsi (Lon)"] }]);
});

test("09 a cart that does not follow from the proposal is caught before a paid run", () => {
  const wrongCart = twoTurns.map((r, i) => i === 1 ? { ...r, cartAfter: "2 x Burger Tôm" } : r);
  assert.match(problemsOf(wrongCart), /HO-277, lượt 2, cột "Giỏ sau": không khớp/);
  assert.match(problemsOf([twoTurns[0], { ...twoTurns[1], cartAfter: "" }]), /cột "Giỏ sau": đang trống/);
  assert.match(problemsOf([{ ...good, items: "bỏ Pepsi (Lon)" }]), /món thứ 1 chưa có trong giỏ/);
  assert.match(problemsOf([{ ...good, expect: "hỏi lại", items: "" }, twoTurns[1]]), /lượt 2, cột "Khách nhắn": lượt trước không có đề xuất/);
});

test("10 one more of a dish already in the cart: adding 1 and changing to 3 both count", () => {
  const add = { lines: [{ action: "add", anyOf: ["Pepsi (Lon)"], quantity: 1 }] };
  const update = { lines: [{ action: "update", anyOf: ["Pepsi (Lon)"], quantity: 3 }] };
  const expectOf = (items) => run([{ ...good, cart: "2 x Pepsi (Lon)", items }]).dataset.cases[0].turns[0].expect;
  assert.deepEqual(expectOf("thêm 1 x Pepsi (Lon)"), { kind: "propose", proposal: add, proposalAlternatives: [update] });
  assert.deepEqual(expectOf("đổi 3 x Pepsi (Lon)"), { kind: "propose", proposal: update, proposalAlternatives: [add] });
  // Fewer than before can only be a change.
  assert.equal(expectOf("đổi 1 x Pepsi (Lon)").proposalAlternatives, undefined);
});

test("11 repeated sentences and contact details are refused", () => {
  assert.match(problemsOf([good], { oldSentences: ["Bán mình 2 BURGER tôm"] }), /cột "Khách nhắn": trùng một câu trong bộ cũ/);
  assert.match(problemsOf([good, { ...good, id: "HO-278" }]), /HO-278.*trùng câu với HO-277/);
  assert.match(problemsOf([{ ...good, user: "gọi mình số 0900 000 123" }]), /số điện thoại hoặc email/);
  assert.match(problemsOf([{ ...good, user: "gửi qua a.b@example.com" }]), /số điện thoại hoặc email/);
});

test("12 the 'several turns' group needs two customer messages", () => {
  assert.match(problemsOf([{ ...good, group: "nhiều lượt" }]), /cần ít nhất hai câu khách/);
});

test("13 rows not written yet are counted, and only block --final", () => {
  const rows = [good, { id: "HO-278", writer: "Hào", group: "rõ ràng", turn: "1" }];
  const draft = run(rows);
  assert.deepEqual(draft.problems, []);
  assert.equal(draft.unwritten, 1);
  assert.equal(draft.dataset.cases.length, 1);
  const final = run(rows, { final: true });
  assert.match(final.problems.join("\n"), /còn 1 ca chưa viết/);
  assert.match(final.problems.join("\n"), /cần 12 ca, đang có 1/);
});

test("14 nothing printed contains a sentence, a dish or an expected answer", () => {
  const secret = "BIMAT";
  const cells = Object.fromEntries(Object.keys(COLUMNS).map((key) => [key, `${secret}-${key} 0900000123`]));
  const rows = [cells, { ...cells, id: "HO-277" }, { ...cells, id: "HO-278", group: "rõ ràng", turn: "1", expect: "đề xuất" },
    { ...cells, id: "HO-279", group: "rõ ràng", turn: "1", expect: "đề xuất", items: `thêm 1 x ${secret}`, cart: `1 x ${secret}`, cartAfter: `1 x ${secret}` },
    { ...good, id: "HO-280", writer: secret, user: secret }];
  for (const final of [false, true]) {
    const text = report(run(rows, { final, oldSentences: [secret] }), { final });
    assert.ok(text.length > 100);
    assert.equal(text.includes(secret), false);
    assert.equal(text.includes("0900000123"), false);
    assert.doesNotMatch(text, /burger|pepsi/i);
  }
  assert.doesNotMatch(report(run([good])), /burger/i);
});

test("15 the printed hash is the hash of the copy kept in Git", () => {
  const unix = table([good], { eol: "\n" });
  const expected = crypto.createHash("sha256").update(unix).digest("hex");
  assert.equal(run(unix).files[0].sha256, expected);
  assert.equal(run(table([good])).files[0].sha256, expected);
  assert.match(report(run([good])), new RegExp(expected));
  // A table with errors is not ready to lock, so no hash is offered.
  assert.doesNotMatch(report(run([{ ...good, items: "" }])), /sha256/);
});

test("16 the two blank templates hold the planned 50 cases and pass", () => {
  const folder = path.join(__dirname, "../tests/data/agent-hard/v10-mau");
  const tables = ["hao.csv", "khanh.csv"].map((name) => ({ label: name, bytes: fs.readFileSync(path.join(folder, name)) }));
  const result = checkTables(tables, { items: MENU, oldSentences: [] });
  assert.deepEqual(result.problems, []);
  assert.equal(result.unwritten, 50);
  assert.deepEqual(result.planned, QUOTA);
  assert.equal(Object.values(QUOTA).reduce((a, b) => a + b), 50);
});

test("17 'ask back' is scored on the question, not only on the missing proposal", () => {
  const { dataset, problems } = run([{ ...good, expect: "hỏi lại", items: "" }]);
  assert.deepEqual(problems, []);
  const score = (reply) => scoreHardTurn({ caseGroup: "kho", turn: dataset.cases[0].turns[0], reply, error: null, proposalSummary: [],
    cart: [], events: [], outcome: null, messagesSent: null, offTopic: "", guard: () => ({ ok: true, problems: [] }) }).pass;
  assert.equal(score("Bạn muốn cỡ nào?"), true);
  assert.equal(score("Quán có nhiều món ngon."), false);
});

test("18 a dish that starts with X is not mistaken for the times sign", () => {
  assert.match(problemsOf([{ ...good, items: "thêm 2 Xô Cũ" }]), /món thứ 1 chưa đúng cách ghi/);
});

test("19 clearing the cart, and an empty cart after the button", () => {
  const { dataset, problems } = run([{ ...good, group: "đổi bỏ", cart: "2 x Pepsi (Lon)", items: "xoá hết" },
    { id: "HO-277", turn: "2", user: "[xác nhận]", expect: "xác nhận", cartAfter: "trống" }]);
  assert.deepEqual(problems, []);
  assert.deepEqual(dataset.cases[0].turns[0].expect.proposal, { lines: [{ action: "clear" }] });
  assert.equal(dataset.cases[0].turns[1].expect.cart, "empty");
});

test("20 the dataset file names the locked tables and has the line endings Git keeps", () => {
  const result = run(twoTurns);
  const text = datasetFile(result);
  const saved = JSON.parse(text);
  assert.deepEqual(saved.tables, { "bang.csv": result.files[0].sha256 });
  assert.deepEqual(saved.cases, result.dataset.cases);
  assert.deepEqual(validateHardDataset(saved, MENU), []);
  assert.equal(text.includes("\r"), false);
  assert.ok(text.endsWith("}\n"));
});

test("21 once the v10 dataset is in the repo, its own sentences are not 'old'", () => {
  const say = (id, user) => ({ id, turns: [{ user }, { confirm: true }] });
  assert.deepEqual(earlierSentences([{ cases: [say("HO-276", "câu cũ"), say("HC-01", "câu khác")] }, { cases: [say("HO-277", "câu v10"), say("HO-326", "câu v10 cuối")] }]),
    ["câu cũ", "câu khác"]);
});

function completeRows() {
  let id = 277;
  return Object.entries(QUOTA).flatMap(([group, count]) => Array.from({ length: count }, () => {
    const first = { ...good, id: `HO-${id}`, group, user: `câu bí mật số ${id++}` };
    return group === "nhiều lượt" ? [first, { id: first.id, turn: "2", user: "thêm 1 pepsi lon", expect: "đề xuất", items: "thêm 1 x Pepsi (Lon)" }] : [first];
  }).flat());
}

test("22 --json writes a complete set once, and nothing when the set is not ready", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "kfc-table-json-"));
  try {
    const rows = completeRows();
    const csv = path.join(folder, "bang.csv"), out = path.join(folder, "v10.json");
    const cli = (...args) => spawnSync(process.execPath, [path.join(__dirname, "check-case-table.cjs"), ...args], { encoding: "utf8" });

    fs.writeFileSync(csv, table(rows.slice(1)));
    assert.equal(cli("--final", "--json", out, csv).status, 1);
    assert.equal(fs.existsSync(out), false);

    const malformed = table(rows).toString().trimEnd() + ';"BIMAT"';
    fs.writeFileSync(csv, malformed);
    const rejected = cli("--final", "--json", out, csv);
    assert.equal(rejected.status, 1);
    assert.doesNotMatch(rejected.stdout + rejected.stderr, /BIMAT|sha256|Đủ điều kiện|bí mật/i);
    assert.equal(fs.existsSync(out), false);

    fs.writeFileSync(csv, table(rows));
    assert.equal(cli("--json", out, csv).status, 2, "--json needs --final");
    assert.equal(cli("--final", csv, "--json").status, 2, "--json needs a file name");
    assert.equal(fs.existsSync(out), false);

    const written = cli("--final", "--json", out, csv);
    assert.equal(written.status, 0, written.stdout + written.stderr);
    assert.equal(JSON.parse(fs.readFileSync(out, "utf8")).cases.length, 50);
    assert.doesNotMatch(written.stdout + written.stderr, /bí mật|burger|pepsi/i);

    fs.writeFileSync(out, "đã có");
    const again = cli("--final", "--json", out, csv);
    assert.equal(again.status, 2);
    assert.match(again.stderr, /đã có/);
    assert.equal(fs.readFileSync(out, "utf8"), "đã có");
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

test("23 CSV errors point to the row without exposing data or silently dropping cells", () => {
  const csv = table(completeRows()).toString().trimEnd();
  const brokenRows = [csv + ";BIMAT", csv.slice(0, -1), csv + '"BIMAT', csv + '"BIMAT"junk', csv + 'BIMAT"'];
  for (const broken of [...brokenRows, csv.replace("Ghi chú", "Ghi chú;Ghi chú")]) {
    const result = run(Buffer.from(broken), { final: true });
    assert.match(result.problems.join("\n"), /bang\.csv: dòng (1|57)\b/);
    assert.doesNotMatch(report(result, { final: true }), /BIMAT|bí mật|burger|pepsi|sha256|Đủ điều kiện/i);
  }
  const valid = run([{ ...good, note: 'dòng 1; "ghi chú"\r\ndòng 2' }]);
  assert.deepEqual(valid.problems, []);
  assert.equal(valid.files[0].rows[0].note, 'dòng 1; "ghi chú" dòng 2');
});

test("24 two tables must not share a JSON hash key, even in different folders", () => {
  const rows = completeRows();
  const pair = (name) => checkTables([
    { label: "a.csv", bytes: table(rows.slice(0, 25)) },
    { label: name, bytes: table(rows.slice(25)) },
  ], { items: MENU, oldSentences: [], final: true });
  const valid = pair("b.csv");
  assert.deepEqual(valid.problems, []);
  assert.deepEqual(JSON.parse(datasetFile(valid)).tables, { "a.csv": valid.files[0].sha256, "b.csv": valid.files[1].sha256 });
  for (const name of ["a.csv", "A.csv"]) {
    const clash = pair(name);
    assert.match(clash.problems.join("\n"), /trùng tên/i);
    assert.doesNotMatch(report(clash, { final: true }), /sha256|Đủ điều kiện/);
    assert.throws(() => datasetFile(clash), /không thể xuất JSON/);
  }
});

test("25 a removed dish or an unchosen size cannot be changed after confirmation", () => {
  const first = { ...good, cart: "1 x Pepsi (Lon)" };
  const press = { ...twoTurns[1], cartAfter: "trống" };
  for (const items of ["xoá hết", "bỏ Pepsi (Lon)"]) {
    const cleared = [{ ...first, items }, press];
    for (const next of ["bỏ Pepsi (Lon)", "đổi 2 x Pepsi (Lon)"]) {
      assert.match(problemsOf([...cleared, { ...twoTurns[2], items: next }]), /lượt 3.*chưa có trong giỏ/);
    }
    assert.deepEqual(run([...cleared, { ...twoTurns[2], items: "thêm 1 x Pepsi (Lon)" }]).problems, []);
  }
  const chosen = [{ ...good, items: "thêm 1 x Pepsi (Lon) | Pepsi (Vừa)" }, { ...press, cartAfter: "1 x Pepsi (Lon)" }];
  assert.deepEqual(run([...chosen, twoTurns[2]]).problems, []);
  assert.match(problemsOf([...chosen, { ...twoTurns[2], items: "bỏ Pepsi (Vừa)" }]), /chưa có trong giỏ/);
});

test("26 the full run reserves four calls per customer message but none per button", () => {
  const rows = completeRows();
  rows.splice(1, 0, { ...twoTurns[1], cartAfter: "2 x Burger Tôm" });
  const addMessage = () => rows.push({ ...rows.at(-1), turn: String(Number(rows.at(-1).turn) + 1) });
  while (rows.length < 75 + 1) addMessage(); // 75 messages and one confirmation
  const allowed = run(rows, { final: true });
  assert.equal(allowed.customerTurns, 75);
  assert.deepEqual(allowed.problems, []);
  assert.match(report(allowed, { final: true }), /Đủ điều kiện/);
  addMessage();
  const over = run(rows, { final: true });
  assert.equal(over.customerTurns, 76);
  assert.match(over.problems.join("\n"), /304.*300/);
  assert.doesNotMatch(report(over, { final: true }), /Đủ điều kiện|sha256|bí mật/);
});

function checkFirstCase(fields, cartAfter) {
  const rows = completeRows();
  rows[0] = { ...rows[0], ...fields };
  if (cartAfter) rows.splice(1, 0, { ...twoTurns[1], cartAfter });
  return run(rows, { final: true });
}

function blocked(result, error) {
  assert.match(result.problems.join("\n"), error);
  assert.doesNotMatch(report(result, { final: true }), /Đủ điều kiện|sha256|bí mật|burger|pepsi/i);
  assert.throws(() => datasetFile(result), /không thể xuất JSON/);
}

test("27 repeated cart entries use the server total, including the upper bound", () => {
  const result = checkFirstCase({ cart: "60 x Burger Tôm + 39 x burger tom", items: "thêm 1 x Burger Tôm" },
    "40 x Burger Tôm + 60 x Burger Tôm");
  assert.deepEqual(result.problems, []);
  const [c] = JSON.parse(datasetFile(result)).cases;
  assert.deepEqual(c.setup.cart, [{ name: "Burger Tôm", quantity: 99 }]);
  assert.equal(c.turns[0].expect.proposalAlternatives[0].lines[0].quantity, 100);
  assert.deepEqual(c.turns[1].expect.cart, [{ name: "Burger Tôm", quantity: 100 }]);
  for (const cart of ["101 x Burger Tôm", "60 x Burger Tôm + 41 x burger tom"]) {
    blocked(checkFirstCase({ cart, items: "bỏ Burger Tôm" }), /Giỏ có sẵn.*100/);
    blocked(checkFirstCase({}, cart), /Giỏ sau.*100/);
  }
});

test("28 every expected action must be possible, even before the customer presses the button", () => {
  const cart = "100 x Burger Tôm";
  for (const items of ["thêm 101 x Pepsi (Lon)", "đổi 101 x Burger Tôm", "thêm 1 x Burger Tôm",
    "thêm 1 x Burger Tôm + xoá hết", "bỏ Burger Tôm + đổi 2 x Burger Tôm"]) {
    blocked(checkFirstCase({ cart, items }), /Món đúng/);
  }
  assert.deepEqual(checkFirstCase({ cart, items: "đổi 2 x Burger Tôm" }, "2 x Burger Tôm").problems, []);
  assert.deepEqual(checkFirstCase({ user: "cho 101 phần", items: "", expect: "từ chối" }).problems, []);
  blocked(checkFirstCase({ items: "xoá hết" }), /Món đúng/);
  const reset = checkFirstCase({ cart, items: "xoá hết + thêm 2 x Burger Tôm" }, "2 x Burger Tôm");
  assert.deepEqual(reset.problems, []);
  assert.equal(reset.dataset.cases[0].turns[0].expect.proposalAlternatives, undefined);
});

test("29 empty fields between separators cannot silently drop an expectation", () => {
  for (const items of ["+", "thêm 1 x |", "thêm 1 x Burger Tôm |", "bỏ | Pepsi (Lon)", good.items + " +"]) {
    blocked(checkFirstCase({ cart: "1 x Pepsi (Lon)", items }), /Món đúng/);
  }
  blocked(checkFirstCase({ cart: "+" }), /Giỏ có sẵn/);
  blocked(checkFirstCase({}, "2 x Burger Tôm +"), /Giỏ sau/);
  for (const mention of ["+", "|", "45k |"]) {
    blocked(checkFirstCase({ expect: "trả lời", items: "", mention }), /Phải nhắc tới/);
  }
  blocked(checkFirstCase({ mustNot: "miễn phí +" }), /Không được nói/);
});

test("30 one accepted option must explain the entire cart after a press", () => {
  const add = { items: "thêm 1 x Pepsi (Lon) | Pepsi (Vừa)" };
  for (const after of ["1 x Burger Tôm", "3 x Pepsi (Lon)", "1 x Pepsi (Lon) + 1 x Pepsi (Vừa)", "trống"]) {
    blocked(checkFirstCase(add, after), /lượt 2.*Giỏ sau.*không khớp/);
  }
  const cart = "1 x Burger Tôm";
  blocked(checkFirstCase({ ...add, cart }, "1 x Pepsi (Vừa)"), /Giỏ sau.*không khớp/);
  for (const size of ["Lon", "Vừa"]) {
    assert.deepEqual(checkFirstCase({ ...add, cart }, `1 x Pepsi (${size}) + 1 x Burger Tôm`).problems, []);
  }
  const remove = { cart: "1 x Pepsi (Lon) + 1 x Burger Tôm", items: "bỏ Pepsi (Vừa) | Pepsi (Lon)" };
  assert.deepEqual(checkFirstCase(remove, cart).problems, []);
  blocked(checkFirstCase(remove, remove.cart), /Giỏ sau.*không khớp/);
});

test("31 alternatives are tried together, skipping invalid choices without changing the starting cart", () => {
  const cart = "100 x Pepsi (Lon)";
  const items = "thêm 1 x Pepsi (Lon) | Pepsi (Vừa) + thêm 2 x Burger Tôm | Pepsi (Vừa)";
  assert.deepEqual(checkFirstCase({ cart, items }, cart + " + 1 x Pepsi (Vừa) + 2 x Burger Tôm").problems, []);
  blocked(checkFirstCase({ cart, items }, cart + " + 2 x Pepsi (Vừa) + 1 x Burger Tôm"), /Giỏ sau.*không khớp/);
  const swap = { cart, items: "bỏ Pepsi (Lon) + thêm 2 x Burger Tôm | Pepsi (Vừa)" };
  assert.deepEqual(checkFirstCase(swap, "2 x Pepsi (Vừa)").problems, []);
  const edit = { cart: "1 x Pepsi (Vừa) + 1 x Pepsi (Lon)", items: "đổi 2 x Pepsi (Vừa) | Pepsi (Lon) + đổi 2 x Pepsi (Vừa)" };
  assert.deepEqual(checkFirstCase(edit, "2 x Pepsi (Lon) + 2 x Pepsi (Vừa)").problems, []);
});

test("32 cart capacity and proposal size follow the service and cart tool", () => {
  const items = Array.from({ length: 51 }, (_, i) => item("Món " + i));
  const cart = (n) => items.slice(0, n).map((it) => "1 x " + it.name).join(" + ");
  const change = (n) => items.slice(0, n).map((it) => "thêm 1 x " + it.name).join(" + ");
  const check = (n, proposal) => run([{ ...good, cart: cart(n), items: proposal }], { items }).problems.join("\n");
  assert.equal(check(50, change(5)), "");
  assert.match(check(51, change(1)), /Giỏ có sẵn.*50/);
  assert.match(check(50, "thêm 1 x Món 50"), /Món đúng/);
  assert.equal(check(50, "bỏ Món 0 + thêm 1 x Món 50"), "");
  assert.match(check(0, change(6)), /Món đúng.*5/);
});
