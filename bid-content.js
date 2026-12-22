(function () {
  "use strict";

  const core = globalThis.QcBidCore;
  if (!core) return;
  if (window.__qcPlanBidLoaded) return;
  window.__qcPlanBidLoaded = true;

  const LIST_PATH = "/brand_bid/promotion/";
  const EDIT_PATH = "/brand_bid/creation/feed-live-heating";
  const HIDE_KEY = "qcPlanToolboxHideLaunchButtons";
  const TASK_KEY = "qcPlanBidTask";
  let hideLaunchButtons = false;
  let reading = false;
  let running = false;
  let taskBusy = false;
  let previewRows = [];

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

  function cleanSpaces(value) {
    return String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  }

  function textOf(el) {
    return normalizeText(el && (el.innerText || el.textContent));
  }

  function clickElement(el) {
    if (!el) return;
    el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    el.click();
  }

  function isListPage() {
    return location.pathname.indexOf(LIST_PATH) !== -1;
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
    const name = cleanSpaces(textOf(nameNode));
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
    const name = cleanSpaces(text.split(/ID[:：]/)[0]).replace(/自定义$/, "").trim();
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

  async function collectSelected() {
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
    return Array.from(found.values()).filter((plan) => plan.checked);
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

  // 表头里按文字找出“出价(元)”和“有效看播成本”的列下标；列顺序变化时仍能对上。
  function findColumns() {
    const rows = Array.from(document.querySelectorAll("tr, [role='row']"));
    const match = (cells) => {
      const labels = cells.map((cell) => textOf(cell));
      const bid = labels.findIndex((label) => /^出价/.test(label));
      const cost = labels.findIndex((label) => label.indexOf("有效看播成本") !== -1);
      return bid >= 0 && cost >= 0 ? { bid: bid, cost: cost } : null;
    };
    for (const row of rows) {
      const heads = Array.from(row.querySelectorAll("th, [role='columnheader']")).filter(visible);
      if (heads.length < 3) continue;
      const hit = match(heads);
      if (hit) return hit;
    }
    for (const row of rows) {
      if (row.querySelector("th")) continue;
      const cells = Array.from(row.children || []).filter(visible);
      if (cells.length < 3) continue;
      const hit = match(cells);
      if (hit) return hit;
    }
    return null;
  }

  function rowCells(row) {
    let cells = Array.from((row && row.querySelectorAll("td, [role='cell']")) || []);
    if (!cells.length && row) cells = Array.from(row.children || []);
    return cells;
  }

  function bidInputIn(cell) {
    if (!cell) return null;
    if (cell.matches && cell.matches("input")) return cell;
    return cell.querySelector("input:not([type='hidden']):not([type='checkbox']):not([type='radio'])");
  }

  function readBidCellValue(cell) {
    const input = bidInputIn(cell);
    return input ? String(input.value || "") : textOf(cell);
  }

  function currentDown() {
    const input = document.getElementById("qc-bid-down");
    const value = core.parseNumber(input && input.value);
    return value === null || value < 0 ? 0 : value;
  }

  function getPanel() {
    return document.getElementById("qc-plan-bid-panel");
  }

  function setText(selector, text) {
    const panel = getPanel();
    if (!panel) return;
    const node = panel.querySelector(selector);
    if (node) node.textContent = text || "";
  }

  function hint(text) {
    setText("[data-role='hint']", text);
  }

  function setBidError(text) {
    setText("[data-role='error']", text);
  }

  function rowNote(row) {
    if (row.result === "success") return "已成功";
    if (row.result === "fail") return "失败：" + (row.note || "页面没有确认");
    if (row.newBid === null) return row.note || "无有效看播成本，跳过";
    const cost = row.cost;
    if (row.newBid === core.MIN_BID && cost - currentDown() < core.MIN_BID) return "按最低 0.10 元";
    return row.note || "按成本";
  }

  function renderRows() {
    const panel = getPanel();
    if (!panel) return;
    const body = panel.querySelector("[data-role='rows']");
    if (!body) return;
    body.textContent = "";
    if (!previewRows.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 5;
      td.textContent = "先勾选计划，再点上面的「读取勾选计划 / 刷新预览」。";
      tr.appendChild(td);
      body.appendChild(tr);
      return;
    }
    previewRows.forEach((row) => {
      const tr = document.createElement("tr");
      const values = [
        [row.name || row.id, ""],
        [row.current || "—", ""],
        [row.costRaw || "—", ""],
        [row.newBid === null ? "—" : row.newBid.toFixed(2), row.newBid === null ? "qc-bid-skip" : "qc-bid-ok"],
        [rowNote(row), row.result === "fail" || row.newBid === null ? "qc-bid-fail" : ""],
      ];
      values.forEach(([text, cls]) => {
        const td = document.createElement("td");
        if (cls) td.className = cls;
        td.textContent = text;
        tr.appendChild(td);
      });
      body.appendChild(tr);
    });
  }

  function setBusy(busy) {
    const panel = getPanel();
    if (!panel) return;
    panel.querySelectorAll("button[data-action]").forEach((button) => {
      if (button.getAttribute("data-action") !== "close") button.disabled = busy;
    });
  }

  function recalcRows() {
    const down = currentDown();
    previewRows.forEach((row) => {
      if (row.cost === null) {
        row.newBid = null;
        row.ok = false;
        return;
      }
      row.newBid = core.computeBid(row.cost, down);
      row.ok = row.newBid !== null;
      if (row.result) {
        row.result = "";
        row.note = "";
      }
    });
    renderRows();
  }

  async function collectPreview() {
    if (reading || running) return;
    reading = true;
    setBusy(true);
    setBidError("");
    hint("正在读取勾选计划…");
    try {
      const selected = await collectSelected();
      if (!selected.length) {
        previewRows = [];
        renderRows();
        hint("没有读到勾选的计划。请先在列表里勾选要改价的计划。");
        return;
      }
      const columns = findColumns();
      if (!columns) {
        previewRows = [];
        renderRows();
        setBidError("没找到「出价(元)」和「有效看播成本」两列，请切到「计划」页并等表格加载完。");
        return;
      }
      const down = currentDown();
      const rows = [];
      for (const item of selected) {
        const row = {
          id: item.id,
          name: item.name,
          current: "",
          costRaw: "",
          cost: null,
          newBid: null,
          ok: false,
          note: "",
          result: "",
        };
        const revealed = await revealPlan(item.id);
        await sleep(60);
        const plan = visiblePlans().find((entry) => entry.id === String(item.id));
        if (!revealed || !plan) {
          row.note = "找不到这一行";
          rows.push(row);
          continue;
        }
        const cells = rowCells(plan.row);
        const bidCell = cells[columns.bid];
        const costCell = cells[columns.cost];
        if (!bidCell || !costCell) {
          row.note = "找不到出价/成本列";
          rows.push(row);
          continue;
        }
        row.current = readBidCellValue(bidCell);
        row.costRaw = textOf(costCell);
        row.cost = core.parseNumber(row.costRaw);
        row.newBid = core.computeBid(row.cost, down);
        row.ok = row.newBid !== null;
        if (!row.ok) row.note = "无有效看播成本，跳过";
        rows.push(row);
        renderRows();
      }
      previewRows = rows;
      renderRows();
      const valid = previewRows.filter((row) => row.ok).length;
      hint("已读取 " + previewRows.length + " 条勾选计划，其中可改价 " + valid + " 条。");
    } catch (error) {
      setBidError("读取失败：" + (error && error.message ? error.message : String(error)));
    } finally {
      reading = false;
      setBusy(false);
    }
  }

  function nativeSetInput(input, value) {
    const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
    if (proto && proto.set) proto.set.call(input, value);
    else input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function isEditPage() {
    return location.pathname.indexOf(EDIT_PATH) !== -1;
  }

  function readTask() {
    try {
      const raw = sessionStorage.getItem(TASK_KEY);
      if (!raw) return null;
      const task = JSON.parse(raw);
      return task && task.active ? task : null;
    } catch (error) {
      return null;
    }
  }

  function writeTask(task) {
    try {
      sessionStorage.setItem(TASK_KEY, JSON.stringify(task));
    } catch (error) {}
  }

  function clearTask() {
    try {
      sessionStorage.removeItem(TASK_KEY);
    } catch (error) {}
  }

  function showBanner(text) {
    let node = document.getElementById("qc-plan-bid-banner");
    if (!node) {
      node = document.createElement("div");
      node.id = "qc-plan-bid-banner";
      node.title = "点击关闭";
      node.addEventListener("click", () => {
        node.style.display = "none";
      });
      document.documentElement.appendChild(node);
    }
    node.textContent = text || "";
    node.style.display = "";
  }

  function editUrlFor(task, id) {
    const params = new URLSearchParams();
    params.set("type", "edit");
    params.set("adId", String(id));
    if (task && task.aavid) params.set("aavid", String(task.aavid));
    return location.origin + EDIT_PATH + "?" + params.toString();
  }

  function successCount(task) {
    return (task.results || []).filter((result) => result && result.ok).length;
  }

  function failedCount(task) {
    return (task.results || []).filter((result) => result && result.ok === false).length;
  }

  function finishTask(task, message) {
    task.step = "finished";
    task.message = message;
    task.updatedAt = Date.now();
    writeTask(task);
    if (task.listUrl) location.href = task.listUrl;
  }

  function failTask(task, target, reason) {
    task.results = task.results || [];
    task.results[task.index] = { ok: false, reason: reason };
    const remaining = task.targets.length - task.index;
    finishTask(
      task,
      "批量改价已停止：" +
        (target.name || target.id) +
        "：" +
        reason +
        "。成功 " +
        successCount(task) +
        " 条，剩余 " +
        remaining +
        " 条未改。"
    );
  }

  function editBidInput() {
    const inputs = Array.from(document.querySelectorAll("input")).filter(
      (input) =>
        visible(input) &&
        input.type !== "checkbox" &&
        input.type !== "radio" &&
        input.type !== "hidden" &&
        !input.disabled &&
        !input.readOnly
    );
    return (
      inputs.find((input) => /请输入价格|请输入出价/.test(input.getAttribute("placeholder") || "")) ||
      inputs.find((input) => {
        let scope = input;
        for (let depth = 0; depth < 5 && scope; depth += 1) {
          if (/出价/.test(textOf(scope))) return true;
          scope = scope.parentElement;
        }
        return false;
      }) ||
      null
    );
  }

  function editSaveButton() {
    return (
      Array.from(document.querySelectorAll("button")).find(
        (button) => visible(button) && !button.disabled && textOf(button) === "保存"
      ) || null
    );
  }

  async function handleEditTask() {
    const task = readTask();
    if (!task || task.step !== "edit") return;
    const target = task.targets && task.targets[task.index];
    if (!target) return;
    const adId = new URL(location.href).searchParams.get("adId");
    if (!adId || String(adId) !== String(target.id)) return;

    showBanner(
      "批量改价 " +
        (task.index + 1) +
        "/" +
        task.targets.length +
        "：" +
        (target.name || target.id) +
        " → " +
        target.newBid.toFixed(2) +
        " 元"
    );
    const input = await waitForValue(editBidInput, 30000, 250);
    if (!input) {
      failTask(task, target, "编辑页没有加载出出价输入框");
      return;
    }
    nativeSetInput(input, target.newBid.toFixed(2));
    input.blur();
    const written = await waitForValue(() => {
      const current = editBidInput();
      const value = core.parseNumber(current && current.value);
      return value !== null && Math.round(value * 100) / 100 === target.newBid ? current : null;
    }, 3000, 100);
    if (!written) {
      failTask(task, target, "出价没有写成 " + target.newBid.toFixed(2) + " 元");
      return;
    }
    const save = await waitForValue(editSaveButton, 8000, 150);
    if (!save) {
      failTask(task, target, "编辑页找不到「保存」按钮");
      return;
    }

    task.step = "saving";
    task.updatedAt = Date.now();
    writeTask(task);
    clickElement(save);

    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      await sleep(200);
      if (!isEditPage()) return; // 已回到列表，由列表页核对保存后的出价
      const verdict = core.classifySaveText(document.body ? document.body.innerText || "" : "");
      if (verdict.failure) {
        failTask(task, target, verdict.failure);
        return;
      }
      if (verdict.success) {
        await sleep(300);
        if (isEditPage() && task.listUrl) location.href = task.listUrl;
        return;
      }
    }
    if (isEditPage()) failTask(task, target, "点保存后没有返回计划列表，保存结果未确认");
  }

  async function handleListTask() {
    const task = readTask();
    if (!task) return;
    if (task.step === "finished") {
      showBanner(task.message || "批量改价结束");
      clearTask();
      return;
    }
    if (task.step !== "saving") return;
    const target = task.targets && task.targets[task.index];
    if (!target) {
      finishTask(task, "批量改价：任务里找不到当前计划。");
      return;
    }
    showBanner(
      "批量改价：正在确认第 " + (task.index + 1) + "/" + task.targets.length + " 条保存结果：" + (target.name || target.id)
    );
    const ready = await waitForValue(() => (findColumns() && visiblePlans().length ? true : null), 25000, 300);
    if (!ready) {
      failTask(task, target, "保存后计划列表没有加载出来，结果未确认");
      return;
    }
    await revealPlan(target.id);
    await sleep(250);
    const plan = visiblePlans().find((entry) => entry.id === String(target.id));
    const columns = findColumns();
    const cell = plan && columns ? rowCells(plan.row)[columns.bid] : null;
    const value = cell ? core.parseNumber(readBidCellValue(cell)) : null;
    if (value === null || Math.round(value * 100) / 100 !== target.newBid) {
      failTask(
        task,
        target,
        "保存后列表出价是 " + (value === null ? "未知" : value) + "，没有确认变成 " + target.newBid.toFixed(2)
      );
      return;
    }
    task.results = task.results || [];
    task.results[task.index] = { ok: true };
    task.index += 1;
    if (task.index < task.targets.length) {
      task.step = "edit";
      task.updatedAt = Date.now();
      writeTask(task);
      await sleep(200);
      location.href = editUrlFor(task, task.targets[task.index].id);
      return;
    }
    task.step = "finished";
    task.message =
      "批量改价完成：成功 " + successCount(task) + " 条" + (failedCount(task) ? "，失败 " + failedCount(task) + " 条" : "") + "。";
    task.updatedAt = Date.now();
    writeTask(task);
  }

  async function applyChanges() {
    if (reading || running) return;
    if (!previewRows.length) {
      await collectPreview();
      if (!previewRows.length) return;
    }
    const targets = previewRows.filter((row) => row.ok && row.result !== "success");
    if (!targets.length) {
      setBidError("没有可改价的计划：需要有效看播成本 > 0 且不是无数据。");
      return;
    }
    const preview = targets
      .slice(0, 8)
      .map((row) => row.name + " → " + row.newBid.toFixed(2) + " 元")
      .join("\n");
    const message =
      "确认按有效看播成本修改 " +
      targets.length +
      " 条计划的出价（最低 0.10 元）？\n\n" +
      preview +
      (targets.length > 8 ? "\n… 其余 " + (targets.length - 8) + " 条" : "") +
      "\n\n将逐条打开编辑页修改并保存，完成后自动回到计划列表。";
    if (typeof window.confirm === "function" && !window.confirm(message)) return;

    const url = new URL(location.href);
    const task = {
      active: true,
      step: "edit",
      index: 0,
      targets: targets.map((row) => ({ id: row.id, name: row.name, newBid: row.newBid })),
      results: [],
      listUrl: location.href,
      aavid: url.searchParams.get("aavid") || "",
      updatedAt: Date.now(),
    };
    writeTask(task);
    running = true;
    setBusy(true);
    setBidError("");
    hint("正在打开编辑页改价 1/" + task.targets.length + "…");
    await sleep(200);
    location.href = editUrlFor(task, task.targets[0].id);
  }

  function ensurePanel() {
    let panel = getPanel();
    if (panel) return panel;
    panel = document.createElement("div");
    panel.id = "qc-plan-bid-panel";
    panel.hidden = true;
    panel.innerHTML =
      "<h2>批量改价（按有效看播成本）</h2>" +
      "<div class='qc-bid-desc'>先勾选计划。新出价 = 有效看播成本 − 下浮金额，最低 0.10 元；只改列表里的「出价」，其他设置不动。</div>" +
      "<label>下浮金额（元） <input type='number' id='qc-bid-down' min='0' step='0.01' value='0'></label>" +
      "<div class='qc-bid-hint' data-role='hint'></div>" +
      "<div class='qc-bid-actions'><button type='button' class='qc-bid-primary' data-action='read'>读取勾选计划 / 刷新预览</button></div>" +
      "<div class='qc-bid-table-wrap'><table><thead><tr><th>计划</th><th>当前出价</th><th>有效看播成本</th><th>新出价</th><th>说明</th></tr></thead><tbody data-role='rows'></tbody></table></div>" +
      "<div class='qc-bid-error' data-role='error'></div>" +
      "<div class='qc-bid-actions'><button type='button' class='qc-bid-primary' data-action='apply'>开始改价</button><button type='button' data-action='close'>关闭</button></div>";
    document.documentElement.appendChild(panel);
    panel.querySelector("[data-action='read']").addEventListener("click", () => collectPreview());
    panel.querySelector("[data-action='apply']").addEventListener("click", () => applyChanges());
    panel.querySelector("[data-action='close']").addEventListener("click", () => {
      panel.hidden = true;
    });
    panel.querySelector("#qc-bid-down").addEventListener("input", () => {
      recalcRows();
      if (previewRows.some((row) => row.ok)) {
        hint("下浮金额已更新，预览已重算。");
      }
    });
    return panel;
  }

  function hideOtherPanels() {
    ["qc-plan-copy-panel", "qc-plan-create-panel", "qc-plan-video-panel"].forEach((id) => {
      const node = document.getElementById(id);
      if (node) node.style.display = "none";
    });
  }

  async function openPanel() {
    hideOtherPanels();
    const panel = ensurePanel();
    panel.hidden = false;
    await collectPreview();
  }

  function ensureLaunch() {
    const existing = document.getElementById("qc-plan-bid-launch");
    if (!isListPage()) {
      if (existing) existing.style.display = "none";
      const panel = getPanel();
      if (panel) panel.hidden = true;
      return;
    }
    let button = existing;
    if (!button) {
      button = document.createElement("button");
      button.id = "qc-plan-bid-launch";
      button.type = "button";
      button.textContent = "批量改价";
      button.addEventListener("click", () => {
        openPanel().catch((error) => setBidError(error && error.message ? error.message : String(error)));
      });
      document.documentElement.appendChild(button);
    }
    button.style.display = hideLaunchButtons ? "none" : "";
  }

  async function tick() {
    ensureLaunch();
    if (taskBusy) return;
    taskBusy = true;
    try {
      if (isListPage()) await handleListTask();
      else if (isEditPage()) await handleEditTask();
    } finally {
      taskBusy = false;
    }
  }

  document.addEventListener(
    "click",
    (event) => {
      const target = event.target && event.target.closest
        ? event.target.closest("#qc-plan-copy-launch, #qc-plan-create-launch, #qc-plan-video-launch")
        : null;
      if (target) {
        const panel = getPanel();
        if (panel) panel.hidden = true;
      }
    },
    true
  );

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
  }, 1000);
})();
