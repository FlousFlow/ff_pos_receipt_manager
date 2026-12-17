import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(new URL("../ff_pos_receipt_manager/static/src/js/paid_sync_recovery.js", import.meta.url), "utf8");
const {createCashSyncRecovery} = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
class Lost extends Error {}
function setup() {
    const cash = {uuid:"cash", state:"paid", isUnsyncedPaid:true,isDirty:()=>true,payment_ids:[{payment_method_id:{type:"cash"}}]};
    const card = {...cash,uuid:"card",payment_ids:[{payment_method_id:{type:"bank"}}]};
    const calls=[];
    const pos = { data:{network:{offline:false,loading:false}}, session:{state:"opened"},
        syncingOrders:new Set(),deletingOrders:new Set(), getOrderIdsToDelete:()=>[],
        getPendingOrder:()=>({orderToCreate:[cash,card],orderToUpdate:[]}),
        pushOrderMutex:{exec:cb=>cb()},syncAllOrders:async opts=>{calls.push(opts);cash.isUnsyncedPaid=false;} };
    const tick = createCashSyncRecovery(pos,{isConnectionLost:e=>e instanceof Lost});
    return {pos,cash,card,calls,tick};
}
test("retries only an existing pending paid cash order using Odoo standard sync",async()=>{
    const t=setup();await t.tick();await t.tick();
    assert.equal(t.calls.length,1);assert.deepEqual(t.calls[0],{orders:[t.cash],throw:true});
});
test("does not retry offline, while loading, syncing, deleting, or closed",async()=>{
    const t=setup();
    t.pos.data.network.offline=true;await t.tick();t.pos.data.network.offline=false;
    t.pos.data.network.loading=true;await t.tick();t.pos.data.network.loading=false;
    t.pos.syncingOrders.add("x");await t.tick();t.pos.syncingOrders.clear();
    t.pos.getOrderIdsToDelete=()=>[1];await t.tick();t.pos.getOrderIdsToDelete=()=>[];
    t.pos.session.state="closed";await t.tick();assert.equal(t.calls.length,0);
});
test("connection failures are bounded and business errors stop retries",async()=>{
    const t=setup();let attempts=0;t.pos.syncAllOrders=async()=>{attempts++;throw new Lost()};
    for(let i=0;i<6;i++)await t.tick();assert.equal(attempts,3);
    const u=setup();let errors=0;u.pos.syncAllOrders=async()=>{errors++;throw Error("AccessError")};
    await u.tick();await u.tick();assert.equal(errors,1);
});
test("parallel ticks cannot dispatch twice",async()=>{
    const t=setup();let release;let attempts=0;
    t.pos.syncAllOrders=async()=>{attempts++;await new Promise(r=>release=r);t.cash.isUnsyncedPaid=false};
    const first=t.tick();await t.tick();release();await first;assert.equal(attempts,1);
});
