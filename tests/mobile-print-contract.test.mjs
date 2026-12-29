import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// Execute actual addon functions, replacing only Odoo module imports/patch registration.
// This validates the transport contract, not the complete POS UI.
const source = readFileSync(new URL("../ff_pos_receipt_manager/static/src/js/raw_api_printer.js", import.meta.url), "utf8")
    .replace(/^import .*;\s*$/gm, "");
const nativeSource = readFileSync(new URL("../ff_pos_receipt_manager/static/src/js/native_print_result.js", import.meta.url), "utf8").replace(/^export /gm, "");
function load({ bridge, fetch } = {}) {
    const context = vm.createContext({
        URL, console: { info() {}, warn() {}, error() {} }, _t: (x) => x,
        patch(_target, methods) { context.patchedMethods = methods; }, PosConfig: class {},
        PosTicketPrinterPlugin: class {}, FlousFlowPrint: bridge,
        rpc: async () => ({ success: false }),
        fetch: fetch || (() => { throw new Error("Unexpected browser request"); }),
    });
    vm.runInContext(nativeSource + "\n" + source, context);
    return context;
}
const id = "contract_test_001";
const payload = { protocol: "ESC_POS", payload_base64: "AQID" };
const success = { success: true, stage: "bluetooth_write_completed" };
const response = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

function blackCanvas(width, height) {
    return { width, height, getContext() {
        return {
            fillRect() {}, drawImage() {},
            getImageData: () => {
                const data = new Uint8ClampedArray(this.width * this.height * 4);
                for (let i = 3; i < data.length; i += 4) data[i] = 255;
                return { data };
            },
        };
    } };
}

test("mobile Odoo receipt uses a bounded raster of the rendered canvas", async () => {
    const ctx = load();
    ctx.navigator = { userAgent: "Android" };
    ctx.document = { createElement: () => blackCanvas(1, 1) };
    ctx.btoa = (binary) => Buffer.from(binary, "binary").toString("base64");
    const config = { id: 1, ff_receipt_paper_size: 58 };
    await assert.rejects(ctx.sendReceiptToRawApi(config, {}, async () => blackCanvas(256, 50), id), (error) => {
        const receipt = error.mobileReceipt;
        assert.ok(receipt.image_payload_base64);
        const bytes = Buffer.from(receipt.image_payload_base64, "base64");
        let position = 5;
        let strips = 0;
        let totalRows = 0;
        while (bytes[position] === 0x1d) {
            const widthBytes = bytes[position + 4] + 256 * bytes[position + 5];
            const rows = bytes[position + 6] + 256 * bytes[position + 7];
            assert.ok(rows > 0 && rows <= 24);
            position += 8 + widthBytes * rows;
            strips++;
            totalRows += rows;
        }
        assert.equal(strips, 4);
        assert.equal(totalRows, 75);
        assert.equal(bytes[position], 0x1b);
        assert.equal(bytes[position + 1], 0x64);
        return true;
    });
});

test("Arabic product names and numeric prices use separate receipt lines", async () => {
    const ctx = load();
    const receipt = await ctx.structuredReceiptFromData({
        lines: [{ qty: 1, name: "طحينة نصف كيلو", price_subtotal_incl: "95.00 LE" }],
    }, { ff_receipt_paper_size: 80 });
    const product = receipt.lines.filter((line) => line.text.includes("طحينة") || line.text.includes("95.00"));
    assert.equal(product.length, 2);
    assert.equal(product[0].text, "طحينة نصف كيلو");
    assert.equal(product[0].align, "right");
    assert.equal(product[1].text, "1 x 95.00 LE");
    assert.equal(product[1].align, "left");
});

test("supports both synchronous old and asynchronous new native bridge", async () => {
    for (const bridge of [
        { printRaw: (request, body) => { assert.equal(request, id); assert.equal(JSON.parse(body).protocol, "ESC_POS"); return JSON.stringify(success); } },
        { printRaw: async () => JSON.stringify(success) },
    ]) {
        const ctx = load({ bridge });
        assert.equal((await ctx.postRawPayload({}, payload, id)).stage, success.stage);
    }
});
test("ambiguous native reply never falls back to browser send", async () => {
    for (const printRaw of [async () => { throw Error("timeout"); }, () => "not-json"]) {
        let sends = 0;
        const ctx = load({ bridge: { printRaw }, fetch: () => { sends++; throw Error("duplicate"); } });
        await assert.rejects(ctx.postRawPayload({}, payload, id), { code: "delivery_unknown" });
        assert.equal(sends, 0);
    }
});
test("browser pairing requires an explicit token and never replaces it with response token", async () => {
    const calls = [];
    const ctx = load({ fetch: async (url, options) => {
        calls.push([url, options]);
        return response({ ...success, printer_address: "AA:BB:CC:DD:EE:FF", token: "untrusted-returned-token" });
    }});
    await assert.rejects(ctx.connectRawPrinter({}, id), { status: 403 });
    assert.equal(calls.length, 0);
    const config = { ff_raw_api_token: "configured-token" };
    await ctx.postRawPayload(config, payload, id);
    assert.equal(config.ff_raw_api_token, "configured-token");
    assert.equal(calls.length, 2);
    assert.equal(calls[0][1].headers.Authorization, "Bearer configured-token");
    assert.equal(calls[1][1].headers.Authorization, "Bearer configured-token");
    assert.equal(calls[1][1].redirect, "error");
    assert.equal(JSON.parse(calls[1][1].body).request_id, id);
});
test("rejects non-loopback and altered endpoint before sending credentials", async () => {
    let sends = 0;
    const ctx = load({ fetch: () => { sends++; throw Error("unexpected send"); } });
    for (const url of ["https://example.com/print/raw", "http://127.0.0.1:8765/other", "http://127.0.0.1:8765/print/raw?token=x", "http://localhost:9999/print/raw"]) {
        await assert.rejects(ctx.postRawPayload({ ff_raw_api_url: url, ff_raw_api_token: "secret", ff_raw_printer_address: "printer" }, payload, id), { status: 400 });
    }
    assert.equal(sends, 0);
});

test("structured receipt sends without generating an iframe or canvas", async () => {
    let sends = 0;
    const ctx = load({ bridge: { printRaw: async (_id, body) => {
        sends++;
        assert.equal(JSON.parse(body).protocol, "ESC_POS_STRUCTURED");
        return JSON.stringify(success);
    }}});
    const result = await ctx.sendReceiptToRawApi({}, { company: { name: "Test" } }, () => {
        throw Error("Offline image rendering unavailable");
    }, id);
    assert.equal(result.successful, true);
    assert.equal(sends, 1);
});

test("receipt count failure after successful print does not report physical send failure", async () => {
    const ctx = load({ bridge: { printRaw: async () => JSON.stringify(success) } });
    const notices = [];
    const plugin = {
        config: { ff_receipt_manager_enabled: true, ff_receipt_print_mode: "raw_api" },
        getOrderReceiptData: () => ({ company: { name: "Test" } }),
        generateIframe: async () => { throw Error("must not render online assets"); },
        markReceiptAsPrinted: async () => { throw Error("offline RPC failure"); },
        notification: { add: (msg, opts) => notices.push({ msg, type: opts.type }) },
    };
    const result = await ctx.patchedMethods.printOrderReceipt.call(plugin, { order: {}, ff_print_request_id: id });
    assert.equal(result.successful, true);
    assert.deepEqual(notices.map(n => n.type), ["success", "warning"]);
});

test("ambiguous structured delivery never invokes raster fallback", async () => {
    const ctx = load({ bridge: { printRaw: async () => { throw Error("transport timeout"); } } });
    let rendered = false;
    await assert.rejects(ctx.sendReceiptToRawApi({}, { company: { name: "Test" } }, () => { rendered = true; }, id), { code: "delivery_unknown" });
    assert.equal(rendered, false);
});


test("invalid and mismatched native results never resend or fall back", async () => {
    for (const reply of [null, {}, {success: "true"}, {success: true, request_id: "other"}]) {
        let calls = 0;
        const ctx = load({ bridge: { printRaw: async () => { calls++; return reply; } } });
        await assert.rejects(ctx.postRawPayload({}, payload, id), {code: "delivery_unknown"});
        assert.equal(calls, 1);
    }
});

test("native object response is accepted when it matches the request", async () => {
    const ctx = load({ bridge: { printRaw: async () => ({...success, request_id: id}) } });
    assert.equal((await ctx.postRawPayload({}, payload, id)).success, true);
});
