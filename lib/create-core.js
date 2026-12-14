(function (root) {
  "use strict";

  const INTENT = Object.freeze({
    changeBid: false,
    changeAudience: true,
    replaceCreative: false,
    enableNewPlans: true,
    modifyOriginal: false,
  });

  function normalizeText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function planNameForAudience(audience) {
    return normalizeText(audience);
  }

  function renameKeepingAudience(audience, seed) {
    const base = planNameForAudience(audience) || "计划";
    const n = typeof seed === "number" ? seed : Math.floor(1000 + Math.random() * 9000);
    const suffix = "-" + String(n) + String(Math.floor((typeof seed === "number" ? seed : n) % 10));
    let name = base;
    if (name.length + suffix.length > 50) name = name.slice(0, Math.max(1, 50 - suffix.length));
    return name + suffix;
  }

  function validateDraft(draft) {
    const errors = [];
    const mother = draft && draft.mother;
    if (!mother || !normalizeText(mother.id)) {
      errors.push("请勾选恰好一条母计划。");
    }
    const audiences = Array.isArray(draft && draft.audiences)
      ? draft.audiences.map(normalizeText).filter(Boolean)
      : [];
    if (!audiences.length) {
      errors.push("请至少保留一个自定义人群包。");
    }
    return errors;
  }

  function buildSummary(job) {
    const mother = job.mother || {};
    const items = job.items || [];
    const lines = [
      "母计划：" + (mother.name || mother.id || "（未知）") + "（ID:" + (mother.id || "") + "）",
      "要建 " + items.length + " 条新计划。",
      "每条只换自定义人群里的一个人群包，其余设置跟母计划一样。",
      "母计划本身不动。",
      "新计划放在母计划所在的广告组。",
      "新计划名称写成对应人群包名字。",
      "新计划出来后直接开启投放。",
      "确认后才会开始。",
      "",
      "清单：",
    ];
    items.forEach((item, index) => {
      lines.push(index + 1 + ". 人群包「" + item.audience + "」→ 计划名「" + item.planName + "」");
    });
    return lines.join("\n");
  }

  function createJob(draft) {
    const errors = validateDraft(draft);
    if (errors.length) return { ok: false, errors: errors, job: null };
    const audiences = draft.audiences.map(normalizeText).filter(Boolean);
    const mother = {
      id: String(draft.mother.id),
      name: normalizeText(draft.mother.name),
    };
    if (normalizeText(draft.mother.groupName)) mother.groupName = normalizeText(draft.mother.groupName);
    const job = {
      version: 1,
      status: "awaiting_confirm",
      confirmed: false,
      index: 0,
      completed: 0,
      leftUnenabled: 0,
      mother: mother,
      items: audiences.map((audience) => ({
        audience: audience,
        planName: planNameForAudience(audience),
      })),
      intent: Object.assign({}, INTENT),
      step: "idle",
      knownIds: Array.isArray(draft.knownIds) ? draft.knownIds.map(String) : [],
      stoppedAt: null,
      reason: "",
      createdIds: [],
      renameLog: [],
    };
    return { ok: true, errors: [], job: job };
  }

  function confirmJob(job) {
    if (!job || job.status !== "awaiting_confirm") {
      return { ok: false, job: job, reason: "当前没有待确认的新建清单。" };
    }
    const next = clone(job);
    next.confirmed = true;
    next.status = "running";
    next.step = "copy";
    return { ok: true, job: next };
  }

  function canExecute(job) {
    return Boolean(job && job.confirmed === true && job.status === "running");
  }

  function currentItem(job) {
    if (!job || !Array.isArray(job.items)) return null;
    return job.items[job.index] || null;
  }

  function stopJob(job, reason) {
    const next = clone(job || {});
    next.status = "stopped";
    next.stoppedAt = typeof next.index === "number" ? next.index : 0;
    next.reason = normalizeText(reason) || "已停止。";
    return next;
  }

  function markDone(job, result) {
    if (!canExecute(job)) return stopJob(job, "还没有确认，不能继续。");
    const next = clone(job);
    const info = result || {};
    if (info.createdId) next.createdIds.push(String(info.createdId));
    if (info.skippedEnable) next.leftUnenabled = (next.leftUnenabled || 0) + 1;
    if (info.renamedTo) {
      next.renameLog = next.renameLog || [];
      next.renameLog.push({
        audience: (currentItem(job) && currentItem(job).audience) || "",
        publishedName: String(info.renamedTo),
      });
    }
    next.completed += 1;
    next.index += 1;
    next.step = "copy";
    if (next.index >= next.items.length) {
      next.status = "done";
      next.step = "done";
    }
    return next;
  }

  function progressText(job) {
    if (!job) return "";
    const total = (job.items || []).length;
    const done = job.completed || 0;
    if (job.status === "stopped") {
      const current = currentItem(job);
      const label = current ? current.audience || current.planName : "";
      return (
        "已停止。做到第 " +
        ((job.stoppedAt || 0) + 1) +
        " 条" +
        (label ? "（" + label + "）" : "") +
        "，已完成 " +
        done +
        " 条，共 " +
        total +
        " 条。原因：" +
        (job.reason || "未知") +
        (job.leftUnenabled ? " 其中 " + job.leftUnenabled + " 条分不清要开启哪一条，没有开启。" : "")
      );
    }
    if (job.status === "done") {
      const skipped = job.leftUnenabled || 0;
      const renames = (job.renameLog || [])
        .map((item) => "「" + (item.audience || "") + "」改成了「" + (item.publishedName || "") + "」")
        .filter(Boolean);
      return (
        "已完成 " +
        done +
        " 条，共 " +
        total +
        " 条。" +
        (skipped ? "其中 " + skipped + " 条分不清要开启哪一条，没有开启。" : "") +
        (renames.length ? " 改过名：" + renames.join("；") + "。" : "")
      );
    }
    if (job.status === "awaiting_confirm") {
      return "等待确认，确认前不会新建。";
    }
    const current = currentItem(job);
    return (
      "正在处理第 " +
      ((job.index || 0) + 1) +
      " 条，共 " +
      total +
      " 条" +
      (current ? "：" + (current.audience || current.planName) : "")
    );
  }

  const api = {
    INTENT: INTENT,
    normalizeText: normalizeText,
    planNameForAudience: planNameForAudience,
    renameKeepingAudience: renameKeepingAudience,
    validateDraft: validateDraft,
    buildSummary: buildSummary,
    createJob: createJob,
    confirmJob: confirmJob,
    canExecute: canExecute,
    currentItem: currentItem,
    stopJob: stopJob,
    markDone: markDone,
    progressText: progressText,
  };

  root.QianchuanPlanCreateCore = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
