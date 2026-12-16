(function (root) {
  "use strict";

  const MAX_VIDEOS = 10;

  function normalizeText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function normalizePlans(plans) {
    return (Array.isArray(plans) ? plans : [])
      .map((plan) => ({
        id: normalizeText(plan && plan.id),
        name: normalizeText(plan && plan.name),
      }))
      .filter((plan) => plan.id);
  }

  function extractVideoLink(raw) {
    const line = normalizeText(raw);
    if (!line) return "";
    const urlMatch = line.match(/https?:\/\/[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+/i);
    if (urlMatch) return urlMatch[0].replace(/[)\]}>，。；、]+$/g, "");
    const bareMatch = line.match(/(?:^|[^A-Za-z0-9.-])((?:[A-Za-z0-9-]+\.)?(?:douyin\.com|iesdouyin\.com)\/[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+)/i);
    if (bareMatch) return "https://" + bareMatch[1].replace(/[)\]}>，。；、]+$/g, "");
    return "";
  }

  function parseVideoLinks(text) {
    const links = [];
    const invalid = [];
    String(text || "")
      .split(/\r?\n/)
      .forEach((raw, index) => {
        const line = normalizeText(raw);
        if (!line) return;
        const link = extractVideoLink(line);
        if (!link) {
          invalid.push({ line: index + 1, text: line });
          return;
        }
        if (links.indexOf(link) === -1) links.push(link);
      });
    return { links: links, invalid: invalid };
  }

  function parseSelectedCount(text) {
    const source = String(text || "");
    const patterns = [/已选(?:中|择)?\s*(\d+)\s*个\s*计划/, /已选(?:中|择)?\s*(\d+)\s*个/];
    for (const pattern of patterns) {
      const match = source.match(pattern);
      if (match) return Number(match[1]);
    }
    return null;
  }

  function classifySaveText(text) {
    const source = String(text || "");
    return {
      success: /计划保存成功|更新计划成功/.test(source),
      failure: (source.match(/更新计划失败|保存失败|网络异常，请重新提交|提交失败/) || [""])[0],
    };
  }

  function validateDraft(draft) {
    const errors = [];
    const plans = normalizePlans(draft && draft.plans);
    const links = Array.isArray(draft && draft.videoLinks)
      ? draft.videoLinks.map(normalizeText).filter(Boolean)
      : [];
    const invalid = Array.isArray(draft && draft.invalidLinks) ? draft.invalidLinks : [];
    if (!plans.length) errors.push("请先在计划列表勾选要修改的现有计划。");
    if (
      draft &&
      typeof draft.displayedSelectedCount === "number" &&
      plans.length &&
      draft.displayedSelectedCount !== plans.length
    ) {
      errors.push(
        "页面显示已选 " + draft.displayedSelectedCount + " 个计划，但只读到 " + plans.length + " 条。请只勾选当前页的计划，或清空计划搜索/筛选后重新检查。"
      );
    }
    if (invalid.length) {
      errors.push(
        "第 " + invalid.map((item) => item.line).join("、") + " 行不是抖音视频链接。请填完整的抖音视频链接，一行一个。"
      );
    }
    if (!links.length) errors.push("请填写至少一个抖音视频链接，一行一个。");
    if (links.length > MAX_VIDEOS) {
      errors.push("直播加热计划最多 " + MAX_VIDEOS + " 个视频，当前填了 " + links.length + " 个链接。");
    }
    return errors;
  }

  function createJob(draft) {
    const errors = validateDraft(draft);
    if (errors.length) return { ok: false, errors: errors, job: null };
    const now = Date.now();
    return {
      ok: true,
      errors: [],
      job: {
        version: 1,
        id: "qpv-" + now + "-" + Math.random().toString(36).slice(2, 8),
        status: "running",
        step: "list",
        index: 0,
        completed: 0,
        plans: normalizePlans(draft && draft.plans),
        videoLinks: (draft && draft.videoLinks ? draft.videoLinks : []).map(normalizeText).filter(Boolean),
        ownerTab: "",
        aavid: normalizeText(draft && draft.aavid),
        savedIndex: null,
        savedPlanId: "",
        pauseRequested: false,
        stopRequested: false,
        reason: "",
        detail: "",
        createdAt: now,
        updatedAt: now,
      },
    };
  }

  function stopJob(job, reason) {
    return Object.assign({}, job, {
      status: "stopped",
      reason: normalizeText(reason) || "已停止。",
      detail: "",
      updatedAt: Date.now(),
    });
  }

  function resumeJob(job) {
    return Object.assign({}, job, {
      status: "running",
      reason: "",
      detail: "",
      updatedAt: Date.now(),
    });
  }

  function advanceJob(job) {
    const total = job.plans.length;
    const index = Number(job.index || 0) + 1;
    const done = index >= total;
    return Object.assign({}, job, {
      index: done ? total : index,
      completed: Number(job.completed || 0) + 1,
      status: done ? "done" : "running",
      step: done ? "done" : "list",
      savedIndex: null,
      savedPlanId: "",
      reason: "",
      detail: "",
      updatedAt: Date.now(),
    });
  }

  function progressText(job) {
    if (!job) return "";
    const total = job.plans.length;
    const index = Math.min(Number(job.index || 0), Math.max(0, total - 1));
    const plan = job.plans[index] || {};
    const label = plan.name || plan.id || "";
    const current = Math.min(Number(job.index || 0) + 1, total);
    if (job.status === "done") return "已完成 " + job.completed + "/" + total + " 条计划。";
    if (job.status === "stopped") {
      return (
        "已停止。做到第 " + current + "/" + total + " 条计划（" + label + "），已完成 " +
        job.completed + " 条。原因：" + (job.reason || "未知原因")
      );
    }
    if (job.detail) return "第 " + current + "/" + total + " 条计划（" + label + "）：" + job.detail;
    return "准备处理第 " + current + "/" + total + " 条计划（" + label + "），已完成 " + job.completed + " 条。";
  }

  const api = {
    MAX_VIDEOS: MAX_VIDEOS,
    normalizeText: normalizeText,
    extractVideoLink: extractVideoLink,
    parseVideoLinks: parseVideoLinks,
    parseSelectedCount: parseSelectedCount,
    classifySaveText: classifySaveText,
    validateDraft: validateDraft,
    createJob: createJob,
    stopJob: stopJob,
    resumeJob: resumeJob,
    advanceJob: advanceJob,
    progressText: progressText,
  };

  root.QianchuanPlanVideoCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
