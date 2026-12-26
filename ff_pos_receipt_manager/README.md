# Flous Flow POS Receipt Manager

Odoo 20 Community addon for per-POS receipt layout and direct FlousFlow printing.

The addon formats the native `OrderReceipt` using the selected width, margins and font profile. In `raw_api` mode, order receipts are sent as structured data to FlousFlow Print, which emits all receipt lines as direct ESC/POS text using the XP-P323B Arabic code page and emits QR values with the native ESC/POS QR command. Existing full-raster ESC/POS is retained as a compatibility fallback.

Each direct print attempt receives a diagnostic ID. Odoo sends it with pairing and print requests, logs its app response stage, and displays it on success or failure. FlousFlow Print uses the same ID for HTTP and Bluetooth diagnostics. `bluetooth_write_completed` confirms the bridge completed its Bluetooth write; it cannot guarantee physical paper output without printer-side acknowledgment.

Install with `./odoo-bin -d <database> -i ff_pos_receipt_manager --stop-after-init` and update with `-u ff_pos_receipt_manager` from the Odoo 20 checkout.

The addon targets Odoo 20 Community. Physical printer paper, cutting, Bluetooth connection state and actual paper-completion time still require validation on the target printer.

FlousFlow Print Lite runs alongside the Android browser. Save the exact HTTPS Odoo origin in Lite and start its direct print service. Stop the full Mobile app's print service first because both use port 8765. In the POS, use **Pair this browser** when prompted and paste the private token copied from Lite. Pairing is stored in this browser for this POS and enables automatic receipt printing for that browser. Existing shared POS credentials remain supported. Approve the site's local network permission when prompted, then use **Retry receipt**. Browser settings must permit this site's loopback access. The full Mobile app's native bridge remains supported.


### Secure mobile bridge (20.0.1.3.11)
FlousFlow Mobile 1.0.142 uses an asynchronous native bridge. The addon awaits both old synchronous and new asynchronous implementations. An ambiguous native response is reported as delivery_unknown and is never retried automatically. Browser printing through the raw API requires the app's bearer token to be configured manually and only accepts the local loopback URL at port 8765; ordinary browser print and native Odoo printer modes are unchanged. Verify on a test database before deployment.

### External browser compatibility (20.0.1.3.22)

The POS uses standard browser HTTP requests to the local Print Lite service. It uses XMLHttpRequest only when Fetch is unavailable. A failed print request is never automatically resent through another transport. Pairing requires access to the local service and the site's browser permission where applicable.

Browser security policies can prevent HTTPS sites from reaching an HTTP loopback service. This cannot be overridden by the addon. Browser tests with a simulated local service passed in Chromium and Firefox with a public HTTPS origin and local access allowed. The tested WebKit engine blocked the public HTTPS to loopback request. All three passed with a loopback web origin. These are engine tests, not a guarantee for every browser version or physical printer.

Offline printing requires an already loaded, offline-capable POS, the same browser's saved pairing, and the running local print service. Initial loading and browser permission setup may require connectivity. Use Retry receipt only after checking an ambiguous delivery outcome.

### Automatic browser pairing (20.0.1.3.23)

Install Print Lite 1.0.13 or newer and save the exact HTTPS Odoo site in its trusted site setting. Start the print service and enable the addon with raw API printing for the POS. The logged-in POS user requests a short-lived signed pairing ticket. Print Lite verifies the ticket with the trusted Odoo server over HTTPS before issuing an origin-scoped print capability. Browser permission prompts may still require approval.

Initial pairing requires the device to reach Odoo over HTTPS. The browser saves the resulting pairing for subsequent offline printing. The verification route must be reachable through the Odoo reverse proxy and the correct database must be selected. Existing manual pairing and the native bridge remain available. The site must be explicitly saved in Print Lite for automatic pairing.
