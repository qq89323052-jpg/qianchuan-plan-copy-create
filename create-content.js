(function () {
  "use strict";

  const core = globalThis.QianchuanPlanCreateCore;
  const autoRetry = globalThis.QcAutoRetry;
  const timing = globalThis.QcTiming;
  const audienceApi = globalThis.QianchuanPlanCreateAudience;
  const JOB_KEY = "qianchuanPlanCreateJob";
  const SCAN_KEY = "qianchuanPlanCreateScan";
  const LIST_PATH = "/brand_bid/promotion/";
  const HIDE_BUTTONS_KEY = "qcPlanToolboxHideLaunchButtons";
  let hideLaunchButtons = false;

  if (!core || !audienceApi) return;
  if (window.__qcPlanCreateLoaded) return;
  window.__qcPlanCreateLoaded = true;

  let busy = false;
  const tabToken = Math.random().toString(36).slice(2) + "-" + Date.now();

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function activateThisTab() {
    // 后台标签页会被 Chrome 节流，开启新计划前先切回前台。
    try {
      chrome.runtime.sendMessage({ type: "qc-activate-tab" });
    } catch (error) {}
  }

  function visible(el) {
    if (!el || !(el instanceof Element)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function textOf(el) {
    return core.normalizeText(el && (el.innerText || el.textContent));
  }

  function ownText(el) {
    if (!el) return "";
    let text = "";
    el.childNodes.forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) text += node.textContent;
    });
    return core.normalizeText(text);
  }

  function isListPage() {
    return location.pathname.indexOf(LIST_PATH) !== -1;
  }

  function isCreationPage() {
    if (location.pathname.indexOf("/creation/") !== -1) return true;
    const params = new URLSearchParams(location.search);
    return params.get("type") === "copy";
  }

  function storageGetKey(key) {
    return new Promise((resolve) => {
      chrome.storage.local.get([key], (result) => resolve(result ? result[key] : null));
    });
  }

  function storageSetKey(key, value) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ [key]: value }, () => resolve());
    });
  }

  function storageGet() {
    return storageGetKey(JOB_KEY);
  }

  function storageSet(job) {
    const stamped = job && autoRetry ? autoRetry.stampProgress(job) : job;
    const next = stamped && timing ? timing.track(stamped, "create") : stamped;
    return storageSetKey(JOB_KEY, next);
  }

  function findByExactText(label, root) {
    const scope = root || document;
    const nodes = Array.from(scope.querySelectorAll("button, a, span, div, li, label, p"));
    return nodes.filter((node) => visible(node) && (ownText(node) === label || textOf(node) === label));
  }

  function clickElement(el) {
    el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    el.click();
  }

  function setNativeInput(input, value) {
    const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
    if (proto && proto.set) proto.set.call(input, value);
    else input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function checkboxChecked(box) {
    if (!box) return false;
    const input = box.matches("input[type='checkbox']")
      ? box
      : box.querySelector("input[type='checkbox']");
    if (input) return Boolean(input.checked);
    const ariaNode = box.matches("[aria-checked]") ? box : box.querySelector("[aria-checked]");
    if (ariaNode) return ariaNode.getAttribute("aria-checked") === "true";
    const classText = [box.className, ...Array.from(box.querySelectorAll("[class]")).map((n) => n.className)]
      .map((value) => String(value || ""))
      .join(" ");
    return /(^|\s)(is-checked|checked|checkbox-checked|ovui-checkbox--checked)(\s|$)/.test(classText);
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
    const name = core.normalizeText(text.split(/ID[:：]/)[0]).replace(/自定义$/, "").trim();
    return { id: match[1], name: name, checked: checkboxChecked(box), row: row };
  }

  function planFromRow(row) {
    const idNode = row && row.querySelector(".ad-id");
    const idText = textOf(idNode);
    const match = idText.match(/ID[:：]\s*([0-9]+)/);
    if (!match) return null;
    const nameNode = row.querySelector(".text.ad, [title]");
    const name = core.normalizeText((nameNode && (nameNode.getAttribute("title") || textOf(nameNode))) || "");
    const box = row.querySelector(".checkbox") || row.querySelector("input[type='checkbox']");
    return { id: match[1], name: name, checked: checkboxChecked(box), row: row };
  }

  function rowOf(node) {
    let current = node;
    for (let i = 0; i < 8 && current; i += 1) {
      if (current.querySelector && current.querySelector(".checkbox") && current.querySelector(".ad-id")) return current;
      current = current.parentElement;
    }
    return node.parentElement;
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
      if ((style.overflowY === "auto" || style.overflowY === "scroll") && current.scrollHeight > current.clientHeight + 4) {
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
    return { all: all, selected: all.filter((plan) => plan.checked) };
  }

  function blockingMessage() {
    const text = document.body ? document.body.innerText : "";
    if (text.indexOf("抖音号授权失效") !== -1 || text.indexOf("不可编辑或复制计划") !== -1) {
      return "当前计划的抖音号授权已失效，不能按原样复制。";
    }
    if (text.indexOf("优化目标已下线") !== -1 || text.indexOf("不支持复制该计划") !== -1) {
      return "当前计划的优化目标已下线，不能按原样复制。";
    }
    return "";
  }

  function findCopyButton(planId) {
    const plans = visiblePlans();
    const plan = plans.find((item) => item.id === String(planId));
    if (!plan) {
      return {
        ok: false,
        reason: "列表里找不到母计划 " + planId + "，可能还没滚到这一条。",
      };
    }
    const buttons = findByExactText("复制", plan.row).filter((node) => (ownText(node) || textOf(node)) === "复制");
    if (!buttons.length) return { ok: false, reason: "母计划 " + planId + " 这一行找不到「复制」。" };
    const clickable = buttons.find((node) => node.closest("button, a, [role='button']")) || buttons[0];
    return { ok: true, button: clickable.closest("button, a, [role='button']") || clickable, row: plan.row };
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

  async function searchMotherPlan(motherId, motherName) {
    if (await revealPlan(motherId)) return true;
    if (!planSearchInput()) return false;
    for (const term of [motherId, motherName]) {
      if (!term) continue;
      await searchPlanByName(term);
      for (let i = 0; i < 6; i += 1) {
        if (await revealPlan(motherId)) return true;
        await sleep(400);
      }
    }
    return false;
  }

  function creationFormVisible() {
    if (isCreationPage()) return true;
    return findByExactText("发布计划").length > 0;
  }

  function fieldNearLabel(label) {
    const labels = findByExactText(label);
    for (const node of labels) {
      let current = node;
      for (let i = 0; i < 6 && current; i += 1) {
        const field = current.querySelector("input, textarea, [role='combobox'], .ovui-select, [class*='select']");
        if (field && visible(field)) return { label: node, field: field, scope: current };
        current = current.parentElement;
      }
    }
    return null;
  }

  function collapseNested(nodes) {
    const unique = [];
    nodes.forEach((node) => {
      if (unique.indexOf(node) === -1) unique.push(node);
    });
    const leaves = unique.filter((node) => !unique.some((other) => other !== node && node.contains(other)));
    const clickables = [];
    leaves.forEach((node) => {
      const clickable = node.closest("button, [role='button'], a") || node;
      if (clickables.indexOf(clickable) === -1) clickables.push(clickable);
    });
    return clickables.filter((node) => !clickables.some((other) => other !== node && node.contains(other)));
  }

  function publishButton() {
    const hits = collapseNested(findByExactText("发布计划"));
    if (hits.length !== 1) return null;
    return hits[0].closest("button, [role='button']") || hits[0];
  }

  function planNameInput() {
    const found = fieldNearLabel("计划名称");
    if (!found) return null;
    const scope = found.scope || document;
    const input = scope.querySelector("input:not([type='hidden']):not([type='checkbox']):not([type='radio']), textarea");
    if (input && visible(input)) return input;
    if (found.field && visible(found.field)) return found.field;
    return null;
  }

  function currentPlanName() {
    const input = planNameInput();
    if (!input) return "";
    return core.normalizeText(input.value || input.getAttribute("value") || "");
  }

  function duplicateNameVisible() {
    const text = document.body ? document.body.innerText || "" : "";
    return text.indexOf("计划名称重复") !== -1;
  }

  async function setPlanName(name) {
    const input = planNameInput();
    if (!input) return { ok: false, reason: "复制页找不到计划名称输入框，已停止，没有提交。" };
    setNativeInput(input, name);
    input.dispatchEvent(new Event("blur", { bubbles: true }));
    input.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
    await sleep(400);
    const got = currentPlanName();
    const want = core.normalizeText(name);
    if (got !== want && got.indexOf(want) !== 0) {
      return { ok: false, reason: "计划名称没有写成「" + name + "」，已停止，没有提交。" };
    }
    return { ok: true };
  }

  async function renameIfDuplicate(audience) {
    if (!duplicateNameVisible()) return { ok: true, changed: false, name: currentPlanName() };
    for (let i = 0; i < 6; i += 1) {
      if (!duplicateNameVisible()) return { ok: true, changed: true, name: currentPlanName() };
      const nextName = core.renameKeepingAudience(audience || currentPlanName() || "计划");
      const input = planNameInput();
      if (!input) return { ok: false, reason: "计划名称重复，但找不到名称输入框，已停止，没有提交。" };
      setNativeInput(input, nextName);
      input.dispatchEvent(new Event("blur", { bubbles: true }));
      await sleep(700);
    }
    if (duplicateNameVisible()) {
      return { ok: false, reason: "计划名称重复，随机改名后仍然重复，已停止，没有提交。" };
    }
    return { ok: true, changed: true, name: currentPlanName() };
  }

  function successToastVisible() {
    const text = document.body ? document.body.innerText || "" : "";
    return text.indexOf("计划保存成功") !== -1;
  }

  function planSearchInput() {
    const inputs = Array.from(document.querySelectorAll("input")).filter((input) =>
      /计划名称/.test(input.getAttribute("placeholder") || "")
    );
    return inputs.find(visible) || inputs[0] || null;
  }

  function pressEnter(input) {
    ["keydown", "keyup"].forEach((type) => {
      input.dispatchEvent(new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
    });
  }

  async function searchPlanByName(name) {
    const input = planSearchInput();
    if (!input || !name) return false;
    setNativeInput(input, name);
    pressEnter(input);
    await sleep(1200);
    return true;
  }

  async function clearPlanSearch() {
    const input = planSearchInput();
    if (!input || !input.value) return;
    setNativeInput(input, "");
    pressEnter(input);
    await sleep(800);
  }

  function planNameMatches(plan, name) {
    const want = core.normalizeText(name || "");
    if (!want) return false;
    const got = core.normalizeText(plan.name || "");
    // Exact only: 「人群包丙」 must not match 「人群包丙-旧版」.
    return Boolean(got) && got === want;
  }

  function planTabButton() {
    const tabs = Array.from(document.querySelectorAll("[role='tab'], .ovui-tabs__item, .ovui-tabs-tab, button, div, span"));
    const hits = tabs.filter((node) => visible(node) && textOf(node) === "计划");
    return hits.find((node) => node.getAttribute("role") === "tab" || /tab/.test(String(node.className))) || hits[0] || null;
  }

  async function ensurePlanTab() {
    if (!isListPage()) return;
    const header = Array.from(document.querySelectorAll("th, .ovui-th, div, span")).some((node) => visible(node) && textOf(node) === "计划名称");
    if (header) return;
    const tab = planTabButton();
    if (!tab) return;
    clickElement(tab);
    for (let i = 0; i < 20; i += 1) {
      await sleep(250);
      const ready = Array.from(document.querySelectorAll("th, .ovui-th, div, span")).some((node) => visible(node) && textOf(node) === "计划名称");
      if (ready) return;
    }
  }

  function switchOf(row) {
    return (
      row.querySelector(".col-status-switch .ovui-switch") ||
      row.querySelector(".ovui-switch") ||
      row.querySelector("[role='switch']") ||
      row.querySelector("button[aria-checked]")
    );
  }

  function switchOn(sw) {
    if (!sw) return null;
    const aria = sw.getAttribute("aria-checked");
    if (aria === "true") return true;
    if (aria === "false") return false;
    const cls = String(sw.className || "");
    if (/(^|\s)ovui-switch--checked(\s|$)/.test(cls)) return true;
    if (/(^|\s)ovui-switch(\s|$)/.test(cls)) return false;
    if (/checked|is-on|switch-on/.test(cls)) return true;
    return null;
  }

  function insideAnyGroup() {
    const href = String(location.href || "");
    const hash = String(location.hash || "");
    if (href.indexOf("campaignDetail") !== -1 || hash.indexOf("campaignDetail") !== -1) return true;
    const root =
      document.querySelector("[data-auto-id='oc-breadcrumb']") ||
      document.querySelector(".oc-breadcrumb") ||
      document.querySelector("[class*='oc-breadcrumb']");
    if (!root || !visible(root)) return false;
    return /广告组\s*[:：]/.test(textOf(root));
  }


  function planGroupName(row) {
    if (!row) return "";
    const cell = row.querySelector(".col-campaign-name");
    if (cell) {
      const t = core.normalizeText(cell.getAttribute("title") || textOf(cell));
      return t === "-" ? "" : t;
    }
    const table = row.closest("table");
    const headerRow = table && Array.from(table.querySelectorAll("tr")).find((tr) => tr.querySelector("th"));
    if (!headerRow) return "";
    const headers = Array.from(headerRow.children);
    const idx = headers.findIndex((h) => textOf(h) === "广告组名称" || textOf(h) === "广告组");
    if (idx < 0) return "";
    const cells = Array.from(row.children);
    if (cells.length !== headers.length || !cells[idx]) return "";
    const t = textOf(cells[idx]);
    return t === "-" ? "" : t;
  }

  function groupFromBreadcrumb() {
    const root =
      document.querySelector("[data-auto-id='oc-breadcrumb']") ||
      document.querySelector(".oc-breadcrumb") ||
      document.querySelector("[class*='oc-breadcrumb']");
    if (!root || !visible(root)) return "";
    const text = textOf(root);
    const match = text.match(/广告组\s*[:：]\s*([^>\n]+)/);
    return match ? core.normalizeText(match[1]) : "";
  }

  function looksTruncated(name) {
    return /(…|\.\.\.)$/.test(core.normalizeText(name || ""));
  }

  function motherGroupFromList(motherId) {
    // Inside an ad group, breadcrumb has the full name; the row column may be cut (「直播加热_2026…」).
    const crumb = groupFromBreadcrumb();
    if (crumb && !looksTruncated(crumb)) return crumb;
    const plan = visiblePlans().find((p) => p.id === String(motherId));
    const fromRow = plan ? planGroupName(plan.row) : "";
    if (fromRow && !looksTruncated(fromRow)) return fromRow;
    return "";
  }

  function adGroupFieldValue() {
    const found = fieldNearLabel("广告组");
    if (!found) return { found: false, value: "" };
    const scope = found.scope || document;
    const input =
      scope.querySelector("input.ovui-input") ||
      scope.querySelector("input[placeholder='请选择广告组']") ||
      scope.querySelector(".ovui-select input");
    let value = input ? core.normalizeText(input.value || "") : "";
    if (!value) {
      const shown = scope.querySelector(".ovui-select__selection, .ovui-select-selection, [class*='selection-text']");
      if (shown) value = textOf(shown);
    }
    if (value === "请选择广告组") value = "";
    return { found: true, value: value, disabled: Boolean(input && input.disabled) };
  }

  function looksLikeGroupId(value) {
    return /^\d{10,}$/.test(core.normalizeText(value || ""));
  }

  function adGroupOptionsNamed(name) {
    const nodes = Array.from(document.querySelectorAll(".ovui-option, [role='option'], li, div, span")).filter(
      (node) => visible(node) && textOf(node) === name
    );
    const options = nodes.filter((node) => node.classList && (node.classList.contains("ovui-option") || node.getAttribute("role") === "option"));
    const pool = options.length ? options : nodes;
    return pool.filter((node) => !pool.some((other) => other !== node && node.contains(other)));
  }

  async function ensureMotherAdGroup(job) {
    const want = core.normalizeText((job.mother && job.mother.groupName) || "");
    if (!want) {
      return {
        ok: false,
        reason: "不知道母计划所在的广告组（计划列表没有显示「广告组名称」列），无法确认新计划会放进母计划所在组，已停止，没有提交。",
      };
    }
    let current = adGroupFieldValue();
    // The copy page first fills the select with the group ID, then replaces it with the name.
    for (let i = 0; i < 40 && (!current.found || !current.value || looksLikeGroupId(current.value)); i += 1) {
      await sleep(250);
      current = adGroupFieldValue();
    }
    if (!current.found) {
      return { ok: false, reason: "复制页找不到「广告组」，无法确认新计划会放进母计划所在组「" + want + "」，已停止，没有提交。" };
    }
    if (current.value === want) return { ok: true };
    if (current.disabled) {
      return {
        ok: false,
        reason: "复制页广告组是「" + (current.value || "空") + "」，不是母计划所在组「" + want + "」，而且不能改，已停止，没有提交。",
      };
    }
    const found = fieldNearLabel("广告组");
    const opener = (found.scope && found.scope.querySelector("input.ovui-input, .ovui-select input, .ovui-select")) || found.field;
    clickElement(opener);
    let options = [];
    for (let i = 0; i < 16 && !options.length; i += 1) {
      await sleep(250);
      options = adGroupOptionsNamed(want);
    }
    if (!options.length) {
      const search = Array.from(document.querySelectorAll("input[placeholder='请搜索']")).find((node) => visible(node));
      if (search) {
        setNativeInput(search, want);
        for (let i = 0; i < 16 && !options.length; i += 1) {
          await sleep(250);
          options = adGroupOptionsNamed(want);
        }
      }
    }
    if (options.length !== 1) {
      return {
        ok: false,
        reason:
          "复制页广告组是「" + (current.value || "空") + "」，不是母计划所在组「" + want + "」，广告组列表里" +
          (options.length ? "有多个同名项" : "找不到这一组") + "，已停止，没有提交。",
      };
    }
    clickElement(options[0]);
    await sleep(400);
    const after = adGroupFieldValue();
    if (after.value !== want) {
      return {
        ok: false,
        reason: "选完后复制页广告组是「" + (after.value || "空") + "」，不是母计划所在组「" + want + "」，已停止，没有提交。",
      };
    }
    return { ok: true };
  }

  async function applyAudienceAndName(job) {
    const item = core.currentItem(job);
    if (!item) return { ok: false, reason: "当前没有待处理的人群包。" };
    if (audienceApi.ensureCustomAudienceEnabled) audienceApi.ensureCustomAudienceEnabled(document);
    for (let i = 0; i < 40; i += 1) {
      if (audienceApi.openCustomAudienceTab(document)) break;
      await sleep(250);
    }
    const applied = audienceApi.applyExactAudienceAsync
      ? await audienceApi.applyExactAudienceAsync(document, item.audience)
      : audienceApi.applyExactAudience(document, item.audience);
    if (!applied.ok) return applied;
    const named = await setPlanName(item.planName);
    if (!named.ok) return named;
    const renamed = await renameIfDuplicate(item.audience);
    if (!renamed.ok) return renamed;
    return { ok: true, publishedName: renamed.name || currentPlanName() || item.planName, renamed: renamed.changed };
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

  async function stopAndShow(job, reason) {
    const stopped = core.stopJob(job, reason);
    const plan = autoRetry ? autoRetry.nextAttempt(stopped, reason) : { retry: false, exhausted: false, patch: {} };
    const next = Object.assign({}, stopped, plan.patch);
    if (plan.exhausted) next.reason = String(next.reason || "") + "（已自动重试 " + autoRetry.MAX_RETRIES + " 次仍失败，请人工处理）";
    await storageSet(next);
    renderStatus(next);
    if (plan.retry && next.autoRetryToken) {
      scheduleAutoRetry(next.id, next.autoRetryToken, next.autoRetryCount, next.index);
    }
    return next;
  }

  async function watchPublishSuccess(index) {
    let seen = false;
    for (let i = 0; i < 48; i += 1) {
      if (successToastVisible()) {
        seen = true;
        break;
      }
      await sleep(250);
      const latest = await storageGet();
      if (!latest || latest.index !== index || latest.step !== "await_result") return;
    }
    if (!seen) return;
    const latest = await storageGet();
    if (!latest || latest.index !== index || latest.step !== "await_result") return;
    await storageSet(Object.assign({}, latest, { resultReady: index, resultReadyAt: Date.now(), resultOwner: "" }));
    try { window.close(); } catch (error) {}
    try { chrome.runtime.sendMessage({ type: "qc-create-close-tab" }); } catch (error) {}
    await sleep(700);
    const still = await storageGet();
    if (!still || still.index !== index || still.step !== "await_result") return;
    await storageSet(Object.assign({}, still, { resultOwner: "publisher" }));
  }

  async function retryDuplicateName(index, audience) {
    for (let i = 0; i < 16; i += 1) {
      await sleep(400);
      const latest = await storageGet();
      if (!latest || latest.index !== index || latest.step !== "await_result") return;
      if (successToastVisible()) return;
      if (latest.resultReady === index) return;
      if (!duplicateNameVisible()) continue;
      const renamed = await renameIfDuplicate(audience);
      if (!renamed.ok) {
        await stopAndShow(latest, renamed.reason);
        return;
      }
      if (renamed.name) {
        const named = await storageGet();
        if (named && named.index === index) {
          await storageSet(Object.assign({}, named, {
            publishedName: renamed.name,
            renameLog: (named.renameLog || []).concat([{ audience: audience, publishedName: renamed.name }]),
          }));
        }
      }
      if (duplicateNameVisible() || successToastVisible()) return;
      const submit = publishButton();
      if (!submit) {
        await stopAndShow(latest, "计划名称已改，但找不到唯一的「发布计划」按钮，已停止。");
        return;
      }
      clickElement(submit);
      return;
    }
  }

  async function handleCreation(job) {
    if (!core.canExecute(job)) return;
    if (job.step !== "await_creation" && job.step !== "creation") return;
    const blocked = blockingMessage();
    if (blocked) {
      await stopAndShow(job, blocked);
      return;
    }
    const claimed = await storageGet();
    if (
      claimed &&
      claimed.index === job.index &&
      claimed.creationClaimIndex === job.index &&
      claimed.creationClaim &&
      claimed.creationClaim !== tabToken
    ) {
      return;
    }
    if (claimed && claimed.index === job.index) {
      await storageSet(Object.assign({}, claimed, { creationClaim: tabToken, creationClaimIndex: job.index }));
      await sleep(400);
      const owner = await storageGet();
      if (!owner || owner.index !== job.index || owner.creationClaim !== tabToken) return;
      job = owner;
      if (job.step !== "await_creation" && job.step !== "creation") return;
    }

    if (!creationFormVisible()) {
      for (let i = 0; i < 40 && !creationFormVisible(); i += 1) {
        await sleep(250);
        const latest = await storageGet();
        if (!latest || !core.canExecute(latest) || (latest.step !== "await_creation" && latest.step !== "creation")) return;
        job = latest;
      }
      if (!creationFormVisible()) return;
    }

    job = Object.assign({}, job, { step: "creation" });
    await storageSet(job);

    for (let i = 0; i < 40 && !fieldNearLabel("计划名称") && !findByExactText("自定义人群").length; i += 1) {
      await sleep(250);
    }

    const item = core.currentItem(job);
    const groupCheck = await ensureMotherAdGroup(job);
    if (!groupCheck.ok) {
      await stopAndShow(job, groupCheck.reason);
      return;
    }

    const prepared = await applyAudienceAndName(job);
    if (!prepared.ok) {
      await stopAndShow(job, prepared.reason);
      return;
    }

    const submit = publishButton();
    if (!submit) {
      await stopAndShow(job, "找不到唯一的「发布计划」按钮，已停止，没有提交。");
      return;
    }
    const beforePublish = await storageGet();
    if (
      beforePublish &&
      beforePublish.index === job.index &&
      (beforePublish.step === "await_result" || beforePublish.publishClickedIndex === job.index)
    ) {
      return;
    }
    const beforeIds = visiblePlans().map((plan) => plan.id);
    job = Object.assign({}, beforePublish || job, {
      step: "await_result",
      publishClickedIndex: job.index,
      knownIds: Array.from(new Set([].concat((beforePublish && beforePublish.knownIds) || job.knownIds || [], beforeIds))),
      publishedName: prepared.publishedName || currentPlanName(),
    });
    if (prepared.renamed) {
      job.renameLog = (job.renameLog || []).concat([{ audience: item.audience, publishedName: job.publishedName }]);
    }
    await storageSet(job);
    try {
      sessionStorage.setItem("qcPlanCreatePublished", String(job.index));
      sessionStorage.removeItem("qcPlanCreateReloaded");
    } catch (error) {}
    clickElement(submit);
    watchPublishSuccess(job.index).catch(() => {});
    retryDuplicateName(job.index, item.audience).catch(() => {});
  }

  function publishedHere(job) {
    try {
      return sessionStorage.getItem("qcPlanCreatePublished") === String(job.index);
    } catch (error) {
      return false;
    }
  }

  async function enableNewPlan(job) {
    const motherId = String((job.mother && job.mother.id) || "");
    const wantName = job.publishedName || ((core.currentItem(job) || {}).planName || "");
    if (!wantName) {
      return { ok: false, reason: "没有新计划名称，不能按名称核对开启。" };
    }
    await ensurePlanTab();
    await searchPlanByName(wantName);
    const collectedByName = await collectPlans();
    const named = collectedByName.all.filter((plan) => plan.id !== motherId && planNameMatches(plan, wantName));
    if (named.length > 1) {
      return { ok: false, reason: "发布后出现了多条同名新计划，不能确定要开启哪一条。" };
    }
    if (named.length === 0) {
      return { ok: false, reason: "发布后没有认出新计划，不能确认是否已开启。" };
    }
    const created = named[0];
    const wantGroup = core.normalizeText((job.mother && job.mother.groupName) || "");
    const createdRow = visiblePlans().find((plan) => plan.id === created.id);
    let createdGroup = createdRow ? planGroupName(createdRow.row) : "";
    // A cut-off cell such as 「直播加热_2026…」 is not a different ad group.
    if (looksTruncated(createdGroup)) {
      const crumb = groupFromBreadcrumb();
      createdGroup = crumb && !looksTruncated(crumb) ? crumb : "";
    }
    if (wantGroup && createdGroup && createdGroup !== wantGroup) {
      return {
        ok: false,
        reason: "新计划「" + wantName + "」在广告组「" + createdGroup + "」，不是母计划所在组「" + wantGroup + "」，没有开启它，已停止。",
      };
    }
    await revealPlan(created.id);
    const live = visiblePlans().find((plan) => plan.id === created.id);
    if (!live) return { ok: true, id: created.id, skippedEnable: true };
    const sw = switchOf(live.row);
    if (!sw) return { ok: true, id: created.id, skippedEnable: true };
    const on = switchOn(sw);
    if (on === true) return { ok: true, id: created.id };
    if (on === false) {
      clickElement(sw);
      await sleep(400);
      const again = switchOn(switchOf(live.row) || sw);
      if (again !== true) return { ok: true, id: created.id, skippedEnable: true };
      return { ok: true, id: created.id };
    }
    return { ok: true, id: created.id, skippedEnable: true };
  }

  async function watchCreationStart(job) {
    const index = job.index;
    for (let i = 0; i < 20; i += 1) {
      await sleep(500);
      const latest = await storageGet();
      if (!latest || !core.canExecute(latest) || latest.index !== index) return;
      if (latest.step !== "await_creation" && latest.step !== "creation") return;
      if (creationFormVisible()) {
        await handleCreation(latest);
        return;
      }
      job = latest;
    }
    const stuck = await storageGet();
    if (!stuck || !core.canExecute(stuck) || stuck.index !== index) return;
    if (stuck.step !== "await_creation") return;
    await stopAndShow(stuck, "复制页没有开始处理第 " + (index + 1) + " 条。可以点继续，从这一条再试。");
  }

  async function handleList(job) {
    if (!core.canExecute(job)) return;
    if (blockingMessage() && (job.step === "await_creation" || job.step === "copy")) {
      await stopAndShow(job, blockingMessage());
      return;
    }
    if (job.step === "await_creation" && creationFormVisible()) {
      await handleCreation(job);
      return;
    }
    if (job.step === "await_creation" || job.step === "creation") {
      await watchCreationStart(job);
      return;
    }
    if (job.step === "await_result") {
      if (creationFormVisible()) {
        const errorText = document.body.innerText || "";
        if (/发布失败|发布计划失败/.test(errorText)) {
          await stopAndShow(job, "发布失败，已停止。");
        }
        return;
      }
      const mine = publishedHere(job);
      if (!mine) {
        let ready = job.resultReady === job.index;
        if (!ready) {
          for (let i = 0; i < 50; i += 1) {
            await sleep(500);
            const latest = await storageGet();
            if (!latest || !core.canExecute(latest) || latest.step !== "await_result" || latest.index !== job.index) return;
            job = latest;
            if (job.resultReady === job.index) {
              ready = true;
              break;
            }
          }
        }
        if (ready) {
          activateThisTab();
          await sleep(1500);
          const latest = await storageGet();
          if (!latest || !core.canExecute(latest) || latest.step !== "await_result" || latest.index !== job.index) return;
          job = latest;
          if (job.resultOwner === "publisher") return;
          if (job.resultReloaded !== job.index) {
            await storageSet(Object.assign({}, job, { resultReloaded: job.index }));
            location.reload();
            return;
          }
        } else {
          await sleep(25000);
          const latest = await storageGet();
          if (!latest || !core.canExecute(latest) || latest.step !== "await_result" || latest.index !== job.index) return;
          job = latest;
          let fallbackReloaded = false;
          try {
            fallbackReloaded = sessionStorage.getItem("qcPlanCreateFallback") === String(job.index);
          } catch (error) {}
          if (!fallbackReloaded) {
            try {
              sessionStorage.setItem("qcPlanCreateFallback", String(job.index));
            } catch (error) {}
            location.reload();
            return;
          }
        }
      }
      activateThisTab();
      await ensurePlanTab();
      let enabled = await enableNewPlan(job);
      for (let i = 0; i < 16 && !enabled.ok && /没有认出新计划/.test(enabled.reason); i += 1) {
        await sleep(500);
        const latest = await storageGet();
        if (!latest || !core.canExecute(latest) || latest.step !== "await_result") return;
        job = latest;
        enabled = await enableNewPlan(job);
      }
      if (!enabled.ok && /没有认出新计划/.test(enabled.reason) && mine) {
        let reloaded = false;
        try {
          reloaded = sessionStorage.getItem("qcPlanCreateReloaded") === String(job.index);
        } catch (error) {}
        if (!reloaded) {
          try {
            sessionStorage.setItem("qcPlanCreateReloaded", String(job.index));
          } catch (error) {}
          location.reload();
          return;
        }
      }
      if (!enabled.ok && (/多条/.test(enabled.reason || "") || /没有认出新计划/.test(enabled.reason || ""))) {
        const latest = await storageGet();
        if (!latest || !core.canExecute(latest) || latest.step !== "await_result") return;
        await clearPlanSearch();
        const next = Object.assign({}, core.markDone(latest, { createdId: null, skippedEnable: true, publishedName: latest.publishedName }), {
          ownerTab: tabToken,
          copyClaim: "",
          copyClaimIndex: null,
          creationClaim: "",
          creationClaimIndex: null,
          publishClickedIndex: null,
          publishedName: "",
          resultOwner: "",
          resultReady: null,
          resultReloaded: null,
        });
        await storageSet(next);
        renderStatus(next);
        if (next.status === "running") await handleList(next);
        return;
      }
      if (!enabled.ok) {
        await clearPlanSearch();
        await stopAndShow(job, enabled.reason);
        return;
      }
      await clearPlanSearch();
      const latest = await storageGet();
      if (!latest || !core.canExecute(latest) || latest.step !== "await_result") return;
      const next = Object.assign({}, core.markDone(latest, {
        createdId: enabled.id,
        skippedEnable: Boolean(enabled.skippedEnable),
        publishedName: latest.publishedName,
      }), {
        ownerTab: tabToken,
        copyClaim: "",
        copyClaimIndex: null,
        creationClaim: "",
        creationClaimIndex: null,
        publishClickedIndex: null,
        publishedName: "",
        resultOwner: "",
        resultReady: null,
        resultReloaded: null,
      });
      await storageSet(next);
      renderStatus(next);
      if (next.status === "running") await handleList(next);
      return;
    }

    if (job.step !== "copy") return;
    if (job.ownerTab && job.ownerTab !== tabToken) return;
    const motherId = String(job.mother.id);
    const motherName = core.normalizeText((job.mother && job.mother.name) || "");
    const revealed = await searchMotherPlan(motherId, motherName);
    if (!revealed) {
      await clearPlanSearch();
      const groupName = core.normalizeText((job.mother && job.mother.groupName) || "");
      await stopAndShow(
        job,
        "列表里找不到母计划 " + motherId + (motherName ? "（" + motherName + "）" : "") + "。" +
          (groupName ? "母计划所在广告组是「" + groupName + "」，" : "") +
          "请回到能显示这条母计划的计划列表（清空筛选或回到对应广告组），确认这一行可见后再点继续。"
      );
      return;
    }
    const copy = findCopyButton(motherId);
    if (!copy.ok) {
      await stopAndShow(job, copy.reason);
      return;
    }
    const snapshot = await collectPlans();
    const beforeCopy = await storageGet();
    if (
      beforeCopy &&
      beforeCopy.index === job.index &&
      beforeCopy.copyClaimIndex === job.index &&
      beforeCopy.copyClaim &&
      beforeCopy.copyClaim !== tabToken
    ) {
      return;
    }
    job = Object.assign({}, beforeCopy || job, {
      step: "await_creation",
      copyClaim: tabToken,
      copyClaimIndex: job.index,
      knownIds: snapshot.all.map((item) => item.id),
      awaitCreationAt: Date.now(),
    });
    await storageSet(job);
    await sleep(400);
    const copyOwner = await storageGet();
    if (!copyOwner || copyOwner.index !== job.index || copyOwner.copyClaim !== tabToken) return;
    if (copyOwner.step !== "await_creation") return;
    clickElement(copy.button);
    await sleep(800);
    const blocked2 = blockingMessage();
    if (blocked2) {
      await stopAndShow(job, blocked2);
      return;
    }
    if (creationFormVisible()) await handleCreation(job);
    else {
      const latest = await storageGet();
      if (latest && core.canExecute(latest) && latest.step === "await_creation") await watchCreationStart(latest);
    }
  }

  async function resume() {
    if (busy) return;
    const job = await storageGet();
    applyLaunchProgress(job);
    if (!job || !core.canExecute(job)) {
      if (job) renderStatus(job);
      return;
    }
    busy = true;
    try {
      if (isCreationPage() || (!isListPage() && creationFormVisible())) {
        await handleCreation(job);
      } else if (isListPage()) {
        await handleList(job);
      }
    } catch (error) {
      await stopAndShow(job, "执行时出错：" + (error && error.message ? error.message : "未知错误"));
    } finally {
      busy = false;
    }
  }

  function panel() {
    return document.getElementById("qc-plan-create-panel");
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

  function renderStatus(job) {
    const box = panel();
    if (!box || !job) return;
    const status = box.querySelector(".qc-status");
    if (status) status.textContent = core.progressText(job);
    const cont = box.querySelector(".qc-continue-row");
    if (cont) cont.hidden = !(job && (job.status === "stopped" || job.status === "running" || job.status === "done"));
    if (cont) {
      const contBtn = cont.querySelector(".qc-continue");
      if (contBtn) contBtn.hidden = !(job && job.status === "stopped");
    }
  }

  function setError(message) {
    const box = panel();
    if (!box) return;
    const error = box.querySelector(".qc-error");
    if (error) error.textContent = message || "";
  }

  function renderAudienceChecks(names) {
    const box = panel();
    if (!box) return;
    const wrap = box.querySelector(".qc-audiences");
    if (!wrap) return;
    wrap.innerHTML = "";
    names.forEach((name) => {
      const label = document.createElement("label");
      label.style.display = "block";
      label.style.margin = "4px 0";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.className = "qc-audience-check";
      input.value = name;
      input.checked = true;
      label.appendChild(input);
      label.appendChild(document.createTextNode(" " + name));
      wrap.appendChild(label);
    });
    syncSelectAll();
  }

  function syncSelectAll() {
    const box = panel();
    if (!box) return;
    const all = box.querySelector(".qc-select-all");
    if (!all) return;
    const items = Array.from(box.querySelectorAll(".qc-audience-check"));
    const checked = items.filter((input) => input.checked).length;
    all.checked = items.length > 0 && checked === items.length;
    all.indeterminate = checked > 0 && checked < items.length;
    all.disabled = items.length === 0;
  }

  function selectedAudiencesFromPanel() {
    const box = panel();
    if (!box) return [];
    return Array.from(box.querySelectorAll(".qc-audience-check"))
      .filter((input) => input.checked)
      .map((input) => core.normalizeText(input.value))
      .filter(Boolean);
  }

  function isCrowdListPage() {
    return location.pathname.indexOf("/data-report/crowd/") !== -1;
  }

  async function scanAudiencesInHelperTab() {
    if (window.name !== "qcPlanCreateScanAudience") return;
    // Prefer the 人群列表 page. Never click 推送/删除 or change checkboxes there.
    if (isCrowdListPage()) {
      for (let i = 0; i < 40; i += 1) {
        const ready = Array.from(document.querySelectorAll("th, .ovui-th")).some(
          (node) => visible(node) && textOf(node) === "人群名称"
        );
        if (ready) break;
        await sleep(250);
      }
      const names = audienceApi.listCrowdPackageNamesAsync
        ? await audienceApi.listCrowdPackageNamesAsync(document)
        : [];
      if (!names.length) {
        await storageSetKey(SCAN_KEY, {
          ok: false,
          reason: "人群列表没有读到真正的人群名称（不会把日期面板上的日子当成人群包）。",
          names: [],
          at: Date.now(),
        });
      } else {
        await storageSetKey(SCAN_KEY, { ok: true, reason: "", names: names, at: Date.now() });
      }
      try { window.close(); } catch (error) {}
      try { chrome.runtime.sendMessage({ type: "qc-create-close-tab" }); } catch (error) {}
      return;
    }

    // Fallback: copy page custom-audience table.
    if (!isCreationPage() && !creationFormVisible()) {
      for (let i = 0; i < 40 && !creationFormVisible(); i += 1) await sleep(250);
    }
    if (!creationFormVisible() && !isCreationPage()) {
      await storageSetKey(SCAN_KEY, { ok: false, reason: "扫描页既不是人群列表，也没有打开复制表单。", names: [], at: Date.now() });
      try { window.close(); } catch (error) {}
      try { chrome.runtime.sendMessage({ type: "qc-create-close-tab" }); } catch (error) {}
      return;
    }
    if (audienceApi.ensureCustomAudienceEnabled) audienceApi.ensureCustomAudienceEnabled(document);
    for (let i = 0; i < 40; i += 1) {
      if (audienceApi.openCustomAudienceTab(document)) break;
      await sleep(250);
    }
    const names = audienceApi.listCustomAudienceNamesAsync
      ? await audienceApi.listCustomAudienceNamesAsync(document)
      : audienceApi.listCustomAudienceNames(document);
    if (!names.length) {
      await storageSetKey(SCAN_KEY, { ok: false, reason: "自定义人群表格里没有读到人群包。", names: [], at: Date.now() });
    } else {
      await storageSetKey(SCAN_KEY, { ok: true, reason: "", names: names, at: Date.now() });
    }
    try { window.close(); } catch (error) {}
    try { chrome.runtime.sendMessage({ type: "qc-create-close-tab" }); } catch (error) {}
  }

  function motherCopyUrl(motherId) {
    const url = new URL("https://qianchuan.jinritemai.com/brand_bid/creation/feed-live-heating");
    url.searchParams.set("type", "copy");
    url.searchParams.set("adId", String(motherId));
    try {
      const current = new URL(location.href);
      ["aavid", "accountId", "aaid"].forEach((key) => {
        if (current.searchParams.get(key)) url.searchParams.set(key, current.searchParams.get(key));
      });
    } catch (error) {}
    return url.toString();
  }

  function aavidFromPage() {
    const keys = ["aavid", "accountId", "aaid"];
    try {
      const current = new URL(location.href);
      for (const key of keys) {
        const v = current.searchParams.get(key);
        if (v && /^\d+$/.test(v)) return { key: key, value: v };
      }
      const hash = String(location.hash || "");
      const q = hash.indexOf("?") >= 0 ? hash.slice(hash.indexOf("?") + 1) : "";
      if (q) {
        const hp = new URLSearchParams(q);
        for (const key of keys) {
          const v = hp.get(key);
          if (v && /^\d+$/.test(v)) return { key: key, value: v };
        }
      }
    } catch (error) {}
    const found = new Set();
    Array.from(document.querySelectorAll("a[href], iframe[src]")).forEach((node) => {
      const raw = node.getAttribute("href") || node.getAttribute("src") || "";
      const m = raw.match(/[?&](aavid|accountId|aaid)=(\d+)/);
      if (m) found.add(m[1] + "=" + m[2]);
    });
    const values = Array.from(new Set(Array.from(found).map((s) => s.split("=")[1])));
    if (values.length === 1) {
      const first = Array.from(found)[0].split("=");
      return { key: first[0], value: values[0] };
    }
    return null;
  }

  function crowdListUrl() {
    const url = new URL("https://qianchuan.jinritemai.com/data-report/crowd/list");
    const id = aavidFromPage();
    if (id) url.searchParams.set(id.key, id.value);
    // Force the named helper tab to reload on page 1 instead of reusing its old page.
    url.searchParams.set("_qcScan", String(Date.now()));
    return url.toString();
  }

  async function scanAudiences(motherId) {
    await storageSetKey(SCAN_KEY, { ok: false, reason: "", names: [], at: 0 });
    const started = Date.now();
    const opened = window.open(crowdListUrl(), "qcPlanCreateScanAudience");
    if (!opened) return { ok: false, reason: "浏览器拦住了新页面，没能读取人群包。", names: [] };
    for (let i = 0; i < 60; i += 1) {
      await sleep(500);
      const scan = await storageGetKey(SCAN_KEY);
      if (scan && typeof scan.at === "number" && scan.at >= started) {
        return { ok: Boolean(scan.ok), reason: scan.reason || "", names: Array.isArray(scan.names) ? scan.names : [] };
      }
    }
    return { ok: false, reason: "读取人群包超时。可以再点一次列出清单。", names: [] };
  }

  async function continueStopped(preserveAutoRetry) {
    const job = await storageGet();
    if (!job || (job.status !== "stopped" && job.status !== "running")) return;
    const next = Object.assign({}, job, {
      status: "running",
      confirmed: true,
      reason: "",
      stoppedAt: null,
      copyClaim: "",
      copyClaimIndex: null,
      creationClaim: "",
      creationClaimIndex: null,
      publishClickedIndex: null,
    });
    if (!preserveAutoRetry) {
      next.autoRetryCount = 0;
      next.autoRetryIndex = null;
      next.autoRetryToken = "";
    }
    if ((next.step === "await_creation" || next.step === "creation") && isListPage() && !creationFormVisible()) {
      next.step = "copy";
    }
    if (!next.step || next.step === "idle") next.step = "copy";
    if (isListPage()) next.ownerTab = tabToken;
    await storageSet(next);
    renderStatus(next);
    await resume();
  }

  async function restartFailedJob() {
    const job = await storageGet();
    if (job && (job.status === "stopped" || job.status === "running" || job.status === "done")) {
      await storageSet(null);
    }
    const box = panel();
    if (!box) return;
    const status = box.querySelector(".qc-status");
    if (status) status.textContent = "";
    const summary = box.querySelector(".qc-summary");
    if (summary) summary.hidden = true;
    const confirm = box.querySelector(".qc-confirm-row");
    if (confirm) confirm.hidden = true;
    const cont = box.querySelector(".qc-continue-row");
    if (cont) cont.hidden = true;
    const audiences = box.querySelector(".qc-audiences");
    if (audiences) audiences.innerHTML = "";
    syncSelectAll();
    setError("已清掉上一次任务，可以重新勾选母计划并列出清单。");
  }

  function ensureLaunch() {
    if (!isListPage() && !isCreationPage() && !isCrowdListPage()) return;
    if (document.getElementById("qc-plan-create-launch")) {
      applyLaunchVisibility();
      return;
    }
    const button = document.createElement("button");
    button.id = "qc-plan-create-launch";
    button.type = "button";
    button.textContent = isListPage() ? "按母计划换人群包新建" : "查看新建进度";
    button.addEventListener("click", () => openPanel());
    document.documentElement.appendChild(button);
    applyLaunchVisibility();
  }

  function applyLaunchVisibility() {
    const button = document.getElementById("qc-plan-create-launch");
    if (button) button.style.display = hideLaunchButtons ? "none" : "";
  }

  function applyLaunchProgress(job) {
    const button = document.getElementById("qc-plan-create-launch");
    if (!button) return;
    if (!job) {
      button.textContent = isListPage() ? "按母计划换人群包新建" : "查看新建进度";
      return;
    }
    const total = Array.isArray(job.items) ? job.items.length : 0;
    const progress = Number(job.completed || 0) + "/" + total;
    if (job.status === "done") button.textContent = "新建完成 · " + progress;
    else if (job.status === "stopped") button.textContent = "新建已停 · " + progress;
    else if (job.status === "running") button.textContent = "新建进度 · " + progress;
    else if (job.status === "awaiting_confirm") button.textContent = "新建待确认 · " + progress;
    else button.textContent = isListPage() ? "按母计划换人群包新建" : "查看新建进度";
  }

  async function openPanel() {
    const otherPanel = document.getElementById("qc-plan-copy-panel");
    if (otherPanel) otherPanel.style.display = "none";
    const videoPanel = document.getElementById("qc-plan-video-panel");
    if (videoPanel) videoPanel.style.display = "none";
    let box = panel();
    if (box) box.style.display = "";
    if (!box) {
      box = document.createElement("div");
      box.id = "qc-plan-create-panel";
      box.innerHTML =
        "<h2>按母计划换人群包新建</h2>" +
        "<div>先勾选一条母计划。列出清单时会读取自定义人群包，你可以去掉不想用的。确认前不会开始复制。</div>" +
        "<div class='qc-actions'>" +
        "<button type='button' class='qc-primary qc-preview'>列出清单</button>" +
        "<button type='button' class='qc-secondary qc-close'>关闭</button>" +
        "</div>" +
        "<div class='qc-error'></div>" +
        "<label>要用的人群包（可去掉）</label>" +
        "<label style='display:block;margin:4px 0'><input type='checkbox' class='qc-select-all' disabled> 全选</label>" +
        "<div class='qc-audiences'></div>" +
        "<div class='qc-summary' hidden></div>" +
        "<div class='qc-actions qc-confirm-row' hidden>" +
        "<button type='button' class='qc-primary qc-confirm'>确认并开始</button>" +
        "<button type='button' class='qc-secondary qc-cancel'>先不新建</button>" +
        "</div>" +
        "<div class='qc-status'></div>" +
        "<div class='qc-actions qc-continue-row' hidden>" +
        "<button type='button' class='qc-primary qc-continue'>继续</button>" +
        "<button type='button' class='qc-secondary qc-restart'>重新开启</button>" +
        "<button type='button' class='qc-secondary qc-timing'>耗时统计</button>" +
        "</div>";
      document.documentElement.appendChild(box);
      box.querySelector(".qc-close").addEventListener("click", async () => {
        const job = await storageGet();
        if (job && (job.status === "stopped" || job.status === "done")) await storageSet(null);
        box.remove();
      });
      box.querySelector(".qc-preview").addEventListener("click", () => preview());
      box.querySelector(".qc-select-all").addEventListener("change", (event) => {
        const checked = event.target.checked;
        box.querySelectorAll(".qc-audience-check").forEach((input) => {
          input.checked = checked;
        });
        syncSelectAll();
      });
      box.querySelector(".qc-audiences").addEventListener("change", syncSelectAll);
      box.querySelector(".qc-cancel").addEventListener("click", async () => {
        const job = await storageGet();
        if (job && job.status === "awaiting_confirm") await storageSet(null);
        box.querySelector(".qc-summary").hidden = true;
        box.querySelector(".qc-confirm-row").hidden = true;
        setError("");
      });
      box.querySelector(".qc-confirm").addEventListener("click", () => startConfirmed());
      box.querySelector(".qc-continue").addEventListener("click", () => continueStopped());
      box.querySelector(".qc-restart").addEventListener("click", () => restartFailedJob());
      box.querySelector(".qc-timing").addEventListener("click", () => {
        copyTimingReport("create", box.querySelector(".qc-timing")).catch(() => {});
      });
    }
    const job = await storageGet();
    if (job) renderStatus(job);
  }

  async function preview() {
    setError("");
    const box = panel();
    if (!box) return;
    const collected = await collectPlans();
    if (collected.selected.length !== 1) {
      setError("请勾选恰好一条母计划。当前勾选了 " + collected.selected.length + " 条。");
      box.querySelector(".qc-summary").hidden = true;
      box.querySelector(".qc-confirm-row").hidden = true;
      return;
    }
    const mother = collected.selected[0];
    setError("正在读取自定义人群包…");
    const scan = await scanAudiences(mother.id);
    if (!scan.ok || !scan.names.length) {
      setError(scan.reason || "没有读到自定义人群包。");
      box.querySelector(".qc-summary").hidden = true;
      box.querySelector(".qc-confirm-row").hidden = true;
      return;
    }
    renderAudienceChecks(scan.names);
    const draft = {
      mother: { id: mother.id, name: mother.name, groupName: motherGroupFromList(mother.id) },
      audiences: scan.names,
      knownIds: collected.all.map((plan) => plan.id),
    };
    const created = core.createJob(draft);
    if (!created.ok) {
      setError(created.errors.join("\n"));
      box.querySelector(".qc-summary").hidden = true;
      box.querySelector(".qc-confirm-row").hidden = true;
      return;
    }
    await storageSet(created.job);
    const summary = box.querySelector(".qc-summary");
    summary.hidden = false;
    summary.textContent = core.buildSummary(created.job);
    box.querySelector(".qc-confirm-row").hidden = false;
    setError("核对后可去掉不想用的人群包，再点确认并开始。");
    renderStatus(created.job);
  }

  async function startConfirmed() {
    const audiences = selectedAudiencesFromPanel();
    const previous = await storageGet();
    if (!previous || !previous.mother) {
      setError("没有待确认的清单，请先列出清单。");
      return;
    }
    const created = core.createJob({
      mother: previous.mother,
      audiences: audiences,
      knownIds: previous.knownIds || [],
    });
    if (!created.ok) {
      setError(created.errors.join("\n"));
      return;
    }
    const confirmed = core.confirmJob(created.job);
    if (!confirmed.ok) {
      setError(confirmed.reason);
      return;
    }
    const job = Object.assign({}, confirmed.job, { ownerTab: tabToken, timing: null });
    await storageSet(job);
    const box = panel();
    if (box) {
      box.querySelector(".qc-confirm-row").hidden = true;
      const summary = box.querySelector(".qc-summary");
      if (summary) summary.textContent = core.buildSummary(job);
    }
    renderStatus(job);
    await resume();
  }

  function boot() {
    if (window.name === "qcPlanCreateScanAudience") {
      scanAudiencesInHelperTab().catch(() => {});
      return;
    }
    chrome.storage.local.get([HIDE_BUTTONS_KEY], (result) => {
      hideLaunchButtons = Boolean(result && result[HIDE_BUTTONS_KEY]);
      applyLaunchVisibility();
    });
    ensureLaunch();
    resume();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }

  const observer = new MutationObserver(() => ensureLaunch());
  observer.observe(document.documentElement, { childList: true, subtree: true });

  setInterval(() => {
    if (!isListPage()) return;
    checkStuckCreation().catch(() => {});
  }, 4000);

  setInterval(() => {
    checkStall().catch(() => {});
  }, 15000);

  async function checkStall() {
    if (busy || !autoRetry) return;
    const job = await storageGet();
    if (!job || job.status !== "running" || !job.progressAt) return;
    if (Date.now() - Number(job.progressAt) < autoRetry.STALL_MS) return;
    const latest = await storageGet();
    if (!latest || latest.id !== job.id || latest.status !== "running" || latest.progressAt !== job.progressAt) return;
    await stopAndShow(latest, "超过 " + Math.round(autoRetry.STALL_MS / 1000) + " 秒没有进度，自动重新开始。");
  }

  async function checkStuckCreation() {
    const job = await storageGet();
    if (!job || !core.canExecute(job) || job.step !== "await_creation") return;
    const started = Number(job.awaitCreationAt || 0);
    if (!started || Date.now() - started < 25000) return;
    const latest = await storageGet();
    if (!latest || !core.canExecute(latest) || latest.step !== "await_creation" || latest.index !== job.index) return;
    await stopAndShow(latest, "复制页没有开始处理第 " + ((latest.index || 0) + 1) + " 条。可以点继续，从这一条再试。");
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[JOB_KEY]) return;
    const job = changes[JOB_KEY].newValue;
    applyLaunchProgress(job);
    if (job) renderStatus(job);
    if (job && core.canExecute(job)) resume();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[HIDE_BUTTONS_KEY]) return;
    hideLaunchButtons = Boolean(changes[HIDE_BUTTONS_KEY].newValue);
    applyLaunchVisibility();
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.type !== "qc-plan-create-open") return;
    openPanel();
    sendResponse({ ok: true });
  });
})();
