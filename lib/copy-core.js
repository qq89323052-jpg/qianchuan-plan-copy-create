(function (root) {
  "use strict";

  const INTENT = Object.freeze({
    changeBid: false,
    changeAudience: false,
    replaceCreative: true,
    enableNewPlans: true,
    modifyOriginal: false,
  });

  const DELIVERY_KEEP = "keep";
  const DELIVERY_COST = "cost_control";
  const DELIVERY_VOLUME = "volume";
  const HEATING_POPULARITY = "live_popularity";
  const HEATING_WATCH = "effective_watch";

  const BLOCKING_COPY_TEXTS = [
    "抖音号授权失效",
    "不可编辑或复制计划",
    "优化目标已下线",
    "不支持复制该计划",
  ];

  function normalizeText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function parseSelectedCount(text) {
    const source = String(text || "");
    const patterns = [
      /已选(?:中|择)?\s*(\d+)\s*个\s*计划/,
      /已选(?:中|择)?\s*(\d+)\s*个/,
    ];
    for (const pattern of patterns) {
      const match = source.match(pattern);
      if (match) return Number(match[1]);
    }
    return null;
  }

  function parseMaterials(text) {
    return String(text || "")
      .split(/\r?\n/)
      .map((line) => normalizeText(line))
      .filter(Boolean);
  }

  function normalizeDeliveryMode(value) {
    const mode = normalizeText(value) || DELIVERY_KEEP;
    if (mode === DELIVERY_KEEP || mode === DELIVERY_COST || mode === DELIVERY_VOLUME) return mode;
    return null;
  }

  function normalizeHeatingTarget(value) {
    const target = normalizeText(value);
    if (!target) return null;
    if (target === HEATING_POPULARITY || target === "直播人气提升") return HEATING_POPULARITY;
    if (target === HEATING_WATCH || target === "有效看播提升") return HEATING_WATCH;
    return null;
  }

  function parseBidPrice(value) {
    if (value === null || value === undefined || value === "") return null;
    const text = normalizeText(value).replace(/,/g, "");
    if (!text) return null;
    if (!/^\d+(\.\d+)?$/.test(text)) return NaN;
    return Number(text);
  }

  function heatingTargetLabel(target) {
    if (target === HEATING_POPULARITY) return "直播人气提升";
    if (target === HEATING_WATCH) return "有效看播提升";
    return "";
  }

  function deliverySummaryLine(job) {
    const mode = (job && job.deliveryMode) || DELIVERY_KEEP;
    if (mode === DELIVERY_COST) {
      return "投放方式：控成本投放，出价：" + String(job.bidPrice) + "。定向沿用原计划，这次不改。";
    }
    if (mode === DELIVERY_VOLUME) {
      return (
        "投放方式：放量投放，加热目标：" +
        heatingTargetLabel(job.heatingTarget) +
        "。定向沿用原计划，这次不改。"
      );
    }
    return "投放方式：沿用原计划。出价和定向沿用原计划，这次不改。";
  }

  function buildSummary(job) {
    const plans = job.plans || [];
    const materials = job.materials || [];
    const kind = job.materialKind === "image" ? "画面" : "视频";
    const lines = [
      "要复制 " + plans.length + " 条计划。",
      "放到广告组：" + (job.targetGroup || "（未选）"),
    ];
    if (job.useOriginalCreative) {
      lines.push("使用原计划视频（不换素材）。");
    } else {
      lines.push("统一换成这套" + kind + "：");
      materials.forEach((item, index) => {
        lines.push(index + 1 + ". " + item);
      });
    }
    lines.push(deliverySummaryLine(job));
    lines.push("原计划不动。");
    lines.push("新计划复制出来后直接开启投放。");
    lines.push("确认后才会开始复制。");
    return lines.join("\n");
  }

  function validateDraft(draft) {
    const errors = [];
    const useOriginal = Boolean(draft && draft.useOriginalCreative);
    if (!draft || !Array.isArray(draft.plans) || draft.plans.length === 0) {
      errors.push("还没有读到勾选的计划。");
    }
    if (!normalizeText(draft && draft.targetGroup)) {
      errors.push("请填写新计划要放到的广告组。");
    }
    if (!useOriginal) {
      if (!draft || (draft.materialKind !== "video" && draft.materialKind !== "image")) {
        errors.push("请选择统一换成视频还是画面。");
      }
      if (!draft || !Array.isArray(draft.materials) || draft.materials.length === 0) {
        errors.push("请填写要统一换成的视频或画面，一行一个。");
      }
    }
    if (
      draft &&
      typeof draft.displayedSelectedCount === "number" &&
      Array.isArray(draft.plans) &&
      draft.displayedSelectedCount !== draft.plans.length
    ) {
      errors.push(
        "页面显示已选 " +
          draft.displayedSelectedCount +
          " 个计划，但只读到 " +
          draft.plans.length +
          " 条，先不复制。"
      );
    }

    const deliveryMode = normalizeDeliveryMode(draft && draft.deliveryMode);
    if (!deliveryMode) {
      errors.push("投放方式只能选沿用原计划、控成本投放或放量投放。");
    } else if (deliveryMode === DELIVERY_COST) {
      const bid = parseBidPrice(draft && draft.bidPrice);
      if (bid === null || Number.isNaN(bid) || !(bid > 0)) {
        errors.push("选了控成本投放，请填写大于 0 的出价。");
      }
    } else if (deliveryMode === DELIVERY_VOLUME) {
      const heating = normalizeHeatingTarget(draft && draft.heatingTarget);
      if (!heating) {
        errors.push("选了放量投放，请选择加热目标：直播人气提升或有效看播提升。");
      }
    }
    return errors;
  }

  function createJob(draft) {
    const errors = validateDraft(draft);
    if (errors.length) {
      return { ok: false, errors: errors, job: null };
    }
    const deliveryMode = normalizeDeliveryMode(draft.deliveryMode) || DELIVERY_KEEP;
    const useOriginalCreative = Boolean(draft.useOriginalCreative);
    const materials = Array.isArray(draft.materials)
      ? draft.materials.map((item) => normalizeText(item))
      : [];
    const bidPrice =
      deliveryMode === DELIVERY_COST ? parseBidPrice(draft.bidPrice) : null;
    const heatingTarget =
      deliveryMode === DELIVERY_VOLUME ? normalizeHeatingTarget(draft.heatingTarget) : null;
    const intent = Object.assign({}, INTENT, {
      changeBid: deliveryMode === DELIVERY_COST,
      replaceCreative: !useOriginalCreative,
    });
    const job = {
      version: 1,
      status: "awaiting_confirm",
      confirmed: false,
      index: 0,
      completed: 0,
      plans: draft.plans.map((plan) => ({
        id: String(plan.id),
        name: normalizeText(plan.name),
      })),
      targetGroup: normalizeText(draft.targetGroup),
      materialKind: draft.materialKind,
      materials: materials,
      useOriginalCreative: useOriginalCreative,
      deliveryMode: deliveryMode,
      bidPrice: bidPrice,
      heatingTarget: heatingTarget,
      intent: intent,
      step: "idle",
      knownIds: Array.isArray(draft.knownIds) ? draft.knownIds.map(String) : [],
      stoppedAt: null,
      reason: "",
      createdIds: [],
    };
    return { ok: true, errors: [], job: job };
  }

  function confirmJob(job) {
    if (!job || job.status !== "awaiting_confirm") {
      return { ok: false, job: job, reason: "当前没有待确认的复制清单。" };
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

  function currentPlan(job) {
    if (!job || !Array.isArray(job.plans)) return null;
    return job.plans[job.index] || null;
  }

  function stopJob(job, reason) {
    const next = clone(job || {});
    next.status = "stopped";
    next.stoppedAt = typeof next.index === "number" ? next.index : 0;
    next.reason = normalizeText(reason) || "已停止。";
    return next;
  }

  function markCopied(job, createdId) {
    if (!canExecute(job)) return stopJob(job, "还没有确认，不能继续。");
    const next = clone(job);
    if (createdId) next.createdIds.push(String(createdId));
    next.completed += 1;
    next.index += 1;
    next.step = "copy";
    if (next.index >= next.plans.length) {
      next.status = "done";
      next.step = "done";
    }
    return next;
  }

  function isBlockingCopyMessage(text) {
    const source = normalizeText(text);
    return BLOCKING_COPY_TEXTS.some((item) => source.indexOf(item) !== -1);
  }

  function shouldTouchBid(job) {
    if (job && job.intent) return Boolean(job.intent.changeBid);
    return INTENT.changeBid;
  }

  function shouldTouchAudience(job) {
    if (job && job.intent) return Boolean(job.intent.changeAudience);
    return INTENT.changeAudience;
  }

  function shouldReplaceCreative(job) {
    if (job && typeof job.useOriginalCreative === "boolean") return !job.useOriginalCreative;
    if (job && job.intent) return Boolean(job.intent.replaceCreative);
    return INTENT.replaceCreative;
  }

  function shouldChangeDelivery(job) {
    const mode = (job && job.deliveryMode) || DELIVERY_KEEP;
    return mode === DELIVERY_COST || mode === DELIVERY_VOLUME;
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function progressText(job) {
    if (!job) return "";
    const total = (job.plans || []).length;
    const done = job.completed || 0;
    if (job.status === "stopped") {
      const current = currentPlan(job);
      const label = current ? current.name || current.id : "";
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
      return (
        "已完成 " +
        done +
        " 条，共 " +
        total +
        " 条。" +
        (skipped ? "其中 " + skipped + " 条分不清要开启哪一条，没有开启。" : "")
      );
    }
    if (job.status === "awaiting_confirm") {
      return "等待确认，确认前不会复制。";
    }
    const current = currentPlan(job);
    return (
      "正在处理第 " +
      ((job.index || 0) + 1) +
      " 条，共 " +
      total +
      " 条" +
      (current ? "：" + (current.name || current.id) : "")
    );
  }

  const api = {
    INTENT: INTENT,
    DELIVERY_KEEP: DELIVERY_KEEP,
    DELIVERY_COST: DELIVERY_COST,
    DELIVERY_VOLUME: DELIVERY_VOLUME,
    HEATING_POPULARITY: HEATING_POPULARITY,
    HEATING_WATCH: HEATING_WATCH,
    normalizeText: normalizeText,
    parseSelectedCount: parseSelectedCount,
    parseMaterials: parseMaterials,
    normalizeDeliveryMode: normalizeDeliveryMode,
    normalizeHeatingTarget: normalizeHeatingTarget,
    parseBidPrice: parseBidPrice,
    heatingTargetLabel: heatingTargetLabel,
    buildSummary: buildSummary,
    validateDraft: validateDraft,
    createJob: createJob,
    confirmJob: confirmJob,
    canExecute: canExecute,
    currentPlan: currentPlan,
    stopJob: stopJob,
    markCopied: markCopied,
    isBlockingCopyMessage: isBlockingCopyMessage,
    shouldTouchBid: shouldTouchBid,
    shouldTouchAudience: shouldTouchAudience,
    shouldReplaceCreative: shouldReplaceCreative,
    shouldChangeDelivery: shouldChangeDelivery,
    progressText: progressText,
  };

  root.QianchuanPlanCopyCore = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
