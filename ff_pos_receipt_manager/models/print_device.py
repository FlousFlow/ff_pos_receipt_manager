from datetime import timedelta

from odoo import fields, models


class FlousFlowPrintDevice(models.Model):
    _name = "flousflow.print.device"
    _description = "Authorized POS print device"

    token_hash = fields.Char(required=True, index=True)
    config_id = fields.Many2one("pos.config", required=True, ondelete="cascade", index=True)
    origin = fields.Char(required=True)
    expires_at = fields.Datetime(required=True)
    last_seen = fields.Datetime()
    active = fields.Boolean(default=True)

    def is_online(self):
        self.ensure_one()
        return bool(self.active and self.expires_at > fields.Datetime.now() and
                    self.last_seen and self.last_seen > fields.Datetime.now() - timedelta(seconds=45))
