chrome.runtime.onMessage.addListener((message, sender) => {
  if (!message || !sender.tab || sender.tab.id == null) return;
  if (message.type !== "qc-close-tab" && message.type !== "qc-create-close-tab") return;
  chrome.tabs.remove(sender.tab.id, () => void chrome.runtime.lastError);
});
