"""
Google AdSense for free users.

Env:
  ADSENSE_CLIENT   publisher id, "ca-pub-1234567890123456". Unset = no ads anywhere.
  ADSENSE_SLOTS    ad unit ids per placement, "home=1111111111,stock=2222222222,screener=3333333333,community=4444444444".
                   A placement without a unit id uses Auto ads sizing in that spot only if ADSENSE_AUTO=1.
Placements (one per page, never inside data tables or forms):
  home       under the portfolio chart (signed in) / above the market map
  stock      under Key stats on a stock's Overview tab
  screener   under the results table
  community  in the right column of the community page
Keyn Unlocked members never see ads (partials/keyn-ads.js checks the plan). /ads.txt is served from ADSENSE_CLIENT.
"""
import os
import re

from flask import Blueprint, Response

from features import accounts

bp = Blueprint("ads", __name__)

CLIENT = os.environ.get("ADSENSE_CLIENT", "").strip()
if CLIENT and not re.fullmatch(r"ca-pub-\d{10,20}", CLIENT):
    raise RuntimeError("ADSENSE_CLIENT must look like ca-pub-1234567890123456")
SLOTS = {}
for part in os.environ.get("ADSENSE_SLOTS", "").split(","):
    k, _, v = part.partition("=")
    if k.strip() and v.strip().isdigit():
        SLOTS[k.strip()] = v.strip()
AUTO = os.environ.get("ADSENSE_AUTO", "").lower() in ("1", "true")


def _config():
    if not CLIENT:
        return {"ads": {"live": False}}
    return {"ads": {"live": True, "client": CLIENT, "slots": SLOTS, "auto": AUTO}}


accounts.CONFIG_EXTRAS.append(_config)


@bp.route("/ads.txt")
def ads_txt():
    body = f"google.com, {CLIENT.replace('ca-', '')}, DIRECT, f08c47fec0942fa0\n" if CLIENT else ""
    resp = Response(body, mimetype="text/plain")
    resp.headers["Cache-Control"] = "public, max-age=86400"
    return resp
