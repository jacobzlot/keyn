"""Bulls say / Bears say: what is read from a filing, and which points are thrown away."""
import types

import pytest

from research.cases import write
from research.cases.check import borne_out, check
from research.cases.gather import attachments, clip, lines, past_cover, section

DOC = {"id": "D1", "what": "results", "form": "8-K", "day": "2026-11-05", "url": "https://www.sec.gov/x",
       "text": "We have signed contracts worth $20.3 billion, of which $9.6 billion is with Microsoft.\nTotal debt 4,150 3,020\nOur share count rose to 381 million, up 48%."}


def point(**kw):
    return {"lead": "Microsoft has already signed", "text": "Signed contracts are worth $20.3 billion.", "doc": "D1",
            "quotes": ["We have signed contracts worth $20.3 billion, of which $9.6 billion is with Microsoft."], **kw}


def dropped(p):
    return check({"bulls": [p], "bears": []}, [DOC])[1]


def test_a_point_the_paper_bears_out_is_kept():
    kept, out = check({"bulls": [point()], "bears": []}, [DOC])
    assert not out and kept["bulls"][0]["url"] == DOC["url"] and kept["bears"] == []


@pytest.mark.parametrize("bad, why", [
    (dict(quotes=["We have signed contracts worth $30 billion with Microsoft."]), "quote not in the paper"),
    (dict(text="Signed contracts are worth $21 billion."), "a figure isn't in the quotes"),
    (dict(doc="D9"), "names a paper we didn't give"),
    (dict(quotes=[]), "rests on nothing"),
    (dict(lead="x" * 61), "too long"),
])
def test_points_that_are_thrown_away(bad, why):
    assert dropped(point(**bad))[0][2] == why


@pytest.mark.parametrize("said, quote, ok", [
    ("$4.2 billion of debt", "Total debt 4,150 3,020", True),      # a table in millions, rounded
    ("$4.3 billion of debt", "Total debt 4,150 3,020", False),
    ("up 48%", "up 48 percent", True),
    ("up 48%", "up 47.6%", True),
    ("48 stores", "up 48%", False),
    ("about $20 billion", "worth $20,300 million", True),
    ("3 plants", "three plants", True),
    ("381 million shares", "381 million", True),
    ("381 billion shares", "381 million", False),
])
def test_figures(said, quote, ok):
    assert borne_out(said, quote) is ok


def test_curly_quotes_and_dashes_in_a_filing_still_match():
    d = {**DOC, "text": "The Company\u2019s plant \u2014 its largest \u2014 stays closed."}
    p = point(lead="The largest plant is still shut", text="No date is set.", quotes=["The Company's plant - its largest - stays closed."])
    assert not check({"bulls": [], "bears": [p]}, [d])[1]


def test_a_filing_becomes_lines():
    got = lines("<style>p{}</style><p>Sales&nbsp;rose <b>5%</b></p><table><tr><td>Debt</td><td>4,150</td></tr></table>")
    assert got == ["Sales rose 5%", "Debt 4,150"]
    assert clip(["aaaa", "bbbb", "cccc"], 11) == "aaaa\nbbbb"


def test_the_section_is_not_the_line_in_the_contents():
    rows = ["Item 1A. Risk Factors", "Item 1B. Unresolved", "Item 1A. Risk Factors", "We may run out of cash.", "We depend on one customer.", "Item 1B. Unresolved"]
    assert section(rows, r"(item\s*1a\.?\s*)?risk factors", r"item\s*1b") == ["We may run out of cash.", "We depend on one customer."]


def test_a_heading_with_a_colon_and_a_cover_page():
    assert section(["Item 2: Management's Discussion and Analysis", "Rent rose.", "Item 3: Market risk"], r"(item\s*2[.:]?\s*)?management.s discussion and analysis", r"item\s*3\b") == ["Rent rose."]
    assert past_cover(["FORM 8-K", "Item 1.01 Entry", "We signed."]) == ["Item 1.01 Entry", "We signed."] and past_cover(["A letter"]) == ["A letter"]


def test_one_enormous_line_is_cut_at_a_sentence():
    assert clip(["Sales rose. " * 400], 2000).endswith("rose.") and len(clip(["Sales rose. " * 400], 2000)) <= 2000


def test_attachments():
    page = '<tr><td>2</td><td>RELEASE</td><td><a href="/Archives/edgar/data/1/2/ex991.htm">ex991.htm</a></td><td>EX-99.1</td><td>9</td></tr>'
    assert attachments(page) == [("EX-99.1", "ex991.htm")]


class Api:
    def __init__(self, tokens):
        self.sent = None
        self.messages = types.SimpleNamespace(count_tokens=lambda **k: types.SimpleNamespace(input_tokens=tokens), batches=self)

    def create(self, requests):
        self.sent = requests
        return types.SimpleNamespace(id="msgbatch_1")


FOUND = {"IREN": {"cik": 1, "name": "IREN", "docs": [DOC]}}


def test_a_run_that_could_cost_too_much_sends_nothing():
    api = Api(4_000_000)
    with pytest.raises(SystemExit):
        write.submit(api, FOUND)
    assert api.sent is None
    api = Api(40_000)
    assert write.submit(api, FOUND) == "msgbatch_1" and len(api.sent) == len(write.MODELS)


def test_only_the_projects_own_key_is_used(monkeypatch):
    pytest.importorskip("anthropic")
    monkeypatch.delenv("KEYN_AI_KEY", raising=False)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "someone-elses")
    with pytest.raises(SystemExit):
        write.client()
    monkeypatch.setenv("KEYN_AI_KEY", "mine")
    assert write.client().api_key == "mine"
