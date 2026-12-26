from types import SimpleNamespace
from unittest.mock import patch

from odoo.exceptions import AccessError
from odoo.tests.common import TransactionCase, new_test_user
from odoo.tools import verify_hash_signed

from ..controllers import print_pairing


class TestPrintPairing(TransactionCase):
    def test_cashier_can_sign_without_system_parameter_access(self):
        cashier = new_test_user(self.env, login="ff_pairing_cashier",
                                groups="base.group_user,point_of_sale.group_pos_user")
        config = self.env["pos.config"].create({
            "name": "Pairing test register",
            "ff_receipt_manager_enabled": True,
            "ff_receipt_print_mode": "raw_api",
        })
        cashier_env = self.env(user=cashier.id)
        with self.assertRaises(AccessError):
            cashier_env["ir.config_parameter"].get_str("database.secret")
        fake_request = SimpleNamespace(
            env=cashier_env,
            httprequest=SimpleNamespace(host_url="https://pos.example.com/"),
        )
        with patch.object(print_pairing, "request", fake_request):
            result = print_pairing.PrintPairingController().pairing_ticket(config.id)
        self.assertTrue(result["success"])
        secret = self.env["ir.config_parameter"].sudo().get_str("database.secret")
        self.assertEqual(verify_hash_signed(self.env, print_pairing.SCOPE,
                                           result["ticket"], secret=secret),
                         ["https://pos.example.com", config.id])
