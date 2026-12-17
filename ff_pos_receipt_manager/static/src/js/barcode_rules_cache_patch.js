import { patch } from "@web/core/utils/patch";
import { BarcodeParser } from "@barcodes/js/barcode_parser";
import "@barcodes_gs1_nomenclature/js/barcode_parser";
import { ConnectionLostError } from "@web/core/network/rpc";
import { user } from "@web/core/user";
import { session } from "@web/session";
import { barcodeCacheKey, fetchWithBarcodeCache } from "./barcode_rules_cache";

patch(BarcodeParser, {
    async fetchNomenclature(orm, id) {
        // Never intercept another Odoo application's barcode requests.
        if (!/^\/pos\/ui\/[1-9][0-9]*(?:\/|$)/.test(location.pathname) ||
            ![session.nomenclature_id, session.fallback_nomenclature_id].includes(id)) {
            return super.fetchNomenclature(orm, id);
        }
        const scope = {
            db: session.db,
            uid: user.userId,
            company: user.activeCompany?.id,
            config: globalThis.odoo?.pos_config_id,
            posSession: globalThis.odoo?.pos_session_id,
        };
        let storage;
        try { storage = globalThis.localStorage; } catch {}
        return fetchWithBarcodeCache({
            fetchOnline: () => super.fetchNomenclature(orm, id),
            storage,
            key: barcodeCacheKey(scope, id),
            id,
            nomenclatureFields: this.barcodeNomenclatureFields,
            ruleFields: this.barcodeRuleFields,
            isConnectionLost: error => error instanceof ConnectionLostError,
            onFallback: () => console.info("FlousFlow: using previously fetched POS barcode rules during connection loss"),
        });
    },
});
