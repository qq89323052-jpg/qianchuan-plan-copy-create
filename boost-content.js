(function () {
  "use strict";

  const core = globalThis.QcBoostCore;
  if (!core) return;
  if (window.__qcPlanBoostLoaded) return;
  window.__qcPlanBoostLoaded = true;

  const HIDE_KEY = "qcPlanToolboxHideLaunchButtons";
  const JOB_KEY = "qcPlanBoostJob";
  const RESULT_KEY = "qcPlanBoostResult";
  let hideLaunchButtons = false;
  let busy = false;

  let token = (function () {
    try {
      let value = sessionStorage.getItem("qcPlanBoostTabToken");
      if (!value) {
        value = Math.random().toString(36).slice(2) + "-" + Date.now();
        sessionStorage.setItem("qcPlanBoostTabToken", value);
      }
      return value;
    } catch (error) {
      return Math.random().toString(36).slice(2) + "-" + Date.now();
    }
  })();

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function waitForValue(fn, timeoutMs, intervalMs) {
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

  function visible(el) {
    if (!el || !(el instanceof Element)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function normalizeText(value) {
    return String(value == null ? "" : value).replace(/\s+/g, "");
  }

  function textOf(el) {
    return normalizeText(el && (el.innerText || el.textContent));
  }

  function clickElement(el) {
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const init = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    };
    ["mouseover", "mouseenter", "mousedown", "mouseup"].forEach((type) => {
      el.dispatchEvent(new MouseEvent(type, init));
    });
    el.click();
  }

  function setNativeValue(el, value) {
    if (!el) return;
    const proto =
      el.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
    if (descriptor && descriptor.set) descriptor.set.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.blur();
  }

  function isListPage() {
    return location.pathname === "/uni-prom" || location.pathname === "/uni-prom/";
  }

  function isDetailPage() {
    return location.pathname.indexOf("/uni-prom/detail") === 0;
  }

  function isBoostPage() {
    return isListPage() || isDetailPage();
  }

  function readJob() {
    try {
      const raw = localStorage.getItem(JOB_KEY);
      if (!raw) return null;
      const job = JSON.parse(raw);
      return job && job.active ? job : null;
    } catch (error) {
      return null;
    }
  }

  function writeJob(job) {
    try {
      localStorage.setItem(JOB_KEY, JSON.stringify(job));
    } catch (error) {}
  }

  function clearJob() {
    try {
      localStorage.removeItem(JOB_KEY);
    } catch (error) {}
  }

  function showBanner(text) {
    let node = document.getElementById("qc-plan-boost-banner");
    if (!node) {
      node = document.createElement("div");
      node.id = "qc-plan-boost-banner";
      node.title = "点击关闭";
      node.addEventListener("click", () => {
        node.style.display = "none";
      });
      document.documentElement.appendChild(node);
    }
    node.textContent = text || "";
    node.style.display = "";
  }

  function finishWith(job, message) {
    clearJob();
    try {
      localStorage.setItem(RESULT_KEY, JSON.stringify({ text: message, at: Date.now() }));
    } catch (error) {}
    showBanner(message);
  }

  function showPendingResult() {
    try {
      const raw = localStorage.getItem(RESULT_KEY);
      if (!raw) return;
      const result = JSON.parse(raw);
      localStorage.removeItem(RESULT_KEY);
      if (result && result.text && Date.now() - Number(result.at || 0) < 10 * 60 * 1000) {
        showBanner(result.text);
      }
    } catch (error) {}
  }

  /* ---------- 通用文字查找 ---------- */

  function exactNodes(root, label) {
    const nodes = Array.from((root || document).querySelectorAll("button, a, span, div, li, label, p, strong, em"));
    const hits = nodes.filter((node) => visible(node) && (textOf(node) === label || normalizeText(node.textContent) === label));
    return hits.filter((node) => !hits.some((other) => other !== node && node.contains(other)));
  }

  function findText(root, label) {
    const exact = exactNodes(root, label);
    if (exact.length) return exact[0];
    const nodes = Array.from((root || document).querySelectorAll("button, a, span, div, li, label, p, strong, em"));
    const loose = nodes.filter((node) => {
      if (!visible(node)) return false;
      const text = textOf(node);
      return text.indexOf(label) !== -1 && text.length <= label.length + 10;
    });
    return loose.filter((node) => !loose.some((other) => other !== node && node.contains(other)))[0] || loose[0] || null;
  }

  function clickLabel(root, label) {
    const node = findText(root, label);
    if (!node) return false;
    clickElement(node);
    return true;
  }

  function inputByLabel(root, label) {
    const labels = exactNodes(root, label);
    if (!labels.length) {
      const loose = findText(root, label);
      if (loose) labels.push(loose);
    }
    for (const labelNode of labels) {
      let scope = labelNode;
      for (let depth = 0; depth < 7 && scope && scope !== document.body; depth += 1) {
        scope = scope.parentElement;
        if (!scope) break;
        const inputs = Array.from(scope.querySelectorAll("input, textarea")).filter(
          (input) =>
            visible(input) &&
            input.type !== "checkbox" &&
            input.type !== "radio" &&
            input.type !== "hidden"
        );
        if (inputs.length === 1) return inputs[0];
        if (inputs.length > 1) {
          const first = inputs[0];
          return first;
        }
      }
    }
    return null;
  }

  function findBoostModal() {
    const direct = Array.from(
      document.querySelectorAll(".ovui-modal, [role='dialog'], .ovui-drawer, .ovui-drawer__wrap--right")
    )
      .filter(visible)
      .find((root) => {
        const text = textOf(root);
        return text.indexOf("追投方式") !== -1 && text.indexOf("任务名称") !== -1 && text.indexOf("提交") !== -1;
      });
    if (direct) return direct;
    const labels = Array.from(document.querySelectorAll("span, div, p, label")).filter(
      (node) => visible(node) && textOf(node) === "追投方式"
    );
    for (const label of labels) {
      let scope = label;
      for (let depth = 0; depth < 12 && scope; depth += 1) {
        scope = scope.parentElement;
        if (!scope) break;
        const text = textOf(scope);
        if (text.indexOf("任务名称") !== -1 && text.indexOf("提交") !== -1 && text.indexOf("追投素材") !== -1) {
          return scope;
        }
      }
    }
    return null;
  }

  function visibleErrorText(root) {
    const nodes = Array.from(root.querySelectorAll("[class*='error'], [class*='err'], .ovui-form-item__error")).filter(
      visible
    );
    return nodes
      .map((node) => textOf(node))
      .filter(Boolean)
      .filter((text, index, list) => list.indexOf(text) === index)
      .join("；")
      .slice(0, 300);
  }

  /* ---------- 打开创建任务弹框 ---------- */

  function findBoostLink() {
    const nodes = Array.from(document.querySelectorAll("a, span, div, button")).filter((node) => {
      if (!visible(node)) return false;
      const text = textOf(node);
      return text === "素材/人群追投" || text === "素材/人群追投+";
    });
    const leaves = nodes.filter((node) => !nodes.some((other) => other !== node && node.contains(other)));
    for (const node of leaves) {
      const row = node.closest("tr") || node.closest("[role='row']") || node.parentElement;
      if (!row) continue;
      const checked =
        row.querySelector("input[type='checkbox']:checked") ||
        row.querySelector(".is-checked, .ovui-checkbox--checked, .checked");
      if (checked) return node;
    }
    return leaves[0] || null;
  }

  function clickPlusFor(link) {
    const row = link.closest("tr") || link.closest("[role='row']") || link.parentElement;
    const rect = link.getBoundingClientRect();
    if (row) {
      const candidates = Array.from(row.querySelectorAll("*")).filter((node) => {
        if (node === link || node.contains(link) || link.contains(node) || !visible(node)) return false;
        const r = node.getBoundingClientRect();
        return (
          r.left >= rect.right - 2 &&
          r.left <= rect.right + 60 &&
          r.top < rect.bottom + 8 &&
          r.bottom > rect.top - 8
        );
      });
      candidates.sort((a, b) => {
        const ar = a.getBoundingClientRect();
        const br = b.getBoundingClientRect();
        const da = Math.abs(ar.left - rect.right) + Math.abs(ar.top + ar.height / 2 - (rect.top + rect.height / 2));
        const db = Math.abs(br.left - rect.right) + Math.abs(br.top + br.height / 2 - (rect.top + rect.height / 2));
        return da - db || ar.width * ar.height - br.width * br.height;
      });
      if (candidates.length) {
        clickElement(candidates[0]);
        return true;
      }
    }
    const point = document.elementFromPoint(rect.right + 16, rect.top + rect.height / 2);
    if (point && point !== link) {
      clickElement(point);
      return true;
    }
    clickElement(link);
    return true;
  }

  function findCreateButtonOnDetail() {
    const labels = ["创建任务", "新建任务", "添加任务", "新建追投", "创建追投"];
    for (const label of labels) {
      const nodes = Array.from(document.querySelectorAll("button, [role='button'], a, span, div")).filter(
        (node) => visible(node) && textOf(node) === label
      );
      const leaves = nodes.filter((node) => !nodes.some((other) => other !== node && node.contains(other)));
      if (leaves.length) return leaves[0];
    }
    return null;
  }

  /* ---------- 选择视频抽屉 ---------- */

  function findVideoDrawer() {
    const candidates = Array.from(
      document.querySelectorAll(".ovui-drawer__wrap--right, .ovui-drawer, .ovui-drawer__wrap, [class*='drawer']")
    ).filter(visible);
    return (
      candidates.find(
        (node) =>
          node.querySelector(".oc-create-material-submit-bar-wrapper") &&
          node.querySelector(".oc-create-material-card-wrapper")
      ) ||
      candidates.find(
        (node) =>
          /我的视频|选择视频|添加视频/.test(textOf(node)) &&
          node.querySelector("input") &&
          node.querySelectorAll("[class*='material-card']").length > 0
      ) ||
      null
    );
  }

  function drawerCards(drawer) {
    if (!drawer) return [];
    return Array.from(
      drawer.querySelectorAll(".oc-create-material-card-wrapper, [class*='material-card-wrapper']")
    ).filter((card) => visible(card) && !card.closest(".oc-create-material-submit-bar-wrapper"));
  }

  function drawerSelectedCount(drawer) {
    if (!drawer) return 0;
    const bar = drawer.querySelector(".oc-create-material-submit-bar-count") || drawer.querySelector(".oc-create-material-submit-bar-wrapper");
    const match = textOf(bar).match(/已选择\s*(\d+)/);
    return match ? Number(match[1]) : 0;
  }

  function drawerSearchInput(drawer) {
    if (!drawer) return null;
    const inputs = Array.from(drawer.querySelectorAll("input")).filter(
      (input) => visible(input) && input.type !== "checkbox" && input.type !== "radio" && input.type !== "hidden"
    );
    return inputs.find((input) => /搜索|链接/.test(input.getAttribute("placeholder") || "")) || inputs[0] || null;
  }

  function drawerConfirmButton(drawer) {
    if (!drawer) return null;
    const bar = drawer.querySelector(".oc-create-material-submit-bar-wrapper") || drawer;
    return (
      Array.from(bar.querySelectorAll("button")).find(
        (button) => visible(button) && !button.disabled && textOf(button) === "确定"
      ) || null
    );
  }

  function cardCover(card) {
    if (!card) return null;
    return card.querySelector(".oc-create-material-card-content-show, .oc-create-material-card-content") || card;
  }

  function pressEnter(input) {
    ["keydown", "keyup"].forEach((type) => {
      input.dispatchEvent(
        new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true })
      );
    });
  }

  async function selectVideoByLink(drawer, link, index) {
    const search = drawerSearchInput(drawer);
    if (!search) return { ok: false, reason: "视频选择抽屉里找不到搜索框" };
    const beforeCards = drawerCards(drawer);
    const beforeSignature = beforeCards.map((card) => textOf(card)).join("|");
    const beforeCount = drawerSelectedCount(drawer);
    setNativeValue(search, link);
    pressEnter(search);
    const startedAt = Date.now();
    let card = null;
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      const currentDrawer = findVideoDrawer();
      if (!currentDrawer) return { ok: false, reason: "视频选择抽屉被关闭了" };
      const cards = drawerCards(currentDrawer);
      const signature = cards.map((item) => textOf(item)).join("|");
      if (cards.length === 1 && (cards.length !== beforeCards.length || signature !== beforeSignature)) {
        card = cards[0];
        break;
      }
      if (cards.length > 1 && signature !== beforeSignature) {
        return { ok: false, reason: "第 " + (index + 1) + " 个视频链接搜索到多个视频：" + link };
      }
      if (cards.length === 1 && signature === beforeSignature && Date.now() - startedAt > 4000) {
        card = cards[0];
        break;
      }
      await sleep(100);
    }
    if (!card) return { ok: false, reason: "第 " + (index + 1) + " 个视频链接搜索不到视频：" + link };
    clickElement(cardCover(card));
    const picked = await waitForValue(() => {
      const currentDrawer = findVideoDrawer();
      return currentDrawer && drawerSelectedCount(currentDrawer) > beforeCount ? true : null;
    }, 5000, 100);
    if (!picked) return { ok: false, reason: "点了第 " + (index + 1) + " 个视频后没有确认选中：" + link };
    drawerSearchInput(findVideoDrawer() || drawer);
    return { ok: true };
  }

  async function addVideosToDrawer(drawer, links) {
    for (let i = 0; i < links.length; i += 1) {
      const picked = await selectVideoByLink(drawer, links[i], i);
      if (!picked.ok) return picked;
      drawer = findVideoDrawer() || drawer;
    }
    const finalDrawer = findVideoDrawer() || drawer;
    if (finalDrawer && drawerSelectedCount(finalDrawer) !== links.length) {
      return {
        ok: false,
        reason: "视频选择数量是 " + drawerSelectedCount(finalDrawer) + "，和填的 " + links.length + " 个对不上",
      };
    }
    const confirm = drawerConfirmButton(finalDrawer);
    if (!confirm) return { ok: false, reason: "视频选择抽屉里找不到「确定」按钮" };
    clickElement(confirm);
    const closed = await waitForValue(() => (findVideoDrawer() ? null : true), 15000, 150);
    if (!closed) return { ok: false, reason: "点了视频抽屉的确定后抽屉没有关闭" };
    return { ok: true };
  }

  /* ---------- 填一条任务并提交 ---------- */

  async function fillAndSubmit(task) {
    let modal = findBoostModal();
    if (!modal) return { ok: false, error: "找不到创建追投任务弹框" };

    clickLabel(modal, task.mode === "volume" ? "放量追投" : "控成本追投");
    await sleep(350);
    modal = findBoostModal();
    if (!modal) return { ok: false, error: "切换追投方式后弹框不见了" };

    if (task.mode === "ctrl") {
      clickLabel(modal, "直播间成交");
      await sleep(350);
      modal = findBoostModal();
    }

    clickLabel(modal, task.material === "video" ? "视频" : "直播间画面");
    await sleep(300);
    modal = findBoostModal();
    if (!modal) return { ok: false, error: "切换追投素材后弹框不见了" };

    const budgetLabel = task.mode === "volume" ? "调控总预算" : "调控日预算";
    const budgetInput = inputByLabel(modal, budgetLabel);
    if (!budgetInput) return { ok: false, error: "找不到「" + budgetLabel + "」输入框" };
    setNativeValue(budgetInput, String(task.budget));

    if (task.mode === "volume") {
      const hoursInput = inputByLabel(modal, "调控时长");
      if (!hoursInput) return { ok: false, error: "找不到「调控时长」输入框" };
      setNativeValue(hoursInput, String(task.hours));
    } else {
      const bidInput = inputByLabel(modal, "出价");
      if (!bidInput) return { ok: false, error: "找不到「出价」输入框（请确认已切换成直播间成交）" };
      setNativeValue(bidInput, String(task.bid));
    }
    await sleep(200);

    if (task.material === "video") {
      modal = findBoostModal();
      const add = findText(modal, "添加视频");
      if (!add) return { ok: false, error: "找不到「添加视频」按钮" };
      clickElement(add);
      const drawer = await waitForValue(findVideoDrawer, 12000, 150);
      if (!drawer) return { ok: false, error: "点了「添加视频」后没有打开视频选择抽屉" };
      const added = await addVideosToDrawer(drawer, task.links);
      if (!added.ok) return { ok: false, error: added.reason };
      await sleep(400);
    }

    modal = findBoostModal();
    if (!modal) return { ok: false, error: "添加视频后创建任务弹框不见了" };
    const nameInput = inputByLabel(modal, "任务名称");
    if (!nameInput) return { ok: false, error: "找不到「任务名称」输入框" };
    setNativeValue(nameInput, task.name);
    await sleep(250);

    modal = findBoostModal();
    if (!modal) return { ok: false, error: "填写任务名称后弹框不见了" };
    const submit = findText(modal, "提交");
    if (!submit) return { ok: false, error: "找不到「提交」按钮" };
    clickElement(submit);

    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      await sleep(200);
      const root = findBoostModal();
      if (!root) return { ok: true };
      const text = textOf(root);
      if (/确认提交|确认创建|确定要提交|是否提交/.test(text)) {
        clickLabel(root, "确定") || clickLabel(root, "确认");
        await sleep(250);
        continue;
      }
      const error = visibleErrorText(root);
      if (error) return { ok: false, error: error };
    }
    const root = findBoostModal();
    const error = root ? visibleErrorText(root) : "";
    return { ok: false, error: error || "点了提交后 30 秒没有关闭弹框，可能校验没通过" };
  }

  /* ---------- 批量任务 ---------- */

  async function processCurrent(job, modal) {
    const task = job.tasks[job.index];
    if (!task) {
      finishWith(job, "批量建追投：任务里找不到当前这一条。");
      return;
    }
    showBanner("批量建追投 " + (job.index + 1) + "/" + job.tasks.length + "：" + task.name);
    const result = await fillAndSubmit(task);
    if (!result.ok) {
      finishWith(
        job,
        "批量建追投已停止：第 " +
          (job.index + 1) +
          " 条（" +
          task.name +
          "）失败：" +
          result.error +
          "。已成功提交 " +
          job.index +
          " 条。"
      );
      return;
    }
    job.results = job.results || [];
    job.results[job.index] = { ok: true, name: task.name };
    job.index += 1;
    if (job.index >= job.tasks.length) {
      finishWith(job, "批量建追投完成：成功 " + job.index + " 条。");
      return;
    }
    job.phase = "open";
    job.owner = token;
    job.openAt = Date.now();
    writeJob(job);
    await sleep(700);
    if (findBoostModal()) return; // 弹框还在，下一次 tick 直接继续填下一条
    const next = findCreateButtonOnDetail();
    if (next) {
      job.phase = "opening";
      job.openAt = Date.now();
      writeJob(job);
      clickElement(next);
      return;
    }
    if (isDetailPage() && job.startUrl) {
      location.href = job.startUrl;
    }
  }

  async function stepJob(job) {
    let modal = findBoostModal();
    if (job.owner && job.owner !== token) {
      if (!modal) return;
      job.owner = token;
      job.phase = "fill";
      job.createUrl = job.createUrl || location.href;
      job.openAt = Date.now();
      writeJob(job);
      await processCurrent(job, modal);
      return;
    }

    if (modal) {
      if (job.phase === "open" || job.phase === "opening") {
        job.phase = "fill";
        job.owner = token;
        job.createUrl = job.createUrl || location.href;
        writeJob(job);
      }
      if (job.phase === "fill") await processCurrent(job, modal);
      return;
    }

    if (job.phase === "fill") {
      // 弹框意外不见了，回到打开弹框阶段
      job.phase = "open";
      job.owner = token;
      job.openAt = Date.now();
      writeJob(job);
    }

    if (isListPage()) {
      if (job.phase === "open") {
        const link = findBoostLink();
        if (!link) {
          finishWith(job, "批量建追投已停止：投放管理列表里找不到「素材/人群追投」入口。");
          return;
        }
        job.phase = "opening";
        job.owner = token;
        job.openAt = Date.now();
        writeJob(job);
        showBanner("批量建追投 " + (job.index + 1) + "/" + job.tasks.length + "：正在打开创建任务…");
        clickPlusFor(link);
        return;
      }
      if (job.phase === "opening" && Date.now() - Number(job.openAt || 0) > 12000) {
        finishWith(job, "批量建追投已停止：点了「创建任务」后 12 秒没有打开追投弹框。");
      }
      return;
    }

    if (isDetailPage()) {
      if (job.phase === "open" || job.phase === "opening") {
        if (job.phase === "opening" && Date.now() - Number(job.openAt || 0) < 5000) return;
        const btn = findCreateButtonOnDetail();
        if (btn) {
          job.phase = "opening";
          job.owner = token;
          job.openAt = Date.now();
          writeJob(job);
          clickElement(btn);
          return;
        }
        if (job.phase === "open" && job.startUrl) {
          location.href = job.startUrl;
          return;
        }
        if (job.phase === "opening" && Date.now() - Number(job.openAt || 0) > 8000) {
          finishWith(job, "批量建追投已停止：在计划详情页找不到「创建任务」入口。请回到投放管理列表页重试。");
        }
      }
    }
  }

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      ensureLaunch();
      showPendingResult();
      const job = readJob();
      if (job) await stepJob(job);
    } finally {
      busy = false;
    }
  }

  /* ---------- 面板 ---------- */

  function panel() {
    return document.getElementById("qc-plan-boost-panel");
  }

  function setText(selector, text) {
    const box = panel();
    if (!box) return;
    const node = box.querySelector(selector);
    if (node) node.textContent = text || "";
  }

  function hint(text) {
    setText("[data-role='hint']", text);
  }

  function setBoostError(text) {
    setText("[data-role='error']", text);
  }

  function readDraft() {
    const value = (id) => {
      const node = document.getElementById(id);
      return node ? node.value : "";
    };
    const checked = (id) => {
      const node = document.getElementById(id);
      return Boolean(node && node.checked);
    };
    return {
      mode: value("qc-boost-mode"),
      material: value("qc-boost-material"),
      links: value("qc-boost-links"),
      merge: checked("qc-boost-merge"),
      count: value("qc-boost-count"),
      budget: value("qc-boost-budget"),
      hours: value("qc-boost-hours"),
      bid: value("qc-boost-bid"),
    };
  }

  function syncFields() {
    const box = panel();
    if (!box) return;
    const mode = box.querySelector("#qc-boost-mode").value;
    const material = box.querySelector("#qc-boost-material").value;
    const volume = mode === "volume";
    const video = material === "video";
    box.querySelector("[data-role='volume']").hidden = !volume;
    box.querySelector("[data-role='ctrl']").hidden = volume;
    box.querySelector("[data-role='links']").hidden = !video;
    box.querySelector("[data-role='merge']").hidden = !video;
    box.querySelector("[data-role='count']").hidden = video;
    const budgetLabel = box.querySelector("[data-role='budget-label']");
    if (budgetLabel) budgetLabel.textContent = volume ? "调控总预算（元）" : "调控日预算（元）";
  }

  function renderPreview() {
    const box = panel();
    if (!box) return;
    const result = core.buildTasks(readDraft());
    if (!result.ok) {
      hint(result.errors.join("\n"));
      return;
    }
    const names = result.tasks.slice(0, 4).map((task) => task.name);
    hint("将创建 " + result.tasks.length + " 条任务：\n" + names.join("\n") + (result.tasks.length > 4 ? "\n…" : ""));
  }

  async function startBatch() {
    if (busy) return;
    setBoostError("");
    const draft = readDraft();
    const result = core.buildTasks(draft);
    if (!result.ok) {
      setBoostError(result.errors.join("\n"));
      return;
    }
    if (!isBoostPage()) {
      setBoostError("请先打开千川投放管理（全域推广）页面。");
      return;
    }
    const message =
      "确认批量创建 " +
      result.tasks.length +
      " 条追投任务？\n\n" +
      result.tasks
        .slice(0, 8)
        .map((task) => task.name + "：" + (task.links.length ? task.links.length + " 个视频" : "直播间画面"))
        .join("\n") +
      (result.tasks.length > 8 ? "\n… 其余 " + (result.tasks.length - 8) + " 条" : "");
    if (typeof window.confirm === "function" && !window.confirm(message)) return;
    const job = {
      active: true,
      phase: findBoostModal() ? "fill" : "open",
      index: 0,
      tasks: result.tasks,
      results: [],
      owner: token,
      startUrl: isListPage() ? location.href : location.href,
      createUrl: "",
      openAt: Date.now(),
    };
    writeJob(job);
    boxClose();
    showBanner("批量建追投：准备创建 " + result.tasks.length + " 条任务");
    tick().catch(() => {});
  }

  function boxClose() {
    const box = panel();
    if (box) box.hidden = true;
  }

  function ensurePanel() {
    let box = panel();
    if (box) return box;
    box = document.createElement("div");
    box.id = "qc-plan-boost-panel";
    box.hidden = true;
    box.innerHTML =
      "<h2>批量建追投（素材/人群追投）</h2>" +
      "<div class='qc-boost-desc'>自己设置参数，勾选投放管理里的全域计划后开始。当前先支持：控成本优化目标固定「直播间成交」，定向先用页面默认不限。</div>" +
      "<label>追投方式<select id='qc-boost-mode'><option value='volume'>放量追投</option><option value='ctrl'>控成本追投</option></select></label>" +
      "<label>追投素材<select id='qc-boost-material'><option value='video'>视频</option><option value='room'>直播间画面</option></select></label>" +
      "<div data-role='links'><label>视频链接（一行一个，1个或多个都可以）<textarea id='qc-boost-links' placeholder='https://v.douyin.com/...'></textarea></label>" +
      "<label class='qc-boost-check' data-role='merge'><input type='checkbox' id='qc-boost-merge'> 多个视频合并成一条任务</label></div>" +
      "<div data-role='count'><label>创建数量（直播间画面）<input type='number' id='qc-boost-count' min='1' max='100' value='1'></label></div>" +
      "<label><span data-role='budget-label'>调控总预算（元）</span><input type='number' id='qc-boost-budget' min='0' step='0.01'></label>" +
      "<div data-role='volume'><label>调控时长（小时，0.5~24）<input type='number' id='qc-boost-hours' min='0.5' max='24' step='0.5'></label></div>" +
      "<div data-role='ctrl'><label>出价（元）<input type='number' id='qc-boost-bid' min='0' step='0.01'></label><div class='qc-boost-desc'>控成本：优化目标固定「直播间成交」；定向先用默认不限。</div></div>" +
      "<div class='qc-boost-hint' data-role='hint'></div>" +
      "<div class='qc-boost-actions'><button type='button' class='qc-boost-primary' data-action='start'>开始批量创建</button><button type='button' data-action='close'>关闭</button></div>" +
      "<div class='qc-boost-error' data-role='error'></div>";
    document.documentElement.appendChild(box);

    const sync = () => {
      syncFields();
      renderPreview();
    };
    ["qc-boost-mode", "qc-boost-material", "qc-boost-links", "qc-boost-merge", "qc-boost-count", "qc-boost-budget", "qc-boost-hours", "qc-boost-bid"].forEach(
      (id) => {
        const node = document.getElementById(id);
        if (node) {
          node.addEventListener("input", sync);
          node.addEventListener("change", sync);
        }
      }
    );
    box.querySelector("[data-action='start']").addEventListener("click", () => startBatch().catch((error) => setBoostError(String(error))));
    box.querySelector("[data-action='close']").addEventListener("click", boxClose);
    syncFields();
    renderPreview();
    return box;
  }

  async function openPanel() {
    ["qc-plan-copy-panel", "qc-plan-create-panel", "qc-plan-video-panel", "qc-plan-bid-panel"].forEach((id) => {
      const node = document.getElementById(id);
      if (node) node.style.display = "none";
    });
    const box = ensurePanel();
    box.hidden = false;
    renderPreview();
  }

  function ensureLaunch() {
    const button = document.getElementById("qc-plan-boost-launch");
    if (!isBoostPage()) {
      if (button) button.style.display = "none";
      boxClose();
      return;
    }
    if (!isListPage()) {
      if (button) button.style.display = "none";
      return;
    }
    if (button) {
      button.style.display = hideLaunchButtons ? "none" : "";
      return;
    }
    const next = document.createElement("button");
    next.id = "qc-plan-boost-launch";
    next.type = "button";
    next.textContent = "批量建追投";
    next.addEventListener("click", () => openPanel().catch((error) => setBoostError(String(error))));
    document.documentElement.appendChild(next);
    next.style.display = hideLaunchButtons ? "none" : "";
  }

  try {
    chrome.storage.local.get([HIDE_KEY], (result) => {
      hideLaunchButtons = Boolean(result && result[HIDE_KEY]);
      ensureLaunch();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes[HIDE_KEY]) return;
      hideLaunchButtons = Boolean(changes[HIDE_KEY].newValue);
      ensureLaunch();
    });
  } catch (error) {
    ensureLaunch();
  }

  tick().catch(() => {});
  setInterval(() => {
    tick().catch(() => {});
  }, 800);
})();
