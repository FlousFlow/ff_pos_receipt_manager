import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../ff_pos_receipt_manager/static/src/js/raw_api_printer.js", import.meta.url), "utf8")
    .replace(/^import .*;\s*$/gm, "");

function setup(fetch) {
    const context = vm.createContext({ URL, fetch, console: { info() {}, warn() {}, error() {} },
        _t: (value) => value, patch() {}, PosConfig: class {}, PosTicketPrinterPlugin: class {} });
    vm.runInContext(source, context);
    return context;
}

test("access button starts local fetch synchronously before any pairing RPC", async () => {
    const calls = [];
    let rejectFetch;
    const context = setup((url, options) => {
        calls.push({ url, options });
        return new Promise((_resolve, reject) => { rejectFetch = reject; });
    });
    const notices = [];
    const notification = { add(message, options) { notices.push({ message, options }); return () => {}; } };
    context.notifyRawApiFailure(notification, { id: 1 }, vm.runInContext("new TypeError('blocked')", context), null, "test_request");
    const button = notices[0].options.buttons[0];
    const pending = button.onClick();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "http://127.0.0.1:8765/health");
    assert.equal(calls[0].options.mode, "cors");
    assert.equal(calls[0].options.headers, undefined);
    rejectFetch(vm.runInContext("new TypeError('blocked')", context));
    await pending;
    assert.match(notices.at(-1).message, /still blocked/);
});

test("health response must identify a local print service", async () => {
    const context = setup(async () => ({ ok: true, json: async () => ({ success: true, service: "other" }) }));
    await assert.rejects(context.requestLocalPrinterAccess({}), { status: 503 });
});
