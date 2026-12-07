import { registry } from "@web/core/registry";
import { ConnectionLostError } from "@web/core/network/rpc";
import { createCashSyncRecovery } from "./paid_sync_recovery";

registry.category("services").add("ff_pos_paid_sync_recovery", {
    dependencies: ["pos"],
    start(env, {pos}) {
        const tick = createCashSyncRecovery(pos, {
            isConnectionLost: error => error instanceof ConnectionLostError,
            onError: () => console.warn("FlousFlow: standard POS sync returned an error; automatic retry paused for this order"),
        });
        // Odoo's normal reconnect handler remains authoritative. Run a limited
        // additional check while the cashier page is visible, not in the background.
        const timer = setInterval(() => {
            if (!document.hidden) tick().catch(() => console.warn("FlousFlow: POS recovery check failed"));
        }, 15000);
        window.addEventListener("pagehide", () => clearInterval(timer), {once: true});
        return {};
    },
});
