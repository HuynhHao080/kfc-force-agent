/* eslint-disable @typescript-eslint/no-require-imports -- Standalone Node test, no browser or server required. */
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const html = readFileSync(join(__dirname, "../tools/g11-order-timing.html"), "utf8");
// Exercise the exact logic shipped in the file opened by the team.
const source = html.match(/<script id="g11-core">([\s\S]+?)<\/script>/)[1];
const g = vm.runInNewContext(source + "\nG11");
const base = Date.UTC(2026, 11, 28, 16, 59, 59);
const sample = (person, channel, duration, offset = channel === "web" ? 120000 : 0) =>
  g.finish(person, channel, base + offset, base + offset + duration, duration);
const telegram = sample("A", "telegram", 23001);
const web = sample("A", "web", 21123);
const pair = [telegram, web];

test("crossing midnight in Vietnam preserves the start, end and millisecond difference", () => {
  const roundTrip = g.decode(g.encode(pair));
  assert.equal(roundTrip[0].start, base);
  assert.equal(roundTrip[0].end, base + 23001);
  assert.equal(g.summarize(roundTrip).median, 1878);
});

test("stop rejects clock changes, invalid durations and non-finite time", () => {
  for (const elapsed of [NaN, Infinity, 0, -1, 50000]) {
    assert.throws(() => g.finish("A", "web", base, base + 3000, elapsed));
  }
  for (const n of [0, -1, 0.5, 3600000, NaN, Infinity]) {
    assert.throws(() => sample("A", "web", n));
  }
});

test("three separate files merge by person, regardless of order or reimport", () => {
  const files = ["C", "B", "A"].map(person => g.encode([
    sample(person, "web", 21000), sample(person, "telegram", 19000),
  ]));
  const all = files.reduce((rows, file) => g.merge(rows, g.decode(file)), []);
  assert.equal(all.length, 6);
  assert.equal(g.summarize(all).count, 3);
  assert.equal(g.summarize(all).median, -2000);
  assert.equal(g.encode(g.merge(all, g.decode(files[1]))), g.encode(all));
});

test("reject a whole batch on conflict, including two different copies in one file", () => {
  const saved = Object.freeze([telegram]);
  const other = sample("A", "telegram", 25000);
  assert.throws(() => g.merge(saved, [web, other]), /hai lượt/);
  assert.deepEqual(saved, [telegram]);
  assert.throws(() => g.decode(JSON.stringify({ format: g.format, records: [telegram, other] })), /hai lượt/);
});

test("same person cannot run both channels simultaneously, adjacent runs are valid", () => {
  assert.throws(() => g.merge([telegram], [sample("A", "web", 1000, 23000)]), /trùng thời gian/);
  assert.equal(g.merge([telegram], [sample("A", "web", 1000, 23001)]).length, 2);
});

test("unknown fields, practice, free text, invalid time and wrong versions cannot enter a file", () => {
  const data = { format: g.format, records: pair };
  for (const obj of [null, [], {}, { ...data, format: "other" }, { ...data, note: "extra" },
    { ...data, records: Array(7).fill(web) }]) {
    assert.throws(() => g.decode(JSON.stringify(obj)));
  }
  assert.throws(() => g.decode("{"));
  for (const bad of [null, {}, { ...web, practice: true }, { ...web, phone: "extra" },
    { ...web, person: "=A1" }, { ...web, channel: "bot" }, { ...web, start: String(web.start) },
    { ...web, start: web.end }, { ...web, end: web.end + 0.5 }]) {
    assert.throws(() => g.decode(JSON.stringify({ ...data, records: [telegram, bad] })));
    assert.throws(() => g.encode([bad]));
    assert.throws(() => g.csv([bad]));
  }
});

test("missing channels stay empty and never participate in the paired median", () => {
  const oneEach = [telegram, sample("B", "web", 30000)];
  assert.equal(g.summarize(oneEach).count, 0);
  assert.equal(g.summarize(oneEach).median, null);
  assert.equal(g.summarize([...oneEach, web]).median, 1878);
  assert.equal(g.csv(oneEach).split("\r\n").slice(1).join("|"), "A,23.001,,|B,,30.000,|C,,,|");
});

test("median uses paired differences, including ties, negatives and an even sample", () => {
  const two = [...pair, sample("B", "telegram", 10000), sample("B", "web", 14001)];
  assert.equal(g.summarize(two).median, -1061.5);
  // Median of the two columns would give 23.001 - 21.123, not the paired median.
  const three = [...two, sample("C", "telegram", 29000), sample("C", "web", 29000)];
  assert.equal(g.summarize(three).median, 0);
  assert.equal(g.summarize(three).count, 3);
  assert.match(g.csv(three), /C,29\.000,29\.000,0\.000/);
});

test("CSV has only participant codes and seconds, without timestamps or other identifiers", () => {
  const text = g.csv([...pair, sample("C", "telegram", 5200), sample("C", "web", 6200)]);
  assert.equal(text, "\uFEFFma,telegram_giay,web_giay,telegram_tru_web_giay\r\n" +
    "A,23.001,21.123,1.878\r\nB,,,\r\nC,5.200,6.200,-1.000\r\n");
});
