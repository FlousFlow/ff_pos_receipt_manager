from datetime import timedelta

from odoo import http
from odoo.http import request
from odoo.tools import hash_sign, verify_hash_signed

SCOPE = "flousflow.pos.print.pairing"


class PrintPairingController(http.Controller):
    @http.route("/flousflow/print/pairing-ticket", type="jsonrpc", auth="user", methods=["POST"])
    def pairing_ticket(self, config_id):
        if not request.env.user.has_group("point_of_sale.group_pos_user"):
            return {"success": False}
        try:
            config_id = int(config_id)
        except (TypeError, ValueError):
            return {"success": False}
        config = request.env["pos.config"].browse(config_id).exists()
        if not config:
            return {"success": False}
        config.check_access("read")
        if not config.ff_receipt_manager_enabled or config.ff_receipt_print_mode != "raw_api":
            return {"success": False}
        origin = request.httprequest.host_url.rstrip("/")
        if not origin.startswith("https://"):
            return {"success": False}
        # The POS user may read the register but cannot read system parameters.
        # Elevate only the secret lookup after checking access to the register.
        secret = request.env["ir.config_parameter"].sudo().get_str("database.secret")
        ticket = hash_sign(request.env, SCOPE, [origin, config.id],
                           expiration=timedelta(minutes=2), secret=secret)
        return {"success": True, "ticket": ticket}

    @http.route("/flousflow/print/verify", type="http", auth="public", methods=["POST"], csrf=False, save_session=False)
    def verify(self, **kwargs):
        auth = request.httprequest.headers.get("Authorization", "")
        ticket = auth[7:] if auth.startswith("Bearer ") else ""
        valid = False
        if 0 < len(ticket) < 2048:
            try:
                secret = request.env["ir.config_parameter"].sudo().get_str("database.secret")
                values = verify_hash_signed(request.env, SCOPE, ticket, secret=secret)
                valid = bool(values and len(values) == 2 and
                    values[0] == request.httprequest.host_url.rstrip("/") and
                    isinstance(values[1], int))
            except (ValueError, TypeError, UnicodeError, OverflowError):
                pass
        return request.make_json_response({"valid": valid}, status=200 if valid else 403,
            headers=[("Cache-Control", "no-store")])
