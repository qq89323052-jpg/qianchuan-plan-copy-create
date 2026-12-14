(function (root) {
  "use strict";

  const RESERVED = new Set([
    "平台精选",
    "自定义人群",
    "定向人群",
    "定向",
    "排除",
    "人群",
    "系统推荐",
    "请选择",
    "添加人群",
    "排除人群",
    "不限",
    "自定义",
    "管理自定义人群",
    "全部",
    "清空",
    "推广方式",
  ]);

  function normalizeText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function parseAudiencePackageName(value) {
    let text = normalizeText(value);
    if (!text) return "";
    text = text.replace(/\s*预估覆盖人群[\s\S]*$/, "").trim();
    text = text.replace(/\s*[×xX]$/, "").trim();
    // Strip trailing mode words if glued onto name when reading selected chips
    text = text.replace(/\s*(定向|排除)$/, "").trim();
    if (!text || RESERVED.has(text)) return "";
    if (/^全部\(\d+\)$/.test(text) || /^定向\(\d+\)$/.test(text) || /^排除\(\d+\)$/.test(text)) return "";
    if (/^定向：\d+个/.test(text) || /^排除：\d+个/.test(text)) return "";
    return text;
  }

  function uniqueAudienceNames(names) {
    const out = [];
    const seen = new Set();
    (names || []).forEach((name) => {
      const text = parseAudiencePackageName(name) || normalizeText(name);
      if (!text || RESERVED.has(text) || seen.has(text)) return;
      seen.add(text);
      out.push(text);
    });
    return out;
  }

  function planExactAudience(allNames, target) {
    const want = parseAudiencePackageName(target) || normalizeText(target);
    const all = uniqueAudienceNames(allNames);
    if (!want) return { ok: false, reason: "没有指定人群包。", check: [], uncheck: all };
    if (all.indexOf(want) === -1) {
      return { ok: false, reason: "自定义人群里找不到「" + want + "」。", check: [], uncheck: all };
    }
    return {
      ok: true,
      reason: "",
      check: [want],
      uncheck: all.filter((name) => name !== want),
    };
  }

  function visible(el) {
    if (!el || !el.getBoundingClientRect) return !!el;
    try {
      const style =
        el.ownerDocument && el.ownerDocument.defaultView
          ? el.ownerDocument.defaultView.getComputedStyle(el)
          : null;
      if (style && (style.display === "none" || style.visibility === "hidden" || style.opacity === "0")) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    } catch (error) {
      return true;
    }
  }

  function textOf(el) {
    return normalizeText(el && (el.innerText || el.textContent));
  }

  function ownText(el) {
    if (!el) return "";
    let text = "";
    el.childNodes.forEach((node) => {
      if (node.nodeType === 3) text += node.textContent;
    });
    return normalizeText(text);
  }

  function clickElement(el) {
    if (!el) return;
    el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    el.click();
  }

  function findExactIn(doc, label, selectors) {
    const nodes = Array.from(doc.querySelectorAll(selectors || "button, a, span, div, li, label, p"));
    return nodes.filter((node) => visible(node) && (ownText(node) === label || textOf(node) === label));
  }

  function openCustomAudienceTab(doc) {
    const tabs = Array.from(
      doc.querySelectorAll("[role='tab'], .ovui-tabs__item, .ovui-tabs-tab, .tab, button, div, span")
    ).filter((node) => visible(node) && (ownText(node) === "自定义人群" || textOf(node) === "自定义人群"));
    const preferred =
      tabs.find((node) => node.getAttribute("role") === "tab" || /tab/i.test(String(node.className || ""))) ||
      tabs[0];
    if (!preferred) return false;
    clickElement(preferred);
    return true;
  }

  function customAudienceSection(doc) {
    // Prefer the block that contains 不限 + 自定义 + 管理自定义人群 together
    const manage = findExactIn(doc, "管理自定义人群")[0];
    if (manage) {
      let current = manage.parentElement;
      for (let i = 0; i < 8 && current; i += 1) {
        const text = textOf(current);
        if (text.indexOf("不限") !== -1 && text.indexOf("自定义") !== -1 && text.indexOf("管理自定义人群") !== -1) {
          return current;
        }
        current = current.parentElement;
      }
    }
    const labels = findExactIn(doc, "自定义人群");
    for (const label of labels) {
      let current = label.parentElement;
      for (let i = 0; i < 8 && current; i += 1) {
        const text = textOf(current);
        if (text.indexOf("不限") !== -1 && /自定义/.test(text)) return current;
        current = current.parentElement;
      }
    }
    return null;
  }

  function ensureCustomAudienceEnabled(doc) {
    const section = customAudienceSection(doc);
    const scope = section || doc;
    const radios = Array.from(scope.querySelectorAll('input[type="radio"]'));
    for (const radio of radios) {
      const label = radio.closest("label") || radio.parentElement;
      const text = textOf(label);
      if (text === "自定义" || /^自定义$/.test(text)) {
        if (!radio.checked) clickElement(radio);
        return true;
      }
    }
    // Only click a "自定义" control inside the custom-audience section, never 推广方式
    if (section) {
      const hits = Array.from(section.querySelectorAll("label, span, div, button")).filter(
        (node) => visible(node) && (ownText(node) === "自定义" || textOf(node) === "自定义")
      );
      if (hits.length) {
        clickElement(hits[0]);
        return true;
      }
    }
    return false;
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function setScrollTop(scroller, top) {
    scroller.scrollTop = top;
    // Some lists re-render on the scroll event; make sure it is delivered before we read.
    try {
      scroller.dispatchEvent(new Event("scroll"));
    } catch (err) {
      /* ignore */
    }
  }

  async function settleRows(scroller, readSignature) {
    // Wait until the rendered rows stop changing (virtual lists render after scroll).
    let last = null;
    let same = 0;
    for (let i = 0; i < 25; i += 1) {
      await sleep(80);
      const sig = readSignature() + "@" + (scroller ? scroller.scrollTop : 0);
      if (sig === last) {
        same += 1;
        if (same >= 2) return;
      } else {
        same = 0;
        last = sig;
      }
    }
  }

  function rendered(el) {
    // Rendered = has a box and is not display:none / hidden. Being scrolled or moved
    // offscreen does NOT make it unrendered, so this alone cannot separate tab panes.
    return visible(el);
  }

  function audienceWidget(doc) {
    const byAuto = doc.querySelector("[data-auto-id='create-custom-audience-package'], [class*='oc-create-custom-audience-package']");
    if (byAuto) return byAuto;
    const tabs = Array.from(doc.querySelectorAll("[role='tab'], .ovui-tabs__item, .ovui-tabs-tab, .tab, div, span")).filter(
      (node) => rendered(node) && (ownText(node) === "平台精选" || textOf(node) === "平台精选")
    );
    for (const tab of tabs) {
      let current = tab.parentElement;
      for (let i = 0; i < 10 && current; i += 1) {
        if (current.querySelector("tr.ovui-tr") && /自定义人群/.test(textOf(current))) return current;
        current = current.parentElement;
      }
    }
    return null;
  }

  function tabNode(doc, label) {
    const scope = audienceWidget(doc) || doc;
    const hits = Array.from(scope.querySelectorAll("[role='tab'], .ovui-tabs__item, .ovui-tabs-tab, .tab, div, span")).filter(
      (node) => rendered(node) && (ownText(node) === label || textOf(node) === label)
    );
    return hits.find((node) => node.getAttribute("role") === "tab" || /tab/i.test(String(node.className || ""))) || hits[0] || null;
  }

  function tabIsActive(tab) {
    if (!tab) return false;
    if (tab.getAttribute("aria-selected") === "true") return true;
    const cls = String(tab.className || "");
    return /(^|[\s_-])(active|selected|is-active)([\s_-]|$)|--active|--selected/.test(cls);
  }

  function customTabActive(doc) {
    const custom = tabNode(doc, "自定义人群");
    const platform = tabNode(doc, "平台精选");
    if (!custom) return false;
    if (tabIsActive(custom)) return true;
    if (platform && tabIsActive(platform)) return false;
    return null;
  }

  function horizontallyOffscreen(el, doc) {
    const view = doc.defaultView || window;
    const rect = el.getBoundingClientRect();
    return rect.right <= 0 || rect.left >= view.innerWidth;
  }

  function clippedByHiddenAncestor(el, stop) {
    let current = el;
    while (current && current !== stop && current.nodeType === 1) {
      if (current.hasAttribute && (current.hasAttribute("hidden") || current.getAttribute("aria-hidden") === "true")) return true;
      const style = current.ownerDocument.defaultView.getComputedStyle(current);
      if (style.display === "none" || style.visibility === "hidden") return true;
      current = current.parentElement;
    }
    return false;
  }

  function rowTables(doc) {
    const widget = audienceWidget(doc) || doc;
    const tables = [];
    Array.from(widget.querySelectorAll("tr.ovui-tr")).forEach((row) => {
      const table = row.closest("table") || row.closest("[class*='table-body']") || row.parentElement;
      if (table && tables.indexOf(table) === -1) tables.push(table);
    });
    return tables;
  }

  function customAudienceTables(doc) {
    // Only tables that belong to the currently shown 「自定义人群」 tab.
    const active = customTabActive(doc);
    if (active === false) return { ok: false, reason: "「自定义人群」页签没有打开，先不读人群包。", tables: [] };
    const widget = audienceWidget(doc) || doc.body;
    const candidates = rowTables(doc).filter((table) => {
      if (clippedByHiddenAncestor(table, widget.parentElement)) return false;
      if (!rendered(table)) return false;
      // A pane moved sideways offscreen (inactive tab kept rendered) is not the shown tab.
      if (horizontallyOffscreen(table, doc)) return false;
      return true;
    });
    if (!candidates.length) return { ok: false, reason: "「自定义人群」页签下没有看到人群包表格。", tables: [] };
    if (candidates.length > 1) {
      if (active !== true) {
        return { ok: false, reason: "看到多张人群包表格，且确认不了「自定义人群」页签已打开，先不读人群包。", tables: [] };
      }
      return { ok: false, reason: "「自定义人群」页签下看到多张人群包表格，分不清哪张是自定义人群，先不读人群包。", tables: [] };
    }
    return { ok: true, reason: "", tables: candidates };
  }

  function isPackageRow(row) {
    if (row.querySelector("th")) return false;
    const cell = row.querySelector("td.ovui-td.ovui-table-cell, td.ovui-table-cell, td");
    if (!cell) return false;
    const name = parseAudiencePackageName(textOf(cell));
    if (!name) return false;
    const hasInclude = Array.from(row.querySelectorAll("button, a, span, div")).some(
      (node) => ownText(node) === "定向" || textOf(node) === "定向"
    );
    const hasExclude = Array.from(row.querySelectorAll("button, a, span, div")).some(
      (node) => ownText(node) === "排除" || textOf(node) === "排除"
    );
    return hasInclude && hasExclude;
  }

  function packageRowsIn(tables) {
    const rows = [];
    tables.forEach((table) => {
      Array.from(table.querySelectorAll("tr.ovui-tr")).forEach((row) => {
        if (isPackageRow(row)) rows.push(row);
      });
    });
    return rows;
  }

  function packageRows(doc) {
    openCustomAudienceTab(doc);
    const found = customAudienceTables(doc);
    if (!found.ok) return [];
    return packageRowsIn(found.tables);
  }

  function tableScroller(table) {
    let current = table;
    while (current && current !== document.body) {
      const style = current.ownerDocument.defaultView.getComputedStyle(current);
      if ((style.overflowY === "auto" || style.overflowY === "scroll") && current.scrollHeight > current.clientHeight + 2) {
        return current;
      }
      current = current.parentElement;
    }
    const inner = table.querySelector && table.querySelector(".ovui-table-body, [class*='table-body']");
    if (inner) {
      const style = inner.ownerDocument.defaultView.getComputedStyle(inner);
      if ((style.overflowY === "auto" || style.overflowY === "scroll") && inner.scrollHeight > inner.clientHeight + 2) return inner;
    }
    return null;
  }

  async function withCustomTableScan(doc, visit) {
    openCustomAudienceTab(doc);
    await sleep(150);
    const found = customAudienceTables(doc);
    if (!found.ok) return { ok: false, reason: found.reason };
    const table = found.tables[0];
    const scroller = tableScroller(table);
    const result = { ok: true, names: [], stop: false };
    const signature = () => packageRowsIn(customAudienceTables(doc).tables || []).map(rowPackageName).join("|");
    const step = async () => {
      const again = customAudienceTables(doc);
      if (!again.ok) return;
      visit(packageRowsIn(again.tables), result);
    };
    if (!scroller) {
      await step();
      return result;
    }
    const start = scroller.scrollTop;
    try {
      setScrollTop(scroller, 0);
      await settleRows(scroller, signature);
      await step();
      let guard = 0;
      while (!result.stop && guard < 120 && scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 2) {
        setScrollTop(scroller, Math.min(scroller.scrollHeight, scroller.scrollTop + Math.max(40, Math.floor(scroller.clientHeight / 2))));
        await settleRows(scroller, signature);
        await step();
        guard += 1;
      }
    } finally {
      setScrollTop(scroller, start);
      await sleep(150);
    }
    return result;
  }

  async function listCustomAudienceNamesAsync(doc) {
    const scan = await withCustomTableScan(doc, (rows, result) => {
      rows.forEach((row) => {
        const name = rowPackageName(row);
        if (name && result.names.indexOf(name) === -1 && !RESERVED.has(name)) result.names.push(name);
      });
    });
    if (!scan.ok) return [];
    return uniqueAudienceNames(scan.names);
  }

  async function findCustomRowAsync(doc, name) {
    // Scrolls the custom table until the row is rendered. The caller restores the scroll position
    // AFTER it has clicked the row (restoring earlier would unmount a virtual row).
    openCustomAudienceTab(doc);
    const found = customAudienceTables(doc);
    if (!found.ok) return { row: null, scroller: null, start: 0 };
    const table = found.tables[0];
    const scroller = tableScroller(table);
    const start = scroller ? scroller.scrollTop : 0;
    const signature = () => packageRowsIn(customAudienceTables(doc).tables || []).map(rowPackageName).join("|");
    const look = () => packageRowsIn(customAudienceTables(doc).tables || []).find((row) => rowPackageName(row) === name) || null;
    let hit = look();
    if (hit || !scroller) return { row: hit, scroller: scroller, start: start };
    setScrollTop(scroller, 0);
    await settleRows(scroller, signature);
    let guard = 0;
    while (guard < 120) {
      hit = look();
      if (hit) return { row: hit, scroller: scroller, start: start };
      if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) break;
      setScrollTop(scroller, Math.min(scroller.scrollHeight, scroller.scrollTop + Math.max(40, Math.floor(scroller.clientHeight / 2))));
      await settleRows(scroller, signature);
      guard += 1;
    }
    return { row: look(), scroller: scroller, start: start };
  }

  function customAudienceSearchInput(doc) {
    const scope = audienceWidget(doc) || doc;
    const inputs = Array.from(
      scope.querySelectorAll('input[placeholder="请输入"], input[placeholder*="搜索"], input[placeholder*="人群名称"]')
    );
    return inputs.find((input) => visible(input)) || null;
  }

  function setInputValue(input, value) {
    if (!input) return;
    const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
    if (proto && proto.set) proto.set.call(input, value);
    else input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function clearCustomAudienceSearch(doc) {
    const input = customAudienceSearchInput(doc);
    if (input && input.value) setInputValue(input, "");
  }

  async function searchCustomAudienceRowAsync(doc, name) {
    openCustomAudienceTab(doc);
    const input = customAudienceSearchInput(doc);
    if (!input) {
      const located = await findCustomRowAsync(doc, name);
      return located.row
        ? { ok: true, row: located.row }
        : { ok: false, row: null, reason: "自定义人群里找不到「" + name + "」。" };
    }
    setInputValue(input, name);
    for (let i = 0; i < 30; i += 1) {
      await sleep(100);
      const found = customAudienceTables(doc);
      if (found.ok) {
        const hit = packageRowsIn(found.tables).find((row) => rowPackageName(row) === name);
        if (hit) return { ok: true, row: hit };
      }
      const empty = Array.from((audienceWidget(doc) || doc).querySelectorAll(".oc-package-table")).some(
        (node) => visible(node) && /暂无数据/.test(textOf(node))
      );
      if (empty) {
        return { ok: false, row: null, reason: "自定义人群里找不到「" + name + "」。" };
      }
    }
    return { ok: false, row: null, reason: "自定义人群里找不到「" + name + "」。" };
  }

  async function restoreScroll(scroller, start) {
    if (!scroller) return;
    setScrollTop(scroller, start);
    await sleep(150);
  }

  function rowPackageName(row) {
    const cell =
      row.querySelector("td.ovui-td.ovui-table-cell") ||
      row.querySelector("td.ovui-table-cell") ||
      row.querySelector("td");
    return parseAudiencePackageName(textOf(cell));
  }

  function rowActionButton(row, mode) {
    const label = mode === "include" ? "定向" : "排除";
    const nodes = Array.from(row.querySelectorAll("button, a, span, div")).filter(
      (node) => visible(node) && (ownText(node) === label || textOf(node) === label)
    );
    if (!nodes.length) return null;
    const clickable = nodes.map((node) => node.closest("button, a, [role='button']") || node);
    return (
      clickable.find((node) => {
        const tag = String(node.tagName || "").toLowerCase();
        return tag === "button" || tag === "a" || node.getAttribute("role") === "button";
      }) ||
      clickable[0] ||
      null
    );
  }

  function listCustomAudienceNames(doc) {
    openCustomAudienceTab(doc);
    return uniqueAudienceNames(packageRows(doc).map(rowPackageName));
  }

  // Custom-package names gathered by the last full scroll; used to tell custom from platform in 已选.
  let scannedCustomNames = null;

  function selectedArea(doc) {
    const explicit = Array.from(doc.querySelectorAll(".oc-package-exhibition")).find(visible);
    if (explicit) return explicit;
    const markers = Array.from(doc.querySelectorAll("div, span, section")).filter((node) => {
      const text = textOf(node);
      return /全部\(\d+\)/.test(text) && /定向\(\d+\)/.test(text) && /排除\(\d+\)/.test(text);
    });
    if (!markers.length) return null;
    const leaves = markers.filter((node) => !markers.some((other) => other !== node && node.contains(other)));
    let root = leaves[0];
    for (let i = 0; i < 8 && root && root.parentElement; i += 1) {
      // climb to include the list of selected rows
      if (root.querySelectorAll && root.querySelectorAll("span, div, button").length > 8) {
        return root;
      }
      root = root.parentElement;
    }
    return leaves[0];
  }

  function isCloseIcon(el) {
    if (!el || !(el instanceof Element)) return false;
    const name = String(el.getAttribute("name") || "");
    if (name === "oc-icon-close" || name === "oc-icon-close-one") return true;
    const auto = String(el.getAttribute("data-auto-id") || "");
    if (auto === "oc-icon-svg-wrap" && /close/i.test(name || el.innerHTML || "")) return true;
    if (el.tagName && el.tagName.toLowerCase() === "iconpark-icon" && /close/i.test(name)) return true;
    if (el.querySelector) {
      const uses = Array.from(el.querySelectorAll("use"));
      if (uses.some((u) => /oc-icon-close/.test(String(u.getAttribute("href") || u.getAttribute("xlink:href") || "")))) return true;
    }
    if (el.tagName && el.tagName.toLowerCase() === "use") {
      if (/oc-icon-close/.test(String(el.getAttribute("href") || el.getAttribute("xlink:href") || ""))) return true;
    }
    return false;
  }

  function closeControlsIn(node) {
    if (!node || !node.querySelectorAll) return [];
    const found = [];
    const candidates = Array.from(
      node.querySelectorAll(
        'span, button, i, a, div, svg, use, iconpark-icon, [name="oc-icon-close"], [name="oc-icon-close-one"], [data-auto-id="oc-icon-svg-wrap"]'
      )
    );
    candidates.forEach((el) => {
      const t = ownText(el) || textOf(el);
      const byText = t === "×" || t === "x" || t === "X";
      if (!byText && !isCloseIcon(el)) return;
      // Prefer a clickable host around the svg/use.
      let clickable = el;
      if (el.tagName && (el.tagName.toLowerCase() === "use" || el.tagName.toLowerCase() === "svg")) {
        clickable =
          el.closest('[name="oc-icon-close"], [data-auto-id="oc-icon-svg-wrap"], button, a, [role="button"], span, div') || el;
      }
      if (found.indexOf(clickable) === -1) found.push(clickable);
    });
    return found.filter((el) => !found.some((other) => other !== el && other.contains(el)));
  }

  function modeFromSelectedRow(row) {
    const modes = Array.from(row.querySelectorAll("span, div, label, em")).filter((node) => {
      const t = ownText(node) || textOf(node);
      return t === "定向" || t === "排除";
    });
    // Prefer a leaf text node that is exactly 定向/排除
    for (const node of modes) {
      const t = ownText(node) || textOf(node);
      if (t === "定向") return "include";
      if (t === "排除") return "exclude";
    }
    const raw = textOf(row);
    if (/排除/.test(raw) && !/定向/.test(raw)) return "exclude";
    if (/定向/.test(raw) && !/排除/.test(raw)) return "include";
    return null;
  }

  function nameFromSelectedRow(row) {
    // Prefer child that is not mode and not ×
    const parts = Array.from(row.querySelectorAll("span, div")).filter((node) => {
      if (!visible(node)) return false;
      const t = ownText(node) || textOf(node);
      if (!t) return false;
      if (t === "定向" || t === "排除" || t === "×" || t === "x" || t === "X") return false;
      if (node.querySelector && closeControlsIn(node).length && textOf(node) === t) return false;
      return true;
    });
    for (const part of parts) {
      const name = parseAudiencePackageName(ownText(part) || textOf(part));
      if (name) return name;
    }
    return parseAudiencePackageName(textOf(row));
  }

  function listSelectedRows(doc) {
    const root = selectedArea(doc) || doc;
    const items = [];
    // Real UI: each selected row shows name + 「定向」/「排除」 + optional ×.
    // Find mode labels first (exact 定向/排除), not the tab counts 定向(n)/排除(n).
    const modeNodes = Array.from(root.querySelectorAll("span, div, label, em")).filter((node) => {
      if (!visible(node)) return false;
      const t = ownText(node) || textOf(node);
      return t === "定向" || t === "排除";
    });
    modeNodes.forEach((modeNode) => {
      let row = modeNode.parentElement;
      for (let i = 0; i < 5 && row; i += 1) {
        const name = nameFromSelectedRow(row);
        const mode = modeFromSelectedRow(row);
        if (name && mode) {
          const closes = closeControlsIn(row).filter((el) => visible(el));
          items.push({
            name: name,
            mode: mode,
            node: row,
            close: closes[0] || null,
          });
          return;
        }
        row = row.parentElement;
      }
    });
    const out = [];
    const seen = new Set();
    items.forEach((item) => {
      if (seen.has(item.name)) return;
      seen.add(item.name);
      out.push(item);
    });
    return out;
  }

  function listSelectedItems(doc) {
    const customNames = new Set(scannedCustomNames || listCustomAudienceNames(doc));
    return listSelectedRows(doc).map((item) =>
      Object.assign({}, item, {
        kind: customNames.has(item.name) ? "custom" : "platform",
      })
    );
  }

  function listSelectedCustomAudiences(doc) {
    return listSelectedItems(doc)
      .filter((item) => item.kind === "custom")
      .map((item) => ({ name: item.name, mode: item.mode || null }));
  }

  function detectCustomAudienceMode(doc, options) {
    openCustomAudienceTab(doc);
    const selected = listSelectedCustomAudiences(doc);
    return {
      ok: true,
      reason: "",
      // 统一用「定向」：先去掉母计划已选的全部自定义人群，再只加目标人群为定向。
      // 平台精选不是自定义人群，保留不动。
      mode: "include",
      replaceNames: selected.map((item) => item.name),
      keepOthers: false,
    };
  }

  function planReplaceSlot(selectedCustoms, motherName) {
    const want = normalizeText(motherName || "");
    if (!want) {
      return {
        ok: false,
        reason: "母计划自定义人群同时有定向和排除，又没有母计划名称可对上要换哪一条，已停止，没有提交。",
      };
    }
    const hits = selectedCustoms.filter((item) => {
      const n = normalizeText(item.name || "");
      return n && (want === n || want.indexOf(n) === 0 || n.indexOf(want) === 0);
    });
    if (hits.length === 1) {
      return { ok: true, name: hits[0].name, mode: hits[0].mode };
    }
    if (!hits.length) {
      return {
        ok: false,
        reason:
          "母计划自定义人群同时有定向和排除，和母计划名称对不上要换哪一条，分不清每次只换哪一个，已停止，没有提交。",
      };
    }
    return {
      ok: false,
      reason: "母计划自定义人群同时有定向和排除，和母计划名称对上了多条，分不清每次只换哪一个，已停止，没有提交。",
    };
  }

  async function detectCustomAudienceModeAsync(doc, options) {
    openCustomAudienceTab(doc);
    const input = customAudienceSearchInput(doc);
    if (!input) {
      scannedCustomNames = listCustomAudienceNames(doc);
      return detectCustomAudienceMode(doc, options);
    }
    const customNames = [];
    for (const row of listSelectedRows(doc)) {
      const found = await searchCustomAudienceRowAsync(doc, row.name);
      if (found.ok) customNames.push(row.name);
    }
    clearCustomAudienceSearch(doc);
    scannedCustomNames = customNames;
    return detectCustomAudienceMode(doc, options);
  }

  async function removeSelectedCustomAudiencesAsync(doc, namesToRemove) {
    const want = Array.isArray(namesToRemove) && namesToRemove.length ? new Set(namesToRemove) : null;
    const customs = listSelectedItems(doc).filter((item) => item.kind === "custom" && (!want || want.has(item.name)));
    if (!customs.length) return { ok: true, removed: 0 };
    for (const item of customs) {
      const close = item.close || (closeControlsIn(item.node)[0] || null);
      if (!close) {
        return {
          ok: false,
          reason: "找不到已选自定义人群「" + item.name + "」旁边的取消按钮（×），已停止，没有提交。",
        };
      }
      clickElement(close);
      await sleep(200);
    }
    const left = listSelectedItems(doc).filter(
      (item) => item.kind === "custom" && (!want || want.has(item.name))
    );
    if (left.length) {
      return {
        ok: false,
        reason: "点了取消后仍留着自定义人群：" + left.map((item) => item.name).join("、") + "，已停止，没有提交。",
      };
    }
    return { ok: true, removed: customs.length };
  }

  async function applyExactAudienceAsync(doc, target, options) {
    openCustomAudienceTab(doc);
    const exists = await searchCustomAudienceRowAsync(doc, target);
    clearCustomAudienceSearch(doc);
    if (!exists.ok) {
      return { ok: false, reason: exists.reason || "自定义人群里找不到「" + target + "」，已停止，没有提交。", mode: "include" };
    }

    const detected = await detectCustomAudienceModeAsync(doc, options);
    if (!detected.ok) return { ok: false, reason: detected.reason, mode: null };

    if (!Array.isArray(scannedCustomNames)) scannedCustomNames = [];
    if (scannedCustomNames.indexOf(target) === -1) scannedCustomNames.push(target);

    const removed = await removeSelectedCustomAudiencesAsync(doc, detected.replaceNames);
    if (!removed.ok) return { ok: false, reason: removed.reason, mode: detected.mode };

    const located = await searchCustomAudienceRowAsync(doc, target);
    const row = located.row;
    if (!row) {
      clearCustomAudienceSearch(doc);
      return { ok: false, reason: "自定义人群里找不到「" + target + "」。", mode: detected.mode };
    }
    const button = rowActionButton(row, detected.mode);
    if (!button) {
      clearCustomAudienceSearch(doc);
      return {
        ok: false,
        reason:
          "找不到「" + target + "」这一行的「" + (detected.mode === "include" ? "定向" : "排除") + "」按钮，已停止，没有提交。",
        mode: detected.mode,
      };
    }
    clickElement(button);
    for (let i = 0; i < 20; i += 1) {
      await sleep(150);
      if (listSelectedCustomAudiences(doc).some((item) => item.name === target)) break;
    }
    clearCustomAudienceSearch(doc);

    const selected = listSelectedCustomAudiences(doc);
    const hit = selected.find((item) => item.name === target);
    if (!hit) {
      return {
        ok: false,
        reason:
          "自定义人群没有选上「" + target + "」，当前是：" + (selected.map((item) => item.name).join("、") || "空") + "。",
        mode: detected.mode,
      };
    }
    if (selected.length !== 1 || selected[0].name !== target) {
      return {
        ok: false,
        reason:
          "自定义人群没有变成只选「" + target + "」，当前是：" + (selected.map((item) => item.name).join("、") || "空") + "。",
        mode: detected.mode,
      };
    }
    if (hit.mode && hit.mode !== detected.mode) {
      return {
        ok: false,
        reason:
          "要用「" + (detected.mode === "include" ? "定向" : "排除") + "」，但选完后变成了「" +
          (hit.mode === "include" ? "定向" : "排除") + "」，已停止，没有提交。",
        mode: detected.mode,
      };
    }
    return { ok: true, reason: "", mode: detected.mode, check: [target], selected: selected, keepOthers: false };
  }

  function applyExactAudience(doc, target) {
    // Kept for callers that cannot await; it does not scroll. Prefer applyExactAudienceAsync.
    ensureCustomAudienceEnabled(doc);
    openCustomAudienceTab(doc);
    const names = listCustomAudienceNames(doc);
    const plan = planExactAudience(names, target);
    if (!plan.ok) return plan;
    const detected = detectCustomAudienceMode(doc);
    if (!detected.ok) return { ok: false, reason: detected.reason, mode: null };
    const removed = removeSelectedCustomAudiences(doc);
    if (!removed.ok) return { ok: false, reason: removed.reason, mode: detected.mode };
    const row = packageRows(doc).find((item) => rowPackageName(item) === plan.check[0]);
    if (!row) return { ok: false, reason: "自定义人群表格里找不到「" + plan.check[0] + "」。", mode: detected.mode };
    const button = rowActionButton(row, detected.mode);
    if (!button) {
      return { ok: false, reason: "找不到「" + plan.check[0] + "」这一行的操作按钮，已停止，没有提交。", mode: detected.mode };
    }
    clickElement(button);
    const selected = listSelectedCustomAudiences(doc);
    if (selected.length !== 1 || selected[0].name !== plan.check[0]) {
      return {
        ok: false,
        reason: "自定义人群没有变成只选「" + plan.check[0] + "」，当前是：" + (selected.map((item) => item.name).join("、") || "空") + "。",
        mode: detected.mode,
      };
    }
    return { ok: true, reason: "", mode: detected.mode, check: plan.check, selected: selected };
  }

  function isPureDayNumber(name) {
    return /^\d{1,2}$/.test(normalizeText(name || ""));
  }

  function isLikelyCrowdName(name) {
    const n = normalizeText(name || "");
    if (!n) return false;
    if (RESERVED.has(n)) return false;
    if (/^\d+$/.test(n)) return false;
    return true;
  }

  function crowdNameHeader(doc) {
    const headers = Array.from(doc.querySelectorAll("th, .ovui-th")).filter(
      (node) => visible(node) && textOf(node) === "人群名称"
    );
    return headers[0] || null;
  }

  function crowdTableRoot(header) {
    if (!header) return null;
    // Prefer an explicit crowd table wrapper, else the nearest section that also holds body rows.
    let current = header.parentElement;
    for (let i = 0; i < 12 && current; i += 1) {
      const hasBodyRow = Array.from(current.querySelectorAll("tr.ovui-tr, tr")).some(
        (row) => !row.querySelector("th") && row.querySelector("td")
      );
      if (hasBodyRow && /人群名称/.test(textOf(current))) return current;
      current = current.parentElement;
    }
    return header.closest("table") || header.parentElement;
  }

  function crowdNameColumnIndexIn(headerRow) {
    if (!headerRow) return -1;
    return Array.from(headerRow.children).findIndex((node) => textOf(node) === "人群名称");
  }

  function crowdBodyRows(root, header) {
    if (!root) return [];
    const headerTable = header && (header.closest("table") || null);
    const rows = [];
    Array.from(root.querySelectorAll("tr.ovui-tr, tr")).forEach((row) => {
      if (row.querySelector("th")) return;
      if (!row.querySelector("td")) return;
      // Header and body may share one table, or sit in two tables.
      // Header rows are already skipped above because they contain th.
      // Do not skip body rows just because they are in the same table as the header.
      // Date panels: weekday headers nearby or only 1-2 digit cells.
      const cells = Array.from(row.children).filter((c) => c.tagName === "TD" || c.tagName === "td");
      if (cells.length >= 7 && cells.every((c) => isPureDayNumber(textOf(c)) || textOf(c) === "")) return;
      rows.push(row);
    });
    return rows;
  }

  function crowdNamesOnPage(doc) {
    const header = crowdNameHeader(doc);
    if (!header) return [];
    const headerRow = header.closest("tr") || header.parentElement;
    const idx = crowdNameColumnIndexIn(headerRow);
    if (idx < 0) return [];
    const root = crowdTableRoot(header);
    const names = [];
    crowdBodyRows(root, header).forEach((row) => {
      const cell = row.children[idx];
      if (!cell) return;
      // Prefer a dedicated name node inside the cell when present.
      const named =
        cell.querySelector(".crowd-name, [class*='crowd-name'], [title]") || cell;
      const raw = named.getAttribute && named.getAttribute("title") ? named.getAttribute("title") : textOf(named);
      const name = parseAudiencePackageName(raw);
      if (!isLikelyCrowdName(name)) return;
      if (names.indexOf(name) === -1) names.push(name);
    });
    // Real 人群列表 uses a BUI table whose body rows are div.bui-table-tr, not tr.
    Array.from(doc.querySelectorAll(".bui-table-wrapper .crowd-name__title")).forEach((node) => {
      const raw = node.getAttribute("title") || textOf(node);
      const name = parseAudiencePackageName(raw);
      if (!isLikelyCrowdName(name)) return;
      if (names.indexOf(name) === -1) names.push(name);
    });
    return names;
  }

  function crowdScroller(doc) {
    const candidates = [
      doc.querySelector(".ovui-table-body"),
      doc.querySelector(".table-content"),
      doc.querySelector(".virtual-container"),
    ].filter(Boolean);
    for (const el of candidates) {
      if (el.scrollHeight > el.clientHeight + 4) return el;
    }
    return null;
  }

  function crowdNextPageButton(doc) {
    const bui = Array.from(doc.querySelectorAll(".bui-pagination-next")).find(visible);
    if (bui) return bui;
    const nodes = Array.from(doc.querySelectorAll("button, a, span, div, li")).filter(
      (node) => visible(node) && (ownText(node) === "下一页" || textOf(node) === "下一页")
    );
    return nodes.find((node) => node.closest("button, a, [role='button']")) || nodes[0] || null;
  }

  function crowdNextDisabled(btn) {
    if (!btn) return true;
    const host = btn.closest("button, a, [role='button']") || btn;
    return [host, host.parentElement].some((node) => {
      if (!node) return false;
      if (node.disabled) return true;
      if (node.getAttribute("aria-disabled") === "true") return true;
      return /disabled|is-disabled/.test(String(node.className || ""));
    });
  }

  function crowdActivePage(doc) {
    const node = doc.querySelector(".bui-pagination-num.active");
    return node ? textOf(node) : "";
  }

  async function listCrowdPackageNamesAsync(doc) {
    if (crowdNameHeader(doc)) {
      for (let i = 0; i < 50 && !crowdNamesOnPage(doc).length; i += 1) await sleep(100);
    }
    const collected = [];
    const remember = () => {
      crowdNamesOnPage(doc).forEach((name) => {
        if (collected.indexOf(name) === -1) collected.push(name);
      });
    };
    remember();
    const scroller = crowdScroller(doc);
    if (scroller) {
      const start = scroller.scrollTop;
      try {
        setScrollTop(scroller, 0);
        await settleRows(scroller, () => crowdNamesOnPage(doc).join("|"));
        remember();
        let guard = 0;
        while (guard < 120 && scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 2) {
          setScrollTop(scroller, Math.min(scroller.scrollHeight, scroller.scrollTop + Math.max(40, Math.floor(scroller.clientHeight / 2))));
          await settleRows(scroller, () => crowdNamesOnPage(doc).join("|"));
          remember();
          guard += 1;
        }
      } finally {
        setScrollTop(scroller, start);
        await sleep(100);
      }
    }
    let pageGuard = 0;
    while (pageGuard < 40) {
      const next = crowdNextPageButton(doc);
      if (!next || crowdNextDisabled(next)) break;
      const before = collected.join("|") + "#" + collected.length;
      const namesBefore = crowdNamesOnPage(doc).join("|");
      const pageBefore = crowdActivePage(doc);
      clickElement(next.querySelector("a, button") || next.closest("button, a, [role='button']") || next);
      if (namesBefore) {
        // Wait for the page number and rows to actually turn; a fixed delay can skip a slow page.
        for (let wait = 0; wait < 80; wait += 1) {
          await sleep(100);
          const namesNow = crowdNamesOnPage(doc).join("|");
          const pageNow = crowdActivePage(doc);
          if (namesNow && namesNow !== namesBefore && (!pageBefore || pageNow !== pageBefore)) break;
        }
      }
      await sleep(400);
      await settleRows(null, () => crowdNamesOnPage(doc).join("|"));
      remember();
      if (scroller) {
        setScrollTop(scroller, 0);
        await settleRows(scroller, () => crowdNamesOnPage(doc).join("|"));
        remember();
        let guard = 0;
        while (guard < 80 && scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 2) {
          setScrollTop(scroller, Math.min(scroller.scrollHeight, scroller.scrollTop + Math.max(40, Math.floor(scroller.clientHeight / 2))));
          await settleRows(scroller, () => crowdNamesOnPage(doc).join("|"));
          remember();
          guard += 1;
        }
      }
      const after = collected.join("|") + "#" + collected.length;
      if (after === before) break;
      pageGuard += 1;
    }
    return uniqueAudienceNames(collected);
  }

  function listCheckedCustomAudienceNames(doc) {
    return listSelectedCustomAudiences(doc).map((item) => item.name);
  }

  const api = {
    normalizeText: normalizeText,
    parseAudiencePackageName: parseAudiencePackageName,
    uniqueAudienceNames: uniqueAudienceNames,
    planExactAudience: planExactAudience,
    openCustomAudienceTab: openCustomAudienceTab,
    ensureCustomAudienceEnabled: ensureCustomAudienceEnabled,
    listCustomAudienceNames: listCustomAudienceNames,
    listCustomAudienceNamesAsync: listCustomAudienceNamesAsync,
    listCrowdPackageNamesAsync: listCrowdPackageNamesAsync,
    detectCustomAudienceModeAsync: detectCustomAudienceModeAsync,
    applyExactAudienceAsync: applyExactAudienceAsync,
    listSelectedCustomAudiences: listSelectedCustomAudiences,
    listCheckedCustomAudienceNames: listCheckedCustomAudienceNames,
    detectCustomAudienceMode: detectCustomAudienceMode,
    applyExactAudience: applyExactAudience,
    planReplaceSlot: planReplaceSlot,
  };

  root.QianchuanPlanCreateAudience = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
