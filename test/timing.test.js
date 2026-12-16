const test = require("node:test");
const assert = require("node:assert/strict");
const timing = require("../lib/timing.js");

function copyJob(extra) {
  return Object.assign(
    {
      status: "running",
      step: "copy",
      index: 0,
      completed: 0,
      plans: [{ name: "计划A" }, { name: "计划B" }],
    },
    extra || {}
  );
}

test("按步骤汇总耗时并统计每条总耗时", () => {
  let job = copyJob();
  job = timing.track(job, "copy", 0);
  job = timing.track(Object.assign({}, job, { step: "await_creation" }), "copy", 1000);
  job = timing.track(Object.assign({}, job, { step: "creation" }), "copy", 3000);
  job = timing.track(Object.assign({}, job, { step: "await_result" }), "copy", 4000);
  job = timing.track(Object.assign({}, job, { resultReady: 0 }), "copy", 6000);
  job = timing.track(Object.assign({}, job, { status: "done", step: "done" }), "copy", 7000);

  const report = timing.report(job, "copy", 7000);
  assert.match(report, /按步骤汇总/);
  assert.match(report, /查找计划并点复制：合计 1\.0秒/);
  assert.match(report, /等待复制页：合计 2\.0秒/);
  assert.match(report, /填写并发布：合计 1\.0秒/);
  assert.match(report, /等待发布结果：合计 2\.0秒/);
  assert.match(report, /开启新计划：合计 1\.0秒/);
  assert.match(report, /活动耗时：7\.0秒/);
  assert.match(report, /每条总耗时（秒）：#1 7\.0/);
  assert.match(report, /最慢的 1 条/);
  assert.match(report, /计划A/);
});

test("停止和自动重试等待不计入活动耗时", () => {
  let job = copyJob();
  job = timing.track(job, "copy", 0);
  job = timing.track(Object.assign({}, job, { status: "stopped" }), "copy", 1000);
  job = timing.track(Object.assign({}, job, { status: "running", step: "copy" }), "copy", 5000);
  job = timing.track(Object.assign({}, job, { step: "await_creation" }), "copy", 6000);

  const report = timing.report(job, "copy", 6000);
  assert.match(report, /活动耗时：2\.0秒/);
  assert.match(report, /查找计划并点复制：合计 2\.0秒，平均 1\.0秒，2 次/);
  assert.doesNotMatch(report, /已停止/);
});

test("改视频按 detail 记录，运行中的当前步骤也计入", () => {
  let job = {
    status: "running",
    step: "editing",
    index: 0,
    detail: "正在清空原视频",
    plans: [{ name: "视频计划" }],
  };
  job = timing.track(job, "video", 0);
  job = timing.track(Object.assign({}, job, { detail: "正在保存计划" }), "video", 500);

  const report = timing.report(job, "video", 1200);
  assert.match(report, /正在清空原视频：合计 500毫秒/);
  assert.match(report, /正在保存计划：合计 700毫秒/);
  assert.match(report, /活动耗时：1\.2秒/);
  assert.match(report, /当前步骤：正在保存计划/);
});

test("没有 task timing 时给出提示", () => {
  const report = timing.report({ status: "running", step: "copy" }, "copy");
  assert.match(report, /还没有耗时数据/);
});

test("多条任务按条目汇总并列出最慢条目", () => {
  let job = copyJob();
  job = timing.track(job, "copy", 0);
  job = timing.track(Object.assign({}, job, { step: "await_creation" }), "copy", 1000);
  job = timing.track(Object.assign({}, job, { step: "creation" }), "copy", 2000);
  job = timing.track(Object.assign({}, job, { step: "await_result" }), "copy", 3000);
  job = timing.track(Object.assign({}, job, { resultReady: 0 }), "copy", 4000);
  job = timing.track(Object.assign({}, job, { index: 1, step: "copy", completed: 1 }), "copy", 5000);
  job = timing.track(Object.assign({}, job, { step: "await_creation" }), "copy", 6500);
  job = timing.track(Object.assign({}, job, { status: "done", step: "done" }), "copy", 7000);

  const report = timing.report(job, "copy", 7000);
  assert.match(report, /活动耗时：7\.0秒/);
  assert.match(report, /每条总耗时（秒）：#1 5\.0，#2 2\.0/);
  assert.match(report, /最慢的 2 条/);
  assert.match(report, /#1 计划A：5\.0秒/);
  assert.match(report, /#2 计划B：2\.0秒/);
});
