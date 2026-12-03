import { patch } from "@web/core/utils/patch";
import { _t } from "@web/core/l10n/translation";
import { Navbar } from "@point_of_sale/app/components/navbar/navbar";
import { getPaidSyncStatus } from "./paid_sync_status";

patch(Navbar.prototype, {
    get ffPaidSyncStatus() {
        const status = getPaidSyncStatus(this.pos);
        const labels = {
            unknown: _t("Checking paid order status"),
            offline: _t("Offline: paid orders awaiting synchronization"),
            syncing: _t("Synchronizing POS orders"),
            pending: _t("Paid orders awaiting synchronization"),
            clear: _t("No pending paid orders in this register"),
        };
        const classes = {
            unknown: "text-bg-secondary",
            offline: "text-bg-warning",
            syncing: "text-bg-info",
            pending: "text-bg-warning",
            clear: "text-bg-success",
        };
        return { ...status, label: labels[status.kind], css: classes[status.kind] };
    },
});
