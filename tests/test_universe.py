"""Which listings the site keeps (jobs/universe.py)."""
import pytest

from jobs import universe


@pytest.mark.parametrize("symbol,name,shown", [
    ("ET", "Energy Transfer LP Common Units", "Energy Transfer LP"),
    ("MPLX", "MPLX LP Common Units Representing Limited Partner Interests", "MPLX LP"),
    ("ITUB", "Itau Unibanco Banco Holding SA American Depositary Shares (Each repstg 500 Preferred shares)", "Itau Unibanco Banco Holding SA"),
    ("AMX", "America Movil, S.A.B. de C.V. American Depositary Shares (each representing the right to receive twenty (20) Series B Shares", "America Movil, S.A.B. de C.V."),
    ("PFBC", "Preferred Bank - Common Stock", "Preferred Bank"),
    ("AAPL", "Apple Inc. - Common Stock", "Apple Inc."),
])
def test_shares_are_kept(symbol, name, shown):
    assert universe._keep(symbol, name, "N") and universe._clean_name(name) == shown


@pytest.mark.parametrize("symbol,name", [
    ("AAC-U", "Ares Acquisition Corporation III Units, each consisting of one Class A ordinary share and one-tenth of one redeemable warrant"),
    ("IQMXW", "IQM Quantum Computers Oyj - Warrants to purchase American Depositary Shares"),
    ("NVA-W", "Nova Minerals Corp Warrants to Purchase Common Stock"),
    ("HAVAR", "Harvard Ave Acquisition Corporation - Rights that convert on a 1/10th of 1 basis to Class A ordinary Shares"),
    ("ACGLO", "Arch Capital Group Ltd. - Depositary Shares Each Representing 1/1,000th Interest in a Share of 5.45% Non-Cumulative Preferred Shares"),
    ("ADAMG", "Adamas Trust, Inc. - 9.125% Senior Notes Due 2030"),
])
def test_warrants_units_and_notes_are_not(symbol, name):
    assert not universe._keep(symbol, name, "N")
