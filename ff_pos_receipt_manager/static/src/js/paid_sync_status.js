/** Read Odoo's current register state only. No RPC, cache writes or order mutation. */
export function getPaidSyncStatus(pos) {
    const network = pos?.data?.network;
    const orders = pos?.models?.["pos.order"];
    if (!network || network.loading || !orders || typeof orders.filter !== "function") {
        return { kind: "unknown", count: null };
    }
    const pending = orders.filter(order => order.isUnsyncedPaid && order.state !== "cancel");
    const uuids = new Set(pending.map(order => order.uuid));
    for (const uuid of pos.data.localUnsyncedPaidOrderUuids?.() || []) uuids.add(uuid);
    const count = uuids.size;
    if (network.offline) {
        return { kind: "offline", count };
    }
    if (pos.syncingOrders?.size > 0) {
        return { kind: "syncing", count };
    }
    // Zero means no unsynced paid orders in the current POS model, not a
    // company-wide reconciliation or a guarantee that all data is durable.
    return { kind: count > 0 ? "pending" : "clear", count };
}
