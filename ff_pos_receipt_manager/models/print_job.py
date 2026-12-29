from odoo import fields, models


class FlousFlowPrintJob(models.TransientModel):
    _name = "flousflow.print.job"
    _description = "Temporary mobile print job"
    _transient_max_hours = 1

    token_hash = fields.Char(required=True, index=True)
    config_id = fields.Many2one("pos.config", required=True, ondelete="cascade")
    origin = fields.Char(required=True)
    request_id = fields.Char(required=True)
    receipt_json = fields.Text(required=True)
    expires_at = fields.Datetime(required=True)
    state = fields.Selection([("ready", "Ready"), ("claimed", "Claimed"),
                              ("sent", "Sent"), ("unknown", "Unknown")], default="ready", required=True)

