const test = require("node:test");
const assert = require("node:assert/strict");

test("qc-activate-tab 激活发送消息的标签页", () => {
  let listener = null;
  const updates = [];
  global.chrome = {
    runtime: {
      onMessage: { addListener: (fn) => { listener = fn; } },
      lastError: undefined,
    },
    tabs: {
      update: (tabId, props, callback) => {
        updates.push({ tabId, props });
        if (callback) callback();
      },
      get: () => {},
      remove: () => {},
    },
  };
  delete require.cache[require.resolve("../background.js")];
  require("../background.js");
  let response = null;
  listener(
    { type: "qc-activate-tab" },
    { tab: { id: 123 } },
    (value) => { response = value; }
  );
  assert.deepEqual(updates, [{ tabId: 123, props: { active: true } }]);
  assert.deepEqual(response, { ok: true });
  delete global.chrome;
});
