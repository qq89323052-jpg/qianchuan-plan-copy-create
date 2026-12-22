(function (root) {
  "use strict";

  // v1.5.0 批量改价：出价 = 有效看播成本 - 下浮金额，最低 0.10 元（平台默认最低出价）。
  const MIN_BID = 0.1;

  function parseNumber(value) {
    if (value === null || value === undefined) return null;
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    const text = String(value).replace(/,/g, "");
    const match = text.match(/-?\d+(?:\.\d+)?/);
    if (!match) return null;
    const number = Number(match[0]);
    return Number.isFinite(number) ? number : null;
  }

  function computeBid(cost, down, min) {
    const c = parseNumber(cost);
    if (c === null || c <= 0) return null;
    const d = Math.max(0, parseNumber(down) || 0);
    const floor = Number.isFinite(Number(min)) && Number(min) > 0 ? Number(min) : MIN_BID;
    const value = Math.max(floor, c - d);
    return Math.round(value * 100) / 100;
  }

  const api = { MIN_BID: MIN_BID, parseNumber: parseNumber, computeBid: computeBid };
  root.QcBidCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
