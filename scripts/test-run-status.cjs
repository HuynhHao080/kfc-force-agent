/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS loader is needed to transpile and resolve app aliases in this offline test process. */
// Targeted regression test for src/lib/agent/run-status.ts.
// Covers the step-history cap: the agent UI shows live progress while a run is
// active, so the retained window must be the most recent steps, not the oldest.
require("./register-typescript.cjs");
const assert = require("node:assert/strict");
const {
  startAgentRun,
  updateAgentRun,
  readAgentRun,
} = require("../src/lib/agent/run-status.ts");

let count = 0;
async function check(label, run) {
  await run();
  console.log(`PASS ${++count}: ${label}`);
}

const executed = (actionType) => ({
  actionType,
  executed: true,
  decision: "ALLOW",
});

const repeat = (actionType, times) =>
  Array.from({ length: times }, () => executed(actionType));

async function main() {
  await check(
    "run status retains the 10 most recent execution steps, not the oldest",
    async () => {
      const owner = `progress_cap_${crypto.randomUUID()}`;
      const id = startAgentRun(owner);

      // 2 vòng planning đã đẩy lịch sử vượt ngưỡng 10 step.
      updateAgentRun(owner, id, "reading", repeat("GET_MENU_ITEM", 5));
      updateAgentRun(owner, id, "planning", repeat("LIST_MENU", 5));
      // Lượt thứ ba: 4 step thường + 1 step bị chặn.
      updateAgentRun(owner, id, "planning", [
        ...repeat("VIEW_CART", 4),
        { actionType: "ADD_TO_CART", executed: false, decision: "BLOCK" },
      ]);
      // Bước apply phải còn hiển thị được ở cuối run.
      updateAgentRun(owner, id, "applying", [executed("ADD_TO_CART")]);

      const run = readAgentRun(owner);
      assert.equal(run.steps.length, 10);

      // 10 step gần nhất là các step 7..16: VIEW_CART x4, BLOCK, ADD_TO_CART completed
      // cộng phần đuôi của lượt planning thứ hai (LIST_MENU x4).
      assert.equal(
        run.steps.filter((step) => step.action === "GET_MENU_ITEM").length,
        0,
        "steps từ lượt cũ nhất phải bị loại khỏi cửa sổ 10 step",
      );
      assert.equal(
        run.steps.filter((step) => step.action === "LIST_MENU").length,
        4,
        "chỉ 4 step LIST_MENU gần nhất còn lại",
      );
      assert.deepEqual(run.steps[8], {
        action: "ADD_TO_CART",
        status: "blocked",
      });
      assert.deepEqual(run.steps[9], {
        action: "ADD_TO_CART",
        status: "completed",
      });
    },
  );

  await check(
    "run status phase and DTO shape are unchanged by step retention",
    async () => {
      const owner = `progress_dto_${crypto.randomUUID()}`;
      const id = startAgentRun(owner);
      const phases = [
        "interpreting",
        "reading",
        "planning",
        "applying",
        "awaiting_confirmation",
        "completed",
        "failed",
      ];
      for (const phase of phases) {
        updateAgentRun(owner, id, phase, repeat("SEARCH_MENU", 2));
        assert.equal(readAgentRun(owner).phase, phase);
      }

      const run = readAgentRun(owner);
      assert.deepEqual(Object.keys(run).sort(), [
        "id",
        "phase",
        "steps",
        "updatedAt",
      ]);
      assert.equal(run.id, id);
      assert.equal(typeof run.updatedAt, "number");
      for (const step of run.steps)
        assert.deepEqual(Object.keys(step).sort(), ["action", "status"]);
      assert.ok(run.steps.length <= 10);
    },
  );

  console.log(`\n${count} run-status regression checks passed.`);
}

main().catch((error) => {
  console.error(`FAIL: ${error.stack ?? error}`);
  process.exitCode = 1;
});
