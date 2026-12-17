import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../ff_pos_receipt_manager/static/src/js/offline_pos.js", import.meta.url), "utf8");
function fixture() {
    const cart = [], messages = [], calls = [], traces = [];
    class Screen {
        async _getProductByBarcode(code) {
            if (code.base_code === "123") return {id:1};
            calls.push(code.base_code);
            return new Promise(resolve => { this.release = resolve; });
        }
        async _barcodeProductAction(code) { cart.push(await this._getProductByBarcode(code)); }
    }
    const context = {
        PosDataPlugin:class {}, ProductScreen:Screen, Navbar:class {}, BarcodePlugin:class {}, ConnectionLostError:class extends Error {},
        _t:s=>s, proxy:o=>o, registry:{category:()=>({add(){}})},
        patch(target, methods) {
            Object.setPrototypeOf(methods, Object.create(null, Object.getOwnPropertyDescriptors(target)));
            Object.defineProperties(target, Object.getOwnPropertyDescriptors(methods));
        },
        setTimeout:fn=>setTimeout(fn, 5), clearTimeout,
        console:{info:line=>traces.push(line)},
    };
    vm.runInNewContext(source.replace(/^import .*$/gm,""),context);
    const screen = new Screen();
    screen.sound = {play(){}};
    screen.notification = {add:s=>messages.push(s)};
    screen.pos = {data:{network:{offline:true}}, models:{
        "product.product":{getBy:(_,code)=>code==="123"?{id:1}:undefined},
        "product.uom":{getBy:()=>undefined},
    }};
    return {screen,cart,calls,messages,traces};
}
test("offline miss issues no RPC and the next local scan succeeds",async()=>{
    const {screen,cart,calls,messages}=fixture();
    await screen._barcodeProductAction({base_code:"456"});
    await screen._barcodeProductAction({base_code:"123"});
    assert.equal(messages.length,1);
    assert.deepEqual(calls,[]);
    assert.deepEqual(cart,[{id:1}]);
});
test("late server lookup never appends a sale after a timeout",async()=>{
    const {screen,cart,calls,messages}=fixture();
    screen.pos.data.network.offline=false;
    await screen._barcodeProductAction({base_code:"456"});
    await screen._barcodeProductAction({base_code:"123"});
    screen.release({id:2});
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls,["456"]);
    assert.equal(messages.length,1);
    assert.deepEqual(cart,[{id:1}]);
});

test("barcode traces distinguish local misses, offline blocking and successful local lookup without raw codes",async()=>{
    const {screen,traces}=fixture();
    await screen._barcodeProductAction({base_code:"SECRET-PRODUCT-BARCODE"});
    await screen._barcodeProductAction({base_code:"123"});
    const events=traces.map(x=>x.replace("[FF_BARCODE_TRACE] ","").split("|"));
    assert.ok(events.some(x=>x[0]==="lookup"&&x[3]==="local_miss"));
    assert.ok(events.some(x=>x[0]==="lookup"&&x[3]==="offline_blocked"));
    assert.ok(events.some(x=>x[0]==="lookup"&&x[3]==="local_hit"));
    assert.ok(events.some(x=>x[0]==="lookup"&&x[3]==="found"));
    assert.ok(events.some(x=>x[0]==="action"&&x[3]==="warning"));
    assert.ok(!traces.join(" ").includes("SECRET-PRODUCT-BARCODE"));
});
test("remote timeout and action warning are logged, never late success",async()=>{
    const {screen,traces}=fixture();
    screen.pos.data.network.offline=false;
    await screen._barcodeProductAction({base_code:"456"});
    screen.release({id:2});
    await new Promise(resolve=>setImmediate(resolve));
    assert.ok(traces.some(x=>x.includes("|remote_start|")));
    assert.ok(traces.some(x=>x.includes("|remote_timeout|")));
    assert.ok(!traces.some(x=>x.includes("|found|")));
});
