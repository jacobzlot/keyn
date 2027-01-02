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
    (dict(text="Signed contracts run to 2031."), "a year isn't in the paper"),
    (dict(text="Contracts are worth $2,031 million."), "a figure isn't in the quotes"),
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
    ("$7.3 billion, up 78%", "Data Center and AI (DCAI) 7.3 up 78%", True),   # a table in billions
    ("its 14A process", "such technologies", True),                            # a name, not a figure
    ("grew 6x", "up 6x", True),
    ("grew 6x", "up 5x", False),
])
def test_figures(said, quote, ok):
    assert borne_out(said, quote) is ok


def test_a_year_and_a_row_of_a_table_hold():
    assert not dropped(point(text="Signed contracts were worth $20.3 billion on September 30, 2026."))
    assert not dropped(point(lead="Debt has gone up", text="Debt rose to $4,150 million from $3,020 million.", quotes=["Total debt 4,150 3,020"]))
    # a made-up passage can't carry a figure, even next to a real one
    assert dropped(point(text="Contracts are worth $30 billion.", quotes=[*point()["quotes"], "Contracts are worth $30 billion in all."]))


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


def reply(key, text, stop="end_turn", kind="succeeded"):
    m = types.SimpleNamespace(stop_reason=stop, content=[types.SimpleNamespace(type="text", text=text)], usage=types.SimpleNamespace(input_tokens=1_000_000, output_tokens=0))
    return types.SimpleNamespace(custom_id=key, result=types.SimpleNamespace(type=kind, message=m))


def test_unusable_answers_are_reported_and_the_rest_checked(tmp_path, monkeypatch):
    monkeypatch.setattr(write, "OUT", tmp_path)
    good = write.json.dumps({"bulls": [point()], "bears": [point(quotes=["made up words, not in there"])]})
    api = Api(1)
    api.results = lambda batch: [reply("IREN-sonnet", good), reply("IREN-haiku", "{", stop="max_tokens"), reply("NKE-haiku", "", kind="errored")]
    sides, report = write.collect(api, "msgbatch_1", FOUND)
    assert len(sides["sonnet"]["IREN"]["bulls"]) == 1 and sides["sonnet"]["IREN"]["bears"] == [] and not sides["haiku"]
    text = "\n".join(report)
    assert "max_tokens" in text and "NKE-haiku: errored" in text and "sonnet: $1.000" in text


def test_the_editor_gets_the_draft_and_only_the_drafts_model():
    api = Api(40_000)
    write.submit(api, FOUND, {"IREN-sonnet": {"bulls": [point()], "bears": []}})
    assert [q["custom_id"] for q in api.sent] == ["IREN-sonnet"]
    q = api.sent[0]["params"]
    assert q["system"] == write.EDITOR and "<draft>" in q["messages"][0]["content"]


def test_a_comparison_can_quote_a_second_paper_but_not_only_that():
    other = {**DOC, "id": "D2", "text": "In July the forecast for the full year was $3 billion."}
    p = point(text="Signed contracts are worth $20.3 billion, against a $3 billion forecast.", quotes=[*point()["quotes"], other["text"]])
    assert not check({"bulls": [p], "bears": []}, [DOC, other])[1]
    assert check({"bulls": [point(quotes=[other["text"]], text="Forecast $3 billion.")], "bears": []}, [DOC, other])[1]


def test_excerpts_keep_the_marked_lines_whole_enough_to_quote():
    from research.cases import cheap
    far = "\n".join(f"Filler line number {i} about nothing much." for i in range(2000))
    d = {**DOC, "text": DOC["text"] + "\n" + far + "\nThe plant in Texas lost its permit in October.\nA court hears the case in March."}
    cut = cheap.excerpts([d], [{"subject": "permit", "side": "bear", "passages": ["The plant in Texas lost its permit", "made up"]}])
    text = cut[0]["text"]
    assert "lost its permit in October." in text and "A court hears the case" in text and "$20.3 billion" in text
    assert len(text) < cheap.ROOM and "number 900" not in text
    for x in text.split("\n"):
        assert x in d["text"]


def test_the_cheap_way_stops_at_its_budget(monkeypatch):
    from research.cases import cheap
    api = Api(40_000_000)
    out, report = cheap.run(api, FOUND, {"IREN": {"bulls": [point()], "bears": []}})
    assert api.sent is None and out["mixed"] == {} and "not sent" in report[0]


def test_haiku_cards_need_their_reason_in_the_papers():
    from research.cases import haiku
    docs = [{**DOC, "text": "Revenue fell to $1,014 million in the quarter.\nThe decrease was primarily due to lower prices in China."}]
    card = {"id": "bears1", "measures": "", "against": "", "cause": "", "verdict": "right", "lead": "Sales are falling.", "doc": docs[0]["id"],
            "text": "Sales fell to $1,014 million because prices dropped in China.", "quotes": ["Revenue fell to $1,014 million in the quarter."]}
    where = {"bears1": "bears"}
    assert haiku.final([card], where, docs)[1][0][2] == "gives a reason the papers don't"
    told = {**card, "cause": "The decrease was primarily due to lower prices in China."}
    sides, gone = haiku.final([told], where, docs)
    assert not gone and sides["bears"][0]["lead"] == "Sales are falling" and "$1.0 billion" in sides["bears"][0]["text"]
    kept, dropped = check(sides, docs)
    assert len(kept["bears"]) == 1 and not dropped
    assert haiku.final([{**told, "verdict": "drop"}], where, docs)[1]


def test_haiku_writes_amounts_the_way_people_read_them():
    from research.cases import haiku
    assert haiku.tidy("from $60,573 thousand to $999.6 million and $20.3 billion") == "from $61 million to $1.0 billion and $20.3 billion"
    assert haiku.notes({"lead": "ARR rose 5% to $3 billion", "text": "The papers give no reason."}) == ["hard word: arr", "more than one figure in the lead", "mentions the papers"]


def test_haiku_stops_at_its_budget():
    from research.cases import haiku
    api = Api(200_000_000)
    out, report = haiku.run(api, FOUND)
    assert api.sent is None and out["haiku3"] == {} and "not sent" in report[0]
