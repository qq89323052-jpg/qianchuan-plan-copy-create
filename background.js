chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message) return;
  if (message.type === "qc-plan-video-tab-id") {
    sendResponse({ tabId: sender.tab ? sender.tab.id : null });
    return;
  }
  if (message.type === "qc-activate-tab") {
    if (sender.tab && sender.tab.id != null) {
      chrome.tabs.update(sender.tab.id, { active: true }, () => void chrome.runtime.lastError);
    }
    sendResponse({ ok: true });
    return;
  }
  if (message.type === "qc-plan-video-close-tab") {
    const targetId = Number(message.tabId);
    if (!targetId || (sender.tab && targetId === sender.tab.id)) {
      sendResponse({ ok: false });
      return;
    }
    chrome.tabs.get(targetId, (tab) => {
      if (!chrome.runtime.lastError && tab && /^https:\/\/qianchuan\.jinritemai\.com\//.test(tab.url || "")) {
        chrome.tabs.remove(targetId, () => void chrome.runtime.lastError);
      }
      sendResponse({ ok: true });
    });
    return true;
  }
  if (!sender.tab || sender.tab.id == null) return;
  if (message.type !== "qc-close-tab" && message.type !== "qc-create-close-tab") return;
  chrome.tabs.remove(sender.tab.id, () => void chrome.runtime.lastError);
});
