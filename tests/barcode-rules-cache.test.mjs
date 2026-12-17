import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../ff_pos_receipt_manager/static/src/js/barcode_rules_cache.js", import.meta.url), "utf8");
const { barcodeCacheKey, fetchWithBarcodeCache, BARCODE_CACHE_MAX_AGE } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
class ConnectionLost extends Error {}
const scope = { db:"live", uid:7, company:2, config:1, posSession:9 };
const id = 3;
const nomenclatureFields = ["name","rule_ids","upc_ean_conv","is_gs1_nomenclature","gs1_separator_fnc1"];
const ruleFields = ["name","sequence","type","encoding","pattern","alias","gs1_content_type","gs1_decimal_usage","associated_uom_id"];
const data = { id, name:"GS1", rule_ids:[4], upc_ean_conv:"always", is_gs1_nomenclature:true, gs1_separator_fnc1:"\\x1d",
    rules:[{id:4,name:"Product",sequence:1,type:"product",encoding:"any",pattern:"(01)(\\d{14})",alias:false,gs1_content_type:"identifier",gs1_decimal_usage:false,associated_uom_id:false}] };
function setup() {
    const values = new Map();
    const storage = {getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
    let time=1000;
    const key = barcodeCacheKey(scope,id);
    const options = {storage,key,id,nomenclatureFields,ruleFields,isConnectionLost:e=>e instanceof ConnectionLost,now:()=>time};
    const online = () => fetchWithBarcodeCache({...options,fetchOnline:async()=>data});
    const offline = (overrides={}) => fetchWithBarcodeCache({...options,fetchOnline:async()=>{throw new ConnectionLost("offline")},...overrides});
    return {storage,values,options,online,offline,advance:ms=>{time+=ms}};
}
test("preserves all standard GS1 and weighted/alias rule fields, and still tries server first",async()=>{
    const t=setup();
    assert.deepEqual(await t.online(),data);
    assert.deepEqual(await t.offline(),data);
    const fresh={...data,name:"Updated"};
    assert.deepEqual(await fetchWithBarcodeCache({...t.options,fetchOnline:async()=>fresh}),fresh);
    assert.deepEqual(await t.offline(),fresh);
});
test("isolates database, user, company, register, session and rule id",async()=>{
    const t=setup();await t.online();
    for(const field of ["db","uid","company","config","posSession"]){
        const other={...scope,[field]:field==="db"?"other":99};
        await assert.rejects(t.offline({key:barcodeCacheKey(other,id)}),ConnectionLost);
    }
    await assert.rejects(t.offline({key:barcodeCacheKey(scope,99),id:99}),ConnectionLost);
    assert.equal(barcodeCacheKey({...scope,uid:null},id),null);
});
test("offline reuse never extends expiry",async()=>{
    const t=setup();await t.online();t.advance(BARCODE_CACHE_MAX_AGE-1);
    assert.deepEqual(await t.offline(),data);
    t.advance(2);await assert.rejects(t.offline(),ConnectionLost);
});
test("permission and application errors never fall back and invalidate prior snapshot",async()=>{
    const t=setup();await t.online();
    const denied=new Error("AccessError");
    await assert.rejects(fetchWithBarcodeCache({...t.options,fetchOnline:async()=>{throw denied}}),e=>e===denied);
    await assert.rejects(t.offline(),ConnectionLost);
});
test("corrupt or incomplete rules and disabled storage do not create a false success",async()=>{
    const t=setup();await t.online();
    t.storage.setItem(t.options.key,"invalid");
    await assert.rejects(t.offline(),ConnectionLost);
    await fetchWithBarcodeCache({...t.options,fetchOnline:async()=>({...data,rules:[]})});
    await assert.rejects(t.offline(),ConnectionLost);
    assert.deepEqual(await fetchWithBarcodeCache({...t.options,storage:null,fetchOnline:async()=>data}),data);
    await assert.rejects(t.offline({storage:null}),ConnectionLost);
});
test("storage quota failures leave online fetch functional",async()=>{
    const t=setup();
    assert.deepEqual(await fetchWithBarcodeCache({...t.options,storage:{setItem(){throw Error("quota")},removeItem(){}},fetchOnline:async()=>data}),data);
});
