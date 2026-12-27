"""
Account-backed features, each a Flask blueprint in its own module so they stay out of app.py:

  accounts  sign-in (Supabase Auth), profiles, synced portfolio/shortlists
  billing   plans, Stripe checkout, discount and comp codes, feature gating
  ratings   public Buy/Hold/Sell calls with price targets, analyst scores, leaderboard
  theses    analysis articles: a written case published with a rating, tracking, updates, drafts
  social    comments on articles, replies, likes, follows, feeds
  images    pictures in analysis articles
  brokers   brokerage account linking (SnapTrade)
  portfolio portfolio analytics (sectors, return vs the S&P 500, dividends, risk)
  news      trending news with the member's own stocks first
  home      data for the home page's blocks: earnings calendar, stock ideas, analyst moves
  macro     countries compared on growth, prices, rates, debt, trade (the Macro page)
  screens   saved screens and new-match alerts (advanced screener)
  charts    the Technicals chart's saved drawings and price alerts
  setup     admin check of every outside service (Supabase, Stripe, domain, jobs)

app.py calls features.register(app) once.
"""
import logging

from flask import jsonify

from features.common import ApiError

log = logging.getLogger("keyn.features")


def register(app, quote=None, **helpers):
    """quote: app._quote(symbol) -> {"price": ...}, used to stamp the price on new ratings.
    helpers: other app.py functions (yahoo_get, cached, table, ...). A module gets one by declaring
    its name in upper case (QUOTE = None, YAHOO_GET = None, TABLE = None: app._screen_table)."""
    from features import accounts
    modules = [accounts]
    for name in ("billing", "ratings", "social", "images", "theses", "brokers", "ads", "portfolio", "news", "home", "macro", "screens", "charts", "setup"):
        try:
            modules.append(__import__(f"features.{name}", fromlist=["bp"]))
        except ModuleNotFoundError as e:
            if e.name != f"features.{name}":
                raise
    helpers = {"quote": quote, **helpers}
    for m in modules:
        app.register_blueprint(m.bp)
        for key, fn in helpers.items():
            if fn is not None and hasattr(m, key.upper()):
                setattr(m, key.upper(), fn)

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
