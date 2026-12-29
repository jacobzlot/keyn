"""The points behind the Keyn rating never leave the server; screens saved with them go by the rating."""
import screener_data


def table(**cols):
    return {"cols": {"symbol": ["A", "B", "C"], "keyn": [10, 8, 3], **cols}}


def test_a_filter_on_points_goes_by_the_rating():
    assert screener_data.matches([{"k": "keyn_pts", "min": 930, "max": None}], table()) == ["A"]
    assert screener_data.matches([{"k": "keyn_pts", "min": 665, "max": None}], table()) == ["A", "B"]
    assert screener_data.matches([{"k": "keyn_pts", "min": None, "max": 169}], table()) == ["C"]


def test_the_score_answer_has_no_points():
    import app
    d = app._score_data()
    sym = next(s for s, st in d["stocks"].items() if st.get("n") is not None)
    r = app.app.test_client().get("/api/score/" + sym).get_json()
    assert r["s"] == d["stocks"][sym]["s"] and r["sec"] and r["weights"]
    assert not {"n", "nr", "p", "c", "g", "points", "base"} & set(r)


def test_how_the_rating_is_made_is_not_served():
    import app
    c = app.app.test_client()
    assert [c.get(p).status_code for p in ("/docs/metrics/spec.js", "/docs/metrics/build.js", "/docs/../docs/metrics/spec.js", "/research/score/export.py")] == [404] * 4
    assert c.get("/screener-lib.js").status_code == 200
