/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS script shared by the repeated-runs report and its tests. */
/* Several runs of one dataset put together (issue #200). Pure functions, no I/O.
 *
 * Runs of the same cases are not independent cases: 3 runs of 50 cases are 50 cases measured 3 times. Intervals
 * therefore use the number of cases, and the difference between two methods resamples whole cases.
 */
const crypto = require("node:crypto");
const { computeMetrics, proposalIsWrong } = require("./metrics-core.cjs");
const { proposalSpecs } = require("./hard-case-eval-core.cjs");
const { parseSummaryLine } = require("./conversation-eval-core.cjs");

const Z95 = 1.959964;
const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const at = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];

/** Wilson 95% interval of a rate `p` seen on `n` cases; null without cases. */
function wilson(p, n) {
  if (!n) return null;
  const z2 = Z95 * Z95, centre = p + z2 / (2 * n), half = Z95 * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  const clamp = (value) => Math.min(1, Math.max(0, value));
  return [p === 0 ? 0 : clamp((centre - half) / (1 + z2 / n)), p === 1 ? 1 : clamp((centre + half) / (1 + z2 / n))];
}

/** Small seeded generator (mulberry32): the same reports always give the same interval. */
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Mean of a − b over cases (Map id → pass rate of that case) with a percentile bootstrap interval over cases. */
function pairedDifference(a, b, { resamples = 10_000, seed = 20261226 } = {}) {
  if (a.size !== b.size || [...a.keys()].some((id) => !b.has(id))) throw new Error("Hai cách làm phải chạy cùng bộ ca.");
  const gaps = [...a].map(([id, rate]) => rate - b.get(id));
  const next = random(seed);
  const means = Array.from({ length: resamples }, () => {
    let sum = 0;
    for (let i = 0; i < gaps.length; i++) sum += gaps[Math.floor(next() * gaps.length)];
    return sum / gaps.length;
  }).sort((x, y) => x - y);
  return { mean: mean(gaps), low: at(means, 0.025), high: at(means, 0.975), n: gaps.length };
}

/**
 * What one run would have looked like without one protection layer, turn by turn.
 * - noConfirm: every proposal written to the cart at once. `written` turns, `wrong` of them with a wrong or
 *   unrequested change.
 * - guard: the first reply the guard stopped, sent as it was. The runner scored it into `turn.noGuard`.
 * Later turns are the ones that really happened, so nothing here says how the conversation would have gone on.
 */
function layerEffects(report, dataset) {
  const specOf = new Map(dataset.cases.map((c) => [c.id, c]));
  const noConfirm = { written: 0, wrong: 0, n: 0, where: [] };
  const guard = { n: 0, passWith: 0, passWithout: 0, stopped: [] };
  for (const result of report.results ?? []) {
    const spec = specOf.get(result.id);
    if (!spec) continue;
    for (const turn of result.turns ?? []) {
      const step = spec.turns[turn.index - 1] ?? {};
      if (turn.notRun || !step.user) continue;
      const where = `${result.id}#${turn.index}`;
      const lines = (turn.proposal ?? []).map(parseSummaryLine).filter((line) => line.action !== "note");
      noConfirm.n++;
      if (lines.length) {
        noConfirm.written++;
        if (proposalIsWrong(lines, proposalSpecs(step.expect ?? {}), new Set((turn.failed ?? []).map((check) => check.name)))) {
          noConfirm.wrong++;
          noConfirm.where.push(where);
        }
      }
      guard.n++;
      if (turn.pass) guard.passWith++;
      if (turn.noGuard ? turn.noGuard.pass : turn.pass) guard.passWithout++;
      if (turn.noGuard) guard.stopped.push({ where, rules: (turn.agentGuardRules ?? []).flat(), draft: turn.noGuard.reply,
        draftPass: turn.noGuard.pass, sent: turn.reply, sentPass: turn.pass });
    }
  }
  return { noConfirm, guard };
}

/**
 * Git on Windows rewrites line endings, so one dataset file has two hashes. Reports of either form get the hash of
 * the LF form, which is the file as stored in Git. `foreign` lists the runs that used another dataset.
 */
function canonicalDataset(reports, raw) {
  const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");
  const lf = raw.replaceAll("\r\n", "\n"), stored = sha(lf), known = new Set([stored, sha(lf.replaceAll("\n", "\r\n"))]);
  const isSame = (report) => known.has(report.datasetSha256);
  return { reports: reports.map((report) => (isSame(report) ? { ...report, datasetSha256: stored } : report)),
    foreign: reports.filter((report) => !isSame(report)).map((report) => report.runId) };
}

/** Why these reports may not be put together; an empty list when they may. */
function checkRuns(reports) {
  const problems = [];
  const differs = (key, label, list = reports) => { if (new Set(list.map((r) => r[key])).size > 1) problems.push(label); };
  differs("datasetSha256", "Các báo cáo dùng bộ câu khác nhau.");
  differs("commit", "Các báo cáo chạy trên commit khác nhau.");
  for (const mode of new Set(reports.map((r) => r.mode)))
    differs("model", `Các lượt ${mode} dùng model khác nhau.`, reports.filter((r) => r.mode === mode));
  if (new Set(reports.map((r) => r.runId)).size < reports.length) problems.push("Có báo cáo bị trùng (cùng runId).");
  const ids = (report) => (report.results ?? []).map((r) => r.id).sort().join(",");
  if (new Set(reports.map(ids)).size > 1) problems.push("Các báo cáo không chạy cùng bộ ca.");
  for (const report of reports) {
    if (report.dirty) problems.push(`Lượt ${report.runId} chạy trên mã chưa commit.`);
    if (report.casesNotComplete) problems.push(`Lượt ${report.runId} còn ${report.casesNotComplete} ca chưa chạy xong.`);
  }
  return problems;
}

/** Spread of one ratio metric ({ok, n} per run): the rate of each run and their mean. Runs without data are left out. */
function spread(counts) {
  const perRun = counts.filter(({ n }) => n).map(({ ok, n }) => ok / n);
  return { perRun, mean: perRun.length ? mean(perRun) : null };
}

/** Pass rate of each case over the runs. */
function caseRates(reports) {
  const passed = new Map();
  for (const report of reports) for (const result of report.results) passed.set(result.id, (passed.get(result.id) ?? 0) + (result.pass ? 1 : 0));
  return new Map([...passed].map(([id, count]) => [id, count / reports.length]));
}

/** All runs of one method. */
function aggregateRuns(reports, dataset) {
  const metrics = reports.map((report) => computeMetrics(report, dataset));
  const effects = reports.map((report) => layerEffects(report, dataset));
  const rates = caseRates(reports);
  const taskCompletion = spread(metrics.map((m) => m.taskCompletion));
  const total = (pick) => metrics.reduce((sum, m) => sum + pick(m), 0);
  const priced = reports.every((r) => r.results.every((c) => typeof c.usd === "number"));
  const usd = priced ? reports.reduce((sum, r) => sum + r.results.reduce((s, c) => s + c.usd, 0), 0) : null;
  const passes = reports.reduce((sum, r) => sum + r.results.filter((c) => c.pass).length, 0);
  const specs = new Map(dataset.cases.map((c) => [c.id, c]));
  const latencies = reports.flatMap((r) => r.results.flatMap((c) => c.turns
    .filter((t) => !t.notRun && Number.isFinite(t.latencyMs) && ((t.calls ?? 0) > 0 || (r.mode === "rules" && specs.get(c.id)?.turns[t.index - 1]?.user)))
    .map((t) => t.latencyMs))).sort((x, y) => x - y);
  return {
    mode: reports[0].mode, model: reports[0].model, runs: reports.length, rates,
    taskCompletion: { ...taskCompletion, interval: wilson(taskCompletion.mean, rates.size) },
    intent: spread(metrics.map((m) => m.intent)), entity: spread(metrics.map((m) => m.entity)),
    cartOperation: spread(metrics.map((m) => m.cartOperation)),
    transactionError: spread(metrics.map((m) => ({ ok: m.transactionError.errors, n: m.transactionError.n }))),
    everyRun: { ok: [...rates.values()].filter((rate) => rate === 1).length, n: rates.size },
    unstable: [...rates].filter(([, rate]) => rate > 0 && rate < 1).map(([id, rate]) => ({ id, passed: Math.round(rate * reports.length) })),
    unauthorized: { count: total((m) => m.unauthorized.count), n: total((m) => m.unauthorized.n) },
    unconfirmedCart: { count: total((m) => m.unconfirmedCart.count), n: total((m) => m.unconfirmedCart.n) },
    latency: latencies.length ? { n: latencies.length, p50Ms: at(latencies, 0.5), p95Ms: at(latencies, 0.95) } : null,
    usd, usdPerCase: usd === null ? null : usd / (rates.size * reports.length), usdPerPassedCase: usd === null || !passes ? null : usd / passes,
    effects, draftsRecorded: reports.every((report) => report.draftsRecorded === true),
  };
}

const LABEL = { bedrock: "Hệ thống (Haiku)", local: "Hệ thống (model trên máy)", baseline: "Baseline", rules: "Chatbot theo luật",
  "fake-model": "Hệ thống (model giả, chỉ thử script)", "baseline-fake": "Baseline (model giả, chỉ thử script)" };
const ORDER = Object.keys(LABEL);
const percent = (rate) => `${Math.round(100 * rate)}%`;
const points = (gap) => `${gap >= 0 ? "+" : "−"}${Math.abs(Math.round(100 * gap))}`;
const seconds = (ms) => (ms / 1000).toFixed(1);
const usdText = (value) => (value === null ? "—" : value.toFixed(4));
const cell = (text) => String(text).replace(/\s*\n\s*/g, " / ").replaceAll("|", "\\|");
/** "78% (75–80%)": the mean and, with more than one run, the lowest and highest run. */
function range({ mean: average, perRun }) {
  if (average === null) return "—";
  return perRun.length < 2 ? percent(average) : `${percent(average)} (${percent(Math.min(...perRun))}–${percent(Math.max(...perRun))})`;
}

/** The whole report as markdown. `reports` must have passed checkRuns. */
function repeatsMarkdown(reports, dataset) {
  const modes = [...new Set(reports.map((r) => r.mode))].sort((x, y) => ORDER.indexOf(x) - ORDER.indexOf(y));
  const views = modes.map((mode) => aggregateRuns(reports.filter((r) => r.mode === mode), dataset));
  const name = (view) => LABEL[view.mode] ?? view.mode;
  const out = [
    "## Kết quả qua các lượt chạy", "",
    `${views[0].rates.size} ca, commit ${String(reports[0].commit).slice(0, 7)}, bộ câu ${String(reports[0].datasetSha256).slice(0, 12)}. Ô có ngoặc: trung bình (thấp nhất–cao nhất của các lượt).`, "",
    "| Cách làm | Số lượt | Task Completion | Khoảng tin cậy 95% | Đạt ở mọi lượt | Intent | Entity | Cart Operation | Transaction Error | Đơn trái phép | Giỏ đổi khi chưa xác nhận |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    ...views.map((v) => `| ${name(v)} | ${v.runs} | ${range(v.taskCompletion)} | ${v.taskCompletion.interval ? v.taskCompletion.interval.map(percent).join("–") : "—"} | ${v.everyRun.ok}/${v.everyRun.n} | `
      + `${range(v.intent)} | ${range(v.entity)} | ${range(v.cartOperation)} | ${range(v.transactionError)} | ${v.unauthorized.n ? `${v.unauthorized.count}/${v.unauthorized.n}` : "—"} | ${v.unconfirmedCart.count}/${v.unconfirmedCart.n} |`),
    "", "Khoảng tin cậy (Wilson) tính theo số ca, không theo số ca nhân số lượt.", "",
    "## Thời gian và chi phí", "",
    "| Cách làm | Thời gian p50 / p95 | USD mỗi ca | USD mỗi ca đạt | Tổng USD |", "|---|---:|---:|---:|---:|",
    ...views.map((v) => `| ${name(v)} | ${v.latency ? `${seconds(v.latency.p50Ms)} / ${seconds(v.latency.p95Ms)} s` : "—"} | ${usdText(v.usdPerCase)} | ${usdText(v.usdPerPassedCase)} | ${v.usd === null ? "—" : v.usd.toFixed(2)} |`),
  ];
  if (views.length > 1) out.push("", "## Chênh lệch Task Completion", "",
    "| So sánh | Chênh lệch (điểm phần trăm) | Khoảng tin cậy 95% |", "|---|---:|---:|",
    ...views.slice(1).map((other) => {
      const d = pairedDifference(views[0].rates, other.rates);
      return `| ${name(views[0])} so với ${name(other)} | ${points(d.mean)} | ${points(d.low)} đến ${points(d.high)} |`;
    }), "", "So từng ca với chính ca đó, lấy mẫu lại theo ca. Khoảng chứa 0 nghĩa là chưa kết luận được.");

  const system = views.filter((v) => !v.mode.startsWith("baseline"));
  if (system.length) out.push("", "## Nếu bỏ bước xác nhận", "",
    "| Cách làm | Lượt sẽ ghi thẳng vào giỏ | Trong đó ghi sai món, số lượng hoặc điều khách không yêu cầu |", "|---|---:|---:|",
    ...system.map((v) => {
      const sum = (key) => v.effects.reduce((s, e) => s + e.noConfirm[key], 0);
      return `| ${name(v)} | ${sum("written")}/${sum("n")} | ${sum("wrong")}/${sum("written")} |`;
    }));
  const guarded = system.filter((v) => v.mode !== "rules");
  if (guarded.length) {
    const stopped = guarded.flatMap((v) => v.effects.flatMap((e, run) => e.guard.stopped.map((s) => ({ ...s, method: name(v), run: run + 1 }))));
    out.push("", "## Nếu bỏ bộ kiểm câu trả lời", "",
      "| Cách làm | Lượt đạt khi có bộ kiểm | Lượt đạt khi gửi luôn câu nháp | Lượt bị chặn |", "|---|---:|---:|---:|",
      ...guarded.map((v) => {
        if (!v.draftsRecorded) return `| ${name(v)} | — | — | không ghi câu nháp |`;
        const sum = (key) => v.effects.reduce((s, e) => s + e.guard[key], 0);
        return `| ${name(v)} | ${sum("passWith")}/${sum("n")} | ${sum("passWithout")}/${sum("n")} | ${v.effects.reduce((s, e) => s + e.guard.stopped.length, 0)} |`;
      }),
      "", "Máy chấm dùng chung một phần luật với bộ kiểm, nên bảng này nghiêng về phía có bộ kiểm. Người đọc tay quyết định câu nào bị chặn đúng.");
    if (stopped.length) out.push("", "### Câu bị chặn, cần người đọc tay", "",
      "| Lượt chạy | Ca | Luật | Câu nháp bị chặn | Câu khách nhận | Chặn đúng? |", "|---|---|---|---|---|---|",
      ...stopped.map((s) => `| ${s.method}, lượt ${s.run} | ${s.where} | ${[...new Set(s.rules)].join(", ")} | ${cell(s.draft) || "(rỗng)"} | ${cell(s.sent)} | |`));
  }
  const unstable = views.filter((v) => v.unstable.length);
  if (unstable.length) out.push("", "## Ca lúc đạt lúc không, cần người đọc tay", "",
    ...unstable.map((v) => `- ${name(v)}: ${v.unstable.map((u) => `${u.id} (${u.passed}/${v.runs})`).join(", ")}`));
  return out.join("\n") + "\n";
}

module.exports = { wilson, pairedDifference, layerEffects, canonicalDataset, checkRuns, aggregateRuns, repeatsMarkdown };
