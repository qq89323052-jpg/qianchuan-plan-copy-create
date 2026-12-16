(function (root) {
  "use strict";

  const FEATURE_NAMES = {
    copy: "复制并统一换素材",
    create: "按母计划换人群包新建",
    video: "批量改直播加热视频",
  };

  function text(value) {
    return String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  }

  function featureName(feature) {
    return FEATURE_NAMES[feature] || feature || "任务";
  }

  function videoLabel(job) {
    if (job.status === "stopped") return "已停止";
    if (job.status === "done" || job.step === "done") return "完成";
    const detail = text(job.detail);
    if (detail) return detail;
    const step = text(job.step);
    if (step === "list") return "列表处理";
    if (step === "editing") return "编辑计划";
    if (step === "saving") return "保存计划";
    if (step === "saved") return "已保存，等待回列表";
    return step || "处理中";
  }

  function listLabel(job, feature) {
    if (job.status === "stopped") return "已停止";
    if (job.status === "done" || job.step === "done") return "完成";
    const step = text(job.step);
    if (step === "copy") return feature === "create" ? "查找母计划并点复制" : "查找计划并点复制";
    if (step === "await_creation") return "等待复制页";
    if (step === "creation") return "填写并发布";
    if (step === "await_result") return job.resultReady === job.index ? "开启新计划" : "等待发布结果";
    return step || "处理中";
  }

  function labelFor(job, feature) {
    if (!job) return "";
    return feature === "video" ? videoLabel(job) : listLabel(job, feature);
  }

  function signature(job, feature, label) {
    const index = Number(job.index) || 0;
    const step = text(job.step);
    let extra = "";
    if (feature === "video") {
      extra = job.savedIndex === job.index ? "saved" : "";
    } else {
      extra = job.resultReady === job.index ? "ready" : "";
    }
    return [job.status || "", step, index, label, extra].join("|");
  }

  function initTiming(feature, now) {
    return {
      feature: feature,
      startedAt: now,
      lastSig: "",
      lastLabel: "",
      lastIndex: 0,
      lastStep: "",
      lastStatus: "",
      lastActive: false,
      lastAt: now,
      labels: {},
      items: {},
    };
  }

  function addLabel(labels, label, ms) {
    const prev = labels[label] || { ms: 0, count: 0, max: 0 };
    labels[label] = {
      ms: (Number(prev.ms) || 0) + ms,
      count: (Number(prev.count) || 0) + 1,
      max: Math.max(Number(prev.max) || 0, ms),
    };
  }

  function addItem(items, index, label, ms) {
    const key = String(index);
    const prev = items[key] || { ms: 0, labels: {} };
    const prevLabels = prev.labels || {};
    items[key] = {
      ms: (Number(prev.ms) || 0) + ms,
      labels: Object.assign({}, prevLabels, {
        [label]: (Number(prevLabels[label]) || 0) + ms,
      }),
    };
  }

  function track(job, feature, nowOverride) {
    if (!job) return job;
    const now = typeof nowOverride === "number" ? nowOverride : Date.now();
    const label = labelFor(job, feature);
    const sig = signature(job, feature, label);
    const status = text(job.status);
    const index = Number(job.index) || 0;
    const existing = job.timing && typeof job.timing === "object" ? job.timing : null;
    const state =
      existing && existing.feature === feature && existing.lastSig
        ? existing
        : initTiming(feature, now);
    if (!state.lastSig) {
      state.lastSig = sig;
      state.lastLabel = label;
      state.lastIndex = index;
      state.lastStep = text(job.step);
      state.lastStatus = status;
      state.lastActive = status === "running";
      state.lastAt = now;
      return Object.assign({}, job, { timing: state });
    }
    if (sig === state.lastSig) {
      return Object.assign({}, job, { timing: state });
    }
    const labels = Object.assign({}, state.labels || {});
    const items = Object.assign({}, state.items || {});
    if (state.lastActive) {
      const lastAt = Number.isFinite(Number(state.lastAt)) ? Number(state.lastAt) : now;
      const ms = Math.max(0, now - lastAt);
      if (ms > 0) {
        addLabel(labels, state.lastLabel, ms);
        addItem(items, state.lastIndex, state.lastLabel, ms);
      }
    }
    const next = Object.assign({}, state, {
      feature: feature,
      lastSig: sig,
      lastLabel: label,
      lastIndex: index,
      lastStep: text(job.step),
      lastStatus: status,
      lastActive: status === "running",
      lastAt: now,
      labels: labels,
      items: items,
    });
    return Object.assign({}, job, { timing: next });
  }

  function totalCount(job) {
    if (Array.isArray(job.items)) return job.items.length;
    if (Array.isArray(job.plans)) return job.plans.length;
    return 0;
  }

  function itemName(job, index) {
    const i = Number(index);
    let name = "";
    if (Array.isArray(job.items)) {
      const item = job.items[i];
      if (item) name = item.planName || item.audience || item.name || "";
    }
    if (!name && Array.isArray(job.plans)) {
      const plan = job.plans[i];
      if (plan) name = plan.name || plan.id || "";
    }
    return text(name) || "第" + (i + 1) + "条";
  }

  function statusText(status) {
    if (status === "running") return "运行中";
    if (status === "stopped") return "已停止";
    if (status === "done") return "已完成";
    if (status === "awaiting_confirm") return "待确认";
    return text(status) || "未知";
  }

  function formatDuration(ms) {
    const value = Math.max(0, Number(ms) || 0);
    if (value >= 60000) {
      return Math.floor(value / 60000) + "分" + ((value % 60000) / 1000).toFixed(1) + "秒";
    }
    if (value >= 1000) return (value / 1000).toFixed(1) + "秒";
    return Math.round(value) + "毫秒";
  }

  function report(job, feature, nowOverride) {
    if (!job) return "没有可统计的任务。";
    const timing = job.timing;
    if (!timing || (!timing.labels && !timing.items)) {
      return "还没有耗时数据。请先让任务运行一段时间，再点「耗时统计」。";
    }
    const now = typeof nowOverride === "number" ? nowOverride : Date.now();
    const labels = Object.assign({}, timing.labels || {});
    const items = Object.assign({}, timing.items || {});
    let currentMs = 0;
    if (job.status === "running" && timing.lastActive) {
      const lastAt = Number.isFinite(Number(timing.lastAt)) ? Number(timing.lastAt) : now;
      currentMs = Math.max(0, now - lastAt);
      if (currentMs > 0) {
        addLabel(labels, timing.lastLabel, currentMs);
        addItem(items, timing.lastIndex, timing.lastLabel, currentMs);
      }
    }
    const totalMs = Object.keys(labels).reduce((sum, label) => sum + (Number(labels[label].ms) || 0), 0);
    const total = totalCount(job);
    const completed = Number(job.completed) || 0;
    const taskId = job.id || (job.mother && job.mother.id ? "母计划 " + job.mother.id : "无");
    const lines = [];
    lines.push("【" + featureName(feature) + "】耗时统计");
    lines.push("任务ID：" + taskId + " | 状态：" + statusText(job.status) + " | 完成 " + completed + "/" + total);
    if (timing.startedAt) {
      lines.push(
        "开始：" +
          new Date(timing.startedAt).toLocaleString("zh-CN", { hour12: false }) +
          " | 活动耗时：" +
          formatDuration(totalMs)
      );
    } else {
      lines.push("活动耗时：" + formatDuration(totalMs));
    }
    lines.push("说明：只统计运行中的步骤，暂停/停止/自动重试等待不计时。");
    if (job.status === "running" && timing.lastActive) {
      lines.push("当前步骤：" + (timing.lastLabel || "处理中") + "（已进行 " + formatDuration(currentMs) + "）");
    }
    const labelEntries = Object.keys(labels)
      .map((label) => ({ label: label, ms: Number(labels[label].ms) || 0, count: Number(labels[label].count) || 0 }))
      .sort((a, b) => b.ms - a.ms);
    lines.push("");
    if (labelEntries.length) {
      lines.push("按步骤汇总：");
      for (const entry of labelEntries) {
        lines.push(
          "- " +
            entry.label +
            "：合计 " +
            formatDuration(entry.ms) +
            "，平均 " +
            formatDuration(entry.ms / Math.max(1, entry.count)) +
            "，" +
            entry.count +
            " 次"
        );
      }
    } else {
      lines.push("按步骤汇总：还没有记录到步骤。");
    }
    const itemEntries = Object.keys(items)
      .map((key) => ({
        index: Number(key),
        ms: Number(items[key].ms) || 0,
        labels: items[key].labels || {},
      }))
      .filter((entry) => Number.isFinite(entry.index))
      .sort((a, b) => a.index - b.index);
    if (itemEntries.length) {
      lines.push("");
      lines.push(
        "每条总耗时（秒）：" +
          itemEntries.map((entry) => "#" + (entry.index + 1) + " " + (entry.ms / 1000).toFixed(1)).join("，")
      );
      const slowest = itemEntries
        .slice()
        .sort((a, b) => b.ms - a.ms)
        .slice(0, 5);
      lines.push("最慢的 " + slowest.length + " 条：");
      for (const entry of slowest) {
        const steps = Object.keys(entry.labels)
          .map((label) => ({ label: label, ms: Number(entry.labels[label]) || 0 }))
          .sort((a, b) => b.ms - a.ms);
        const breakdown = steps.map((step) => step.label + " " + formatDuration(step.ms)).join("；");
        lines.push(
          "- #" +
            (entry.index + 1) +
            " " +
            itemName(job, entry.index) +
            "：" +
            formatDuration(entry.ms) +
            (breakdown ? "（" + breakdown + "）" : "")
        );
      }
    }
    return lines.join("\n");
  }

  async function copyText(value) {
    const content = String(value == null ? "" : value);
    try {
      if (root.navigator && root.navigator.clipboard && root.navigator.clipboard.writeText) {
        await root.navigator.clipboard.writeText(content);
        return true;
      }
    } catch (error) {}
    try {
      const doc = root.document;
      if (!doc) return false;
      const area = doc.createElement("textarea");
      area.value = content;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.left = "-9999px";
      area.style.top = "0";
      doc.body.appendChild(area);
      area.select();
      const ok = doc.execCommand("copy");
      area.remove();
      return Boolean(ok);
    } catch (error) {
      return false;
    }
  }

  const api = {
    track: track,
    report: report,
    labelFor: labelFor,
    formatDuration: formatDuration,
    copyText: copyText,
  };
  root.QcTiming = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
