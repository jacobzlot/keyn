"""
Account-backed features, each a Flask blueprint in its own module so they stay out of app.py:

  accounts  sign-in (Supabase Auth), profiles, synced portfolio/shortlist
  billing   plans, Stripe checkout, discount and comp codes, feature gating
  ratings   public Buy/Hold/Sell calls with price targets, analyst scores, leaderboard
  social    posts, replies, likes, follows, feeds
  brokers   brokerage account linking (SnapTrade)
  lab       raw data tables
  screens   saved screens and new-match alerts (advanced screener)

app.py calls features.register(app) once.
"""
import logging

from flask import jsonify

from features.common import ApiError

log = logging.getLogger("keyn.features")


def register(app, quote=None, screen_table=None):
    """quote: app._quote(symbol) -> {"price": ...}, used to stamp the price on new ratings.
    screen_table: app._screen_table() -> the screener table, for saved screens' alerts."""
    from features import accounts
    modules = [accounts]
    for name in ("billing", "ratings", "social", "brokers", "lab", "ads", "screens"):
        try:
            modules.append(__import__(f"features.{name}", fromlist=["bp"]))
        except ModuleNotFoundError as e:
            if e.name != f"features.{name}":
                raise
    for m in modules:
        app.register_blueprint(m.bp)
        if hasattr(m, "QUOTE") and quote is not None:
            m.QUOTE = quote
        if hasattr(m, "TABLE") and screen_table is not None:
            m.TABLE = screen_table

    @app.errorhandler(ApiError)
    def _api_error(e):
        resp = jsonify({"error": str(e), "code": e.code, **e.extra})
        resp.status_code = e.status
        resp.headers["Cache-Control"] = "private, no-store"
        return resp

    @app.after_request
    def _security_headers(resp):
        h = resp.headers
        h.setdefault("X-Content-Type-Options", "nosniff")
        h.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        h.setdefault("X-Frame-Options", "SAMEORIGIN")
        h.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        if app.config.get("HSTS"):
            h.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
        return resp
