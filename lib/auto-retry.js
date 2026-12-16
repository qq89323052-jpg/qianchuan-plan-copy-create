(function (root) {
  "use strict";

  const MAX_RETRIES = 2;
  const DELAY_MS = 5000;
  const STALL_MS = 120000;

  function progressSignature(job) {
    if (!job) return "";
    return [
      job.status,
      job.step,
      job.index,
      job.completed,
      job.resultReady,
      job.resultReadyAt,
      job.publishClickedIndex,
      job.savedIndex,
      job.savedPlanId,
      job.publishedName,
      job.detail,
      job.leftUnenabled,
    ].join("|");
  }

  function stampProgress(job) {
    if (!job) return job;
    const signature = progressSignature(job);
    if (job.progressSignature === signature && job.progressAt) return job;
    return Object.assign({}, job, { progressSignature: signature, progressAt: Date.now() });
  }

  function nextAttempt(job, reason) {
    if (!job || job.status !== "stopped") return { retry: false, exhausted: false, patch: {} };
    if (/已暂停/.test(String(reason || job.reason || ""))) return { retry: false, exhausted: false, patch: {} };
    const index = job.index;
    const samePlan = job.autoRetryIndex === index;
    const count = (samePlan ? Number(job.autoRetryCount) || 0 : 0) + 1;
    if (count > MAX_RETRIES) {
      return { retry: false, exhausted: true, patch: { autoRetryIndex: index, autoRetryCount: MAX_RETRIES } };
    }
    return {
      retry: true,
      exhausted: false,
      patch: {
        autoRetryIndex: index,
        autoRetryCount: count,
        autoRetryToken: Math.random().toString(36).slice(2) + Date.now().toString(36),
        autoRetryAt: Date.now() + DELAY_MS,
      },
    };
  }

  const api = {
    MAX_RETRIES: MAX_RETRIES,
    DELAY_MS: DELAY_MS,
    STALL_MS: STALL_MS,
    progressSignature: progressSignature,
    stampProgress: stampProgress,
    nextAttempt: nextAttempt,
  };

  root.QcAutoRetry = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
