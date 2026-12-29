import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../ff_pos_receipt_manager/static/src/js/raw_api_printer.js", import.meta.url), "utf8");
const helpers = source.slice(source.indexOf("function mobilePrintKey"), source.indexOf("// Call directly from the click handler"));
function context(agent) {
    const store = new Map();
    const ctx = { navigator: { userAgent: agent }, browserPairingState: { revision: 0 }, localStorage: {
        getItem: k => store.get(k), setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k),
    } };
    vm.createContext(ctx);
    vm.runInContext(helpers, ctx);
    return ctx;
}
test("Android selects the app route until a register chooses the local connection", () => {
    const ctx = context("Android");
    assert.equal(ctx.mobilePrintPreferred({ id: 1 }), true);
    assert.equal(ctx.mobilePrintPreferred({ id: 2 }), true);
    ctx.setMobilePrintPreferred({ id: 1 }, false);
    assert.equal(ctx.mobilePrintPreferred({ id: 1 }), false);
    assert.equal(ctx.mobilePrintPreferred({ id: 2 }), true);
    ctx.setMobilePrintPreferred({ id: 1 }, true);
    assert.equal(ctx.mobilePrintPreferred({ id: 1 }), true);
});
test("desktop and native bridge keep their existing route", () => {
    const ctx = context("Desktop");
    ctx.setMobilePrintPreferred({ id: 1 }, true);
    assert.equal(ctx.mobilePrintPreferred({ id: 1 }), false);
    ctx.navigator.userAgent = "Android";
    ctx.FlousFlowPrint = { printRaw() {} };
    assert.equal(ctx.mobilePrintPreferred({ id: 1 }), false);
});
