(function (root) {
  "use strict";

  // v1.6.0 素材/人群追投批量创建：只做任务拆分、校验、命名；页面操作在 boost-content.js。
  function parseLinks(text) {
    return String(text || "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }

  function numText(value) {
    const number = Number(value);
    return Number.isFinite(number) ? String(number) : "";
  }

  function buildTasks(draft) {
    const errors = [];
    const mode = draft && draft.mode === "ctrl" ? "ctrl" : "volume";
    const material = draft && draft.material === "room" ? "room" : "video";
    const links = parseLinks(draft && draft.links);
    const budget = Number(draft && draft.budget);
    const hours = Number(draft && draft.hours);
    const bid = Number(draft && draft.bid);
    const count = Math.floor(Number(draft && draft.count) || 1);
    const merge = Boolean(draft && draft.merge);

    if (!(budget > 0)) errors.push(mode === "volume" ? "请填写大于 0 的调控总预算。" : "请填写大于 0 的调控日预算。");
    if (mode === "volume") {
      if (!(hours >= 0.5 && hours <= 24)) errors.push("调控时长需在 0.5~24 小时之间。");
    } else if (!(bid > 0)) {
      errors.push("请填写大于 0 的出价。");
    }
    if (material === "video") {
      if (!links.length) errors.push("请填写至少一个视频链接，一行一个。");
      if (merge && links.length > 20) errors.push("合并成一条任务最多 20 个视频。");
      if (!merge && links.length > 100) errors.push("一次最多批量创建 100 条任务。");
    } else if (!(count >= 1 && count <= 100)) {
      errors.push("直播间画面的创建数量需在 1~100 之间。");
    }
    if (errors.length) return { ok: false, errors: errors, tasks: [] };

    const tasks = [];
    if (material === "room") {
      for (let i = 0; i < count; i += 1) tasks.push({ material: "room", links: [] });
    } else if (merge) {
      tasks.push({ material: "video", links: links });
    } else {
      links.forEach((link) => tasks.push({ material: "video", links: [link] }));
    }
    const prefix = mode === "volume" ? "放量" : "控成本";
    const materialLabel = material === "video" ? "视频" : "画面";
    const amount = numText(budget);
    const tail = mode === "volume" ? numText(hours) : numText(bid);
    tasks.forEach((task, index) => {
      task.index = index;
      task.mode = mode;
      task.name = prefix + "-" + materialLabel + "-" + amount + "-" + tail + "-" + (index + 1);
      task.budget = budget;
      task.hours = mode === "volume" ? hours : null;
      task.bid = mode === "ctrl" ? bid : null;
    });
    return { ok: true, errors: [], tasks: tasks };
  }

  const api = { parseLinks: parseLinks, buildTasks: buildTasks };
  root.QcBoostCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
