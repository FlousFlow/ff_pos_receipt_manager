import { test, expect } from "@odoo/hoot";
import { readNativePrintResult } from "../../src/js/native_print_result";

test("asynchronous Android bridge is awaited and called once", async () => {
    let calls = 0;
    const result = await readNativePrintResult({
        async printRaw(id, payload) {
            calls++;
            expect(id).toBe("receipt-1");
            expect(JSON.parse(payload).protocol).toBe("ESC_POS");
            return JSON.stringify({ success: true, request_id: id, stage: "bluetooth_write_completed" });
        },
    }, "receipt-1", { protocol: "ESC_POS" });
    expect(result.success).toBe(true);
    expect(calls).toBe(1);
});

test("legacy synchronous JSON and explicit failure remain supported", async () => {
    const result = await readNativePrintResult({
        printRaw: () => JSON.stringify({ success: false, error: "delivery_unknown" }),
    }, "receipt-2", {});
    expect(result.success).toBe(false);
    expect(result.error).toBe("delivery_unknown");
});

test("malformed or rejected response never triggers another native call", async () => {
    for (const reply of [() => Promise.reject(new Error("timeout")), () => "[object Promise]", () => ({success: true, request_id: "wrong"})]) {
        let calls = 0;
        let failed = false;
        try {
            await readNativePrintResult({ printRaw() { calls++; return reply(); } }, "receipt-3", {});
        } catch (_) {
            failed = true;
        }
        expect(failed).toBe(true);
        expect(calls).toBe(1);
    }
});
