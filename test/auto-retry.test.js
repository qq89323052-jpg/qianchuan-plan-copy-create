const test = require("node:test");
const assert = require("node:assert/strict");
const autoRetry = require("../lib/auto-retry.js");

function stopped(extra) {
  return Object.assign({ id: "job-1", status: "stopped", index: 3, reason: "页面没加载出来" }, extra || {});
}

test("同一计划失败后自动重试，保留次数和令牌", () => {
  const first = autoRetry.nextAttempt(stopped(), "页面没加载出来");
  assert.equal(first.retry, true);
  assert.equal(first.patch.autoRetryIndex, 3);
  assert.equal(first.patch.autoRetryCount, 1);
  assert.ok(first.patch.autoRetryToken);
  assert.ok(first.patch.autoRetryAt > Date.now());

  const second = autoRetry.nextAttempt(stopped(first.patch), "页面没加载出来");
  assert.equal(second.retry, true);
  assert.equal(second.patch.autoRetryCount, 2);
  assert.notEqual(second.patch.autoRetryToken, first.patch.autoRetryToken);

  const third = autoRetry.nextAttempt(stopped(second.patch), "页面没加载出来");
  assert.equal(third.retry, false);
  assert.equal(third.exhausted, true);
  assert.equal(third.patch.autoRetryCount, autoRetry.MAX_RETRIES);
});

test("换到下一条计划后重新计算重试次数", () => {
  const result = autoRetry.nextAttempt(
    stopped({ autoRetryIndex: 3, autoRetryCount: 2 }),
    "页面没加载出来"
  );
  assert.equal(result.retry, false);
  const nextPlan = autoRetry.nextAttempt(
    stopped({ index: 4, autoRetryIndex: 3, autoRetryCount: 2 }),
    "页面没加载出来"
  );
  assert.equal(nextPlan.retry, true);
  assert.equal(nextPlan.patch.autoRetryCount, 1);
});

test("进度标记只在进度字段变化时更新时间", () => {
  const base = { status: "running", step: "copy", index: 0, completed: 0 };
  const first = autoRetry.stampProgress(base);
  assert.ok(first.progressAt);
  const same = autoRetry.stampProgress(Object.assign({}, first, { autoRetryCount: 5 }));
  assert.equal(same.progressAt, first.progressAt);
  const moved = autoRetry.stampProgress(Object.assign({}, first, { step: "await_result" }));
  assert.notEqual(moved.progressSignature, first.progressSignature);
  assert.ok(moved.progressAt >= first.progressAt);
});

test("暂停不算故障，不自动继续；运行中的任务不处理", () => {
  assert.equal(autoRetry.nextAttempt(stopped({ reason: "已暂停，点继续恢复。" }), "已暂停，点继续恢复。").retry, false);
  assert.equal(autoRetry.nextAttempt({ status: "running", index: 1 }, "x").retry, false);
  assert.equal(autoRetry.nextAttempt(null, "x").retry, false);
});
