// A bounded safety net for a missed Odoo reconnect event. No payment validation,
// new order creation, queue mutation, raw RPC or forced sync.
export function createCashSyncRecovery(pos, { isConnectionLost, onError = () => {} } = {}) {
    const attempts = new Map();
    let running = false;
    function eligible() {
        if (pos?.data?.network?.offline !== false || pos.data.network.loading ||
            pos.session?.state !== "opened" || pos.syncingOrders?.size !== 0 ||
            pos.getOrderIdsToDelete().length || pos.deletingOrders?.size) return [];
        const {orderToCreate, orderToUpdate} = pos.getPendingOrder();
        return [...orderToCreate, ...orderToUpdate].filter(order =>
            order.state === "paid" && order.isUnsyncedPaid && order.isDirty() &&
            order.uuid && order.payment_ids?.length &&
            order.payment_ids.every(p => p.payment_method_id?.type === "cash") &&
            (attempts.get(order.uuid) || 0) < 3);
    }
    return async function tick() {
        if (running) return;
        running = true;
        try {
            const candidates = eligible();
            if (!candidates.length) return;
            await pos.pushOrderMutex.exec(async () => {
                // Recheck within the same standard mutex used by pushSingleOrder.
                const order = eligible().find(o => candidates.some(c => c.uuid === o.uuid));
                if (!order) return;
                attempts.set(order.uuid, (attempts.get(order.uuid) || 0) + 1);
                try {
                    await pos.syncAllOrders({orders: [order], throw: true});
                } catch (error) {
                    if (!isConnectionLost?.(error)) {
                        attempts.set(order.uuid, 3);
                        onError(error);
                    }
                }
            });
        } finally {
            running = false;
        }
    };
}
