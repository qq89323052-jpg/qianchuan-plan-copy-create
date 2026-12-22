const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../lib/bid-core.js");

test("出价 = 有效看播成本 - 下浮金额", () => {
  assert.equal(core.computeBid("0.11", 0), 0.11);
  assert.equal(core.computeBid("0.27", 0), 0.27);
  assert.equal(core.computeBid(0.37, 0.05), 0.32);
  assert.equal(core.computeBid("0.11", "0.01"), 0.1);
});

test("下浮后不能低于 0.10 元，负下浮按 0 处理", () => {
  assert.equal(core.computeBid(0.11, 0.05), 0.1);
  assert.equal(core.computeBid(0.11, 10), 0.1);
  assert.equal(core.computeBid(0.5, -1), 0.5);
  assert.equal(core.computeBid(0.06, 0), 0.1);
  assert.equal(core.MIN_BID, 0.1);
});

test("无有效看播成本（-- / 0.00 / 空）不生成新出价，不能误改成 0.10", () => {
  assert.equal(core.computeBid("--", 0), null);
  assert.equal(core.computeBid("0.00", 0), null);
  assert.equal(core.computeBid("", 0), null);
  assert.equal(core.computeBid(null, 0), null);
});

test("数值解析兼容逗号、空白与货币文本，出价保留两位", () => {
  assert.equal(core.parseNumber("￥ 0.11"), 0.11);
  assert.equal(core.parseNumber("1,386.00"), 1386);
  assert.equal(core.computeBid(0.115, 0), 0.12);
});
