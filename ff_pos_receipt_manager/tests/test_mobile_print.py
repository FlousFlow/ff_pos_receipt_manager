import hashlib
import json
from odoo.http import Response
from types import SimpleNamespace
from unittest.mock import patch

from odoo.tests.common import TransactionCase, new_test_user

from ..controllers import print_pairing


class TestMobilePrint(TransactionCase):
    def test_ticket_is_scoped_and_claimed_once(self):
        cashier = new_test_user(self.env, login="ff_mobile_cashier",
                                groups="base.group_user,point_of_sale.group_pos_user")
        config = self.env["pos.config"].create({
            "name": "Mobile register", "ff_receipt_manager_enabled": True,
            "ff_receipt_print_mode": "raw_api",
        })
        response = lambda data, **kwargs: Response(json.dumps(data), status=kwargs.get("status", 200), mimetype="application/json")
        headers = {}
        fake = SimpleNamespace(env=self.env(user=cashier.id),
            httprequest=SimpleNamespace(host_url="https://pos.example.com/", headers=headers),
            make_json_response=response)
        controller = print_pairing.PrintPairingController()
        with patch.object(print_pairing, "request", fake):
            job = controller.mobile_create(config.id, "test-request-123", {"lines": [{"text": "Test"}]})
            self.assertTrue(job["success"])
            ticket = job["ticket"]
            headers["Authorization"] = "Bearer " + ticket
            record = self.env["flousflow.print.job"].sudo().search([
                ("token_hash", "=", hashlib.sha256(ticket.encode()).hexdigest())])
            self.assertEqual(record.state, "ready")
            fake.httprequest.host_url = "https://other.example.com/"
            self.assertFalse(controller._mobile_job())
            fake.httprequest.host_url = "https://pos.example.com/"
            claim = json.loads(controller.mobile_claim().data)
            self.assertEqual(claim["receipt"]["lines"][0]["text"], "Test")
            self.assertEqual(record.state, "claimed")
            self.assertEqual(record.receipt_json, "{}")
            self.assertFalse(json.loads(controller.mobile_claim().data)["success"])
            self.assertEqual(controller.mobile_status(ticket)["state"], "claimed")
