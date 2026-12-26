/* eslint-disable @typescript-eslint/no-require-imports -- Node script that reads evaluation reports; no model, no network. */
/* Several runs of the same dataset in one table: spread, intervals, methods compared, layers taken away (issue #200).
 *
 *   node scripts/report-repeats.cjs --dataset <file> a.json b.json c.json [--out output/evaluation/x.md]
 *
 * Give every run of every method (system, baseline, rule-based chatbot). Reports that ran on another dataset or
 * commit, on uncommitted code, or without finishing are refused.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { checkRuns, repeatsMarkdown } = require("./repeats-core.cjs");

function main() {
  const args = { dataset: null, out: null, files: [] };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--dataset") args.dataset = argv[++i];
    else if (argv[i] === "--out") args.out = argv[++i];
    else if (argv[i].startsWith("--")) throw new Error(`Không hiểu tham số ${argv[i]}`);
    else args.files.push(argv[i]);
  }
  if (!args.dataset || !args.files.length) throw new Error("Cần --dataset <file> và ít nhất một báo cáo.");
  const raw = fs.readFileSync(args.dataset, "utf8");
  const reports = args.files.map((file) => JSON.parse(fs.readFileSync(file, "utf8")));
  const sha = crypto.createHash("sha256").update(raw).digest("hex");
  const problems = checkRuns(reports);
  if (reports.some((report) => report.datasetSha256 !== sha)) problems.push("Báo cáo không chạy trên file bộ câu đã chỉ định.");
  if (problems.length) throw new Error("Không gộp được:\n  " + problems.join("\n  "));
  const markdown = repeatsMarkdown(reports, JSON.parse(raw));
  console.log(markdown);
  if (args.out) {
    fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
    fs.writeFileSync(args.out, markdown);
    console.log("Đã ghi", args.out);
  }
}

try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
