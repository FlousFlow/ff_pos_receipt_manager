import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../ff_pos_receipt_manager/static/src/js/paid_sync_status.js", import.meta.url), "utf8");
const { getPaidSyncStatus } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
function pos({ offline = false, loading = false, orders = [], syncing = [] } = {}) {
    return { data: { network: { offline, loading } }, models: { "pos.order": orders }, syncingOrders: new Set(syncing) };
}
const paid = uuid => ({ uuid, state: "paid", isUnsyncedPaid: true });
test("unknown while model or initialization unavailable", () => {
    assert.deepEqual(getPaidSyncStatus(null), { kind: "unknown", count: null });
    assert.deepEqual(getPaidSyncStatus(pos({loading:true})), { kind: "unknown", count: null });
});
test("offline counts only distinct pending paid orders", () => {
    const orders = [paid("a"), paid("a"), paid("b"), { uuid:"c", state:"draft", isUnsyncedPaid:false }, { uuid:"d", state:"cancel", isUnsyncedPaid:true }, { uuid:"e", state:"paid", isUnsyncedPaid:false }];
    assert.deepEqual(getPaidSyncStatus(pos({offline:true,orders})), { kind:"offline", count:2 });
    assert.deepEqual(getPaidSyncStatus(pos({offline:true})), { kind:"offline", count:0 });
});
test("online is not proof of synchronization while paid orders remain", () => {
    assert.deepEqual(getPaidSyncStatus(pos({orders:[paid("a")]})), { kind:"pending", count:1 });
    assert.deepEqual(getPaidSyncStatus(pos({orders:[paid("a")],syncing:["a"]})), { kind:"syncing", count:1 });
    assert.deepEqual(getPaidSyncStatus(pos({orders:[{uuid:"a",state:"paid",isUnsyncedPaid:false}]})), {kind:"clear",count:0});
});
test("include pending durability flags even before a paid order is visible", () => {
    const register = pos({orders:[paid("a")]});
    register.data.localUnsyncedPaidOrderUuids = () => new Set(["a", "b"]);
    assert.deepEqual(getPaidSyncStatus(register), {kind:"pending", count:2});
});
