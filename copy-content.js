(function () {
  "use strict";

  const core = globalThis.QianchuanPlanCopyCore;
  const autoRetry = globalThis.QcAutoRetry;
  const timing = globalThis.QcTiming;
  const JOB_KEY = "qianchuanPlanCopyJob";
  const LIST_PATH = "/brand_bid/promotion/";
  const HIDE_BUTTONS_KEY = "qcPlanToolboxHideLaunchButtons";
  let hideLaunchButtons = false;

  if (!core) return;
  if (window.__qcPlanCopyLoaded) return;
  window.__qcPlanCopyLoaded = true;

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


  const GROUP_KEY = "qianchuanPlanCopyGroups";

  function storageGetKey(key) {
    return new Promise((resolve) => {
      chrome.storage.local.get([key], (result) => {
        resolve(result ? result[key] : null);
      });
    });
  }

  function storageSetKey(key, value) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ [key]: value }, () => resolve());
    });
  }

  function uniqueNames(names) {
    const out = [];
    const seen = new Set();
    names.forEach((name) => {
      const text = core.normalizeText(name);
      if (!text || seen.has(text)) return;
      if (text === "广告组" || text === "广告组名称" || text === "新建广告组" || text === "请搜索" || text === "请选择广告组" || text === "沿用原计划" || text === "自定义" || text === "-") return;
      seen.add(text);
      out.push(text);
    });
    return out;
  }

  function tabSelected(tab) {
    return !!tab && (tab.getAttribute("aria-selected") === "true" || /active|selected|checked/.test(String(tab.className)));
  }

  function campaignTabActive() {
    const tabs = Array.from(document.querySelectorAll("[role='tab'], .ovui-tabs__item, .ovui-tabs-tab"));
    const campaign = tabs.find((tab) => textOf(tab) === "广告组");
    const plan = tabs.find((tab) => textOf(tab) === "计划");
    if (tabSelected(campaign)) return true;
    if (tabSelected(plan)) return false;
    const params = new URLSearchParams(location.search);
    return params.get("tab") === "campaign";
  }

  function collectDropdownGroupNames() {
    if (!findByExactText("新建广告组").some((node) => visible(node))) return [];
    const nodes = Array.from(document.querySelectorAll(".ovui-option, [role='option']"));
    return uniqueNames(nodes.filter((node) => visible(node)).map((node) => textOf(node)));
  }

  function campaignNameFromText(text) {
    let value = core.normalizeText(text || "");
    value = value.split(/自定义|ID[:：]/)[0];
    return core.normalizeText(value);
  }

  function campaignNameHeaderVisible() {
    return Array.from(document.querySelectorAll("th, .ovui-th, div, span")).some((node) => visible(node) && textOf(node) === "广告组名称");
  }

  function collectCampaignRowNames() {
    const names = [];
    Array.from(document.querySelectorAll(".col-campaign-name")).forEach((node) => {
      const text = campaignNameFromText(textOf(node));
      if (text && text !== "-") names.push(text);
    });
    if (names.length) return uniqueNames(names);
    if (!campaignTabActive() && !campaignNameHeaderVisible()) return [];
    Array.from(document.querySelectorAll("tr.ovui-tr, .ovui-tr")).forEach((row) => {
      const cls = String(row.className || "");
      if (cls.indexOf("ovui-t-summary") !== -1 || row.querySelector("th")) return;
      if (!visible(row)) return;
      const named = row.querySelector(".col-campaign-name, [class*='campaign-name']");
      if (named) {
        names.push(campaignNameFromText(textOf(named)));
        return;
      }
      const cells = Array.from(row.querySelectorAll("td, .ovui-td"));
      const cell = cells.find((item) => {
        const text = textOf(item);
        return text && !item.querySelector("input[type='checkbox'], .ovui-checkbox, .ovui-switch");
      });
      if (cell) names.push(campaignNameFromText(textOf(cell)));
    });
    if (!names.length) {
      Array.from(document.querySelectorAll(".col-campaign-name, [class*='campaign-name']")).forEach((node) => {
        if (visible(node)) names.push(campaignNameFromText(textOf(node)));
      });
    }
    return uniqueNames(names);
  }

  function collectVisibleGroupNames() {
    const rows = collectCampaignRowNames();
    if (rows.length) return rows;
    if (campaignTabActive()) return [];
    return uniqueNames(collectDropdownGroupNames());
  }

  async function rememberGroupNames(names) {
    const incoming = uniqueNames(names || []);
    if (!incoming.length) return [];
    const saved = await storageGetKey(GROUP_KEY);
    const merged = uniqueNames((Array.isArray(saved) ? saved : []).concat(incoming));
    await storageSetKey(GROUP_KEY, merged);
    fillGroupSelect(merged);
    return merged;
  }

  async function replaceGroupNames(names) {
    const incoming = uniqueNames(names || []);
    if (!incoming.length) return [];
    await storageSetKey(GROUP_KEY, incoming);
    fillGroupSelect(incoming);
    return incoming;
  }

  function fillGroupSelect(names) {
    const box = panel();
    if (!box) return;
    const select = box.querySelector("select.qc-group");
    if (!select) return;
    const current = select.value;
    const list = uniqueNames(names || []);
    select.innerHTML = "";
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = list.length ? "请选择广告组" : "请先抓取广告组";
    select.appendChild(placeholder);
    list.forEach((name) => {
      const option = document.createElement("option");
      option.value = name;
      option.textContent = name;
      select.appendChild(option);
    });
    if (current && list.indexOf(current) === -1) {
      const keep = document.createElement("option");
      keep.value = current;
      keep.textContent = current;
      select.appendChild(keep);
    }
    if (current) select.value = current;
  }

  async function loadSavedGroups() {
    const saved = await storageGetKey(GROUP_KEY);
    const visibleNames = collectVisibleGroupNames();
    if (visibleNames.length && collectCampaignRowNames().length) await replaceGroupNames(visibleNames);
    else if (visibleNames.length) await rememberGroupNames(visibleNames);
    else fillGroupSelect(Array.isArray(saved) ? saved : []);
  }

  function campaignTabButton() {
    const tabs = Array.from(document.querySelectorAll("[role='tab'], .ovui-tabs__item, .ovui-tabs-tab, button, div, span"));
    const hits = tabs.filter((node) => visible(node) && textOf(node) === "广告组");
    return hits.find((node) => node.getAttribute("role") === "tab" || /tab/.test(String(node.className))) || hits[0] || null;
  }

  function planTabButton() {
    const tabs = Array.from(document.querySelectorAll("[role='tab'], .ovui-tabs__item, .ovui-tabs-tab, button, div, span"));
    const hits = tabs.filter((node) => visible(node) && textOf(node) === "计划");
    return hits.find((node) => node.getAttribute("role") === "tab" || /tab/.test(String(node.className))) || hits[0] || null;
  }

  async function scrollCollectGroups() {
    const found = [];
    const remember = () => {
      collectVisibleGroupNames().forEach((name) => found.push(name));
    };
    remember();
    const box = scroller();
    if (box && box.scrollHeight > box.clientHeight + 4) {
      const start = box.scrollTop;
      box.scrollTop = 0;
      await sleep(250);
      remember();
      let guard = 0;
      while (guard < 40 && box.scrollTop + box.clientHeight < box.scrollHeight - 2) {
        box.scrollTop = Math.min(box.scrollHeight, box.scrollTop + Math.max(56, box.clientHeight - 56));
        await sleep(220);
        remember();
        guard += 1;
      }
      box.scrollTop = start;
    }
    return uniqueNames(found);
  }

  async function grabGroupsInHelperTab() {
    if (window.name !== "qcPlanCopyGrabGroups" || !isListPage()) return;
    for (let i = 0; i < 20 && !campaignTabActive(); i += 1) {
      const tab = campaignTabButton();
      if (tab) clickElement(tab);
      await sleep(300);
    }
    let names = [];
    for (let i = 0; i < 12 && !names.length; i += 1) {
      names = await scrollCollectGroups();
      if (!names.length) await sleep(400);
    }
    if (names.length) {
      await replaceGroupNames(names);
      await storageSetKey("qianchuanPlanCopyGrabDoneAt", Date.now());
    }
    else await storageSetKey("qianchuanPlanCopyGrabError", "广告组列表里没有读到名字。");
    window.close();
  }

  async function grabGroups() {
    const box = panel();
    const here = collectCampaignRowNames();
    if (here.length) {
      await replaceGroupNames(here);
      if (box) setError("");
      return;
    }
    if (!isListPage()) {
      if (box) setError("请回到计划列表再抓取广告组。");
      return;
    }
    await storageSetKey("qianchuanPlanCopyGrabError", "");
    const started = Date.now();
    await storageSetKey("qianchuanPlanCopyGrabDoneAt", 0);
    const url = new URL(location.href);
    url.searchParams.set("tab", "campaign");
    const opened = window.open(url.toString(), "qcPlanCopyGrabGroups");
    if (!opened) {
      if (box) setError("浏览器拦住了新页面，没能抓取广告组。");
      return;
    }
    if (box) setError("正在抓取广告组名字…");
    for (let i = 0; i < 40; i += 1) {
      await sleep(500);
      const doneAt = await storageGetKey("qianchuanPlanCopyGrabDoneAt");
      const saved = await storageGetKey(GROUP_KEY);
      if (typeof doneAt === "number" && doneAt >= started && Array.isArray(saved) && saved.length) {
        fillGroupSelect(saved);
        if (box) setError("");
        return;
      }
      const err = await storageGetKey("qianchuanPlanCopyGrabError");
      if (err) {
        if (box) setError(err);
        return;
      }
    }
    if (box) setError("没有抓到广告组名字。可以再点一次抓取广告组。");
  }

  function storageGet() {
    return new Promise((resolve) => {
      chrome.storage.local.get([JOB_KEY], (result) => {
        resolve(result ? result[JOB_KEY] || null : null);
      });
    });
  }

  function storageSet(job) {
    return new Promise((resolve) => {
      const stamped = job && autoRetry ? autoRetry.stampProgress(job) : job;
      const next = stamped && timing ? timing.track(stamped, "copy") : stamped;
      chrome.storage.local.set({ [JOB_KEY]: next }, () => resolve());
    });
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
    const name = core.normalizeText((nameNode && (nameNode.getAttribute("title") || textOf(nameNode))) || "");
    const box = row.querySelector(".checkbox") || row.querySelector("input[type='checkbox']");
    return {
      id: match[1],
      name: name,
      checked: checkboxChecked(box),
      row: row,
    };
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
    return {
      id: match[1],
      name: name,
      checked: checkboxChecked(box),
      row: row,
    };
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
    Array.from(document.querySelectorAll("tr.ovui-tr, .ovui-tr")).forEach((row) => {
      add(planFromTableRow(row));
    });
    Array.from(document.querySelectorAll(".ad-id")).forEach((idNode) => {
      add(planFromRow(rowOf(idNode)));
    });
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

  function blockingMessage() {
    const text = document.body ? document.body.innerText : "";
    if (core.isBlockingCopyMessage(text)) {
      if (text.indexOf("抖音号授权失效") !== -1 || text.indexOf("不可编辑或复制计划") !== -1) {
        return "当前计划的抖音号授权已失效，不能按原样复制。";
      }
      if (text.indexOf("优化目标已下线") !== -1 || text.indexOf("不支持复制该计划") !== -1) {
        return "当前计划的优化目标已下线，不能按原样复制。";
      }
      return "复制时出现不能按原样复制的提示。";
    }
    return "";
  }

  function findCopyButton(planId) {
    const plans = visiblePlans();
    const plan = plans.find((item) => item.id === String(planId));
    if (!plan) return { ok: false, reason: "列表里找不到计划 " + planId + "，可能还没滚到这一条。" };
    const row = plan.row;
    const buttons = findByExactText("复制", row);
    const unique = buttons.filter((node) => {
      const label = ownText(node) || textOf(node);
      return label === "复制";
    });
    if (unique.length === 0) {
      return { ok: false, reason: "计划 " + planId + " 这一行找不到「复制」。" };
    }
    const clickable = unique.find((node) => node.closest("button, a, [role='button']")) || unique[0];
    return { ok: true, button: clickable.closest("button, a, [role='button']") || clickable, row: row };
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

  function creationFormVisible() {
    if (isCreationPage()) return true;
    return findByExactText("发布计划").length > 0 && findByExactText("广告组").length > 0;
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

  function adGroupOpener(found) {
    const scope = found.scope || document;
    const input = scope.querySelector("input.ovui-input, .ovui-select input, input[placeholder='请选择广告组']");
    if (input && visible(input)) return input;
    const select = scope.querySelector(".ovui-select");
    if (select && visible(select)) return select;
    return found.field;
  }

  function adGroupOptions(targetGroup) {
    const nodes = Array.from(document.querySelectorAll(".ovui-option, li, div, span, [role='option']"));
    const matched = nodes.filter((node) => visible(node) && textOf(node) === targetGroup);
    const options = matched.filter((node) => node.classList && node.classList.contains("ovui-option"));
    return options.length ? options : matched;
  }

  function setNativeInput(input, value) {
    const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
    if (proto && proto.set) proto.set.call(input, value);
    else input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  async function waitForAdGroupOption(targetGroup, tries) {
    for (let i = 0; i < tries; i += 1) {
      const options = adGroupOptions(targetGroup);
      if (options.length) return options;
      await sleep(250);
    }
    return adGroupOptions(targetGroup);
  }

  async function chooseAdGroup(targetGroup) {
    const found = fieldNearLabel("广告组");
    if (!found) return { ok: false, reason: "复制页找不到广告组选择。" };
    const currentText = textOf(found.scope);
    if (currentText.indexOf(targetGroup) !== -1 && found.field.disabled) {
      return { ok: false, reason: "广告组不能改，当前也不是所选广告组。" };
    }
    let options = adGroupOptions(targetGroup);
    if (!options.length) {
      clickElement(adGroupOpener(found));
      options = await waitForAdGroupOption(targetGroup, 16);
    }
    rememberGroupNames(collectDropdownGroupNames()).catch(() => {});
    if (!options.length) {
      const search = Array.from(document.querySelectorAll("input[placeholder='请搜索']")).find((node) => visible(node));
      if (search) {
        setNativeInput(search, targetGroup);
        options = await waitForAdGroupOption(targetGroup, 16);
      }
    }
    const uniqueTexts = new Set(options.map((node) => textOf(node)));
    if (options.length === 0) {
      return { ok: false, reason: "广告组列表里找不到「" + targetGroup + "」。" };
    }
    if (uniqueTexts.size !== 1) {
      return { ok: false, reason: "广告组选项不唯一，已停止。" };
    }
    clickElement(options[0]);
    await sleep(300);
    const after = fieldNearLabel("广告组");
    let shown = after ? textOf(after.scope) : "";
    if (after) {
      after.scope.querySelectorAll("input").forEach((input) => {
        shown += " " + (input.value || "");
      });
    }
    if (shown.indexOf(targetGroup) === -1) {
      return { ok: false, reason: "选完后广告组没有显示为「" + targetGroup + "」，已停止，没有提交。" };
    }
    return { ok: true };
  }

  function creativeSection() {
    const formLabels = findByExactText("创意形式");
    if (formLabels.length) {
      let current = formLabels[0];
      for (let i = 0; i < 8 && current.parentElement; i += 1) {
        current = current.parentElement;
        const text = textOf(current);
        if (text.indexOf("创意形式") !== -1 && (text.indexOf("添加视频") !== -1 || text.indexOf("直播间画面") !== -1 || text.indexOf("视频") !== -1)) {
          if (current.querySelector(".create-lite-material-card-wrapper, button, [class*='radio']") || text.length > 12) {
            if (text.indexOf("发布计划") === -1) return current;
          }
        }
      }
      return formLabels[0].parentElement;
    }
    const buttons = addMaterialButtons("video").concat(addMaterialButtons("image"));
    if (buttons.length) {
      let current = buttons[0];
      for (let i = 0; i < 6 && current.parentElement; i += 1) current = current.parentElement;
      return current;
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

  function addMaterialButtons(kind) {
    const labels = kind === "image" ? ["添加画面", "添加图片", "添加素材"] : ["添加视频", "添加素材"];
    const hits = [];
    labels.forEach((label) => {
      findByExactText(label).forEach((node) => {
        if (node.closest("nav, aside, [class*='menu'], [class*='anchor']")) return;
        if (node.closest("[class*='drawer'], [role='dialog']")) return;
        if (hits.indexOf(node) === -1) hits.push(node);
      });
    });
    const collapsed = collapseNested(hits);
    if (collapsed.length <= 1) return collapsed;
    const inCreative = collapsed.filter((node) => {
      let current = node;
      for (let i = 0; i < 10 && current; i += 1) {
        const text = textOf(current);
        if (text.indexOf("创意形式") !== -1 || text.indexOf("请为直播间添加创意") !== -1) return true;
        current = current.parentElement;
      }
      return false;
    });
    return inCreative.length ? inCreative : collapsed;
  }

  function classLooksChecked(cls) {
    const text = String(cls || "");
    return (
      /(^|[\s_-])(checked|is-checked|selected|is-selected|is-active)([\s_-]|$)/.test(text) ||
      /--checked|--selected|--active/.test(text)
    );
  }

  function nodeLooksChecked(node) {
    if (!node || !node.getAttribute) return false;
    if (classLooksChecked(node.className)) return true;
    if (node.getAttribute("aria-checked") === "true") return true;
    if (node.getAttribute("aria-pressed") === "true") return true;
    if (node.getAttribute("aria-selected") === "true") return true;
    if (node.matches && node.matches("input") && node.checked) return true;
    return false;
  }

  function optionControl(node) {
    return (
      node.closest(
        "button, label, [role='radio'], [role='option'], [class*='radio-button'], [class*='radio-option'], [class*='radio-item'], [class*='card']"
      ) || node
    );
  }

  function optionChecked(node) {
    const control = optionControl(node);
    if (nodeLooksChecked(control) || nodeLooksChecked(node)) return true;
    const inner = control.querySelectorAll("[class], [aria-checked], [aria-pressed], [aria-selected], input");
    for (let i = 0; i < inner.length; i += 1) {
      if (nodeLooksChecked(inner[i])) return true;
    }
    let current = control.parentElement;
    for (let i = 0; i < 2 && current; i += 1) {
      const text = textOf(current);
      const bothHeating = text.indexOf("直播人气提升") !== -1 && text.indexOf("有效看播提升") !== -1;
      const bothDelivery = text.indexOf("控成本投放") !== -1 && text.indexOf("放量投放") !== -1;
      if (bothHeating || bothDelivery) break;
      if (nodeLooksChecked(current)) return true;
      current = current.parentElement;
    }
    return false;
  }

  function creativeFormOption(label) {
    const anchors = findByExactText("创意形式");
    const root = anchors.length ? (anchors[0].closest(".oc-row, [class*='creative'], section, div") || document) : document;
    let scope = root;
    for (let i = 0; i < 5 && scope.parentElement; i += 1) {
      if (textOf(scope).indexOf("视频") !== -1 && textOf(scope).indexOf("直播间画面") !== -1) break;
      scope = scope.parentElement;
    }
    const hits = findByExactText(label, scope).filter((node) => !node.closest("nav, aside"));
    return hits;
  }

  async function ensureCreativeKind(kind) {
    const want = kind === "image" ? "直播间画面" : "视频";
    if (addMaterialButtons(kind).length === 1) return { ok: true };
    const options = creativeFormOption(want);
    if (!options.length) {
      if (addMaterialButtons(kind).length) return { ok: true };
      return { ok: false, reason: "复制页找不到创意形式里的「" + want + "」，没有换素材，也没有提交。" };
    }
    if (!optionChecked(options[0])) {
      clickElement(options[0].closest("button, label, [role='radio'], [role='checkbox']") || options[0]);
    }
    for (let i = 0; i < 20; i += 1) {
      if (addMaterialButtons(kind).length >= 1) return { ok: true };
      await sleep(250);
    }
    if (addMaterialButtons(kind).length >= 1) return { ok: true };
    return { ok: false, reason: "已切换创意形式，但仍找不到添加视频或画面的按钮，没有换素材，也没有提交。" };
  }

  function isMaterialLink(value) {
    const text = core.normalizeText(value);
    return /^https?:\/\//i.test(text) || /v\.douyin\.com/i.test(text);
  }

  function looksLikeMaterialCard(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.matches && node.matches("[data-auto-id='create-material-card']")) return true;
    const cls = String(node.className || "");
    if (/create-lite-material-card-wrapper|material-card-wrapper|MaterialCard/.test(cls)) return true;
    if (node.querySelector && node.querySelector(".create-lite-material-card-name, .create-lite-material-card-select-checkbox")) return true;
    return false;
  }

  function materialCardNodes(root) {
    const scope = root || document;
    const found = [];
    const push = (node) => {
      if (!node || found.indexOf(node) !== -1) return;
      if (!looksLikeMaterialCard(node)) return;
      found.push(node);
    };
    Array.from(
      scope.querySelectorAll(
        ".create-lite-material-card-wrapper, [data-auto-id='create-material-card'], [class*='material-card-wrapper']"
      )
    ).forEach(push);
    Array.from(scope.querySelectorAll(".qc-ui-create-lite-creative-video-drawer-media-container-wrapper, [class*='drawer-media-container']")).forEach(
      (box) => {
        Array.from(box.children || []).forEach(push);
        Array.from(box.querySelectorAll("[data-auto-id='create-material-card'], [class*='material-card']")).forEach(push);
      }
    );
    return found.filter((node) => {
      const style = window.getComputedStyle(node);
      return style.display !== "none" && style.visibility !== "hidden";
    });
  }

  function materialCards(root) {
    return materialCardNodes(root);
  }

  function cardName(card) {
    const name =
      card.querySelector(".create-lite-material-card-name") ||
      card.querySelector("[class*='material-card-name'], [class*='card-name'], [title]");
    return core.normalizeText(
      (name && (name.getAttribute("title") || textOf(name))) || card.getAttribute("title") || ""
    );
  }

  function closeButtons(root) {
    return Array.from(
      (root || document).querySelectorAll(
        ".create-lite-material-card-close, .oc-create-material-card-close, [class*='material-card-close']"
      )
    );
  }

  function pageMaterialCards() {
    return materialCardNodes(document).filter((card) => {
      if (card.closest(".oc-create-material-submit-bar-wrapper")) return false;
      if (card.closest("[class*='drawer'], [role='dialog']")) return false;
      return true;
    });
  }

  function hoverElement(el) {
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const init = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    };
    ["mouseover", "mouseenter", "mousemove"].forEach((type) => {
      el.dispatchEvent(new MouseEvent(type, init));
    });
  }

  function insideMaterialOverlay(node) {
    if (!node || !node.closest) return false;
    if (node.closest(".oc-create-material-submit-bar-wrapper")) return true;
    return Boolean(node.closest("[class*='drawer'], [role='dialog']"));
  }

  function cardDeleteControls(card) {
    const found = [];
    const add = (node) => {
      if (!node || found.indexOf(node) !== -1 || insideMaterialOverlay(node)) return;
      found.push(node);
    };
    Array.from(
      card.querySelectorAll(
        ".create-lite-material-card-close, .oc-create-material-card-close, [class*='material-card-close'], [class*='material-card-delete'], [class*='material-card-remove'], [aria-label*='删除'], [aria-label*='移除'], [title*='删除'], [title*='移除'], [class*='close'], [class*='delete'], [class*='remove'], [data-auto-id*='close'], [data-auto-id*='delete']"
      )
    ).forEach(add);
    Array.from(card.querySelectorAll("button, [role='button'], a, span, i")).forEach((node) => {
      const text = ownText(node);
      if (text === "删除" || text === "移除") add(node.closest("button, [role='button'], a") || node);
    });
    return found.filter((node) => !found.some((other) => other !== node && node.contains(other)));
  }

  function pageDeleteControls(cards) {
    const found = [];
    const add = (node) => {
      if (node && found.indexOf(node) === -1) found.push(node);
    };
    (cards || pageMaterialCards()).forEach((card) => cardDeleteControls(card).forEach(add));
    closeButtons(document).forEach((node) => {
      if (!insideMaterialOverlay(node)) add(node);
    });
    return found;
  }

  function findClearAllButton() {
    return (
      findByExactText("一键清空").find((node) => {
        if (!visible(node)) return false;
        if (node.closest("#qc-plan-copy-panel, #qc-plan-create-panel, #qc-plan-video-panel")) return false;
        if (node.closest("[class*='drawer'], [role='dialog']")) return false;
        return true;
      }) || null
    );
  }

  function clearConfirmButton() {
    // v1.4.3：清空确认弹窗新版可能不是 .ovui-modal/role=dialog；按可见的「确定/确认」
    // 文字往上找包含“清空”的弹层。
    const hits = [];
    ["确定", "确认", "确定清空", "确认清空", "全部清空"].forEach((label) => {
      findByExactText(label).forEach((node) => {
        if (node.closest("#qc-plan-copy-panel, #qc-plan-video-panel, #qc-plan-video-launch")) return;
        if (node.closest("[class*='drawer']")) return;
        let scope = node;
        for (let depth = 0; depth < 8 && scope; depth += 1) {
          if (/清空/.test(textOf(scope))) {
            if (hits.indexOf(node) === -1) hits.push(node);
            break;
          }
          scope = scope.parentElement;
        }
      });
    });
    return collapseNested(hits)[0] || null;
  }

  async function clearAllMaterials() {
    const hit = findClearAllButton();
    if (!hit) return false;
    clickElement(hit.closest("button, [role='button'], a") || hit);
    let confirmed = false;
    for (let i = 0; i < 50; i += 1) {
      if (!confirmed) {
        const confirm = clearConfirmButton();
        if (confirm) {
          clickElement(confirm);
          confirmed = true;
        }
      }
      if (!pageMaterialCards().length) return true;
      await sleep(100);
    }
    return !pageMaterialCards().length;
  }

  async function removeExistingMaterials(section) {
    // v1.4.2：先看页面上有没有「一键清空」；即使新版托管计划卡片没被旧 selector 认出来，
    // 也要先点清空，避免把新素材直接追加在原视频后面。
    const hasClear = Boolean(findClearAllButton());
    if (!pageMaterialCards().length && !hasClear) return { ok: true };
    // 新版复制页创意区自带「一键清空」，比逐张找右上角删除图标更可靠。
    if (await clearAllMaterials()) return { ok: true };
    for (let guard = 0; guard < 30; guard += 1) {
      let cards = pageMaterialCards();
      if (!cards.length) return { ok: true };
      let controls = pageDeleteControls(cards);
      if (!controls.length) {
        cards.forEach(hoverElement);
        await sleep(200);
        cards = pageMaterialCards();
        controls = pageDeleteControls(cards);
      }
      if (!controls.length) {
        return {
          ok: false,
          reason:
            "原素材还在，但创意区域找不到删除按钮（已悬停 " +
            cards.length +
            " 个素材卡片仍未出现）。已停止，没有提交。请把创意区截图发给作者。",
        };
      }
      const control = controls[0];
      const card = cards.find((item) => item.contains(control)) || cards[0];
      hoverElement(card);
      await sleep(80);
      hoverElement(control);
      clickElement(control);
      await sleep(250);
    }
    if (pageMaterialCards().length) {
      return { ok: false, reason: "原素材没有删完，已停止，没有提交。" };
    }
    return { ok: true };
  }

  function elementVisibleEnough(el) {
    if (!el) return false;
    if (visible(el)) return true;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function drawerRoot() {
    const bars = Array.from(document.querySelectorAll(".oc-create-material-submit-bar-wrapper")).filter(elementVisibleEnough);
    for (let i = 0; i < bars.length; i += 1) {
      const bar = bars[i];
      let current = bar.parentElement;
      for (let depth = 0; depth < 12 && current; depth += 1) {
        const cls = String(current.className || "");
        const role = current.getAttribute && current.getAttribute("role");
        if (
          role === "dialog" ||
          /ovui-drawer|Drawer/.test(cls) ||
          current.querySelector(".qc-ui-create-lite-creative-video-drawer-media-container-wrapper, [class*='drawer-media-container']")
        ) {
          if (elementVisibleEnough(current)) return current;
        }
        current = current.parentElement;
      }
      if (elementVisibleEnough(bar.parentElement)) return bar.parentElement;
    }

    const bodies = Array.from(
      document.querySelectorAll(
        ".create-lite-video-drawer-custom-body, .create-lite-atlas-drawer-custom-body, [class*='video-drawer-custom-body'], [class*='atlas-drawer-custom-body']"
      )
    ).filter(elementVisibleEnough);
    for (let i = 0; i < bodies.length; i += 1) {
      const body = bodies[i];
      let current = body.parentElement;
      for (let depth = 0; depth < 12 && current; depth += 1) {
        if (
          current.querySelector(".oc-create-material-submit-bar-wrapper") ||
          current.querySelector(".qc-ui-create-lite-creative-video-drawer-media-container-wrapper, [class*='drawer-media-container'], [data-auto-id='create-material-card']")
        ) {
          if (elementVisibleEnough(current)) return current;
        }
        current = current.parentElement;
      }
      if (body.parentElement && elementVisibleEnough(body.parentElement)) return body.parentElement;
    }
    return null;
  }

  function searchInput(root) {
    const scopes = [root, document].filter(Boolean);
    for (let s = 0; s < scopes.length; s += 1) {
      const found = Array.from(scopes[s].querySelectorAll("input")).find((input) => {
        const ph = input.getAttribute("placeholder") || "";
        return elementVisibleEnough(input) && /搜索/.test(ph) && !/请搜索$/.test(ph);
      });
      if (found) return found;
    }
    return null;
  }

  function isBottomSelectedThumb(card) {
    return Boolean(card.closest(".oc-create-material-submit-bar-wrapper"));
  }

  function isSearchResultCard(card, drawer) {
    if (!card || !elementVisibleEnough(card)) return false;
    if (isBottomSelectedThumb(card)) return false;
    if (pageMaterialCards().indexOf(card) !== -1) return false;
    if (drawer && drawer.contains(card)) return true;
    if (card.closest(".qc-ui-create-lite-creative-video-drawer-media-container-wrapper, [class*='drawer-media-container']")) return true;
    if (card.closest("[class*='drawer'], [role='dialog']")) return true;
    return false;
  }

  function drawerCards(root) {
    const drawer = root || drawerRoot() || document;
    const cards = materialCardNodes(drawer).concat(materialCardNodes(document));
    const unique = [];
    cards.forEach((card) => {
      if (unique.indexOf(card) === -1) unique.push(card);
    });
    return unique.filter((card) => isSearchResultCard(card, drawer));
  }

  function selectedCountFromBar() {
    const bar = document.querySelector(".oc-create-material-submit-bar-wrapper");
    const source = textOf(bar || document.body);
    const match = source.match(/已选择\s*(\d+)\s*\//);
    return match ? Number(match[1]) : null;
  }

  function cardSelected(card) {
    if (!card) return false;
    if (optionChecked(card)) return true;
    if (card.classList.contains("create-lite-material-card-selected") || card.classList.contains("selected")) return true;
    if (card.querySelector(".create-lite-material-card-selected, .selected, [aria-checked='true']")) return true;
    const check = card.querySelector("input[type='checkbox']");
    if (check && check.checked) return true;
    return false;
  }

  function materialCover(card) {
    if (!card) return card;
    const cover =
      card.querySelector(".create-lite-material-card-content-show") ||
      card.querySelector(".create-lite-material-card-content-show-img, img, video") ||
      card.querySelector(".create-lite-material-card-content-show-player");
    if (cover) return cover;
    if (card.matches && card.matches(".create-lite-material-card-content-show, img, video")) return card;
    const inner = card.querySelector(".create-lite-material-card-content");
    if (inner) {
      const nested = inner.querySelector(".create-lite-material-card-content-show, img, video");
      if (nested) return nested;
    }
    return card;
  }

  async function chooseMaterial(material) {
    const drawer = drawerRoot();
    if (!drawer && !searchInput(document)) {
      return { ok: false, reason: "点了添加视频后没有打开素材选择，已停止，没有提交。" };
    }
    const search = searchInput(drawer) || searchInput(document);
    const beforeCount = selectedCountFromBar();
    if (search) {
      setNativeInput(search, material);
      search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      search.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
      await sleep(800);
    }
    let cards = [];
    for (let i = 0; i < 20; i += 1) {
      cards = drawerCards(drawerRoot() || drawer || document);
      if (cards.length) break;
      await sleep(250);
    }
    if (!cards.length) {
      return { ok: false, reason: "素材列表里找不到「" + material + "」，已停止，没有提交。" };
    }
    const cardHasId = (card) => {
      if (textOf(card).indexOf(material) !== -1) return true;
      const nodes = [card].concat(Array.from(card.querySelectorAll("*")));
      return nodes.some((node) =>
        Array.from(node.attributes || []).some((attr) => String(attr.value || "").indexOf(material) !== -1)
      );
    };
    let picked = cards.filter(cardHasId);
    if (!picked.length && cards.length === 1) picked = cards;
    if (picked.length !== 1 && search) {
      const mine = findByExactText("我的视频", drawerRoot() || document);
      if (mine.length) {
        clickElement(mine[0]);
        await sleep(400);
        setNativeInput(search, material);
        search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        await sleep(800);
        cards = drawerCards(drawerRoot() || drawer || document);
        picked = cards.filter(cardHasId);
        if (!picked.length && cards.length === 1) picked = cards;
      }
    }
    if (picked.length !== 1) {
      return { ok: false, reason: "素材「" + material + "」没有唯一对上，已停止，没有提交。" };
    }
    const card = picked[0];
    const name = cardName(card);
    if (cardSelected(card)) {
      return { ok: true, name: name };
    }
    clickElement(materialCover(card));
    for (let i = 0; i < 16; i += 1) {
      if (cardSelected(card)) return { ok: true, name: name };
      const afterCount = selectedCountFromBar();
      if (beforeCount !== null && afterCount !== null && afterCount > beforeCount) {
        return { ok: true, name: name };
      }
      await sleep(150);
    }
    if (cardSelected(card)) return { ok: true, name: name };
    const afterCount = selectedCountFromBar();
    if (beforeCount !== null && afterCount !== null && afterCount > beforeCount) {
      return { ok: true, name: name };
    }
    return { ok: false, reason: "点了素材「" + material + "」后没有确认为已选中，已停止，没有提交。" };
  }

  function confirmDrawer() {
    const bar = document.querySelector(".oc-create-material-submit-bar-wrapper");
    const scope = bar || drawerRoot() || document;
    const hits = collapseNested(findByExactText("确定", scope));
    if (hits.length === 1) return hits[0].closest("button, [role='button']") || hits[0];
    if (hits.length > 1) {
      const primary = hits.find((node) =>
        /primary|fill/.test(String(node.className || "") + String((node.closest("button") || {}).className || ""))
      );
      return primary || hits[hits.length - 1];
    }
    return null;
  }

  async function replaceMaterials(job) {
    for (let i = 0; i < 16 && !findByExactText("创意形式").length && !addMaterialButtons(job.materialKind).length; i += 1) {
      window.scrollTo(0, document.body.scrollHeight);
      await sleep(250);
    }
    const ready = await ensureCreativeKind(job.materialKind);
    if (!ready.ok) return ready;

    const buttons = addMaterialButtons(job.materialKind);
    if (buttons.length === 0) {
      return { ok: false, reason: "复制页找不到添加视频或画面的按钮，没有换素材，也没有提交。" };
    }
    if (buttons.length > 1) {
      buttons.sort((a, b) => {
        const ar = a.getBoundingClientRect();
        const br = b.getBoundingClientRect();
        return ar.top - br.top || ar.left - br.left;
      });
    }
    const addButton = buttons[0].closest("button, [role='button']") || buttons[0];
    let section = creativeSection() || addButton.parentElement;
    if (!section.contains(addButton)) section = addButton.parentElement;

    const removed = await removeExistingMaterials(section);
    if (!removed.ok) return removed;

    clickElement(addButton);
    let drawer = null;
    for (let i = 0; i < 20; i += 1) {
      drawer = drawerRoot();
      if (drawer || searchInput(document)) break;
      await sleep(250);
    }
    if (!drawer && !searchInput(document)) {
      return { ok: false, reason: "点了添加视频后没有打开素材选择，已停止，没有提交。" };
    }

    const chosenNames = [];
    for (const material of job.materials) {
      const chosen = await chooseMaterial(material);
      if (!chosen.ok) return chosen;
      if (chosen.name) chosenNames.push(chosen.name);
    }

    const confirm = confirmDrawer();
    if (!confirm) {
      return { ok: false, reason: "选完素材后找不到确认按钮，已停止，没有提交。" };
    }
    clickElement(confirm);
    await sleep(600);

    section = creativeSection() || section;
    let after = [];
    for (let i = 0; i < 16; i += 1) {
      after = pageMaterialCards();
      if (after.length === job.materials.length) break;
      await sleep(200);
    }
    if (after.length !== job.materials.length) {
      return {
        ok: false,
        reason:
          "换完后页面上的素材数量是 " +
          after.length +
          "，和所选的 " +
          job.materials.length +
          " 个对不上，已停止，没有提交。",
      };
    }
    const materialsAreLinks = (job.materials || []).every((item) => isMaterialLink(item));
    if (!materialsAreLinks && chosenNames.length === job.materials.length) {
      const shown = after.map(cardName);
      const missing = chosenNames.filter((name) => name && shown.indexOf(name) === -1);
      if (missing.length) {
        return { ok: false, reason: "换完后页面上的素材和所选的那一套对不上，已停止，没有提交。" };
      }
    } else if (chosenNames.length === job.materials.length) {
      const shown = after.map(cardName).filter(Boolean);
      if (shown.length === job.materials.length) {
        const missingTitles = chosenNames.filter((name) => name && shown.indexOf(name) === -1);
        if (missingTitles.length === 0) {
          return { ok: true };
        }
      }
    }
    return { ok: true };
  }


  function deliveryModeOption(label) {
    const hits = collapseNested(
      findByExactText(label).filter((node) => {
        if (node.closest("nav, aside, [class*='menu'], [class*='anchor']")) return false;
        if (node.closest("#qc-plan-copy-panel, #qc-plan-copy-launch")) return false;
        return true;
      })
    );
    return hits;
  }

  function clickExactOption(label) {
    const options = deliveryModeOption(label);
    if (!options.length) return { ok: false, reason: "复制页找不到「" + label + "」，已停止，没有提交。" };
    if (options.length > 1) {
      return { ok: false, reason: "复制页找到多个「" + label + "」，不能确定点哪一个，已停止，没有提交。" };
    }
    const target = options[0];
    if (!optionChecked(target)) {
      clickElement(optionControl(target));
    }
    return { ok: true, node: target };
  }

  async function ensureExactOptionSelected(label) {
    const clicked = clickExactOption(label);
    if (!clicked.ok) return clicked;
    for (let i = 0; i < 20; i += 1) {
      const options = deliveryModeOption(label);
      if (options.length === 1 && optionChecked(options[0])) return { ok: true };
      await sleep(200);
    }
    const options = deliveryModeOption(label);
    if (options.length === 1 && optionChecked(options[0])) return { ok: true };
    return { ok: false, reason: "点了「" + label + "」后页面没有确认为选中，已停止，没有提交。" };
  }

  function bidInput() {
    const placeholders = Array.from(document.querySelectorAll("input")).filter((input) => {
      if (!visible(input)) return false;
      const ph = String(input.getAttribute("placeholder") || "");
      return ph.indexOf("请输入价格") !== -1 || ph.indexOf("出价") !== -1;
    });
    if (placeholders.length === 1) return placeholders[0];
    const labels = findByExactText("出价").filter((node) => !node.closest("#qc-plan-copy-panel"));
    for (let i = 0; i < labels.length; i += 1) {
      let scope = labels[i].parentElement;
      for (let depth = 0; depth < 6 && scope; depth += 1) {
        const input = scope.querySelector("input:not([type='hidden']):not([type='checkbox']):not([type='radio'])");
        if (input && visible(input)) return input;
        scope = scope.parentElement;
      }
    }
    return null;
  }

  function readBidValue(input) {
    if (!input) return "";
    return normalizeInputNumber(input.value || input.getAttribute("value") || "");
  }

  function normalizeInputNumber(value) {
    return String(value || "")
      .replace(/,/g, "")
      .replace(/\s+/g, "")
      .trim();
  }

  async function fillBidPrice(price) {
    const input = bidInput();
    if (!input) return { ok: false, reason: "复制页找不到出价输入框，已停止，没有提交。" };
    const want = normalizeInputNumber(price);
    setNativeInput(input, want);
    for (let i = 0; i < 20; i += 1) {
      if (normalizeInputNumber(readBidValue(input)) === want) return { ok: true };
      await sleep(150);
    }
    if (normalizeInputNumber(readBidValue(input)) === want) return { ok: true };
    return {
      ok: false,
      reason: "出价没有写成 " + want + "，页面显示为「" + readBidValue(input) + "」，已停止，没有提交。",
    };
  }

  async function applyDelivery(job) {
    if (core.shouldTouchAudience(job)) {
      return { ok: false, reason: "这次不应修改定向，已停止。" };
    }
    const mode = (job && job.deliveryMode) || "keep";
    if (mode === "keep" || !core.shouldChangeDelivery(job)) {
      return { ok: true };
    }
    if (mode === "cost_control") {
      const selected = await ensureExactOptionSelected("控成本投放");
      if (!selected.ok) return selected;
      return fillBidPrice(job.bidPrice);
    }
    if (mode === "volume") {
      const selected = await ensureExactOptionSelected("放量投放");
      if (!selected.ok) return selected;
      const label = core.heatingTargetLabel(job.heatingTarget);
      if (!label) return { ok: false, reason: "放量投放缺少加热目标，已停止，没有提交。" };
      for (let i = 0; i < 20 && !deliveryModeOption(label).length; i += 1) {
        await sleep(200);
      }
      return ensureHeatingSelected(label);
    }
    return { ok: false, reason: "未知投放方式，已停止，没有提交。" };
  }

  async function ensureHeatingSelected(label) {
    const other = label === "直播人气提升" ? "有效看播提升" : "直播人气提升";
    for (let i = 0; i < 20 && !deliveryModeOption(label).length; i += 1) {
      await sleep(200);
    }
    const options = deliveryModeOption(label);
    if (!options.length) return { ok: false, reason: "复制页找不到「" + label + "」，已停止，没有提交。" };
    if (options.length > 1) {
      return { ok: false, reason: "复制页找到多个「" + label + "」，不能确定点哪一个，已停止，没有提交。" };
    }
    clickElement(optionControl(options[0]));
    for (let i = 0; i < 20; i += 1) {
      const wanted = deliveryModeOption(label);
      const opposite = deliveryModeOption(other);
      const wantedOn = wanted.length === 1 && optionChecked(wanted[0]);
      const otherOn = opposite.length === 1 && optionChecked(opposite[0]);
      if (wantedOn && !otherOn) return { ok: true };
      await sleep(200);
    }
    const wanted = deliveryModeOption(label);
    const opposite = deliveryModeOption(other);
    const wantedOn = wanted.length === 1 && optionChecked(wanted[0]);
    const otherOn = opposite.length === 1 && optionChecked(opposite[0]);
    if (wantedOn && !otherOn) return { ok: true };
    if (otherOn) {
      return { ok: false, reason: "复制页仍是「" + other + "」，没有改成「" + label + "」，已停止，没有提交。" };
    }
    return { ok: false, reason: "点了「" + label + "」后页面没有确认为选中，已停止，没有提交。" };
  }




  async function ensureDistinctPlanName(job) {
    const input = planNameInput();
    if (!input) return currentPlanName();
    const source = core.currentPlan(job) || (job.plans || [])[job.index] || {};
    const current = currentPlanName();
    const sourceName = core.normalizeText(source.name || "");
    if (current && sourceName && current !== sourceName) return current;
    const next = randomPlanName(current || sourceName || "计划");
    setNativeInput(input, next);
    input.dispatchEvent(new Event("blur", { bubbles: true }));
    await sleep(500);
    return currentPlanName() || next;
  }

  function insideTargetGroup(groupName) {
    const text = document.body ? document.body.innerText || "" : "";
    return text.indexOf("广告组：" + groupName) !== -1 || text.indexOf("广告组:" + groupName) !== -1;
  }

  async function openTargetGroup(groupName) {
    if (!groupName) return false;
    if (insideTargetGroup(groupName)) return true;
    const tab = campaignTabButton();
    if (tab) {
      clickElement(tab);
      await sleep(800);
    }
    const nodes = Array.from(document.querySelectorAll(".col-campaign-name, [class*='campaign-name']"));
    const hit = nodes.find((node) => visible(node) && campaignNameFromText(textOf(node)) === groupName);
    if (!hit) return false;
    clickElement(hit);
    for (let i = 0; i < 20; i += 1) {
      await sleep(300);
      if (insideTargetGroup(groupName) || planSearchInput()) return true;
    }
    return insideTargetGroup(groupName);
  }

  function breadcrumbRoot() {
    return (
      document.querySelector("[data-auto-id='oc-breadcrumb']") ||
      document.querySelector("[class*='oc-breadcrumb']") ||
      document.querySelector("[class*='breadcrumb'], [class*='Breadcrumb']")
    );
  }

  function clickableBreadcrumb(node) {
    if (!node) return null;
    return (
      node.closest(".oc-typography-cursor") ||
      node.closest("[class*='oc-typography-cursor']") ||
      node.closest("a, button, [role='button']") ||
      node
    );
  }

  function breadcrumbBack() {
    const root = breadcrumbRoot();
    if (root) {
      const items = Array.from(root.querySelectorAll("a, button, span, div")).filter((node) => visible(node));
      const hit = items.find((node) => ownText(node) === "直播加热" || textOf(node) === "直播加热");
      if (hit) return clickableBreadcrumb(hit);
      const first = Array.from(root.querySelectorAll("a, .oc-typography-cursor, [class*='typography-cursor']")).find(
        (node) => visible(node) && textOf(node) && textOf(node).indexOf("广告组") !== 0
      );
      if (first) return clickableBreadcrumb(first);
    }
    const nodes = findByExactText("直播加热").filter((node) => visible(node));
    const crumb = nodes.find((node) =>
      node.closest("[class*='breadcrumb'], [class*='Breadcrumb'], nav, [data-auto-id='oc-breadcrumb']")
    );
    if (crumb) return clickableBreadcrumb(crumb);
    const near = nodes.find((node) => {
      const parent = node.parentElement && node.parentElement.parentElement ? node.parentElement.parentElement : node.parentElement;
      const text = parent ? textOf(parent) : "";
      return text.indexOf("广告组") !== -1;
    });
    const chosen = near || nodes[0] || null;
    return clickableBreadcrumb(chosen);
  }

  function closeGroupDropdown() {
    const open = Array.from(document.querySelectorAll("div, span")).some(
      (node) => visible(node) && textOf(node).indexOf("最近查看的广告组") === 0
    );
    if (!open) return;
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true }));
  }

  async function waitUntilLeftGroup() {
    for (let i = 0; i < 16; i += 1) {
      if (!insideAnyGroup()) return true;
      await sleep(250);
    }
    return !insideAnyGroup();
  }

  async function returnToPlanList() {
    if (!isListPage()) return false;
    for (let i = 0; i < 4 && insideAnyGroup(); i += 1) {
      closeGroupDropdown();
      const crumb = breadcrumbBack();
      if (!crumb) break;
      clickElement(crumb);
      if (await waitUntilLeftGroup()) break;
    }
    if (insideAnyGroup()) return false;
    await ensurePlanTab();
    await clearPlanSearch();
    return !insideAnyGroup();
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

  function currentPlanName() {
    const input = planNameInput();
    if (!input) return "";
    return core.normalizeText(input.value || input.getAttribute("value") || "");
  }

  function planSearchInput() {
    const inputs = Array.from(document.querySelectorAll("input")).filter((input) => visible(input));
    return inputs.find((input) => /计划名称/.test(input.getAttribute("placeholder") || "")) || null;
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
    const row = core.normalizeText(plan.row ? textOf(plan.row) : "");
    return got === want || got.indexOf(want) === 0 || row.indexOf(want) !== -1;
  }

  function duplicateNameVisible() {
    const text = document.body ? document.body.innerText || "" : "";
    return text.indexOf("计划名称重复") !== -1;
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

  function randomPlanName(current) {
    const suffix = "-" + String(Math.floor(1000 + Math.random() * 9000)) + String(Math.floor(Math.random() * 10));
    let base = String(current || "计划").trim() || "计划";
    if (base.length + suffix.length > 50) base = base.slice(0, Math.max(1, 50 - suffix.length));
    return base + suffix;
  }

  async function renameIfDuplicate() {
    if (!duplicateNameVisible()) return { ok: true, changed: false };
    for (let i = 0; i < 6; i += 1) {
      if (!duplicateNameVisible()) return { ok: true, changed: true };
      const input = planNameInput();
      if (!input) return { ok: false, reason: "计划名称重复，但找不到名称输入框，已停止，没有提交。" };
      const nextName = randomPlanName(input.value || input.getAttribute("value") || "");
      setNativeInput(input, nextName);
      input.dispatchEvent(new Event("blur", { bubbles: true }));
      input.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
      await sleep(700);
    }
    if (duplicateNameVisible()) {
      return { ok: false, reason: "计划名称重复，随机改名后仍然重复，已停止，没有提交。" };
    }
    return { ok: true, changed: true };
  }

  function publishButton() {
    const hits = collapseNested(findByExactText("发布计划"));
    if (hits.length !== 1) return null;
    return hits[0].closest("button, [role='button']") || hits[0];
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

    for (let i = 0; i < 40 && !fieldNearLabel("广告组"); i += 1) {
      await sleep(250);
    }

    const group = await chooseAdGroup(job.targetGroup);
    if (!group.ok) {
      await stopAndShow(job, group.reason);
      return;
    }
    if (core.shouldReplaceCreative(job)) {
      const materials = await replaceMaterials(job);
      if (!materials.ok) {
        await stopAndShow(job, materials.reason);
        return;
      }
    }
    if (core.shouldTouchAudience(job)) {
      await stopAndShow(job, "这次不应修改定向，已停止。");
      return;
    }
    const delivery = await applyDelivery(job);
    if (!delivery.ok) {
      await stopAndShow(job, delivery.reason);
      return;
    }
    const renamed = await renameIfDuplicate();
    if (!renamed.ok) {
      await stopAndShow(job, renamed.reason);
      return;
    }
    await ensureDistinctPlanName(job);
    const deliveryAgain = await applyDelivery(job);
    if (!deliveryAgain.ok) {
      await stopAndShow(job, deliveryAgain.reason);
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
      publishedName: currentPlanName(),
    });
    await storageSet(job);
    try {
      sessionStorage.setItem("qcPlanCopyPublished", String(job.index));
      sessionStorage.removeItem("qcPlanCopyReloaded");
    } catch (error) {}
    clickElement(submit);
    watchPublishSuccess(job.index).catch(() => {});
    retryDuplicateName(job.index).catch(() => {});
  }

  async function retryDuplicateName(index) {
    for (let i = 0; i < 16; i += 1) {
      await sleep(400);
      const latest = await storageGet();
      if (!latest || latest.index !== index || latest.step !== "await_result") return;
      if (successToastVisible()) return;
      if (latest.resultReady === index) return;
      if (!duplicateNameVisible()) continue;
      const renamed = await renameIfDuplicate();
      if (!renamed.ok) {
        await stopAndShow(latest, renamed.reason);
        return;
      }
      const renamedName = currentPlanName();
      if (renamedName) {
        const named = await storageGet();
        if (named && named.index === index) await storageSet(Object.assign({}, named, { publishedName: renamedName }));
      }
      if (duplicateNameVisible() || successToastVisible()) return;
      const beforeRetry = await storageGet();
      if (beforeRetry && beforeRetry.index === index && beforeRetry.resultReady === index) return;
      const submit = publishButton();
      if (!submit) {
        await stopAndShow(latest, "计划名称已改，但找不到唯一的「发布计划」按钮，已停止。");
        return;
      }
      clickElement(submit);
      return;
    }
  }

  function successToastVisible() {
    const text = document.body ? document.body.innerText || "" : "";
    return text.indexOf("计划保存成功") !== -1;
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
    await storageSet(Object.assign({}, latest, {
      resultReady: index,
      resultReadyAt: Date.now(),
      resultOwner: "",
    }));
    try { window.close(); } catch (error) {}
    try { chrome.runtime.sendMessage({ type: "qc-close-tab" }); } catch (error) {}
    await sleep(700);
    const still = await storageGet();
    if (!still || still.index !== index || still.step !== "await_result") return;
    await storageSet(Object.assign({}, still, { resultOwner: "publisher" }));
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

  function publishedHere(job) {
    try {
      return sessionStorage.getItem("qcPlanCopyPublished") === String(job.index);
    } catch (error) {
      return false;
    }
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

  async function enableNewPlan(job) {
    const source = core.currentPlan(job) || (job.plans || [])[job.index] || {};
    if (job.publishedName) {
      await openTargetGroup(job.targetGroup);
      await searchPlanByName(job.publishedName);
      const collectedByName = await collectPlans();
      const named = collectedByName.all.filter((plan) => plan.id !== String(source.id || "") && planNameMatches(plan, job.publishedName));
      if (named.length === 1) {
        const created = named[0];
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
      if (named.length > 1) {
        return { ok: false, reason: "发布后出现了多条新计划，不能确定要开启哪一条。" };
      }
    }
    const known = new Set((job.knownIds || []).map(String));
    const collected = await collectPlans();
    let fresh = collected.all.filter((plan) => !known.has(plan.id) && !(job.plans || []).some((item) => item.id === plan.id));
    if (fresh.length !== 1) {
      const source = core.currentPlan(job) || (job.plans || [])[job.index] || {};
      const base = core.normalizeText(source.name || "").replace(/-\d+$/, "");
      if (base && fresh.length > 1) {
        const named = fresh.filter((plan) => core.normalizeText(plan.name || "").indexOf(base) === 0);
        if (named.length === 1) fresh = named;
      }
    }
    if (fresh.length !== 1) {
      return {
        ok: false,
        reason:
          fresh.length === 0
            ? "发布后没有认出新计划，不能确认是否已开启。"
            : "发布后出现了多条新计划，不能确定要开启哪一条。",
      };
    }
    const created = fresh[0];
    await revealPlan(created.id);
    const live = visiblePlans().find((plan) => plan.id === created.id);
    if (!live) return { ok: false, reason: "找到了新计划 " + created.id + "，但列表里看不到它的开关。" };
    const sw = switchOf(live.row);
    if (!sw) return { ok: false, reason: "新计划 " + created.id + " 找不到启停开关，没有改原计划。" };
    const on = switchOn(sw);
    if (on === true) return { ok: true, id: created.id };
    if (on === false) {
      clickElement(sw);
      await sleep(400);
      const again = switchOn(switchOf(live.row) || sw);
      if (again !== true) return { ok: false, reason: "新计划 " + created.id + " 的开关点了以后仍不能确认已经开启。" };
      return { ok: true, id: created.id };
    }
    return { ok: false, reason: "看不出新计划 " + created.id + " 的开关是开还是关，没有去点。" };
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
    const latest = await storageGet();
    if (!latest || !core.canExecute(latest) || latest.index !== index) return;
    if (latest.step !== "await_creation" && latest.step !== "creation") return;
    if (latest.step === "creation") return;
    try {
      sessionStorage.setItem("qcPlanCopyWake", String(index) + ":" + Date.now());
    } catch (error) {}
    await storageSet(Object.assign({}, latest, { wakeAt: Date.now() }));
    for (let i = 0; i < 16; i += 1) {
      await sleep(500);
      const again = await storageGet();
      if (!again || !core.canExecute(again) || again.index !== index) return;
      if (again.step !== "await_creation") return;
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
          fallbackReloaded = sessionStorage.getItem("qcPlanCopyFallback") === String(job.index);
        } catch (error) {}
        if (!fallbackReloaded) {
          try {
            sessionStorage.setItem("qcPlanCopyFallback", String(job.index));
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
          reloaded = sessionStorage.getItem("qcPlanCopyReloaded") === String(job.index);
        } catch (error) {}
        if (!reloaded) {
          try {
            sessionStorage.setItem("qcPlanCopyReloaded", String(job.index));
          } catch (error) {}
          location.reload();
          return;
        }
      }
      if (!enabled.ok && /多条新计划/.test(enabled.reason || "")) {
        const latest = await storageGet();
        if (!latest || !core.canExecute(latest) || latest.step !== "await_result") return;
        const skipped = Object.assign({}, latest, {
          leftUnenabled: (latest.leftUnenabled || 0) + 1,
        });
        const next = Object.assign({}, core.markCopied(skipped, null), {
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
      if (!enabled.ok && /没有认出新计划/.test(enabled.reason || "") && job.resultReady === job.index) {
        const latest = await storageGet();
        if (!latest || !core.canExecute(latest) || latest.step !== "await_result") return;
        const skipped = Object.assign({}, latest, {
          leftUnenabled: (latest.leftUnenabled || 0) + 1,
        });
        const next = Object.assign({}, core.markCopied(skipped, null), {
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
        const latest = await storageGet();
        if (!latest || !core.canExecute(latest) || latest.step !== "await_result") return;
        await stopAndShow(latest, enabled.reason);
        return;
      }
      const latestBeforeEnable = await storageGet();
      if (!latestBeforeEnable || !core.canExecute(latestBeforeEnable) || latestBeforeEnable.step !== "await_result") return;
      const next = Object.assign({}, core.markCopied(job, enabled.id), {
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
    const copyState = await storageGet();
    if (
      copyState &&
      copyState.index === job.index &&
      copyState.copyClaimIndex === job.index &&
      copyState.copyClaim &&
      copyState.copyClaim !== tabToken
    ) {
      return;
    }
    const leftGroup = await returnToPlanList();
    if (leftGroup === false || insideAnyGroup()) {
      await stopAndShow(job, "还停在新计划所在的广告组里，没有回到原计划所在的列表，所以没有在新计划组里找要复制的计划。");
      return;
    }
    const plan = core.currentPlan(job);
    if (!plan) {
      await stopAndShow(job, "没有下一条要复制的计划。");
      return;
    }
    let shown = await revealPlan(plan.id);
    if (!shown && plan.id) {
      await searchPlanByName(String(plan.id));
      shown = visiblePlans().some((item) => item.id === String(plan.id));
      if (!shown) shown = await revealPlan(plan.id);
    }
    if (!shown && plan.name) {
      await searchPlanByName(plan.name);
      shown = visiblePlans().some((item) => item.id === String(plan.id));
    }
    if (!shown) {
      await stopAndShow(job, "列表里找不到要复制的计划 " + (plan.name || plan.id) + "。");
      return;
    }
    const copy = findCopyButton(plan.id);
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
    const blocked = blockingMessage();
    if (blocked) {
      await stopAndShow(job, blocked);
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
    return document.getElementById("qc-plan-copy-panel");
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


  function applyPanelDelivery(job) {
    const box = panel();
    if (!box || !job) return job;
    const delivery = box.querySelector(".qc-delivery");
    const heating = box.querySelector(".qc-heating");
    const bid = box.querySelector(".qc-bid");
    if (!delivery) return job;
    const mode = delivery.value;
    if (mode === "volume") {
      const target = heating ? heating.value : "";
      if (target !== "live_popularity" && target !== "effective_watch") return job;
      return Object.assign({}, job, {
        deliveryMode: "volume",
        heatingTarget: target,
        bidPrice: null,
      });
    }
    if (mode === "cost_control") {
      const price = Number(bid ? bid.value : "");
      if (!(price > 0)) return job;
      return Object.assign({}, job, {
        deliveryMode: "cost_control",
        heatingTarget: null,
        bidPrice: price,
      });
    }
    return job;
  }

  async function continueStopped(preserveAutoRetry) {
    const stored = await storageGet();
    const job = applyPanelDelivery(stored);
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
    if (job.status === "running" && (next.step === "await_creation" || next.step === "creation") && isListPage() && !creationFormVisible()) {
      next.step = "copy";
    }
    if ((next.step === "await_creation" || next.step === "creation") && isListPage() && !creationFormVisible()) {
      next.step = "copy";
    }
    if (!next.step || next.step === "idle") next.step = "copy";
    await storageSet(next);
    renderStatus(next);
    await resume();
  }

  function setError(message) {
    const box = panel();
    if (!box) return;
    const error = box.querySelector(".qc-error");
    if (error) error.textContent = message || "";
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
    setError("已清掉上一次任务，可以重新勾选计划并列出清单。");
  }

  function ensureLaunch() {
    if (!isListPage() && !isCreationPage()) return;
    if (document.getElementById("qc-plan-copy-launch")) {
      applyLaunchVisibility();
      return;
    }
    const button = document.createElement("button");
    button.id = "qc-plan-copy-launch";
    button.type = "button";
    button.textContent = isListPage() ? "复制并统一换素材" : "查看复制进度";
    button.addEventListener("click", () => {
      openPanel();
    });
    document.documentElement.appendChild(button);
    applyLaunchVisibility();
  }

  function applyLaunchVisibility() {
    const button = document.getElementById("qc-plan-copy-launch");
    if (button) button.style.display = hideLaunchButtons ? "none" : "";
  }

  function applyLaunchProgress(job) {
    const button = document.getElementById("qc-plan-copy-launch");
    if (!button) return;
    if (!job) {
      button.textContent = isListPage() ? "复制并统一换素材" : "查看复制进度";
      return;
    }
    const total = Array.isArray(job.plans) ? job.plans.length : 0;
    const progress = Number(job.completed || 0) + "/" + total;
    if (job.status === "done") button.textContent = "复制完成 · " + progress;
    else if (job.status === "stopped") button.textContent = "复制已停 · " + progress;
    else if (job.status === "running") button.textContent = "复制进度 · " + progress;
    else if (job.status === "awaiting_confirm") button.textContent = "复制待确认 · " + progress;
    else button.textContent = isListPage() ? "复制并统一换素材" : "查看复制进度";
  }

  async function openPanel() {
    const otherPanel = document.getElementById("qc-plan-create-panel");
    if (otherPanel) otherPanel.style.display = "none";
    const videoPanel = document.getElementById("qc-plan-video-panel");
    if (videoPanel) videoPanel.style.display = "none";
    let box = panel();
    if (box) box.style.display = "";
    if (!box) {
      box = document.createElement("div");
      box.id = "qc-plan-copy-panel";
      box.innerHTML =
        "<h2>复制计划并统一换素材</h2>" +
        "<div>先勾选要复制的计划，再填写广告组和素材；不用换素材时勾选「使用原计划视频」。确认前不会开始复制。</div>" +
        "<label>新计划放到哪个广告组</label>" +
        "<select class='qc-group'><option value=''>请先抓取广告组</option></select>" +
        "<div class='qc-actions'><button type='button' class='qc-secondary qc-grab-groups'>抓取广告组</button></div>" +
        "<label>统一换成</label>" +
        "<select class='qc-kind'><option value='video'>视频</option><option value='image'>画面</option></select>" +
        "<label>素材名称或 ID，一行一个</label>" +
        "<textarea class='qc-materials' placeholder='一行一个'></textarea>" +
        "<label class='qc-original-toggle'><input type='checkbox' class='qc-use-original'> 使用原计划视频（不换素材）</label>" +
        "<label>投放方式（可选）</label>" +
        "<select class='qc-delivery'>" +
        "<option value='keep'>沿用原计划</option>" +
        "<option value='cost_control'>控成本投放</option>" +
        "<option value='volume'>放量投放</option>" +
        "</select>" +
        "<div class='qc-delivery-cost' hidden>" +
        "<label>出价</label>" +
        "<input type='text' class='qc-bid' placeholder='请输入价格'>" +
        "</div>" +
        "<div class='qc-delivery-volume' hidden>" +
        "<label>加热目标</label>" +
        "<select class='qc-heating'>" +
        "<option value=''>请选择</option>" +
        "<option value='live_popularity'>直播人气提升</option>" +
        "<option value='effective_watch'>有效看播提升</option>" +
        "</select>" +
        "</div>" +
        "<div class='qc-actions'>" +
        "<button type='button' class='qc-primary qc-preview'>列出清单</button>" +
        "<button type='button' class='qc-secondary qc-close'>关闭</button>" +
        "</div>" +
        "<div class='qc-error'></div>" +
        "<div class='qc-summary' hidden></div>" +
        "<div class='qc-actions qc-confirm-row' hidden>" +
        "<button type='button' class='qc-primary qc-confirm'>确认并开始</button>" +
        "<button type='button' class='qc-secondary qc-cancel'>先不复制</button>" +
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
      const syncDeliveryFields = () => {
        const mode = box.querySelector(".qc-delivery").value;
        box.querySelector(".qc-delivery-cost").hidden = mode !== "cost_control";
        box.querySelector(".qc-delivery-volume").hidden = mode !== "volume";
      };
      box.querySelector(".qc-delivery").addEventListener("change", syncDeliveryFields);
      syncDeliveryFields();
      const syncOriginalFields = () => {
        const useOriginal = box.querySelector(".qc-use-original").checked;
        box.querySelector(".qc-kind").disabled = useOriginal;
        box.querySelector(".qc-materials").disabled = useOriginal;
        box.querySelector(".qc-materials").placeholder = useOriginal
          ? "已勾选使用原计划视频，不需要填写"
          : "一行一个";
      };
      box.querySelector(".qc-use-original").addEventListener("change", syncOriginalFields);
      syncOriginalFields();

      box.querySelector(".qc-grab-groups").addEventListener("click", () => grabGroups());
      loadSavedGroups();
      box.querySelector(".qc-preview").addEventListener("click", () => preview());
      box.querySelector(".qc-cancel").addEventListener("click", async () => {
        const job = await storageGet();
        if (job && job.status === "awaiting_confirm") {
          await storageSet(null);
        }
        box.querySelector(".qc-summary").hidden = true;
        box.querySelector(".qc-confirm-row").hidden = true;
        setError("");
      });
      box.querySelector(".qc-confirm").addEventListener("click", () => startConfirmed());
      box.querySelector(".qc-continue").addEventListener("click", () => continueStopped());
      box.querySelector(".qc-restart").addEventListener("click", () => restartFailedJob());
      box.querySelector(".qc-timing").addEventListener("click", () => {
        copyTimingReport("copy", box.querySelector(".qc-timing")).catch(() => {});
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
    const useOriginal = box.querySelector(".qc-use-original").checked;
    const draft = {
      plans: collected.selected,
      displayedSelectedCount: collected.displayedSelectedCount,
      knownIds: collected.all.map((plan) => plan.id),
      targetGroup: box.querySelector(".qc-group").value,
      materialKind: box.querySelector(".qc-kind").value,
      materials: useOriginal ? [] : core.parseMaterials(box.querySelector(".qc-materials").value),
      useOriginalCreative: useOriginal,
      deliveryMode: box.querySelector(".qc-delivery").value,
      bidPrice: box.querySelector(".qc-bid").value,
      heatingTarget: box.querySelector(".qc-heating").value,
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
    summary.textContent =
      core.buildSummary(created.job) +
      "\n\n" +
      created.job.plans.map((plan, index) => index + 1 + ". " + (plan.name || plan.id) + "（ID:" + plan.id + "）").join("\n");
    box.querySelector(".qc-confirm-row").hidden = false;
    renderStatus(created.job);
  }

  async function startConfirmed() {
    const job = applyPanelDelivery(await storageGet());
    const confirmed = core.confirmJob(job);
    if (!confirmed.ok) {
      setError(confirmed.reason);
      return;
    }
    const started = Object.assign({}, confirmed.job, { timing: null });
    await storageSet(started);
    const box = panel();
    if (box) box.querySelector(".qc-confirm-row").hidden = true;
    renderStatus(started);
    await resume();
  }

  function boot() {
    if (window.name === "qcPlanCopyGrabGroups") {
      grabGroupsInHelperTab().catch(() => {});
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

  const observer = new MutationObserver(() => {
    ensureLaunch();
  });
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
    const started = Number(job.awaitCreationAt || job.wakeAt || 0);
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
    if (changes[GROUP_KEY] && Array.isArray(changes[GROUP_KEY].newValue)) fillGroupSelect(changes[GROUP_KEY].newValue);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[HIDE_BUTTONS_KEY]) return;
    hideLaunchButtons = Boolean(changes[HIDE_BUTTONS_KEY].newValue);
    applyLaunchVisibility();
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.type !== "qc-plan-copy-open") return;
    openPanel();
    sendResponse({ ok: true });
  });
})();
