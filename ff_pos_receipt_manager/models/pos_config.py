import math

from odoo import api, fields, models, _
from odoo.exceptions import ValidationError


class PosConfig(models.Model):
    _inherit = "pos.config"

    ff_full_pos_catalog = fields.Boolean(
        string="Load full POS catalog",
        help="Include all eligible products at startup. Large catalogs require more device storage and memory.",
    )

    def _get_limited_product_count(self):
        # Odoo passes this parameter to PostgreSQL LIMIT. NULL removes only
        # the count limit, preserving the POS domain and access rules.
        return None if self.ff_full_pos_catalog else super()._get_limited_product_count()

    def ff_catalog_snapshot(self):
        self.ensure_one()
        self.check_access("read")
        if not self.env.user.has_group("point_of_sale.group_pos_user"):
            return False
        templates = self.env["product.template"]
        domain = templates._load_pos_data_domain({"pos.config": self})
        products = self.env["product.product"].search([
            ("product_tmpl_id", "in", templates.search(domain).ids),
        ])
        return [(product.id, product.barcode) for product in products]

    ff_receipt_manager_enabled = fields.Boolean(
        string="Enable Receipt Manager", default=True,
        help="Apply the configured receipt layout to POS receipt output.",
    )
    ff_receipt_print_mode = fields.Selection(
        [("browser", "Browser Print"), ("native", "Native Odoo Printer"), ("raw_api", "FlousFlow ESC/POS API")],
        string="Printing Method", default="browser", required=True,
    )
    ff_raw_api_url = fields.Char(
        string="FlousFlow API URL", default="http://127.0.0.1:8765/print/raw",
        help="Loopback URL exposed by FlousFlow Print on the same Android device.",
    )
    ff_raw_api_token = fields.Char(
        string="FlousFlow Bearer Token", copy=False,
        help="Token displayed by the FlousFlow Print Android app.",
    )
    ff_raw_printer_address = fields.Char(
        string="Bluetooth Printer Address",
        help="Must match the printer address saved in FlousFlow Print.",
    )
    ff_receipt_paper_size = fields.Selection(
        [("58", "58mm"), ("80", "80mm"), ("112", "112mm"), ("custom", "Custom")],
        string="Paper Width", default="80", required=True,
    )
    ff_receipt_custom_width_mm = fields.Float(string="Custom Width (mm)", digits=(16, 2))
    ff_receipt_margin_left_mm = fields.Float(
        string="Left Margin (mm)", default=2.0, digits=(16, 2), required=True,
    )
    ff_receipt_margin_right_mm = fields.Float(
        string="Right Margin (mm)", default=2.0, digits=(16, 2), required=True,
    )
    ff_receipt_font_profile = fields.Selection(
        [("small", "Small"), ("normal", "Normal"), ("large", "Large")],
        string="Font Profile", default="normal", required=True,
    )
    ff_receipt_table_borders = fields.Boolean(string="Show table borders", default=True)
    ff_receipt_show_logo = fields.Boolean(string="Show receipt logo", default=True)
    ff_receipt_show_qr = fields.Boolean(string="Show receipt QR", default=False)
    ff_receipt_table_direction = fields.Selection(
        [("rtl", "Product on right"), ("ltr", "Product on left")], default="rtl", required=True,
        string="Table direction",
    )
    ff_receipt_name_width = fields.Integer(string="Product column %", default=49, required=True)
    ff_receipt_qty_width = fields.Integer(string="Quantity column %", default=13, required=True)
    ff_receipt_price_width = fields.Integer(string="Price column %", default=19, required=True)

    @api.constrains("ff_receipt_name_width", "ff_receipt_qty_width", "ff_receipt_price_width")
    def _check_receipt_columns(self):
        for config in self:
            widths = (config.ff_receipt_name_width, config.ff_receipt_qty_width, config.ff_receipt_price_width)
            if min(widths) < 10 or sum(widths) > 90:
                raise ValidationError(_("Each column must be at least 10%% and their sum at most 90%%. The remaining width is used for the total."))
    ff_receipt_printable_width_mm = fields.Float(
        string="Printer Printable Width (mm)", digits=(16, 2),
        help="Optional usable printhead width. Leave empty to use paper width minus margins.",
    )

    @api.constrains(
        "ff_receipt_paper_size", "ff_receipt_custom_width_mm",
        "ff_receipt_margin_left_mm", "ff_receipt_margin_right_mm",
        "ff_receipt_printable_width_mm",
    )
    def _check_receipt_dimensions(self):
        for config in self:
            margins = config.ff_receipt_margin_left_mm + config.ff_receipt_margin_right_mm
            if not all(math.isfinite(value) for value in (
                config.ff_receipt_margin_left_mm,
                config.ff_receipt_margin_right_mm,
                config.ff_receipt_custom_width_mm,
                config.ff_receipt_printable_width_mm,
            )):
                raise ValidationError(_("Receipt dimensions must be finite numbers."))
            if config.ff_receipt_margin_left_mm < 0 or config.ff_receipt_margin_right_mm < 0:
                raise ValidationError(_("Receipt margins cannot be negative."))
            paper_width = config._ff_receipt_paper_width()
            if paper_width <= 0:
                raise ValidationError(_("Receipt paper width must be positive."))
            if margins >= paper_width:
                raise ValidationError(_("Receipt margins must leave a positive content width."))
            if config.ff_receipt_printable_width_mm and not 1 <= config.ff_receipt_printable_width_mm <= paper_width:
                raise ValidationError(_("Printable width must be between 1mm and the paper width."))

    def _ff_receipt_paper_width(self):
        self.ensure_one()
        if self.ff_receipt_paper_size == "custom":
            width = self.ff_receipt_custom_width_mm
            if not 40 <= width <= 210:
                raise ValidationError(_("Custom receipt width must be between 40mm and 210mm."))
            return width
        return float(self.ff_receipt_paper_size)

    # Odoo 20's pos.config inherits the standard POS loader's empty field list,
    # meaning all readable fields and all standard relations. Do not turn that
    # sentinel into an explicit allowlist: it removes fields needed by core
    # opening, payment, printer and other installed POS features. The stored
    # receipt fields are already included by the standard loader.
