const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../lib/boost-core.js");

test("放量视频：一行一个，1个或多个都生成独立任务，序号从1开始", () => {
  const one = core.buildTasks({ mode: "volume", material: "video", links: "https://v.douyin.com/a/", budget: 100, hours: 3.5 });
  assert.equal(one.ok, true);
  assert.equal(one.tasks.length, 1);
  assert.equal(one.tasks[0].name, "放量-视频-100-3.5-1");
  const many = core.buildTasks({
    mode: "volume",
    material: "video",
    links: "https://v.douyin.com/a/\n\nhttps://v.douyin.com/b/\nhttps://www.douyin.com/video/123",
    budget: 100,
    hours: 3.5,
  });
  assert.equal(many.ok, true);
  assert.equal(many.tasks.length, 3);
  assert.deepEqual(many.tasks.map((t) => t.name), [
    "放量-视频-100-3.5-1",
    "放量-视频-100-3.5-2",
    "放量-视频-100-3.5-3",
  ]);
  assert.deepEqual(many.tasks[1].links, ["https://v.douyin.com/b/"]);
});

test("放量合并：多个视频放进同一条任务", () => {
  const merged = core.buildTasks({
    mode: "volume",
    material: "video",
    merge: true,
    links: "https://v.douyin.com/a/\nhttps://v.douyin.com/b/",
    budget: 100,
    hours: 3.5,
  });
  assert.equal(merged.ok, true);
  assert.equal(merged.tasks.length, 1);
  assert.equal(merged.tasks[0].name, "放量-视频-100-3.5-1");
  assert.equal(merged.tasks[0].links.length, 2);
});

test("直播间画面：按数量生成，名称用 画面", () => {
  const room = core.buildTasks({ mode: "volume", material: "room", budget: 100, hours: 3.5, count: 3 });
  assert.equal(room.ok, true);
  assert.equal(room.tasks.length, 3);
  assert.deepEqual(room.tasks.map((t) => t.name), [
    "放量-画面-100-3.5-1",
    "放量-画面-100-3.5-2",
    "放量-画面-100-3.5-3",
  ]);
  assert.deepEqual(room.tasks[0].links, []);
});

test("控成本：名称 控成本-视频-预算-出价-序号，优化目标直播间成交", () => {
  const ctrl = core.buildTasks({
    mode: "ctrl",
    material: "video",
    links: "https://v.douyin.com/a/\nhttps://v.douyin.com/b/",
    budget: 100,
    bid: 8,
  });
  assert.equal(ctrl.ok, true);
  assert.equal(ctrl.tasks.length, 2);
  assert.equal(ctrl.tasks[0].name, "控成本-视频-100-8-1");
  assert.equal(ctrl.tasks[1].name, "控成本-视频-100-8-2");
  assert.equal(ctrl.tasks[0].bid, 8);
  assert.equal(ctrl.tasks[0].hours, null);
});

test("缺视频、预算/时长/出价非法、合并超20个会报错", () => {
  assert.equal(core.buildTasks({ mode: "volume", material: "video", links: "", budget: 100, hours: 3.5 }).ok, false);
  assert.equal(core.buildTasks({ mode: "volume", material: "video", links: "x", budget: 0, hours: 3.5 }).ok, false);
  assert.equal(core.buildTasks({ mode: "volume", material: "video", links: "x", budget: 100, hours: 30 }).ok, false);
  assert.equal(core.buildTasks({ mode: "ctrl", material: "video", links: "x", budget: 100, bid: 0 }).ok, false);
  const links = Array.from({ length: 21 }, (_, i) => "https://v.douyin.com/" + i + "/").join("\n");
  assert.equal(core.buildTasks({ mode: "volume", material: "video", merge: true, links, budget: 100, hours: 3.5 }).ok, false);
});
