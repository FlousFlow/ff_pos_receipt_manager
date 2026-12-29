import hashlib
import secrets
from datetime import timedelta

from odoo import fields, http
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

    @http.route("/flousflow/print/mobile-create", type="jsonrpc", auth="user", methods=["POST"])
    def mobile_create(self, config_id, request_id, receipt):
        import json
        import re
        if not request.env.user.has_group("point_of_sale.group_pos_user"):
            return {"success": False}
        try:
            config = request.env["pos.config"].browse(int(config_id)).exists()
        except (ValueError, TypeError):
            return {"success": False}
        if not config:
            return {"success": False}
        config.check_access("read")
        origin = request.httprequest.host_url.rstrip("/")
        if (not origin.startswith("https://") or not config.ff_receipt_manager_enabled
                or config.ff_receipt_print_mode != "raw_api"
                or not isinstance(request_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{8,64}", request_id)
                or not isinstance(receipt, dict) or not isinstance(receipt.get("lines"), list)):
            return {"success": False}
        content = json.dumps(receipt, ensure_ascii=False)
        if len(content.encode()) > 1024 * 1024:
            return {"success": False}
        token = secrets.token_urlsafe(32)
        job = request.env["flousflow.print.job"].sudo().create({
            "token_hash": hashlib.sha256(token.encode()).hexdigest(), "config_id": config.id, "origin": origin,
            "request_id": request_id, "receipt_json": content,
            "expires_at": fields.Datetime.now() + timedelta(minutes=10),
        })
        device = request.env["flousflow.print.device"].sudo().search([
            ("config_id", "=", config.id), ("origin", "=", origin), ("active", "=", True),
            ("expires_at", ">", fields.Datetime.now()),
            ("last_seen", ">", fields.Datetime.now() - timedelta(seconds=45)),
        ], limit=1)
        return {"success": bool(job), "ticket": token, "origin": origin, "automatic": bool(device)}

    @http.route("/flousflow/print/mobile-register", type="http", auth="public", methods=["POST"], csrf=False, save_session=False)
    def mobile_register(self, **kwargs):
        job = self._mobile_job()
        if not job or job.state != "claimed":
            return request.make_json_response({"success": False}, status=403)
        token = secrets.token_urlsafe(32)
        # One register has one active printer. Re-pairing replaces its old device.
        request.env["flousflow.print.device"].sudo().search([
            ("config_id", "=", job.config_id.id), ("origin", "=", job.origin),
            ("active", "=", True),
        ]).write({"active": False})
        device = request.env["flousflow.print.device"].sudo().create({
            "token_hash": hashlib.sha256(token.encode()).hexdigest(),
            "config_id": job.config_id.id, "origin": job.origin,
            "expires_at": fields.Datetime.now() + timedelta(days=30),
            "last_seen": fields.Datetime.now(),
        })
        return request.make_json_response({"success": bool(device), "token": token},
            headers=[("Cache-Control", "no-store")])

    @http.route("/flousflow/print/mobile-next", type="http", auth="public", methods=["POST"], csrf=False, save_session=False)
    def mobile_next(self, **kwargs):
        import json
        device = self._mobile_device()
        if not device:
            return request.make_json_response({"success": False}, status=403)
        device.write({"last_seen": fields.Datetime.now()})
        request.env["flousflow.print.job"].flush_model(["state", "expires_at", "config_id", "origin"])
        request.env.cr.execute("""SELECT id FROM flousflow_print_job
            WHERE config_id = %s AND origin = %s AND state = 'ready'
                AND expires_at > (now() AT TIME ZONE 'UTC')
            ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED""", [device.config_id.id, device.origin])
        row = request.env.cr.fetchone()
        if not row:
            return request.make_json_response({"success": True, "pending": False},
                headers=[("Cache-Control", "no-store")])
        job = request.env["flousflow.print.job"].sudo().browse(row[0])
        receipt = json.loads(job.receipt_json)
        job.write({"state": "claimed", "receipt_json": "{}"})
        return request.make_json_response({"success": True, "pending": True,
            "job_id": job.id, "request_id": job.request_id, "receipt": receipt},
            headers=[("Cache-Control", "no-store")])

    @http.route("/flousflow/print/mobile-device-result", type="http", auth="public", methods=["POST"], csrf=False, save_session=False)
    def mobile_device_result(self, **kwargs):
        import json
        device = self._mobile_device()
        if not device:
            return request.make_json_response({"success": False}, status=403)
        try:
            body = json.loads(request.httprequest.get_data(as_text=True))
            job_id = int(body.get("job_id"))
            state = body.get("state")
        except (ValueError, TypeError, AttributeError):
            return request.make_json_response({"success": False}, status=400)
        job = request.env["flousflow.print.job"].sudo().browse(job_id).exists()
        if not job or job.config_id != device.config_id or job.origin != device.origin or state not in ("sent", "unknown") or job.state != "claimed":
            return request.make_json_response({"success": False}, status=403)
        job.write({"state": state})
        return request.make_json_response({"success": True})

    @http.route("/flousflow/print/mobile-claim", type="http", auth="public", methods=["POST"], csrf=False, save_session=False)
    def mobile_claim(self, **kwargs):
        import json
        job = self._mobile_job()
        if not job:
            return request.make_json_response({"success": False}, status=403)
        # Serialize claims across workers. A claimed job is never issued a second time.
        job.flush_recordset(["state"])
        request.env.cr.execute("SELECT id FROM flousflow_print_job WHERE id = %s AND state = 'ready' FOR UPDATE", [job.id])
        if not request.env.cr.fetchone():
            return request.make_json_response({"success": False, "stage": "already_claimed"}, status=409)
        receipt = json.loads(job.receipt_json)
        job.write({"state": "claimed", "receipt_json": "{}"})
        return request.make_json_response({"success": True, "request_id": job.request_id,
            "receipt": receipt}, headers=[("Cache-Control", "no-store")])

    @http.route("/flousflow/print/mobile-result", type="http", auth="public", methods=["POST"], csrf=False, save_session=False)
    def mobile_result(self, **kwargs):
        job = self._mobile_job()
        if not job or job.state not in ("claimed", "sent", "unknown"):
            return request.make_json_response({"success": False}, status=403)
        try:
            import json
            state = json.loads(request.httprequest.get_data(as_text=True)).get("state")
        except (ValueError, AttributeError):
            state = None
        if state not in ("sent", "unknown"):
            return request.make_json_response({"success": False}, status=400)
        job.write({"state": state})
        return request.make_json_response({"success": True})

    @http.route("/flousflow/print/mobile-status", type="jsonrpc", auth="user", methods=["POST"])
    def mobile_status(self, ticket):
        if not request.env.user.has_group("point_of_sale.group_pos_user"):
            return {"success": False}
        if not isinstance(ticket, str) or len(ticket) != 43:
            return {"success": False}
        job = request.env["flousflow.print.job"].sudo().search([
            ("token_hash", "=", hashlib.sha256(ticket.encode()).hexdigest()),
            ("origin", "=", request.httprequest.host_url.rstrip("/")),
            ("expires_at", ">", fields.Datetime.now()),
        ], limit=1)
        if not job:
            return {"success": False}
        job.config_id.check_access("read")
        return {"success": True, "state": job.state}

    def _mobile_device(self):
        import re
        auth = request.httprequest.headers.get("Authorization", "")
        token = auth[7:] if auth.startswith("Bearer ") else ""
        if not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
            return False
        return request.env["flousflow.print.device"].sudo().search([
            ("token_hash", "=", hashlib.sha256(token.encode()).hexdigest()),
            ("origin", "=", request.httprequest.host_url.rstrip("/")),
            ("active", "=", True), ("expires_at", ">", fields.Datetime.now()),
        ], limit=1)

    def _mobile_job(self):
        import re
        from odoo import fields
        auth = request.httprequest.headers.get("Authorization", "")
        token = auth[7:] if auth.startswith("Bearer ") else ""
        if not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
            return False
        return request.env["flousflow.print.job"].sudo().search([
            ("token_hash", "=", hashlib.sha256(token.encode()).hexdigest()),
            ("origin", "=", request.httprequest.host_url.rstrip("/")),
            ("expires_at", ">", fields.Datetime.now()),
        ], limit=1)
