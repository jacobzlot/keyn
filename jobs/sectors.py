"""
Each stock's sector (tickers.sector): the one its Yahoo industry belongs to, else the one of its SEC industry code
(tickers.sec_sector, from jobs/sic.py). The rule is the view ticker_sectors (migrations/045_yahoo_sectors.sql).
"""
from jobs.common import log


def update(conn):
    """Bring every stock's sector up to date; returns how many changed."""
    unknown = [r[0] for r in conn.execute(
        """SELECT DISTINCT c.yahoo_industry FROM company_text c LEFT JOIN industry_sectors s ON s.industry = c.yahoo_industry
           WHERE c.yahoo_industry IS NOT NULL AND s.industry IS NULL ORDER BY 1""")]
    if unknown:
        log(f"sectors: Yahoo industries without a sector: {', '.join(unknown)}")
    n = conn.execute("""UPDATE tickers t SET sector = v.sector FROM ticker_sectors v
                        WHERE v.symbol = t.symbol AND t.sector IS DISTINCT FROM v.sector""").rowcount
    conn.commit()
    return n
