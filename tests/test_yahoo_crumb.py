"""Yahoo's access code (app._get_crumb): kept over restarts, and not asked for again and again when refused."""
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import app  # noqa: E402


class Reply:
    def __init__(self, status, text=""):
        self.status_code, self.text, self.ok = status, text, status < 400

    def json(self):
        return {"fine": True}


@pytest.fixture
def yahoo(monkeypatch):
    """Yahoo takes only the crumb in state["good"], and gives out the ones in state["gives"]."""
    state = {"good": "b", "gives": ["b"], "asked": 0, "saved": None}

    def get(url, **k):
        if "getcrumb" not in url:
            return Reply(404)
        state["asked"] += 1
        return Reply(200, state["gives"].pop(0)) if state["gives"] else Reply(429, "Too Many Requests")
    monkeypatch.setattr(app.http, "get", get)
    monkeypatch.setattr(app.http, "request", lambda m, u, params=None, **k: Reply(200 if (params or {}).get("crumb") == state["good"] else 401))
    monkeypatch.setattr(app.db, "enabled", lambda: True)
    monkeypatch.setattr(app, "_snapshot", lambda key: state["saved"])
    monkeypatch.setattr(app, "_persist", lambda key, ttl, value: state.update(saved=value))
    monkeypatch.setattr(app, "_crumb", {"value": None, "retry": 0.0, "loaded": False})
    app.http.cookies.clear()
    yield state
    app.http.cookies.clear()


def test_a_restart_uses_the_saved_one(yahoo):
    yahoo["saved"] = {"crumb": "b", "cookies": [["A3", "x", ".yahoo.com", "/"]]}
    assert app.yahoo_get("/v7", crumb=True) == {"fine": True}
    assert yahoo["asked"] == 0 and app.http.cookies.get("A3") == "x"


def test_an_old_saved_one_is_replaced_and_saved(yahoo):
    yahoo["saved"] = {"crumb": "a", "cookies": []}
    assert app.yahoo_get("/v7", crumb=True) == {"fine": True}
    assert yahoo["asked"] == 1 and yahoo["saved"]["crumb"] == "b"


def test_requests_turned_down_together_ask_once(yahoo):
    app._crumb.update(value="a", loaded=True)
    assert [app._get_crumb(refused="a") for _ in range(5)] == ["b"] * 5 and yahoo["asked"] == 1


def test_no_more_asking_for_a_minute_after_a_refusal(yahoo):
    yahoo["gives"] = []
    for _ in range(5):
        with pytest.raises(app.UpstreamError):
            app.yahoo_get("/v7", crumb=True)
    assert yahoo["asked"] == 1
    yahoo["gives"], app._crumb["retry"] = ["b"], 0.0
    assert app.yahoo_get("/v7", crumb=True) == {"fine": True}
