const HIDE_BUTTONS_KEY = "qcPlanToolboxHideLaunchButtons";

function setStatus(text, ok) {
  const el = document.getElementById("status");
  el.textContent = text || "";
  el.style.color = ok ? "#16794a" : "#b42318";
}

function isSupportedPage(tab, allowCrowd) {
  const raw = (tab && tab.url) || "";
  if (!/^https:\/\/qianchuan\.jinritemai\.com\//.test(raw)) return false;
  try {
    const path = new URL(raw).pathname;
    if (path.indexOf("/brand_bid/promotion/") === 0) return true;
    if (path.indexOf("/creation/") === 0) return true;
    if (path.indexOf("/brand_bid/creation/") === 0) return true;
    if (allowCrowd && path.indexOf("/data-report/crowd/") === 0) return true;
  } catch (error) {}
  return false;
}

function openFunction(messageType, allowCrowd) {
  setStatus("");
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs[0];
    if (!tab || !tab.id) {
      setStatus("没有找到当前标签页。");
      return;
    }
    if (!isSupportedPage(tab, allowCrowd)) {
      setStatus(allowCrowd ? "请先打开千川计划列表页、复制页或人群列表页。" : "请先打开千川计划列表页、复制页或计划编辑页。");
      return;
    }
    chrome.tabs.sendMessage(tab.id, { type: messageType }, () => {
      if (chrome.runtime.lastError) {
        setStatus("当前页面还没加载插件，请刷新页面后再试。");
        return;
      }
      setStatus("已打开。", true);
      window.close();
    });
  });
}

document.getElementById("open-copy").addEventListener("click", () => {
  openFunction("qc-plan-copy-open", false);
});

document.getElementById("open-create").addEventListener("click", () => {
  openFunction("qc-plan-create-open", true);
});

document.getElementById("open-video").addEventListener("click", () => {
  openFunction("qc-plan-video-open", false);
});

const hideBox = document.getElementById("hide-buttons");
chrome.storage.local.get([HIDE_BUTTONS_KEY], (result) => {
  hideBox.checked = Boolean(result && result[HIDE_BUTTONS_KEY]);
});
hideBox.addEventListener("change", () => {
  chrome.storage.local.set({ [HIDE_BUTTONS_KEY]: hideBox.checked });
});

document.getElementById("version").textContent = "v" + chrome.runtime.getManifest().version;
