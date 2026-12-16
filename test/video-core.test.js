const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../lib/video-core.js");

test("解析抖音视频链接：支持分享文案、裸域名，去重，拒绝纯ID", () => {
  const parsed = core.parseVideoLinks(
    [
      "7.67 复制打开抖音，看看这个视频 https://v.douyin.com/abc123/ 复制此链接",
      "v.douyin.com/abc123/",
      "7718244996448668962",
      "https://www.douyin.com/video/7718244996448668962",
      "",
    ].join("\n")
  );
  assert.deepEqual(parsed.links, [
    "https://v.douyin.com/abc123/",
    "https://www.douyin.com/video/7718244996448668962",
  ]);
  assert.equal(parsed.invalid.length, 1);
  assert.equal(parsed.invalid[0].line, 3);
});

test("创建任务：必须有计划、有链接、最多10个，且勾选数量和读到的一致", () => {
  const plans = [{ id: "1", name: "计划A" }];
  const noPlan = core.createJob({ plans: [], videoLinks: ["https://v.douyin.com/a/"] });
  assert.equal(noPlan.ok, false);
  const noLink = core.createJob({ plans: plans, videoLinks: [] });
  assert.equal(noLink.ok, false);
  const tooMany = core.createJob({
    plans: plans,
    videoLinks: Array.from({ length: 11 }, (_, i) => "https://v.douyin.com/" + i + "/"),
  });
  assert.equal(tooMany.ok, false);
  const mismatch = core.createJob({
    plans: plans,
    videoLinks: ["https://v.douyin.com/a/"],
    displayedSelectedCount: 2,
  });
  assert.equal(mismatch.ok, false);
  const invalid = core.createJob({
    plans: plans,
    videoLinks: ["https://v.douyin.com/a/"],
    invalidLinks: [{ line: 1, text: "7718244996448668962" }],
  });
  assert.equal(invalid.ok, false);
});

test("成功创建视频修改任务并推进", () => {
  const created = core.createJob({
    plans: [
      { id: "1", name: "计划A" },
      { id: "2", name: "计划B" },
    ],
    videoLinks: ["https://v.douyin.com/a/"],
    displayedSelectedCount: 2,
  });
  assert.equal(created.ok, true);
  let job = created.job;
  assert.equal(job.status, "running");
  assert.equal(job.step, "list");
  assert.equal(job.index, 0);
  job = Object.assign({}, job, { step: "saved", savedIndex: 0, savedPlanId: "1" });
  job = core.advanceJob(job);
  assert.equal(job.index, 1);
  assert.equal(job.completed, 1);
  assert.equal(job.step, "list");
  assert.equal(job.status, "running");
  job = Object.assign({}, job, { step: "saved", savedIndex: 1, savedPlanId: "2" });
  job = core.advanceJob(job);
  assert.equal(job.status, "done");
  assert.equal(job.completed, 2);
});

test("保存结果文案判断：成功、失败和无关文案", () => {
  assert.deepEqual(core.classifySaveText("计划保存成功"), { success: true, failure: "" });
  assert.deepEqual(core.classifySaveText("更新计划成功"), { success: true, failure: "" });
  assert.deepEqual(core.classifySaveText("更新计划失败，请重试"), { success: false, failure: "更新计划失败" });
  assert.deepEqual(core.classifySaveText("网络异常，请重新提交"), { success: false, failure: "网络异常，请重新提交" });
  assert.deepEqual(core.classifySaveText("正在加载"), { success: false, failure: "" });
});

test("停止和继续", () => {
  let job = core.createJob({
    plans: [{ id: "1", name: "计划A" }],
    videoLinks: ["https://v.douyin.com/a/"],
  }).job;
  job = core.stopJob(job, "网络异常");
  assert.equal(job.status, "stopped");
  assert.match(core.progressText(job), /网络异常/);
  job = core.resumeJob(job);
  assert.equal(job.status, "running");
  assert.equal(job.reason, "");
});
