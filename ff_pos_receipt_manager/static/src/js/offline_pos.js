import { PosDataPlugin } from "@point_of_sale/app/plugins/pos_data_plugin";
import { registerPythonTemplate } from "@point_of_sale/app/utils/convert_python_template";
import { proxy } from "@odoo/owl";
import { registry } from "@web/core/registry";
import { patch } from "@web/core/utils/patch";
import { _t } from "@web/core/l10n/translation";
import { ConnectionLostError } from "@web/core/network/rpc";
import { BarcodePlugin } from "@barcodes/barcode_plugin";
import { ProductScreen } from "@point_of_sale/app/screens/product_screen/product_screen";
import { Navbar } from "@point_of_sale/app/components/navbar/navbar";
import { getPaidSyncStatus } from "./paid_sync_status";

// Offline bootstrap has no server delta. Never run remote deletion logic
// against a synthetic empty response or write over pending IndexedDB orders.
patch(PosDataPlugin.prototype, {
    async syncInitialData(data, localData) {
        if (data === undefined && this.network.offline &&
            localData?.["pos.config"]?.some(config => config.id === odoo.pos_config_id) &&
            localData["pos.session"]?.some(session => session.id === odoo.pos_session_id)) {
            for (const view of localData["ir.ui.view"] || []) {
                if (view._template) registerPythonTemplate(view.key, "", view._template);
            }
            return;
        }
        return super.syncInitialData(data, localData);
    },
});

const health = proxy({ server: null, catalog: false });
let checkedAt = 0;

// Bounded operational diagnostics. Never emit barcode digits, GS1 payloads,
// partner data, product names, exception messages or order contents.
let lookupSequence = 0;
function barcodeTrace(stage, id, length, result, elapsed) {
    try {
        console.info("[FF_BARCODE_TRACE] " + [stage, id, Math.min(4096, length),
            result, Math.min(600000, Math.max(0, elapsed))].join("|"));
    } catch {}
}
function codeLength(code) {
    return typeof code?.base_code === "string" ? code.base_code.length : 0;
}

// Preserve longer site-specific delays. Terminated HID scans still finish immediately.
if (BarcodePlugin.isMobileChrome) {
    BarcodePlugin.maxTimeBetweenKeysInMs = Math.max(350, BarcodePlugin.maxTimeBetweenKeysInMs);
    patch(BarcodePlugin.prototype, {
        mobileChromeHandler(event) {
            if (event.target === this.barcodeInput && this.barcodeInput.value &&
                ["Tab", "Enter"].includes(event.key)) {
                barcodeTrace("parser", 0, this.barcodeInput.value.length,
                    event.key === "Enter" ? "enter" : "tab", 0);
                clearTimeout(this.timeout);
                event.preventDefault();
                this.checkBarcode(event);
                return;
            }
            return super.mobileChromeHandler(event);
        },
    });
}

class CatalogMiss extends Error {}

async function handleScan(screen, scan, kind, length) {
    const id = ++lookupSequence, started = Date.now();
    barcodeTrace("action", id, length, kind, 0);
    try {
        const result = await scan();
        barcodeTrace("action", id, length, "returned", Date.now() - started);
        return result;
    } catch (error) {
        barcodeTrace("action", id, length, error instanceof CatalogMiss ? "warning" : "error", Date.now() - started);
        if (!(error instanceof CatalogMiss)) throw error;
        screen.sound.play("scan-error");
        screen.notification.add(_t("Product unavailable locally. Reconnect to verify the barcode."), {type: "warning"});
    }
}

patch(ProductScreen.prototype, {
    _barcodeProductAction(code) {
        return handleScan(this, () => super._barcodeProductAction(code), "product", codeLength(code));
    },
    _barcodeGS1Action(codes) {
        return handleScan(this, () => super._barcodeGS1Action(codes), "gs1", 0);
    },
    async _getProductByBarcode(code) {
        const models = this.pos.models;
        const keys = [code.base_code];
        if (/^0\d+$/.test(code.base_code)) keys.push(String(parseInt(code.base_code, 10)));
        const cached = keys.some(key => models["product.product"].getBy("barcode", key) ||
            models["product.uom"].getBy("barcode", key)?.product_id);
        const id = ++lookupSequence, started = Date.now(), length = codeLength(code);
        const trace = result => barcodeTrace("lookup", id, length, result, Date.now() - started);
        if (cached) {
            trace("local_hit");
            try {
                const product = await super._getProductByBarcode(code);
                trace(product ? "found" : "not_found");
                return product;
            } catch (error) {
                trace(error instanceof ConnectionLostError ? "connection_lost" : "error");
                throw error;
            }
        }
        trace("local_miss");
        if (this.pos.data.network.offline || health.server === false) {
            trace("offline_blocked");
            throw new CatalogMiss();
        }
        trace("remote_start");
        // Race only the read. A late response may populate the catalog, never add a line.
        let timer;
        try {
            const product = await Promise.race([
                super._getProductByBarcode(code),
                new Promise((_, reject) => {
                    timer = setTimeout(() => reject(new CatalogMiss()), 2500);
                }),
            ]);
            trace(product ? "found" : "not_found");
            return product;
        } catch (error) {
            trace(error instanceof CatalogMiss ? "remote_timeout" :
                error instanceof ConnectionLostError ? "connection_lost" : "error");
            if (error instanceof ConnectionLostError) throw new CatalogMiss();
            throw error;
        } finally {
            clearTimeout(timer);
        }
    },
});

patch(Navbar.prototype, {
    get ffConnection() {
        if (health.server === false || this.pos.data.network.offline) {
            return navigator.onLine ? _t("Server unavailable") : _t("Network offline");
        }
        return health.server ? "" : _t("Checking server");
    },
    get ffCatalogVerified() {
        return health.catalog;
    },
});

async function verifyCatalog(pos, orm) {
    const expected = await orm.call("pos.config", "ff_catalog_snapshot", [[pos.config.id]]);
    if (!expected?.length) return false;
    const rows = await pos.data.indexedDB.readAll(["product.product"]);
    const stored = new Map(rows["product.product"].map(row => [row.id, row.barcode || false]));
    const products = pos.models["product.product"];
    const verified = expected.every(([id, code]) => stored.get(id) === code && products.get(id) &&
        (!code || products.getBy("barcode", code)?.id === id));
    barcodeTrace("catalog", 0, 0, verified ? "verified" : "unverified", 0);
    return verified;
}

registry.category("services").add("ff_pos_connectivity", {
    dependencies: ["pos", "orm"],
    start(env, {pos, orm}) {
        window.ffPosCanLeave = () => health.server === true && Date.now() - checkedAt < 20000 &&
            getPaidSyncStatus(pos).kind === "clear";
        let busy = false;
        let verifying = false;
        async function check() {
            if (busy || document.hidden) return;
            busy = true;
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 4000);
            const previous = health.server;
            try {
                const response = await fetch("/pos/ping", {
                    method: "POST", cache: "no-store", signal: controller.signal,
                    headers: {"Content-Type": "application/json"},
                    body: JSON.stringify({jsonrpc: "2.0", method: "call", params: {}, id: 1}),
                });
                health.server = response.ok && (await response.json()).result?.response === "pong";
                checkedAt = Date.now();
            } catch {
                health.server = false;
            } finally {
                clearTimeout(timer);
                busy = false;
            }
            if (health.server && previous !== true && !verifying) {
                verifying = true;
                health.catalog = false;
                verifyCatalog(pos, orm).then(ok => { health.catalog = ok; })
                    .catch(() => { health.catalog = false; }).finally(() => { verifying = false; });
            }
        }
        check();
        setInterval(check, 10000);
        window.addEventListener("online", check);
        window.addEventListener("offline", check);
        document.addEventListener("visibilitychange", check);
        return {};
    },
});
