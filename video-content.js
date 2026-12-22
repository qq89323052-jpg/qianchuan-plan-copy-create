(function () {
  "use strict";

  const core = globalThis.QianchuanPlanVideoCore;
  const autoRetry = globalThis.QcAutoRetry;
  const timing = globalThis.QcTiming;
  if (!core) return;
  if (window.__qcPlanVideoLoaded) return;
  window.__qcPlanVideoLoaded = true;

  const JOB_KEY = "qianchuanPlanVideoJob";
  const HIDE_BUTTONS_KEY = "qcPlanToolboxHideLaunchButtons";
  const LIST_PATH = "/brand_bid/promotion/";
  const EDIT_PATH = "/brand_bid/creation/feed-live-heating";
  const TAB_TOKEN_KEY = "qcPlanVideoTabToken";

  let busy = false;
  let previewing = false;
  let hideLaunchButtons = false;
  let pendingDraft = null;
  let lastJob = null;
  let tabOwnerReady = false;

  let tabToken = (function () {
    try {
      let token = sessionStorage.getItem(TAB_TOKEN_KEY);
      if (!token) {
        token = Math.random().toString(36).slice(2) + "-" + Date.now();
        sessionStorage.setItem(TAB_TOKEN_KEY, token);
      }
      return token;
    } catch (error) {
      return Math.random().toString(36).slice(2) + "-" + Date.now();
    }
  })();

  async function loadTabOwner() {
    let settled = false;
    const finish = (owner) => {
      if (settled) return;
      settled = true;
      if (owner) tabToken = owner;
      tabOwnerReady = true;
      tick().catch(() => {});
    };
    const timer = setTimeout(() => finish(""), 2500);
    for (let attempt = 0; attempt < 3 && !settled; attempt += 1) {
      try {
        const response = await chrome.runtime.sendMessage({ type: "qc-plan-video-tab-id" });
        if (response && response.tabId != null) finish("tab-" + response.tabId);
      } catch (error) {}
      if (!settled) await sleep(300);
    }
    finish("");
    clearTimeout(timer);
  }

  function closeTabForHandoff(owner) {
    const match = /^tab-(\d+)$/.exec(String(owner || ""));
    if (!match) return;
    try {
      chrome.runtime.sendMessage(
        { type: "qc-plan-video-close-tab", tabId: Number(match[1]) },
        () => void chrome.runtime.lastError
      );
    } catch (error) {}
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function activateThisTab() {
    // 后台标签页会被 Chrome 节流，回到列表收尾前先切回前台。
    try {
      chrome.runtime.sendMessage({ type: "qc-activate-tab" });
    } catch (error) {}
  }

  function normalizeText(value) {
    return core.normalizeText(value);
  }

  function visible(el) {
    if (!el || !(el instanceof Element)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function textOf(el) {
    return normalizeText(el && (el.innerText || el.textContent));
  }

  function ownText(el) {
    if (!el) return "";
    let text = "";
    el.childNodes.forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) text += node.textContent;
    });
    return normalizeText(text);
  }

  // v1.4.2：千川新版“一键清空”和“添加视频”是带蓝色文字的链接/span，不再是 <button>。
  // 按可见文字精确找，避免只查 button 时清空被跳过（托管计划/自定义计划都一样）。
  function findByExactText(label, root) {
    const scope = root || document;
    const nodes = Array.from(scope.querySelectorAll("button, a, span, div, li, label, p"));
    return nodes.filter((node) => visible(node) && (ownText(node) === label || textOf(node) === label));
  }

  function clickElement(el) {
    if (!el) return;
    el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    el.click();
  }

  function setNativeInput(input, value) {
    if (!input) return;
    const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
    if (proto && proto.set) proto.set.call(input, value);
    else input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function pressEnter(input) {
    if (!input) return;
    ["keydown", "keyup"].forEach((type) => {
      input.dispatchEvent(
        new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true })
      );
    });
  }

  async function waitFor(fn, timeoutMs, intervalMs) {
    const deadline = Date.now() + (timeoutMs || 5000);
    while (Date.now() < deadline) {
      try {
        const value = fn();
        if (value) return value;
      } catch (error) {}
      await sleep(intervalMs || 200);
    }
    return null;
  }

  function isListPage() {
    return location.pathname.indexOf(LIST_PATH) !== -1;
  }

  function isEditPage() {
    if (location.pathname.indexOf(EDIT_PATH) === -1) return false;
    const params = new URLSearchParams(location.search);
    return params.get("type") === "edit";
  }

  function currentEditPlanId() {
    try {
      return normalizeText(new URLSearchParams(location.search).get("adId"));
    } catch (error) {
      return "";
    }
  }

  function currentEditPlanName() {
    const labels = Array.from(document.querySelectorAll("label, div, span")).filter(
      (node) => visible(node) && /^计划名称/.test(textOf(node))
    );
    for (const label of labels) {
      let scope = label.parentElement;
      for (let i = 0; i < 6 && scope; i += 1) {
        const input = Array.from(scope.querySelectorAll("input, textarea")).find(
          (item) =>
            visible(item) &&
            item.type !== "checkbox" &&
            item.type !== "radio" &&
            item.type !== "hidden"
        );
        if (input) return normalizeText(input.value);
        scope = scope.parentElement;
      }
    }
    return "";
  }

  function pageMatchesPlan(plan) {
    if (!plan) return false;
    if (String(plan.id) === String(currentEditPlanId())) return true;
    const pageName = currentEditPlanName();
    return Boolean(pageName && normalizeText(plan.name) && pageName === normalizeText(plan.name));
  }

  function currentAavid() {
    try {
      return normalizeText(new URLSearchParams(location.search).get("aavid"));
    } catch (error) {
      return "";
    }
  }

  function promotionListUrl(aavid) {
    const url = new URL("https://qianchuan.jinritemai.com/brand_bid/promotion/standard");
    if (aavid) url.searchParams.set("aavid", aavid);
    return url.toString();
  }

  function storageGet() {
    return new Promise((resolve) => {
      chrome.storage.local.get([JOB_KEY], (result) => resolve(result ? result[JOB_KEY] || null : null));
    });
  }

  function storageSet(job) {
    return new Promise((resolve) => {
      const stamped = job && autoRetry ? autoRetry.stampProgress(job) : job;
      const next = stamped && timing ? timing.track(stamped, "video") : stamped;
      chrome.storage.local.set({ [JOB_KEY]: next }, () => resolve());
    });
  }

  function clearJob() {
    return new Promise((resolve) => {
      chrome.storage.local.remove([JOB_KEY], () => resolve());
    });
  }

  async function patchJob(jobId, patch) {
    const job = await storageGet();
    if (!job || job.id !== jobId) return null;
    const next = Object.assign({}, job, patch, { updatedAt: Date.now() });
    await storageSet(next);
    return next;
  }

  let autoRetryTimer = null;

  function scheduleAutoRetry(jobId, token, count, index) {
    if (!autoRetry) return;
    clearTimeout(autoRetryTimer);
    autoRetryTimer = setTimeout(async () => {
      const latest = await storageGet();
      if (!latest || latest.id !== jobId || latest.status !== "stopped") return;
      if (latest.autoRetryToken !== token || latest.autoRetryCount !== count || latest.autoRetryIndex !== index) return;
      await continueStopped(true);
    }, autoRetry.DELAY_MS);
  }

  async function stopById(jobId, reason) {
    const job = await storageGet();
    if (!job || job.id !== jobId) return;
    const stopped = core.stopJob(job, reason);
    const plan = autoRetry ? autoRetry.nextAttempt(stopped, reason) : { retry: false, exhausted: false, patch: {} };
    const next = Object.assign({}, stopped, plan.patch);
    if (plan.exhausted) next.reason = String(next.reason || "") + "（已自动重试 " + autoRetry.MAX_RETRIES + " 次仍失败，请人工处理）";
    await storageSet(next);
    lastJob = next;
    renderLaunch(next);
    if (panel()) renderPanel(next);
    if (plan.retry && next.autoRetryToken) {
      scheduleAutoRetry(next.id, next.autoRetryToken, next.autoRetryCount, next.index);
    }
  }

  async function setDetail(jobId, detail) {
    const job = await storageGet();
    if (!job || job.id !== jobId || job.status !== "running") return null;
    const next = Object.assign({}, job, { detail: detail, updatedAt: Date.now() });
    await storageSet(next);
    lastJob = next;
    if (panel()) renderPanel(next);
    return next;
  }

  /* ---------- plan list ---------- */

  function checkboxChecked(box) {
    if (!box) return false;
    const input = box.matches("input[type='checkbox']") ? box : box.querySelector("input[type='checkbox']");
    if (input) return Boolean(input.checked);
    const ariaNode = box.matches("[aria-checked]") ? box : box.querySelector("[aria-checked]");
    if (ariaNode) return ariaNode.getAttribute("aria-checked") === "true";
    const classText = [box.className, ...Array.from(box.querySelectorAll("[class]")).map((n) => n.className)]
      .map((value) => String(value || ""))
      .join(" ");
    return /(^|\s)(is-checked|checked|checkbox-checked|ovui-checkbox--checked)(\s|$)/.test(classText);
  }

  function rowOf(node) {
    let current = node;
    for (let i = 0; i < 8 && current; i += 1) {
      if (current.querySelector && current.querySelector(".checkbox") && current.querySelector(".ad-id")) {
        return current;
      }
      current = current.parentElement;
    }
    return node.parentElement;
  }

  function planFromRow(row) {
    const idNode = row && row.querySelector(".ad-id");
    const idText = textOf(idNode);
    const match = idText.match(/ID[:：]\s*([0-9]+)/);
    if (!match) return null;
    const nameNode = row.querySelector(".text.ad, [title]");
    const name = normalizeText((nameNode && (nameNode.getAttribute("title") || textOf(nameNode))) || "");
    const box = row.querySelector(".checkbox") || row.querySelector("input[type='checkbox']");
    return { id: match[1], name: name, checked: checkboxChecked(box), row: row };
  }

  function planFromTableRow(row) {
    if (!row) return null;
    const className = String(row.className || "");
    if (className.indexOf("ovui-t-summary") !== -1) return null;
    if (row.querySelector("th")) return null;
    const text = textOf(row);
    const match = text.match(/ID[:：]\s*([0-9]{6,})/);
    if (!match) return null;
    const box =
      row.querySelector("input.ovui-checkbox__input") ||
      row.querySelector("input[type='checkbox']") ||
      row.querySelector(".ovui-checkbox");
    const name = normalizeText(text.split(/ID[:：]/)[0]).replace(/自定义$/, "").trim();
    return { id: match[1], name: name, checked: checkboxChecked(box), row: row };
  }

  function visiblePlans() {
    const plans = [];
    const seen = new Map();
    const add = (plan) => {
      if (!plan) return;
      const prev = seen.get(plan.id);
      if (!prev) {
        seen.set(plan.id, plan);
        plans.push(plan);
        return;
      }
      if (!prev.checked && plan.checked) {
        prev.checked = true;
        prev.row = plan.row;
      }
      if (!prev.name && plan.name) prev.name = plan.name;
    };
    Array.from(document.querySelectorAll("tr.ovui-tr, .ovui-tr")).forEach((row) => add(planFromTableRow(row)));
    Array.from(document.querySelectorAll(".ad-id")).forEach((idNode) => add(planFromRow(rowOf(idNode))));
    return plans;
  }

  function scroller() {
    const candidates = [
      document.querySelector(".table-content"),
      document.querySelector(".ovui-table-body"),
      document.querySelector(".virtual-container"),
    ].filter(Boolean);
    for (const el of candidates) {
      if (el.scrollHeight > el.clientHeight + 4) return el;
    }
    const row = document.querySelector("tr.ovui-tr .ovui-checkbox__input, tr.ovui-tr");
    let current = row && row.parentElement;
    while (current && current !== document.body) {
      const style = window.getComputedStyle(current);
      const overflow = style.overflowY;
      if ((overflow === "auto" || overflow === "scroll") && current.scrollHeight > current.clientHeight + 4) {
        return current;
      }
      current = current.parentElement;
    }
    return candidates[0] || null;
  }

  async function collectPlans() {
    const found = new Map();
    const box = scroller();
    const remember = () => {
      visiblePlans().forEach((plan) => {
        found.set(plan.id, { id: plan.id, name: plan.name, checked: plan.checked });
      });
    };
    remember();
    if (box && box.scrollHeight > box.clientHeight + 4) {
      const start = box.scrollTop;
      box.scrollTop = 0;
      await sleep(250);
      remember();
      let guard = 0;
      while (guard < 80 && box.scrollTop + box.clientHeight < box.scrollHeight - 2) {
        box.scrollTop = Math.min(box.scrollHeight, box.scrollTop + Math.max(56, box.clientHeight - 56));
        await sleep(220);
        remember();
        guard += 1;
      }
      box.scrollTop = start;
      await sleep(150);
    }
    const all = Array.from(found.values());
    return {
      all: all,
      selected: all.filter((plan) => plan.checked),
      displayedSelectedCount: core.parseSelectedCount(document.body.innerText),
    };
  }

  function planTabButton() {
    const tabs = Array.from(document.querySelectorAll("[role='tab'], .ovui-tabs__item, .ovui-tabs-tab, button, div, span"));
    const hits = tabs.filter((node) => visible(node) && textOf(node) === "计划");
    return hits.find((node) => node.getAttribute("role") === "tab" || /tab/.test(String(node.className))) || hits[0] || null;
  }

  function planHeaderReady() {
    return Array.from(document.querySelectorAll("th, .ovui-th, div, span")).some(
      (node) => visible(node) && textOf(node) === "计划名称"
    );
  }

  async function ensurePlanTab() {
    if (planHeaderReady()) return true;
    const tab = planTabButton();
    if (!tab) return false;
    clickElement(tab);
    for (let i = 0; i < 20; i += 1) {
      await sleep(250);
      if (planHeaderReady()) return true;
    }
    return false;
  }

  function planSearchInput() {
    const inputs = Array.from(document.querySelectorAll("input")).filter((input) =>
      /计划名称/.test(input.getAttribute("placeholder") || "")
    );
    return inputs.find(visible) || inputs[0] || null;
  }

  async function clearPlanSearch() {
    const input = planSearchInput();
    if (!input || !input.value) return;
    setNativeInput(input, "");
    pressEnter(input);
    await sleep(800);
  }

  async function revealPlan(planId) {
    if (visiblePlans().some((plan) => plan.id === String(planId))) return true;
    const box = scroller();
    if (!box) return false;
    box.scrollTop = 0;
    await sleep(200);
    let guard = 0;
    while (guard < 80) {
      if (visiblePlans().some((plan) => plan.id === String(planId))) return true;
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 2) break;
      box.scrollTop = Math.min(box.scrollHeight, box.scrollTop + Math.max(56, box.clientHeight - 56));
      await sleep(200);
      guard += 1;
    }
    return visiblePlans().some((plan) => plan.id === String(planId));
  }

  async function findPlan(plan) {
    await ensurePlanTab();
    const ready = await waitFor(() => {
      if (!isListPage()) return false;
      const rows = document.querySelectorAll("tr.ovui-tr, .ovui-tr").length;
      return rows ? true : false;
    }, 20000, 250);
    if (!ready) return null;
    const input = planSearchInput();
    let found = visiblePlans().find((item) => item.id === plan.id);
    if (found) return found;
    if (input) {
      setNativeInput(input, plan.id);
      pressEnter(input);
      found = await waitFor(() => visiblePlans().find((item) => item.id === plan.id), 6000, 250);
      if (found) return found;
      if (plan.name) {
        setNativeInput(input, plan.name);
        pressEnter(input);
        found = await waitFor(() => visiblePlans().find((item) => item.id === plan.id), 6000, 250);
        if (found) return found;
      }
    }
    if (await revealPlan(plan.id)) {
      found = visiblePlans().find((item) => item.id === plan.id);
      if (found) return found;
    }
    return null;
  }

  function editActionForPlan(plan) {
    if (!plan || !plan.row) return null;
    const nodes = Array.from(plan.row.querySelectorAll(".oc-promotion-operation-action-item, span, button, a")).filter(
      (node) => visible(node) && (ownText(node) || textOf(node)) === "编辑"
    );
    const action = nodes.find((node) => /oc-promotion-operation-action-item/.test(String(node.className || ""))) || nodes[0];
    if (!action) return null;
    return action.closest("button, a, [role='button']") || action;
  }

  function editBlockingMessage() {
    const nodes = Array.from(document.querySelectorAll(".ovui-modal, [role='dialog'], [class*='toast']")).filter(visible);
    for (const node of nodes) {
      const text = textOf(node);
      if (/不可编辑|无法编辑|不支持编辑|编辑失败|无权限|没有权限/.test(text)) return text.slice(0, 200);
    }
    return "";
  }

  function visibleModalText() {
    const modals = Array.from(document.querySelectorAll(".ovui-modal, [role='dialog']")).filter(visible);
    for (const modal of modals) {
      const text = textOf(modal);
      if (text) return text.slice(0, 200);
    }
    return "";
  }

  async function applyPauseOrStop(job) {
    if (!job || job.status !== "running") return false;
    if (job.stopRequested) {
      await clearJob();
      lastJob = null;
      renderLaunch(null);
      const box = panel();
      if (box) {
        const summary = box.querySelector(".qc-summary");
        const confirmRow = box.querySelector(".qc-confirm-row");
        if (summary) setHidden(summary, true);
        if (confirmRow) setHidden(confirmRow, true);
        setError("");
        renderPanel(null);
      }
      return true;
    }
    if (job.pauseRequested) {
      const paused = Object.assign({}, core.stopJob(job, "已暂停，点继续恢复。"), {
        pauseRequested: false,
        stopRequested: false,
        step: "list",
        savedIndex: null,
        savedPlanId: "",
        updatedAt: Date.now(),
      });
      await storageSet(paused);
      lastJob = paused;
      renderLaunch(paused);
      if (panel()) renderPanel(paused);
      return true;
    }
    return false;
  }

  /* ---------- edit page ---------- */

  function findButton(text, opts) {
    const options = opts || {};
    return (
      Array.from(document.querySelectorAll("button")).find((button) => {
        if (!visible(button) || button.disabled) return false;
        if (textOf(button) !== text) return false;
        if (options.excludeDrawer && button.closest(".ovui-drawer")) return false;
        if (options.excludeModal && button.closest(".ovui-modal")) return false;
        if (options.excludeModal && button.closest(".ovui-drawer")) return false;
        return true;
      }) || null
    );
  }

  function findClearButton() {
    const nodes = findByExactText("一键清空").filter((node) => {
      if (node.closest("#qc-plan-video-panel, #qc-plan-video-launch")) return false;
      if (node.closest("[class*='drawer'], [role='dialog'], .ovui-modal")) return false;
      return true;
    });
    const leaves = nodes.filter((node) => !nodes.some((other) => other !== node && node.contains(other)));
    if (!leaves.length) return null;
    return leaves[0].closest("button, [role='button'], a") || leaves[0];
  }

  function findAddVideoButton() {
    const nodes = findByExactText("添加视频").filter((node) => {
      if (node.closest("#qc-plan-video-panel, #qc-plan-video-launch, nav, aside")) return false;
      if (node.closest("[class*='drawer'], [role='dialog'], .ovui-modal")) return false;
      return true;
    });
    const leaves = nodes.filter((node) => !nodes.some((other) => other !== node && node.contains(other)));
    if (!leaves.length) return null;
    return leaves[0].closest("button, [role='button'], a") || leaves[0];
  }

  function findSaveButton() {
    return findButton("保存", { excludeDrawer: true, excludeModal: true });
  }

  function findClearModal() {
    return (
      Array.from(document.querySelectorAll(".ovui-modal, [role='dialog'], [class*='modal']"))
        .filter(visible)
        .find((modal) => /清空|确定要清空吗/.test(textOf(modal))) || null
    );
  }

  function clearModalConfirm() {
    const modal = findClearModal();
    if (!modal) return null;
    return (
      Array.from(modal.querySelectorAll("button")).find(
        (button) => visible(button) && !button.disabled && /^(确定|确认|确定清空|确认清空|全部清空)$/.test(textOf(button))
      ) || null
    );
  }

  // v1.4.3：新版清空确认弹窗不一定有 .ovui-modal / role=dialog；直接按可见的「确定」
  // 文字往上找包含“清空”的弹层，找到就点（截图：确定要清空吗 → 确定）。
  function clearConfirmByText() {
    const nodes = findByExactText("确定").filter((node) => {
      if (node.closest("#qc-plan-video-panel, #qc-plan-video-launch")) return false;
      if (node.closest("[class*='drawer']")) return false;
      let scope = node;
      for (let depth = 0; depth < 8 && scope; depth += 1) {
        if (/清空/.test(textOf(scope))) return true;
        scope = scope.parentElement;
      }
      return false;
    });
    const leaves = nodes.filter((node) => !nodes.some((other) => other !== node && node.contains(other)));
    if (!leaves.length) return null;
    return leaves[0].closest("button, [role='button'], a") || leaves[0];
  }

  function findVideoDrawer() {
    const candidates = Array.from(document.querySelectorAll(".ovui-drawer__wrap--right, .ovui-drawer")).filter(visible);
    for (const node of candidates) {
      if (textOf(node).indexOf("我的视频") !== -1 && node.querySelector(".oc-create-material-submit-bar-wrapper")) {
        return node;
      }
    }
    return null;
  }

  function drawerCards(drawer) {
    if (!drawer) return [];
    return Array.from(drawer.querySelectorAll(".oc-create-material-card-wrapper")).filter(
      (card) => visible(card) && !card.closest(".oc-create-material-submit-bar-wrapper")
    );
  }

  function drawerSelectedCount(drawer) {
    if (!drawer) return 0;
    const bar = drawer.querySelector(".oc-create-material-submit-bar-count");
    const match = textOf(bar).match(/已选择\s*(\d+)\s*\//);
    return match ? Number(match[1]) : 0;
  }

  function drawerLinkSearchInput(drawer) {
    if (!drawer) return null;
    return (
      Array.from(drawer.querySelectorAll("input")).find(
        (input) => visible(input) && /搜索/.test(input.getAttribute("placeholder") || "")
      ) || null
    );
  }

  function drawerConfirmButton(drawer) {
    if (!drawer) return null;
    const bar = drawer.querySelector(".oc-create-material-submit-bar-wrapper");
    if (!bar) return null;
    return (
      Array.from(bar.querySelectorAll("button")).find(
        (button) =>
          visible(button) &&
          textOf(button) === "确定" &&
          !button.disabled &&
          !/disabled/.test(String(button.className || ""))
      ) || null
    );
  }

  function cardCover(card) {
    if (!card) return null;
    return (
      card.querySelector(".oc-create-material-card-content-show") ||
      card.querySelector(".oc-create-material-card-content") ||
      card
    );
  }

  function creativeCards() {
    // 自定义创意和托管计划（智能优选素材/基础素材）的卡片类名可能有差异，全部兼容。
    return Array.from(
      document.querySelectorAll(
        ".oc-create-material-card-wrapper, .create-lite-material-card-wrapper, [data-auto-id='create-material-card'], [class*='material-card-wrapper']"
      )
    ).filter(
      (card) =>
        visible(card) &&
        !card.closest(".ovui-drawer, [class*='drawer'], .ovui-modal, [role='dialog']") &&
        !card.closest(".oc-create-material-submit-bar-wrapper") &&
        !card.closest("#qc-plan-video-panel, #qc-plan-video-launch")
    );
  }

  // 页面上的“已添加: N/M”文字和卡片一一对应；托管计划新版界面卡片 class 可能变化，文字兜底。
  function creativeCountFromText() {
    const nodes = Array.from(document.querySelectorAll("span, div, p, a, button, em, strong")).filter(visible);
    for (const node of nodes) {
      const text = textOf(node);
      if (!/^已添加[：:]\s*\d+\s*\/\s*\d+/.test(text)) continue;
      let scope = node;
      for (let depth = 0; depth < 5 && scope; depth += 1) {
        const whole = textOf(scope);
        if (whole.indexOf("一键清空") !== -1 || whole.indexOf("添加视频") !== -1) {
          const match = text.match(/^已添加[：:]\s*(\d+)/);
          if (match) return Number(match[1]);
        }
        scope = scope.parentElement;
      }
    }
    return null;
  }

  function pageVideoCount() {
    const cards = creativeCards();
    if (cards.length) return cards.length;
    const byText = creativeCountFromText();
    return byText === null ? 0 : byText;
  }

  function successToastVisible() {
    const text = document.body ? document.body.innerText || "" : "";
    return core.classifySaveText(text).success;
  }

  function saveFailureMessage() {
    const nodes = Array.from(
      document.querySelectorAll(".ovui-modal, [role='dialog'], [class*='toast'], [class*='message']")
    ).filter(visible);
    for (const node of nodes) {
      const text = textOf(node);
      if (core.classifySaveText(text).failure) return text.slice(0, 240);
    }
    return "";
  }

  // 只检查新加/改动的文本，避免每 100ms 对整页做一次 innerText 重排；兜底扫描每 5 次轮询做一次。
  function watchSaveResult() {
    let success = false;
    let failure = "";
    const remember = (text) => {
      const result = core.classifySaveText(text);
      if (result.success) success = true;
      if (result.failure && !failure) failure = result.failure;
    };
    const inspect = (node) => {
      if (!node) return;
      if (node.nodeType === Node.TEXT_NODE) remember(node.textContent);
      else if (node.nodeType === Node.ELEMENT_NODE && !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/i.test(node.tagName)) {
        remember(node.textContent);
      }
    };
    const observer = new MutationObserver((records) => {
      records.forEach((record) => {
        if (record.type === "characterData") inspect(record.target.parentElement || record.target);
        else record.addedNodes.forEach(inspect);
      });
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    return {
      success: () => success,
      failure: () => failure,
      stop: () => observer.disconnect(),
    };
  }

  async function selectVideoByLink(link, index) {
    const drawer = findVideoDrawer();
    if (!drawer) return { ok: false, reason: "添加视频的音视频选择抽屉不见了。" };
    const search = drawerLinkSearchInput(drawer);
    if (!search) return { ok: false, reason: "找不到视频链接搜索框。" };
    const beforeCards = drawerCards(drawer);
    const beforeSignature = beforeCards.map((card) => textOf(card)).join("|");
    const beforeCount = drawerSelectedCount(drawer);
    setNativeInput(search, link);
    pressEnter(search);
    const startedAt = Date.now();
    let card = null;
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      const currentDrawer = findVideoDrawer();
      if (!currentDrawer) return { ok: false, reason: "视频选择抽屉被关闭了。" };
      const drawerText = textOf(currentDrawer);
      if (drawerText.indexOf("暂无可选视频") !== -1) {
        return { ok: false, reason: "第 " + (index + 1) + " 个视频链接搜索不到视频：" + link };
      }
      const cards = drawerCards(currentDrawer);
      const signature = cards.map((item) => textOf(item)).join("|");
      if (cards.length === 1 && (cards.length !== beforeCards.length || signature !== beforeSignature)) {
        card = cards[0];
        break;
      }
      if (cards.length > 1 && signature !== beforeSignature) {
        return {
          ok: false,
          reason: "第 " + (index + 1) + " 个视频链接搜索到多个视频，不能确定唯一一个：" + link,
        };
      }
      if (cards.length === 1 && signature === beforeSignature && Date.now() - startedAt > 4000) {
        card = cards[0];
        break;
      }
      await sleep(75);
    }
    if (!card) {
      return { ok: false, reason: "第 " + (index + 1) + " 个视频链接搜索时间过长，没有确定到唯一视频：" + link };
    }
    clickElement(cardCover(card));
    const before = beforeCount;
    const picked = await waitFor(() => {
      const currentDrawer = findVideoDrawer();
      if (!currentDrawer) return false;
      return drawerSelectedCount(currentDrawer) > before;
    }, 5000, 75);
    if (!picked) {
      return { ok: false, reason: "点了第 " + (index + 1) + " 个视频后没有确认选中：" + link };
    }
    const title = textOf(card).slice(0, 80);
    return { ok: true, title: title };
  }

  async function editLiveHeating(job, plan) {
    const jobId = job.id;
    await setDetail(jobId, "等待编辑页加载");
    const ready = await waitFor(
      () => isEditPage() && findSaveButton() && (findClearButton() || findAddVideoButton()),
      30000,
      100
    );
    if (!ready) {
      await stopById(jobId, "直播加热编辑页没有加载出视频区和保存按钮。");
      return;
    }

    // v1.4.2：先清空（托管计划、自定义计划都用页面上的「一键清空」），再添加新视频。
    // 旧逻辑只查到旧卡片才清空；托管计划卡片 class 不同时会跳过清空，直接添加。
    const existingCount = pageVideoCount();
    const clear = findClearButton();
    if (clear) {
      await setDetail(jobId, "正在一键清空原视频");
      clickElement(clear);
      const confirm = await waitFor(clearConfirmByText, 5000, 75);
      if (confirm) {
        clickElement(confirm);
      }
      const cleared = await waitFor(() => {
        if (creativeCards().length) return false;
        // v1.4.4：清空后「已添加: 0/10」和一键清空文字仍然留在页面上（变灰），
        // 不能用“一键清空按钮消失”判断清空完成，要看已添加数量为 0。
        return pageVideoCount() === 0;
      }, 10000, 100);
      if (!cleared) {
        await stopById(jobId, "点了「一键清空」后原视频没有清掉，已停止，没有保存。");
        return;
      }
    } else if (existingCount > 0) {
      await stopById(jobId, "找不到「一键清空」按钮，已停止，没有保存。");
      return;
    }

    const add = await waitFor(findAddVideoButton, 8000, 100);
    if (!add) {
      await stopById(jobId, "找不到可用的「添加视频」按钮，已停止，没有保存。");
      return;
    }
    await setDetail(jobId, "正在打开添加视频");
    clickElement(add);
    const drawer = await waitFor(findVideoDrawer, 12000, 100);
    if (!drawer) {
      await stopById(jobId, "点了「添加视频」后没有打开视频选择抽屉，已停止，没有保存。");
      return;
    }
    const search = await waitFor(() => drawerLinkSearchInput(findVideoDrawer()), 8000, 100);
    if (!search) {
      await stopById(jobId, "视频选择抽屉里找不到视频链接搜索框，已停止，没有保存。");
      return;
    }

    for (let i = 0; i < job.videoLinks.length; i += 1) {
      await setDetail(jobId, "正在选择视频 " + (i + 1) + "/" + job.videoLinks.length);
      const picked = await selectVideoByLink(job.videoLinks[i], i);
      if (!picked.ok) {
        await stopById(jobId, picked.reason);
        return;
      }
    }

    const finalDrawer = findVideoDrawer();
    if (!finalDrawer) {
      await stopById(jobId, "视频选择抽屉不见了，已停止，没有保存。");
      return;
    }
    if (drawerSelectedCount(finalDrawer) !== job.videoLinks.length) {
      await stopById(
        jobId,
        "视频选择数量是 " + drawerSelectedCount(finalDrawer) + "，和填的 " + job.videoLinks.length + " 个链接对不上，已停止，没有保存。"
      );
      return;
    }
    const confirm = drawerConfirmButton(finalDrawer);
    if (!confirm) {
      await stopById(jobId, "视频选择抽屉里找不到可用的「确定」按钮，已停止，没有保存。");
      return;
    }
    await setDetail(jobId, "正在确认添加视频");
    clickElement(confirm);
    const [closed, added] = await Promise.all([
      waitFor(() => !findVideoDrawer(), 10000, 75),
      waitFor(() => pageVideoCount() === job.videoLinks.length, 12000, 75),
    ]);
    if (!closed) {
      await stopById(jobId, "点了视频抽屉「确定」后抽屉没有关闭，已停止，没有保存。");
      return;
    }
    if (!added) {
      await stopById(
        jobId,
        "添加后页面上的视频数量是 " + pageVideoCount() + "，和要加的 " + job.videoLinks.length + " 个对不上，已停止，没有保存。"
      );
      return;
    }

    const save = findSaveButton();
    if (!save) {
      await stopById(jobId, "找不到「保存」按钮，已停止，没有保存。");
      return;
    }
    const saving = await patchJob(jobId, {
      step: "saving",
      detail: "正在保存计划",
      savedIndex: null,
      savedPlanId: "",
    });
    if (!saving || saving.status !== "running") return;
    const watcher = watchSaveResult();
    clickElement(save);

    try {
      for (let i = 0; i < 240; i += 1) {
        await sleep(100);
        if (!isEditPage()) break;
        const verdict = { success: watcher.success(), failure: watcher.failure() };
        if (i % 5 === 4) {
          if (!verdict.success) verdict.success = successToastVisible();
          if (!verdict.failure) verdict.failure = saveFailureMessage();
        }
        if (verdict.success) {
          const latest = await storageGet();
          if (!latest || latest.id !== jobId) return;
          const saved = Object.assign({}, latest, {
            step: "saved",
            savedIndex: latest.index,
            savedPlanId: plan.id,
            detail: "已保存，等待回到计划列表",
            updatedAt: Date.now(),
          });
          await storageSet(saved);
          lastJob = saved;
          renderLaunch(saved);
          if (panel()) renderPanel(saved);
          return;
        }
        if (verdict.failure) {
          await stopById(jobId, verdict.failure);
          return;
        }
      }
    } finally {
      watcher.stop();
    }
    if (isEditPage()) {
      const latest = await storageGet();
      if (latest && latest.id === jobId && latest.step === "saving") {
        await stopById(jobId, "保存后没有等到成功提示，结果未确认。请先到计划列表确认这一条有没有保存成功。");
      }
    }
  }

  /* ---------- page processing ---------- */

  async function handleList(job) {
    if (!job || job.status !== "running") return;
    if (job.ownerTab && job.ownerTab !== tabToken) return;
    if (!job.ownerTab) {
      await storageSet(Object.assign({}, job, { ownerTab: tabToken }));
      job = Object.assign({}, job, { ownerTab: tabToken });
    }
    if (job.status === "running" && (job.step === "saved" || job.step === "saving" || job.step === "list")) {
      activateThisTab();
    }

    if (job.step === "saved" || job.step === "saving") {
      if (job.step === "saved" && job.savedIndex !== job.index) {
        await stopById(job.id, "保存标记和当前计划序号对不上，已停止。请到计划列表确认。");
        return;
      }
      const next = core.advanceJob(job);
      await storageSet(next);
      lastJob = next;
      renderLaunch(next);
      if (panel()) renderPanel(next);
      if (next.status === "done") return;
      if (await applyPauseOrStop(next)) return;
      job = next;
    }

    if (job.step === "list" && (job.pauseRequested || job.stopRequested)) {
      await applyPauseOrStop(job);
      return;
    }

    if (job.step !== "list") {
      await stopById(
        job.id,
        "已经回到计划列表，但这一条还没完成保存（编辑流程未结束）。请确认这一条，再点继续或重新开启。"
      );
      return;
    }

    const plan = job.plans[job.index];
    if (!plan) {
      await stopById(job.id, "任务里找不到当前计划。");
      return;
    }
    await setDetail(job.id, "等待计划列表稳定");
    await sleep(300);
    let latest = await storageGet();
    if (!latest || latest.id !== job.id) return;
    if (latest.pauseRequested || latest.stopRequested) {
      await applyPauseOrStop(latest);
      return;
    }
    await setDetail(job.id, "正在查找计划并打开编辑页");
    let found = await findPlan(plan);
    if (!found) {
      await stopById(job.id, "计划列表里找不到当前计划（" + (plan.name || plan.id) + "，ID:" + plan.id + "）。");
      return;
    }
    latest = await storageGet();
    if (!latest || latest.id !== job.id) return;
    if (latest.pauseRequested || latest.stopRequested) {
      await applyPauseOrStop(latest);
      return;
    }
    await sleep(200);
    latest = await storageGet();
    if (!latest || latest.id !== job.id) return;
    if (latest.pauseRequested || latest.stopRequested) {
      await applyPauseOrStop(latest);
      return;
    }
    found = await findPlan(plan);
    if (!found) {
      await stopById(job.id, "计划列表里找不到当前计划（" + (plan.name || plan.id) + "，ID:" + plan.id + "）。");
      return;
    }
    const edit = editActionForPlan(found);
    if (!edit) {
      await stopById(job.id, "当前计划这一行找不到「编辑」按钮，已停止。");
      return;
    }
    const opened = Object.assign({}, job, {
      step: "editing",
      detail: "正在打开编辑页",
      ownerTab: "edit-pending",
      handoffFrom: tabToken,
      updatedAt: Date.now(),
    });
    await storageSet(opened);
    lastJob = opened;
    renderLaunch(opened);
    if (panel()) renderPanel(opened);
    clickElement(edit);
  }

  async function handleEdit(job) {
    if (!job || job.status !== "running") return;
    if (job.ownerTab && job.ownerTab !== tabToken) return;
    if (!isEditPage()) return;
    if (!job.ownerTab) {
      await storageSet(Object.assign({}, job, { ownerTab: tabToken }));
      job = Object.assign({}, job, { ownerTab: tabToken });
    }
    if (job.step === "saved") return;
    if (job.step === "saving") {
      const savingPlan = job.plans[job.index];
      if (successToastVisible() && pageMatchesPlan(savingPlan)) {
        const latest = await storageGet();
        if (!latest || latest.id !== job.id) return;
        const saved = Object.assign({}, latest, {
          step: "saved",
          savedIndex: latest.index,
          savedPlanId: (latest.plans[latest.index] || {}).id || "",
          updatedAt: Date.now(),
        });
        await storageSet(saved);
        return;
      }
      const failure = saveFailureMessage();
      if (failure) {
        await stopById(job.id, failure);
        return;
      }
      await stopById(job.id, "保存请求结果还没确认，请先到计划列表确认这一条有没有保存成功。");
      return;
    }
    if (job.step !== "editing") {
      await stopById(job.id, "任务状态和当前编辑页不一致，已停止。");
      return;
    }
    const blocking = editBlockingMessage();
    if (blocking) {
      await stopById(job.id, blocking);
      return;
    }
    const plan = job.plans[job.index];
    if (!plan) {
      await stopById(job.id, "任务里找不到当前计划。");
      return;
    }
    if (!pageMatchesPlan(plan)) {
      const prompt = visibleModalText();
      await stopById(
        job.id,
        "当前编辑页不是当前要改的计划（页面计划ID和任务不一致），已停止。" + (prompt ? " 页面提示：" + prompt : "")
      );
      return;
    }
    await editLiveHeating(job, plan);
  }

  async function checkStall() {
    if (busy || !autoRetry) return;
    const job = await storageGet();
    if (!job || job.status !== "running" || !job.progressAt) return;
    if (Date.now() - Number(job.progressAt) < autoRetry.STALL_MS) return;
    const latest = await storageGet();
    if (!latest || latest.id !== job.id || latest.status !== "running" || latest.progressAt !== job.progressAt) return;
    await stopById(latest.id, "超过 " + Math.round(autoRetry.STALL_MS / 1000) + " 秒没有进度，自动重新开始。");
  }

  async function withJobLock(task) {
    if (navigator.locks && navigator.locks.request) {
      await navigator.locks.request("qc-plan-video-job", { ifAvailable: true }, async (lock) => {
        if (!lock) return;
        await task();
      });
      return;
    }
    await task();
  }

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const job = await storageGet();
      lastJob = job;
      renderLaunch(job);
      if (panel()) renderPanel(job);
      if (!tabOwnerReady) return;
      if (!job || job.status !== "running") return;
      await withJobLock(async () => {
        let latest = await storageGet();
        if (!latest || latest.status !== "running") return;
        const currentPlan = Array.isArray(latest.plans) ? latest.plans[latest.index] : null;
        const owner = String(latest.ownerTab || "");
        const pending = owner === "edit-pending" || (owner && !/^tab-/.test(owner) && latest.step === "editing");
        if (pending) {
          if (!(isEditPage() && pageMatchesPlan(currentPlan))) {
            if (latest.pauseRequested || latest.stopRequested) await applyPauseOrStop(latest);
            return;
          }
          const handoffFrom = latest.handoffFrom || "";
          latest = Object.assign({}, latest, { ownerTab: tabToken, handoffFrom: "", updatedAt: Date.now() });
          await storageSet(latest);
          if (handoffFrom && handoffFrom !== tabToken && handoffFrom !== latest.rootTab) {
            closeTabForHandoff(handoffFrom);
          }
        } else if (owner && owner !== tabToken && /^tab-/.test(owner)) {
          return;
        } else if (owner !== tabToken) {
          latest = Object.assign({}, latest, { ownerTab: tabToken, updatedAt: Date.now() });
          await storageSet(latest);
        }
        lastJob = latest;
        renderLaunch(latest);
        if (panel()) renderPanel(latest);
        if (isListPage()) await handleList(latest);
        else if (isEditPage()) await handleEdit(latest);
      });
    } catch (error) {
      const job = await storageGet();
      if (job && job.status === "running" && (!job.ownerTab || job.ownerTab === tabToken)) {
        await stopById(job.id, "执行时出错：" + (error && error.message ? error.message : "未知错误"));
      }
    } finally {
      busy = false;
    }
  }

  /* ---------- panel ---------- */

  function launchButton() {
    return document.getElementById("qc-plan-video-launch");
  }

  function panel() {
    return document.getElementById("qc-plan-video-panel");
  }

  function ensureLaunch() {
    if (launchButton()) return launchButton();
    const button = document.createElement("button");
    button.id = "qc-plan-video-launch";
    button.type = "button";
    button.textContent = "批量改直播加热视频";
    button.addEventListener("click", () => {
      openPanel().catch(reportUiError);
    });
    document.documentElement.appendChild(button);
    return button;
  }

  function jobLabel(job) {
    const progress = job.completed + "/" + job.plans.length;
    if (job.status === "done") return "改视频完成 · " + progress;
    if (job.status === "stopped") {
      return /已暂停/.test(job.reason || "") ? "改视频已暂停 · " + progress : "改视频已停 · " + progress;
    }
    if (job.pauseRequested) return "改视频暂停中 · " + progress;
    if (job.stopRequested) return "改视频停止中 · " + progress;
    return "改视频进度 · " + progress;
  }

  function renderLaunch(job) {
    const button = ensureLaunch();
    if (hideLaunchButtons) {
      button.style.display = "none";
      return;
    }
    if (job && (isListPage() || isEditPage())) {
      button.style.display = "";
      button.textContent = jobLabel(job);
      return;
    }
    if (isListPage()) {
      button.style.display = "";
      button.textContent = "批量改直播加热视频";
      return;
    }
    button.style.display = "none";
  }

  function setHidden(node, hidden) {
    if (!node) return;
    node.hidden = Boolean(hidden);
  }

  function setError(text) {
    const box = panel();
    if (!box) return;
    const node = box.querySelector(".qc-error");
    if (node) node.textContent = text || "";
  }

  function reportUiError(error) {
    setError(error && error.message ? error.message : String(error || "未知错误"));
  }

  function ensurePanel() {
    let box = panel();
    if (box) return box;
    box = document.createElement("div");
    box.id = "qc-plan-video-panel";
    box.style.display = "none";
    box.innerHTML =
      "<h2>批量改直播加热视频</h2>" +
      "<div class='qc-desc'>只改现有「直播加热」计划：先勾选计划，再填抖音视频链接（一行一个，最多 10 个）。会清空每个计划原视频并换成这组视频，只点保存，其他设置不动。</div>" +
      "<div class='qc-video-form'>" +
      "<div class='qc-selected-hint'>先在计划列表勾选计划，再点「检查清单」读取。</div>" +
      "<label>抖音视频链接，一行一个（最多 10 个）</label>" +
      "<textarea class='qc-video-links' placeholder='https://v.douyin.com/...'></textarea>" +
      "<div class='qc-note'>只支持抖音视频链接，不支持视频ID或标题；创意标题由页面自动带出。</div>" +
      "<div class='qc-actions'>" +
      "<button type='button' class='qc-primary qc-check'>检查清单</button>" +
      "<button type='button' class='qc-secondary qc-close'>关闭</button>" +
      "</div>" +
      "<div class='qc-error'></div>" +
      "<div class='qc-summary' hidden></div>" +
      "<div class='qc-actions qc-confirm-row' hidden>" +
      "<button type='button' class='qc-primary qc-start'>确认并开始</button>" +
      "<button type='button' class='qc-secondary qc-cancel'>先不开始</button>" +
      "</div>" +
      "</div>" +
      "<div class='qc-video-status' hidden></div>" +
      "<div class='qc-actions qc-continue-row' hidden>" +
      "<button type='button' class='qc-primary qc-pause'>暂停</button>" +
      "<button type='button' class='qc-danger qc-stop'>停止</button>" +
      "<button type='button' class='qc-primary qc-continue'>继续</button>" +
      "<button type='button' class='qc-secondary qc-restart'>重新开启</button>" +
      "<button type='button' class='qc-secondary qc-timing'>耗时统计</button>" +
      "<button type='button' class='qc-secondary qc-close-status'>关闭</button>" +
      "</div>";
    document.documentElement.appendChild(box);
    box.querySelector(".qc-check").addEventListener("click", () => {
      preview().catch(reportUiError);
    });
    box.querySelector(".qc-close").addEventListener("click", () => {
      box.style.display = "none";
    });
    box.querySelector(".qc-cancel").addEventListener("click", () => {
      pendingDraft = null;
      setHidden(box.querySelector(".qc-summary"), true);
      setHidden(box.querySelector(".qc-confirm-row"), true);
      setError("");
    });
    box.querySelector(".qc-start").addEventListener("click", () => {
      start().catch(reportUiError);
    });
    box.querySelector(".qc-continue").addEventListener("click", () => {
      continueStopped().catch(reportUiError);
    });
    box.querySelector(".qc-pause").addEventListener("click", () => {
      requestPause().catch(reportUiError);
    });
    box.querySelector(".qc-stop").addEventListener("click", () => {
      requestStop().catch(reportUiError);
    });
    box.querySelector(".qc-restart").addEventListener("click", () => {
      restartJob().catch(reportUiError);
    });
    box.querySelector(".qc-close-status").addEventListener("click", () => {
      box.style.display = "none";
    });
    box.querySelector(".qc-timing").addEventListener("click", () => {
      copyTimingReport("video", box.querySelector(".qc-timing")).catch(reportUiError);
    });
    box.querySelector(".qc-video-links").addEventListener("input", () => {
      pendingDraft = null;
      setHidden(box.querySelector(".qc-summary"), true);
      setHidden(box.querySelector(".qc-confirm-row"), true);
      setError("");
    });
    return box;
  }

  async function openPanel() {
    const copyPanel = document.getElementById("qc-plan-copy-panel");
    if (copyPanel) copyPanel.style.display = "none";
    const createPanel = document.getElementById("qc-plan-create-panel");
    if (createPanel) createPanel.style.display = "none";
    const box = ensurePanel();
    box.style.display = "";
    const job = await storageGet();
    renderPanel(job);
  }

  function renderPanel(job) {
    const box = panel();
    if (!box) return;
    const form = box.querySelector(".qc-video-form");
    const status = box.querySelector(".qc-video-status");
    const continueRow = box.querySelector(".qc-continue-row");
    if (!job) {
      if (isListPage()) {
        setHidden(form, false);
        setHidden(status, true);
        setHidden(continueRow, true);
      } else {
        setHidden(form, true);
        setHidden(status, false);
        status.textContent = "请先在计划列表页勾选计划并开始。";
        setHidden(continueRow, true);
      }
      return;
    }
    setHidden(form, true);
    setHidden(status, false);
    setHidden(continueRow, false);
    let text = core.progressText(job);
    if (job.status === "running" && job.ownerTab === "edit-pending") {
      text += "\n（正在新标签页打开编辑页，请跟随新标签页操作。）";
    } else if (job.ownerTab && job.ownerTab !== tabToken && job.status === "running") {
      text += "\n（任务正在另一个标签页处理。要在这个标签页继续，请先在另一个标签页停止任务。）";
    }
    const running = job.status === "running";
    const pending = running && (job.pauseRequested || job.stopRequested);
    if (running && job.pauseRequested) text += "\n（已请求暂停，当前这条保存完成后生效）";
    if (running && job.stopRequested) text += "\n（已请求停止，当前这条保存完成后生效）";
    status.textContent = text;
    setHidden(box.querySelector(".qc-pause"), !running || pending);
    setHidden(box.querySelector(".qc-stop"), !running || pending);
    setHidden(box.querySelector(".qc-continue"), job.status !== "stopped");
  }

  async function preview() {
    if (previewing) return;
    previewing = true;
    const box = panel();
    setError("");
    pendingDraft = null;
    setHidden(box.querySelector(".qc-summary"), true);
    setHidden(box.querySelector(".qc-confirm-row"), true);
    try {
      if (!isListPage()) {
        setError("请先在千川计划列表页勾选计划。");
        return;
      }
      const existing = await storageGet();
      if (existing) {
        setError("已有改视频任务，请先继续或重新开启。");
        return;
      }
      setError("正在读取已勾选计划…");
      await ensurePlanTab();
      const collected = await collectPlans();
      const parsed = core.parseVideoLinks(box.querySelector(".qc-video-links").value);
      const created = core.createJob({
        plans: collected.selected,
        videoLinks: parsed.links,
        invalidLinks: parsed.invalid,
        displayedSelectedCount: collected.displayedSelectedCount,
      });
      if (!created.ok) {
        setError(created.errors.join("\n"));
        return;
      }
      pendingDraft = {
        plans: collected.selected,
        links: parsed.links,
        invalid: parsed.invalid,
        displayedSelectedCount: collected.displayedSelectedCount,
      };
      const planLines = collected.selected
        .slice(0, 20)
        .map((plan, index) => index + 1 + ". " + (plan.name || "") + "（ID:" + plan.id + "）");
      const linkLines = parsed.links.map((link, index) => index + 1 + ". " + link);
      const summary = box.querySelector(".qc-summary");
      summary.textContent =
        "将修改 " + collected.selected.length + " 条现有直播加热计划：\n" +
        planLines.join("\n") +
        (collected.selected.length > 20 ? "\n…还有 " + (collected.selected.length - 20) + " 条" : "") +
        "\n\n每个计划会清空原来的视频，再换成以下 " + parsed.links.length + " 个视频：\n" +
        linkLines.join("\n") +
        "\n\n只改视频，其他设置不动；保存后 2 秒回到计划列表。";
      setHidden(summary, false);
      setHidden(box.querySelector(".qc-confirm-row"), false);
      box.querySelector(".qc-selected-hint").textContent = "已读取勾选计划：" + collected.selected.length + " 条。";
      setError("");
    } finally {
      previewing = false;
    }
  }

  function sameIds(a, b) {
    const left = (Array.isArray(a) ? a : []).map((plan) => String(plan.id)).sort();
    const right = (Array.isArray(b) ? b : []).map((plan) => String(plan.id)).sort();
    return left.length === right.length && left.every((id, index) => id === right[index]);
  }

  async function start() {
    const box = panel();
    setError("");
    if (!pendingDraft) {
      setError("请先点「检查清单」。");
      return;
    }
    if (!isListPage()) {
      setError("请先在千川计划列表页勾选计划。");
      return;
    }
    const existing = await storageGet();
    if (existing) {
      setError("已有改视频任务，请先继续或重新开启。");
      return;
    }
    setError("正在核对勾选计划…");
    await ensurePlanTab();
    const collected = await collectPlans();
    const parsed = core.parseVideoLinks(box.querySelector(".qc-video-links").value);
    if (
      !sameIds(collected.selected, pendingDraft.plans) ||
      collected.selected.length !== pendingDraft.plans.length ||
      parsed.links.length !== pendingDraft.links.length ||
      parsed.links.some((link, index) => link !== pendingDraft.links[index]) ||
      parsed.invalid.length
    ) {
      pendingDraft = null;
      setHidden(box.querySelector(".qc-summary"), true);
      setHidden(box.querySelector(".qc-confirm-row"), true);
      setError("勾选计划或视频链接变了，请重新点「检查清单」。");
      return;
    }
    const created = core.createJob({
      plans: collected.selected,
      videoLinks: parsed.links,
      invalidLinks: parsed.invalid,
      displayedSelectedCount: collected.displayedSelectedCount,
      aavid: currentAavid(),
    });
    if (!created.ok) {
      setError(created.errors.join("\n"));
      return;
    }
    const job = Object.assign({}, created.job, {
      ownerTab: tabToken,
      rootTab: tabToken,
      aavid: currentAavid(),
    });
    await storageSet(job);
    pendingDraft = null;
    lastJob = job;
    setError("");
    renderLaunch(job);
    renderPanel(job);
    tick().catch(() => {});
  }

  async function requestPause() {
    const job = await storageGet();
    if (!job || job.status !== "running" || job.pauseRequested || job.stopRequested) return;
    const next = Object.assign({}, job, { pauseRequested: true, updatedAt: Date.now() });
    await storageSet(next);
    lastJob = next;
    renderLaunch(next);
    if (panel()) renderPanel(next);
    tick().catch(() => {});
  }

  async function requestStop() {
    const job = await storageGet();
    if (!job || job.status !== "running" || job.pauseRequested || job.stopRequested) return;
    const next = Object.assign({}, job, { stopRequested: true, updatedAt: Date.now() });
    await storageSet(next);
    lastJob = next;
    renderLaunch(next);
    if (panel()) renderPanel(next);
    tick().catch(() => {});
  }

  async function continueStopped(preserveAutoRetry) {
    const box = panel();
    const job = await storageGet();
    if (!job || job.status !== "stopped") return;
    if (!preserveAutoRetry) {
      job.autoRetryCount = 0;
      job.autoRetryIndex = null;
      job.autoRetryToken = "";
    }
    setError("");
    if (isListPage()) {
      const saveReturned = job.step === "saved" || job.step === "saving" || job.savedIndex === job.index;
      const next = core.resumeJob(job);
      await storageSet(
        Object.assign({}, next, {
          ownerTab: tabToken,
          rootTab: tabToken,
          handoffFrom: "",
          step: saveReturned ? (job.step === "saved" ? "saved" : "saving") : "list",
          savedIndex: saveReturned ? job.savedIndex : null,
          savedPlanId: saveReturned ? job.savedPlanId : "",
          pauseRequested: false,
          stopRequested: false,
          detail: "",
        })
      );
      tick().catch(() => {});
      return;
    }
    if (isEditPage()) {
      const plan = job.plans[job.index] || {};
      const savedHere = job.step === "saved" || (job.step === "saving" && successToastVisible());
      const next = core.resumeJob(job);
      if (savedHere && pageMatchesPlan(plan)) {
        await storageSet(
          Object.assign({}, next, {
            ownerTab: tabToken,
            rootTab: tabToken,
            handoffFrom: "",
            step: "saved",
            savedIndex: job.index,
            savedPlanId: plan.id || "",
            pauseRequested: false,
            stopRequested: false,
            detail: "已保存，等待返回计划列表",
          })
        );
        tick().catch(() => {});
        return;
      }
      await storageSet(
        Object.assign({}, next, {
          ownerTab: tabToken,
          rootTab: tabToken,
          handoffFrom: "",
          step: "editing",
          savedIndex: null,
          savedPlanId: "",
          pauseRequested: false,
          stopRequested: false,
          detail: "",
        })
      );
      location.reload();
      return;
    }
    const next = core.resumeJob(job);
    await storageSet(
      Object.assign({}, next, {
        ownerTab: tabToken,
        rootTab: tabToken,
        handoffFrom: "",
        step: "list",
        savedIndex: null,
        savedPlanId: "",
        pauseRequested: false,
        stopRequested: false,
      })
    );
    location.href = promotionListUrl(job.aavid || currentAavid());
  }

  async function copyTimingReport(feature, button) {
    const job = await storageGet();
    if (!job) {
      if (button) button.textContent = "暂无数据";
      setTimeout(() => {
        if (button) button.textContent = "耗时统计";
      }, 1200);
      return;
    }
    const report = timing ? timing.report(job, feature) : "没有耗时数据。";
    const copied = timing && timing.copyText ? await timing.copyText(report) : false;
    if (!copied) {
      window.prompt("耗时统计（Ctrl+C 复制）", report);
      return;
    }
    if (button) {
      button.textContent = "已复制";
      setTimeout(() => {
        button.textContent = "耗时统计";
      }, 1600);
    }
  }

  async function restartJob() {
    await clearJob();
    pendingDraft = null;
    lastJob = null;
    if (panel()) {
      setHidden(panel().querySelector(".qc-summary"), true);
      setHidden(panel().querySelector(".qc-confirm-row"), true);
      setError("");
    }
    if (isEditPage()) {
      location.href = promotionListUrl(currentAavid());
      return;
    }
    renderLaunch(null);
    if (panel()) renderPanel(null);
  }

  function applyHideFlag() {
    const button = launchButton();
    if (button && hideLaunchButtons) button.style.display = "none";
    if (!hideLaunchButtons) renderLaunch(lastJob);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[HIDE_BUTTONS_KEY]) {
      hideLaunchButtons = Boolean(changes[HIDE_BUTTONS_KEY].newValue);
      applyHideFlag();
    }
    if (changes[JOB_KEY]) {
      lastJob = changes[JOB_KEY].newValue || null;
      renderLaunch(lastJob);
      if (panel()) renderPanel(lastJob);
    }
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.type !== "qc-plan-video-open") return;
    openPanel()
      .then(() => {
        if (sendResponse) sendResponse({ ok: true });
      })
      .catch((error) => {
        reportUiError(error);
        if (sendResponse) sendResponse({ ok: false });
      });
    return true;
  });

  chrome.storage.local.get([HIDE_BUTTONS_KEY], (result) => {
    hideLaunchButtons = Boolean(result && result[HIDE_BUTTONS_KEY]);
    ensureLaunch();
    applyHideFlag();
    tick().catch(() => {});
    loadTabOwner().catch(() => {});
    setInterval(() => {
      tick().catch(() => {});
    }, 1000);
    setInterval(() => {
      checkStall().catch(() => {});
    }, 15000);
  });
})();
