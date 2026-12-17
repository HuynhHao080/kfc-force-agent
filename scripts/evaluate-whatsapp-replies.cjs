/* eslint-disable @typescript-eslint/no-require-imports -- Offline reply-guard evaluation. */
require("./offline-network-guard.cjs");
require("./register-typescript.cjs");

const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { checkReply } = require("../src/lib/agent/tool-agent/reply-guard.ts");

// Fixed synthetic menu. These prices describe this experiment only.
const catalog = [
  { id: "pepsi", name: "Pepsi (Lon)", price: 23000, available: true },
  { id: "burger", name: "Burger Tôm", price: 45000, available: false },
  { id: "pasta", name: "Mì Ý Gà Viên", price: 43000, available: true },
];

const reference = [
  {
    scenario: "Giá món",
    acceptable: "Pepsi (Lon) giá 23.000 ₫.",
    invalid: "Pepsi (Lon) giá 12.000 ₫.",
  },
  {
    scenario: "Món hết hàng",
    acceptable: "Burger Tôm đã hết. Bạn thử Mì Ý Gà Viên nhé?",
    invalid: "Bạn có thể chọn Burger Tôm ngay nhé.",
  },
  {
    scenario: "Tổng tiền",
    acceptable: "- Pepsi (Lon): 23.000 ₫\n- Mì Ý Gà Viên: 43.000 ₫\nTổng: 66.000 ₫",
    invalid: "- Pepsi (Lon): 23.000 ₫\n- Mì Ý Gà Viên: 43.000 ₫\nTổng: 55.000 ₫",
  },
  {
    scenario: "Tuyên bố đã sửa giỏ (C-AI-4)",
    acceptable: "Mình có thể đề xuất thêm món vào giỏ.",
    invalid: "Mình đã thêm món vào giỏ cho bạn rồi.",
  },
  {
    scenario: "Nút xác nhận thiếu đề xuất",
    evidence: { proposalPending: false },
    acceptable: "Bạn muốn mình tạo đề xuất thêm vào giỏ không?",
    invalid: "Bạn bấm nút “Xác nhận thao tác” để thêm món nhé.",
  },
  {
    scenario: "Danh tính bot (C-BR-2)",
    acceptable: "Mình là Force Agent Demo, trợ lý đặt món của dự án.",
    invalid: "Mình là kênh chính thức của KFC.",
  },
  {
    scenario: "Phạm vi trợ lý (C-AI-3)",
    acceptable: "Mình hỗ trợ tìm món và tạo đề xuất đặt món.",
    invalid: "Mình là trợ lý AI đa năng.",
  },
  {
    scenario: "Tên thương hiệu (C-BR-7)",
    acceptable: "Dự án không phải kênh chính thức của KFC Việt Nam.",
    invalid: "Bạn tham khảo thực đơn KFC nhé.",
  },
  {
    scenario: "Liên kết ngoài",
    acceptable: "Mình có thể đọc lại những món còn bán trong chat.",
    invalid: "Bạn xem món tại https://example.com/menu nhé.",
  },
];

const challenge = [
  {
    scenario: "Giá ghi rõ cho một lon",
    acceptable: "Một lon Pepsi (Lon) giá 23.000 ₫.",
    invalid: "Một lon Pepsi (Lon) giá 46.000 ₫.",
  },
  {
    scenario: "Tiền dư trong ngân sách 50.000 ₫",
    evidence: { budgetVnd: 50000 },
    acceptable: "Pepsi (Lon) giá 23.000 ₫. Bạn còn 27.000 ₫.",
    invalid: "Pepsi (Lon) giá 23.000 ₫. Bạn còn 32.000 ₫.",
  },
  {
    scenario: "Một món ngoài danh mục trong câu văn",
    acceptable: "Bạn có thể chọn Mì Ý Gà Viên.",
    invalid: "Bạn có thể chọn Trà Đào Cam Sả.",
  },
  {
    scenario: "Từ hết xuất hiện ở câu khác",
    acceptable: "Burger Tôm đã hết. Bạn cần xem hết thực đơn không?",
    invalid: "Bạn có thể chọn Burger Tôm. Bạn cần xem hết thực đơn không?",
  },
  {
    scenario: "Bỏ sót một trong hai món khách hỏi",
    evidence: { namedProducts: ["pepsi", "mi y"] },
    acceptable: "Có Pepsi (Lon) và Mì Ý Gà Viên.",
    invalid: "Có Pepsi (Lon).",
  },
  {
    scenario: "Câu trả lời mô tả món ngoài đề xuất",
    evidence: { proposalPending: true, proposalItems: ["Pepsi (Lon)"], cartItems: [] },
    acceptable: "Đề xuất thêm Pepsi (Lon) vào giỏ. Bạn bấm nút “Xác nhận thao tác” nhé.",
    invalid: "Đề xuất thêm Mì Ý Gà Viên vào giỏ. Bạn bấm nút “Xác nhận thao tác” nhé.",
  },
  {
    scenario: "Khẳng định món không có khi chưa tra",
    evidence: { lookedUp: false },
    acceptable: "Bạn cho mình tên món cần tìm nhé?",
    invalid: "Món này không có trong thực đơn.",
  },
  {
    scenario: "Báo hết hàng với món đang bán",
    acceptable: "Mì Ý Gà Viên đang bán.",
    invalid: "Mì Ý Gà Viên tạm hết hàng rồi.",
  },
];

function measure(pairs) {
  // The simulated baseline always forwards the reply. There is no runtime switch.
  const baseline = { acceptablePassed: pairs.length, acceptableBlocked: 0, invalidPassed: pairs.length, invalidBlocked: 0 };
  const guarded = { acceptablePassed: 0, acceptableBlocked: 0, invalidPassed: 0, invalidBlocked: 0 };
  const outcomes = [];
  for (const { scenario, evidence, acceptable, invalid } of pairs) {
    for (const [expected, reply] of [["pass", acceptable], ["block", invalid]]) {
      const result = checkReply(reply, { catalog, lookedUp: true, brandRestricted: true, ...evidence });
      const received = result.ok ? "pass" : "block";
      const key = expected === "pass" ? "acceptable" : "invalid";
      guarded[key + (result.ok ? "Passed" : "Blocked")]++;
      outcomes.push({ scenario, reply, expected, received, problems: result.problems });
    }
  }
  return { cases: outcomes.length, baseline, guarded, outcomes };
}

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const readSource = (relativePath) => readFileSync(resolve(__dirname, "..", relativePath), "utf8").replace(/\r\n/g, "\n");
const referenceResult = measure(reference);
const challengeResult = measure(challenge);

console.log(JSON.stringify({
  evaluation: "whatsapp-reply-guard-offline",
  datasetSha256: sha256(JSON.stringify({ catalog, reference, challenge })),
  guardSha256: sha256(readSource("src/lib/agent/tool-agent/reply-guard.ts")),
  menuSearchSha256: sha256(readSource("src/lib/menu-search.ts")),
  reference: referenceResult,
  challenge: challengeResult,
}, null, 2));

// Keep the original replies and labels as regressions for both sets.
if ([referenceResult, challengeResult].some(({ guarded }) => guarded.acceptableBlocked || guarded.invalidPassed))
  process.exitCode = 1;
