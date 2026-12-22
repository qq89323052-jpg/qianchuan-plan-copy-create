(function (root) {
  "use strict";

  // v1.4.2：千川页面会突然弹出“地域定向行政区变更提示”等公告框，按钮是「我知道了」。
  // 这类提示默认直接点掉，不让它挡住后面的素材选择/保存操作。
  function visible(el) {
    if (!el || !(el instanceof Element)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function normalizedText(el) {
    return String((el && (el.innerText || el.textContent)) || "").replace(/\s+/g, "");
  }

  function findNoticeButton(doc) {
    if (!doc) return null;
    const buttons = Array.from(doc.querySelectorAll("button, [role='button']"));
    return (
      buttons.find((button) => {
        if (!visible(button) || button.disabled) return false;
        if (normalizedText(button) !== "我知道了") return false;
        return true;
      }) || null
    );
  }

  function clickButton(button) {
    button.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    button.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    button.click();
  }

  let lastClicked = null;
  let lastClickedAt = 0;
  function dismiss(doc) {
    const button = findNoticeButton(doc || document);
    if (!button) return false;
    if (button === lastClicked && Date.now() - lastClickedAt < 1000) return false;
    lastClicked = button;
    lastClickedAt = Date.now();
    clickButton(button);
    return true;
  }

  root.QcNoticeGuard = { findNoticeButton: findNoticeButton, dismiss: dismiss };
  if (typeof module !== "undefined" && module.exports) module.exports = root.QcNoticeGuard;
  if (typeof document !== "undefined" && typeof setInterval === "function" && !root.__qcNoticeGuardTimer) {
    root.__qcNoticeGuardTimer = setInterval(() => {
      try {
        dismiss(document);
      } catch (error) {}
    }, 400);
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
