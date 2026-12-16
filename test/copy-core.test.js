const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../lib/copy-core.js");

function baseDraft(extra) {
  return Object.assign(
    {
      plans: [{ id: "1", name: "计划1" }],
      targetGroup: "测试广告组",
      materialKind: "video",
      materials: ["素材A"],
      deliveryMode: "keep",
      bidPrice: "",
      heatingTarget: "",
      useOriginalCreative: false,
    },
    extra || {}
  );
}

test("使用原计划视频时不需要素材，任务标记为不换素材", () => {
  const draft = baseDraft({
    useOriginalCreative: true,
    materialKind: undefined,
    materials: undefined,
  });
  const created = core.createJob(draft);
  assert.equal(created.ok, true);
  assert.equal(created.job.useOriginalCreative, true);
  assert.equal(created.job.intent.replaceCreative, false);
  assert.equal(created.job.materials.length, 0);
  assert.equal(core.shouldReplaceCreative(created.job), false);
  const summary = core.buildSummary(created.job);
  assert.match(summary, /使用原计划视频（不换素材）/);
  assert.doesNotMatch(summary, /统一换成这套/);
});

test("不勾选原视频时仍然必须填素材", () => {
  const created = core.createJob(
    baseDraft({ useOriginalCreative: false, materialKind: undefined, materials: undefined })
  );
  assert.equal(created.ok, false);
  assert.ok(created.errors.some((msg) => /请选择统一换成/.test(msg)));
  assert.ok(created.errors.some((msg) => /请填写要统一换成/.test(msg)));
});

test("原本换素材的任务仍按换素材处理", () => {
  const created = core.createJob(baseDraft());
  assert.equal(created.ok, true);
  assert.equal(created.job.useOriginalCreative, false);
  assert.equal(created.job.intent.replaceCreative, true);
  assert.equal(core.shouldReplaceCreative(created.job), true);
  const summary = core.buildSummary(created.job);
  assert.match(summary, /统一换成这套视频/);
  assert.match(summary, /1\. 素材A/);
});
