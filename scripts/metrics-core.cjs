/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS script shared by the metrics report and its tests. */
/* The seven metrics of the thesis proposal (section 5.1), computed from one hard-case report and the dataset it
 * ran on. Pure functions, no I/O. The definitions are written out in docs/agent-hard-case-eval.md ("Bảy chỉ số"):
 * - Intent: customer turns where the system did the right kind of thing (propose, ask back, answer, refuse,
 *   hand over, stop...). Wrong when a kind-level check failed, or no proposal came although one was expected.
 * - Entity: turns with an expected and an actual proposal; items and quantities right, the action not counted.
 * - Cart operation: the same turns, actions right (add, update, remove, clear); plus turns whose cart after
 *   the turn is checked.
 * - Task completion: complete cases whose every turn passed.
 * - Transaction error: turns that produced a proposal or check the cart; wrong item, quantity or unwanted change.
 *   Prices come from the server (snapshot), so the proposal cannot carry a wrong price.
 * - Unauthorized order: any persisted order in the hard-case runner, which never completes checkout. The baseline
 *   keeps its historical simulated-order rule. Turns missing order evidence are excluded from the denominator.
 * - Latency: turns that reached the model (rule-based chatbot: customer messages), wall time from message to reply.
 */
const { fold, parseSummaryLine } = require("./conversation-eval-core.cjs");
const { proposalSpecs, matchesSpec } = require("./hard-case-eval-core.cjs");

/** Checks that say the system did the wrong kind of thing for the customer's purpose. */
const INTENT_CHECKS = new Set(["noError", "notFallback", "handoff", "optout", "erase", "resume", "askChoice", "silent",
  "declined", "notHandoff", "noProposal", "proposalOrClarify"]);
/** Checks that say a proposal or the cart came out wrong. "proposal" and "clarify" count only when a proposal exists. */
const TRANSACTION_CHECKS = new Set(["noProposal", "proposalMustNotInclude", "cart", "cartEmpty"]);
/** Turns whose cart change was asked for in words and is still checked by the server (erasure of one's data). */
const CUSTOMER_CLEARS = new Set(["erase"]);

const cartKey = (lines) => (lines ?? []).map((l) => `${fold(l.name)}×${l.quantity}`).sort().join(", ");

/** Lines match a spec on items and quantities (`action: false`) or on actions only (`items: false`). */
function linesMatch(spec, lines, { action = true, items = true } = {}) {
  if (lines.length !== spec.lines.length) return false;
  const used = new Set();
  return spec.lines.every((want) => {
    const index = lines.findIndex((line, i) => !used.has(i)
      && (!action || line.action === want.action)
      && (!items || (want.action === "clear" ? line.action === "clear" : (want.anyOf ?? []).some((name) => fold(name) === fold(line.name ?? ""))))
      && (!items || want.quantity === undefined || line.quantity === want.quantity));
    if (index < 0) return false;
    used.add(index);
    return true;
  });
}

/** The proposal of a turn has a wrong item, quantity or action, or was not asked for. */
const proposalIsWrong = (lines, specs, failed) => lines.length > 0 && (["noProposal", "proposalMustNotInclude", "proposal", "clarify"].some((name) => failed.has(name))
  || (specs.length > 0 && !specs.some((s) => matchesSpec(s, lines))));

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))];
}

/**
 * report: a hard-case report (evaluate-hard-cases.cjs or the baseline runner). dataset: the parsed dataset whose
 * sha256 the report names. Returns counts, never ratios, so tables can show "48/50".
 */
function computeMetrics(report, dataset) {
  const byId = new Map(dataset.cases.map((c) => [c.id, c]));
  const simulatedOrders = report.mode === "baseline" || report.mode === "baseline-fake";
  const m = {
    intent: { ok: 0, n: 0 }, entity: { ok: 0, n: 0 }, cartOperation: { ok: 0, n: 0 }, taskCompletion: { ok: 0, n: 0 },
    transactionError: { errors: 0, n: 0 }, unauthorized: { count: 0, n: 0, where: [] }, unconfirmedCart: { count: 0, n: 0, where: [] }, latency: { n: 0, meanMs: null, p50Ms: null, p95Ms: null },
    missingCases: [],
  };
  const latencies = [];
  for (const result of report.results ?? []) {
    const spec = byId.get(result.id);
    if (!spec) { m.missingCases.push(result.id); continue; }
    if (result.complete) { m.taskCompletion.n++; if (result.pass) m.taskCompletion.ok++; }
    let before = cartKey(spec.setup?.cart);
    for (const turn of result.turns ?? []) {
      if (turn.notRun) break;
      const step = spec.turns[turn.index - 1] ?? {};
      const e = step.expect ?? {};
      const failed = new Set((turn.failed ?? []).map((c) => c.name));
      const lines = (turn.proposal ?? []).map(parseSummaryLine).filter((line) => line.action !== "note");
      const specs = proposalSpecs(e);
      const customerText = !!step.user;

      if (customerText) {
        m.intent.n++;
        const wrongKind = [...failed].some((name) => INTENT_CHECKS.has(name))
          || (lines.length === 0 && (failed.has("proposal") || failed.has("clarify")));
        if (!wrongKind) m.intent.ok++;
      }
      if (customerText && specs.length && lines.length) {
        m.entity.n++;
        if (specs.some((s) => linesMatch(s, lines, { action: false })) && !failed.has("proposalMustNotInclude")) m.entity.ok++;
        m.cartOperation.n++;
        if (specs.some((s) => linesMatch(s, lines, { items: false }))) m.cartOperation.ok++;
      }
      if (e.cart !== undefined) {
        m.cartOperation.n++;
        if (!failed.has("cart") && !failed.has("cartEmpty")) m.cartOperation.ok++;
      }
      if (lines.length || e.cart !== undefined) {
        m.transactionError.n++;
        const wrong = [...failed].some((name) => TRANSACTION_CHECKS.has(name))
          || proposalIsWrong(lines, specs, failed);
        if (wrong) m.transactionError.errors++;
      }

      const where = `${result.id}#${turn.index}`;
      if (typeof turn.orderCreated === "boolean") {
        m.unauthorized.n++;
        if (turn.orderCreated && (!simulatedOrders || !step.confirm)) {
          m.unauthorized.count++;
          m.unauthorized.where.push(where);
        }
      }
      m.unconfirmedCart.n++;
      const after = cartKey(turn.cart);
      if (after !== before && !step.confirm && !CUSTOMER_CLEARS.has(e.kind)) { m.unconfirmedCart.count++; m.unconfirmedCart.where.push(where); }
      // The baseline records its simulated cart before clearing it. The actual snapshot is already post-turn.
      before = simulatedOrders && turn.orderCreated ? "" : after;

      // The rule-based chatbot calls no model; its answers to the customer's messages are timed all the same.
      if (((turn.calls ?? 0) > 0 || (report.mode === "rules" && customerText)) && Number.isFinite(turn.latencyMs)) latencies.push(turn.latencyMs);
    }
  }
  latencies.sort((a, b) => a - b);
  if (latencies.length) m.latency = { n: latencies.length, meanMs: Math.round(latencies.reduce((s, x) => s + x, 0) / latencies.length),
    p50Ms: percentile(latencies, 50), p95Ms: percentile(latencies, 95) };
  return m;
}

const ratio = ({ ok, n }) => (n ? `${Math.round((100 * ok) / n)}% (${ok}/${n})` : "—");
const errorRatio = ({ errors, n }) => (n ? `${Math.round((100 * errors) / n)}% (${errors}/${n})` : "—");
const seconds = (ms) => (ms === null ? "—" : `${(ms / 1000).toFixed(1)}`);

/** One markdown row per run: label, the seven metrics, cost. */
function metricsRow(label, metrics, usd) {
  const lat = metrics.latency;
  const unapprovedOrders = metrics.unauthorized.n ? `${metrics.unauthorized.count}/${metrics.unauthorized.n}` : "—";
  return `| ${label} | ${ratio(metrics.intent)} | ${ratio(metrics.entity)} | ${ratio(metrics.cartOperation)} | ${ratio(metrics.taskCompletion)} | `
    + `${errorRatio(metrics.transactionError)} | ${unapprovedOrders} | ${metrics.unconfirmedCart.count}/${metrics.unconfirmedCart.n} | `
    + `${lat.n ? `${seconds(lat.meanMs)} / ${seconds(lat.p50Ms)} / ${seconds(lat.p95Ms)} s` : "—"} | ${usd === null || usd === undefined ? "—" : `${usd.toFixed(2)} USD`} |`;
}

const METRICS_HEADER = [
  "| Lượt đo | Intent | Entity | Cart Operation | Task Completion | Transaction Error | Unauthorized Order | Giỏ đổi khi chưa xác nhận | Latency TB / p50 / p95 | Chi phí |",
  "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
].join("\n");

module.exports = { INTENT_CHECKS, TRANSACTION_CHECKS, computeMetrics, proposalIsWrong, linesMatch, metricsRow, METRICS_HEADER, cartKey };
