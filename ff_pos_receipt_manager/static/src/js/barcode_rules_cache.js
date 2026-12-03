// Only authenticated, successful nomenclature responses are eligible for reuse.
// Storage is origin-scoped by the browser; the key also isolates the POS session.
export const BARCODE_CACHE_MAX_AGE = 24 * 60 * 60 * 1000;
const PREFIX = "ff.pos.barcode.rules.v1:";
const MAX_BYTES = 512 * 1024;
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const positiveId = value => Number.isSafeInteger(value) && value > 0;

export function barcodeCacheKey(scope, id) {
    if (!scope || typeof scope.db !== "string" || !scope.db ||
        ![scope.uid, scope.company, scope.config, scope.posSession, id].every(positiveId)) {
        return null;
    }
    return PREFIX + JSON.stringify([scope.db, scope.uid, scope.company, scope.config, scope.posSession, id]);
}

export function validNomenclature(data, id, nomenclatureFields, ruleFields) {
    return !!data && typeof data === "object" && data.id === id &&
        nomenclatureFields.every(field => has(data, field)) &&
        Array.isArray(data.rule_ids) && Array.isArray(data.rules) &&
        data.rules.length === data.rule_ids.length &&
        new Set(data.rule_ids).size === data.rule_ids.length &&
        new Set(data.rules.map(rule => rule?.id)).size === data.rules.length &&
        data.rules.every(rule => rule && positiveId(rule.id) && data.rule_ids.includes(rule.id) &&
            ruleFields.every(field => has(rule, field)) &&
            typeof rule.pattern === "string" && typeof rule.type === "string" &&
            typeof rule.encoding === "string" && Number.isFinite(rule.sequence));
}

/** Always try the actual Odoo fetch. Only connectivity failures may use a
 * recent, exact-scope, complete snapshot. Never turn access/RPC errors into success.
 */
export async function fetchWithBarcodeCache({ fetchOnline, storage, key, id, nomenclatureFields,
    ruleFields, isConnectionLost, now = Date.now, onFallback = () => {} }) {
    const valid = data => validNomenclature(data, id, nomenclatureFields, ruleFields);
    try {
        const data = await fetchOnline();
        if (key && storage) {
            try {
                if (valid(data)) {
                    const encoded = JSON.stringify({ savedAt: now(), data });
                    if (encoded.length <= MAX_BYTES) storage.setItem(key, encoded);
                    else storage.removeItem(key);
                } else storage.removeItem(key);
            } catch {
                // Storage failure must not break an otherwise valid online scan.
                try { storage.removeItem(key); } catch {}
            }
        }
        return data;
    } catch (error) {
        if (!key || !storage) throw error;
        if (!isConnectionLost(error)) {
            try { storage.removeItem(key); } catch {}
            throw error;
        }
        let data;
        try {
            const raw = storage.getItem(key);
            if (!raw || raw.length > MAX_BYTES) throw Error("missing or oversized snapshot");
            const snapshot = JSON.parse(raw);
            const age = now() - snapshot.savedAt;
            if (!Number.isFinite(snapshot.savedAt) || age < 0 || age > BARCODE_CACHE_MAX_AGE ||
                !valid(snapshot.data)) throw Error("invalid or expired snapshot");
            data = snapshot.data;
        } catch {
            try { storage.removeItem(key); } catch {}
            throw error;
        }
        // The original fetch timestamp is never renewed by offline reads.
        try { onFallback(); } catch {}
        return data;
    }
}
