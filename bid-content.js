(function () {
  "use strict";

  const core = globalThis.QcBidCore;
  if (!core) return;
  if (window.__qcPlanBidLoaded) return;
  window.__qcPlanBidLoaded = true;

  const LIST_PATH = "/brand_bid/promotion/";
  const HIDE_KEY = "qcPlanToolboxHideLaunchButtons";
  let hideLaunchButtons = false;
  let reading = false;
  let running = false;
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

  function findBidPopover() {
    // 最可靠的信号：页面上出现了可见的「出价」弹框输入区；不要依赖弹框 class/隐藏模板顺序。
    const boxes = Array.from(document.querySelectorAll('[data-auto-id="popover-input"]')).filter(visible);
    for (const box of boxes) {
      if (!box.querySelector("input")) continue;
      const pop = box.closest(".ovui-popover, .oc-popover-operate");
      return pop && visible(pop) ? pop : box;
    }
    const directives = Array.from(document.querySelectorAll('[data-e2e$="__promotionBid_popover_opt"]')).filter(visible);
    if (directives.length) return directives[0];
    const pops = Array.from(document.querySelectorAll(".ovui-popover, .oc-popover-operate")).filter(visible);
    return (
      pops.find(
        (pop) => pop.querySelector("input") && /出价/.test(textOf(pop))
      ) || null
    );
  }

  async function closeBidPopover(popover) {
    if (!popover || !visible(popover)) return;
    const cancel =
      popover.querySelector('button[data-e2e="cancel_opt"]') ||
      Array.from(popover.querySelectorAll("button")).find((button) => visible(button) && textOf(button) === "取消");
    if (cancel) clickElement(cancel);
  }

  async function fillBidPopover(popover, row) {
    const input = popover.querySelector(
      '[data-auto-id="popover-input"] input, input.ovui-input, input'
    );
    if (!input) {
      await closeBidPopover(popover);
      return { ok: false, reason: "改价弹框里找不到出价输入框" };
    }
    nativeSetInput(input, row.newBid.toFixed(2));
    const written = await waitForValue(() => {
      const value = core.parseNumber(input.value);
      return value !== null && Math.round(value * 100) / 100 === row.newBid ? input : null;
    }, 2000, 100);
    if (!written) {
      await closeBidPopover(popover);
      return { ok: false, reason: "出价没有写成 " + row.newBid.toFixed(2) + " 元" };
    }
    const confirm =
      popover.querySelector('button[data-e2e="ok_opt"]') ||
      Array.from(popover.querySelectorAll("button")).find(
        (button) => visible(button) && !button.disabled && textOf(button) === "确定"
      );
    if (!confirm) {
      await closeBidPopover(popover);
      return { ok: false, reason: "改价弹框里找不到「确定」按钮" };
    }
    clickElement(confirm);
    const closed = await waitForValue(
      () => (!popover.isConnected || !visible(popover) ? true : null),
      8000,
      100
    );
    if (!closed) {
      await closeBidPopover(popover);
      return { ok: false, reason: "点确定后改价弹框没有关闭" };
    }
    const matched = await waitForValue(() => {
      const columns = findColumns();
      const plan = visiblePlans().find((entry) => entry.id === String(row.id));
      if (!columns || !plan) return null;
      const cell = rowCells(plan.row)[columns.bid];
      if (!cell) return null;
      const value = core.parseNumber(readBidCellValue(cell));
      return value !== null && Math.round(value * 100) / 100 === row.newBid ? true : null;
    }, 8000, 150);
    if (!matched) return { ok: false, reason: "点确定后列表出价没有变成 " + row.newBid.toFixed(2) + " 元" };
    return { ok: true };
  }

  async function applyOne(row) {
    const columns = findColumns();
    if (!columns) return { ok: false, reason: "找不到出价/有效看播成本列" };
    let popover = null;
    let iconMissing = false;
    for (let attempt = 0; attempt < 3 && !popover; attempt += 1) {
      if (!(await revealPlan(row.id))) return { ok: false, reason: "列表里找不到这条计划" };
      await sleep(200);
      const plan = visiblePlans().find((entry) => entry.id === String(row.id));
      if (!plan) continue;
      const cell = rowCells(plan.row)[columns.bid];
      if (!cell) continue;
      const control = cell.querySelector(".oc-promotion-bid") || cell;
      hoverElement(control);
      const iconWrap = await waitForValue(
        () => control.querySelector(".oc-promotion-bid-header--icon"),
        2000,
        100
      );
      if (!iconWrap) {
        iconMissing = true;
        await sleep(200);
        continue;
      }
      const icon = iconWrap.querySelector("iconpark-icon") || iconWrap;
      clickElement(icon);
      popover = await waitForValue(findBidPopover, 1800, 100);
      if (!popover) {
        await sleep(200);
        clickElement(iconWrap);
        popover = await waitForValue(findBidPopover, 1500, 100);
      }
    }
    if (!popover) {
      return { ok: false, reason: iconMissing ? "鼠标移到出价上后没有出现铅笔编辑图标" : "点了铅笔后没有弹出改价框" };
    }
    return await fillBidPopover(popover, row);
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
      "\n\n将在列表里逐条点出价旁的铅笔，输入新出价并点确定。";
    if (typeof window.confirm === "function" && !window.confirm(message)) return;

    running = true;
    setBusy(true);
    setBidError("");
    let success = 0;
    let failed = 0;
    try {
      for (let i = 0; i < targets.length; i += 1) {
        const row = targets[i];
        hint("正在改价 " + (i + 1) + "/" + targets.length + "：" + row.name + " → " + row.newBid.toFixed(2) + " 元");
        showBanner(
          "批量改价 " + (i + 1) + "/" + targets.length + "：" + row.name + " → " + row.newBid.toFixed(2) + " 元"
        );
        const result = await applyOne(row);
        row.result = result.ok ? "success" : "fail";
        row.note = result.ok ? "" : result.reason || "改价失败";
        if (result.ok) {
          success += 1;
          row.current = row.newBid.toFixed(2);
        } else {
          failed += 1;
        }
        renderRows();
        await sleep(200);
      }
      const summary = "批量改价完成：成功 " + success + " 条，失败 " + failed + " 条。";
      hint(summary + (failed ? "失败的看表格里的说明。" : ""));
      showBanner(summary + (failed ? "失败的看表格里的说明。" : ""));
    } catch (error) {
      setBidError("改价中断：" + (error && error.message ? error.message : String(error)));
      showBanner("批量改价中断，请看面板里的错误说明。");
    } finally {
      running = false;
      setBusy(false);
    }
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

  ensureLaunch();
  setInterval(ensureLaunch, 1000);
})();
