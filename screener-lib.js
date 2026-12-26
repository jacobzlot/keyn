// Shared by screener.html (screen gallery) and screen.html (one screen):
// the column catalog, Keyn's ready-made screens, filtering, formatting and saved screens.
(function () {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ── Ratings and grades ──
  const LABELS = ['Strong Buy', 'Buy', 'Hold', 'Sell', 'Strong Sell'];
  const LABEL_CLS = { 'Strong Buy': 'sb', 'Buy': 'b', 'Hold': 'h', 'Sell': 's', 'Strong Sell': 'ss' };
  const keynLabel = s => s <= 2 ? 'Strong Sell' : s === 3 ? 'Sell' : s <= 7 ? 'Hold' : s === 8 ? 'Buy' : 'Strong Buy';
  const fiveLabel = r => r < 1.5 ? 'Strong Sell' : r < 2.5 ? 'Sell' : r < 3.5 ? 'Hold' : r < 4.5 ? 'Buy' : 'Strong Buy';
  const GRADES = ['F', 'D-', 'D', 'D+', 'C-', 'C', 'C+', 'B-', 'B', 'B+', 'A-', 'A', 'A+'];
  const grade = p => GRADES[Math.min(12, Math.floor(p * 13))];
  const CAPS = { mega: 'Mega', large: 'Large', mid: 'Mid', small: 'Small', micro: 'Micro', nano: 'Nano' };
  const CAP_TIP = { mega: '$200B+', large: '$10B–200B', mid: '$2B–10B', small: '$300M–2B', micro: '$50M–300M', nano: 'Under $50M' };
  const MOAT_LEVELS = ['Wide', 'Narrow', 'Thin', 'None'];
  const TRENDS = { 1: 'Uptrend', 0: 'Mixed', '-1': 'Downtrend' };

  // ── Column catalog ──
  // key: [label, category, format, description, default sort dir]
  // formats: text | cap | big (dollars) | price | pct | chg (signed %) | pts (signed points) | x (multiple)
  //          n (count) | sn (signed count) | yrs | yrs1 | of5 | vol (shares) | ratio | keyn | five | grade | moat | tag | date | trend
  const M = {
    val_view:      ['Valuation', 'At a Glance', 'tag', 'Cheap to Expensive against its own sector: the Valuation Grade in plain words. Describes price, not future return.', 'desc'],
    growth_view:   ['Growth', 'At a Glance', 'tag', 'Hypergrowth (40%+), Fast (15%+), Steady (5%+), Slow or Shrinking: average of last year’s and 3-year sales growth.', 'desc'],
    profitable:    ['Profitable', 'At a Glance', 'tag', 'Yes when net income over the last 12 months is above zero.', 'desc'],
    health:        ['Financial Health', 'At a Glance', 'tag', 'Strong to Distressed, from debt against earnings, interest cover, liquidity, cash flow and profit record.', 'desc'],
    risk:          ['Risk', 'At a Glance', 'tag', 'Low to Very high, from price swings, financial health, losses, steadiness of sales, customer reliance and short interest.', 'asc'],
    fail_risk:     ['Failure Risk', 'At a Glance', 'tag', 'Low to Very high: the Keyn model’s chance the company is delisted for bankruptcy or failing exchange rules within a year, learned from every US stock delisted since 2010.', 'asc'],
    mgmt:          ['Capital Allocation', 'At a Glance', 'tag', 'How well management uses shareholders’ money: returns on capital and their trend, share count, cash behind profit, insider buying, debt.', 'desc'],
    resilience:    ['Demand Resilience', 'At a Glance', 'tag', 'Resilient, Cyclical or Highly cyclical, from sales in the 2008–09 and 2020 recessions.', 'desc'],
    concentration: ['Customer Concentration', 'At a Glance', 'tag', 'Diversified when no customer is 10%+ of sales, Concentrated when one is 25%+, from the annual report.', 'desc'],
    div_status:    ['Dividend Status', 'At a Glance', 'tag', 'Grower (10+ years, rising), Established (5+ years), Starter, Cut, or None.', 'desc'],

    health_score:  ['Health Score', 'Keyn Formulas', 'n', 'The 0–100 score behind Financial Health. Higher is safer.', 'desc'],
    risk_score:    ['Risk Score', 'Keyn Formulas', 'n', 'The 0–100 score behind Risk. Higher is riskier.', 'asc'],
    mgmt_score:    ['Capital Allocation Score', 'Keyn Formulas', 'n', 'The 0–100 score behind Capital Allocation.', 'desc'],
    quality_value: ['Quality + Value Score', 'Keyn Formulas', 'n', '0–100: average percentile on earnings yield (EBIT / EV) and return on invested capital. Good businesses at cheap prices.', 'desc'],
    rps_3y:        ['Revenue per Share Growth 3Y', 'Keyn Formulas', 'chg', 'Yearly sales growth per share over 3 years: growth after dilution or buybacks.', 'desc'],
    gevs:          ['Growth-Adjusted EV/Sales', 'Keyn Formulas', 'ratio', 'EV / Sales divided by revenue growth (in %). Like PEG, for sales. Lower is cheaper for the growth.', 'asc'],
    ret_risk:      ['Return per Unit of Risk', 'Keyn Formulas', 'ratio', '1-year price return divided by 1-year volatility.', 'desc'],
    net_cash_pct:  ['Net Cash % of Market Cap', 'Keyn Formulas', 'pct', 'Cash minus debt as a share of market cap. Negative means net debt.', 'desc'],
    adj_fcf_yield: ['Dilution-Adjusted FCF Yield', 'Keyn Formulas', 'pct', 'FCF yield minus last year’s growth in share count. Stock paid to staff is a real cost that free cash flow leaves out.', 'desc'],
    ins_cap:       ['Insider Buying % of Cap', 'Keyn Formulas', 'pct', 'Insider net buying over 90 days as a share of market cap, so a $1M buy at a small company counts more than at a giant.', 'desc'],
    net_rev:       ['Net Estimate Revisions', 'Keyn Formulas', 'pct', 'Analysts raising this year’s EPS estimate minus those cutting it in 30 days, as a share of all analysts.', 'desc'],

    keyn:          ['Keyn Rating', 'Ratings', 'keyn', 'Our 1–10 rating from sections of data points scored against peers: valuation, profitability, momentum, capital allocation, financial health, growth and analysts’ estimate revisions. Top and bottom 2% score 10 or 1.', 'desc'],
    keyn_pts:      ['Keyn Points', 'Ratings', 'n', 'The 0–1,000 score behind the Keyn Rating. It carries over from day to day and moves with news, not a quiet day’s noise. 980+ is a 10, 930+ a 9, 830+ an 8; under 170 is a Sell.', 'desc'],
    technical:     ['Technical Rating', 'Ratings', 'five', 'Trend, momentum and nearness to the 52-week high compared with the S&P 500, on a 1–5 scale.', 'desc'],
    wall_street:   ['Wall Street Rating', 'Ratings', 'five', 'Average brokerage analyst rating, on a 1–5 scale.', 'desc'],
    analysts:      ['Analysts', 'Analysts & Earnings', 'n', 'Number of analysts covering the stock.', 'desc'],
    upside:        ['Price Target Upside', 'Analysts & Earnings', 'chg', 'Average analyst price target against today’s price.', 'desc'],
    valuation:     ['Valuation Grade', 'Ratings', 'grade', 'How cheap the stock is against others in its sector.', 'desc'],
    growth:        ['Growth Grade', 'Ratings', 'grade', 'Sales and earnings growth and earnings surprises against its sector.', 'desc'],
    profitability: ['Profitability Grade', 'Ratings', 'grade', 'Returns and margins against its sector.', 'desc'],
    momentum:      ['Momentum Grade', 'Ratings', 'grade', 'Price performance over the past year against its sector.', 'desc'],
    revisions:     ['Revisions Grade', 'Ratings', 'grade', 'Recent changes to analyst estimates against its sector.', 'desc'],
    eps_up:        ['Estimates Raised (30D)', 'Analysts & Earnings', 'n', 'Analysts who raised this year’s EPS estimate in the last 30 days.', 'desc'],
    eps_down:      ['Estimates Cut (30D)', 'Analysts & Earnings', 'n', 'Analysts who cut this year’s EPS estimate in the last 30 days.', 'asc'],
    eps_rev:       ['EPS Estimate Change (90D)', 'Analysts & Earnings', 'chg', 'Change in the average EPS estimate for next fiscal year over 90 days.', 'desc'],
    target_chg:    ['Price Target Change (90D)', 'Analysts & Earnings', 'chg', 'Change in the average analyst price target over the last 90 days.', 'desc'],
    net_upgrades:  ['Net Upgrades (90D)', 'Analysts & Earnings', 'sn', 'Wall Street rating upgrades minus downgrades in the last 90 days.', 'desc'],
    top_rating:    ['Top Analysts Rating', 'Analysts & Earnings', 'five', 'Average latest rating from the Wall Street firms with the best track records (a K score of 70 or more on the analyst leaderboard), last 12 months, on a 1–5 scale.', 'desc'],
    top_count:     ['Top Analysts Count', 'Analysts & Earnings', 'n', 'How many top Wall Street firms (a K score of 70 or more) rated the stock in the last 12 months.', 'desc'],
    top_target:    ['Top Analysts Price Target', 'Analysts & Earnings', 'price', 'Average latest price target from the top-rated firms.', 'desc'],
    top_upside:    ['Top Analysts Upside', 'Analysts & Earnings', 'chg', 'Top analysts’ average price target against today’s price.', 'desc'],

    sector:        ['Sector', 'Company', 'text', 'Broad sector the company belongs to.', 'asc'],
    industry:      ['Industry', 'Company', 'text', 'Industry, from the SEC filing code.', 'asc'],
    exchange:      ['Exchange', 'Company', 'text', 'Where the stock is listed.', 'asc'],
    cap:           ['Size', 'Company', 'cap', 'Size group by market value.', 'desc'],
    market_cap:    ['Market Cap', 'Company', 'big', 'Total value of all shares.', 'desc'],
    ev:            ['Enterprise Value', 'Company', 'big', 'Market cap plus debt, minus cash.', 'desc'],
    shares_out:    ['Shares Outstanding', 'Ownership & Shorts', 'vol', 'Shares the company has issued.', 'desc'],
    phase:         ['Phase', 'Company', 'tag', 'Where the company is in its life: from startup and hypergrowth to mature or declining, from its last 3 years of results.', 'asc'],
    earnings_at:   ['Next Earnings Date', 'Analysts & Earnings', 'date', 'Date of the next earnings report.', 'asc'],

    revenue:       ['Revenue', 'Financials', 'big', 'Sales over the last 12 months.', 'desc'],
    net_income:    ['Net Income', 'Financials', 'big', 'Profit over the last 12 months.', 'desc'],
    fcf:           ['Free Cash Flow', 'Financials', 'big', 'Cash from operations minus capital spending, last 12 months.', 'desc'],
    ebitda:        ['EBITDA', 'Financials', 'big', 'Earnings before interest, tax, depreciation and amortization, last 12 months.', 'desc'],
    gross_margin:  ['Gross Margin', 'Profitability', 'pct', 'Sales left after the direct cost of what was sold.', 'desc'],
    op_margin:     ['Operating Margin', 'Profitability', 'pct', 'Sales left after all running costs.', 'desc'],
    net_margin:    ['Net Margin', 'Profitability', 'pct', 'Sales left as profit.', 'desc'],
    fcf_margin:    ['FCF Margin', 'Profitability', 'pct', 'Sales left as free cash flow.', 'desc'],
    roic:          ['Return on Invested Capital', 'Profitability', 'pct', 'After-tax operating profit over the money tied up in the business, last fiscal year. Not shown for banks and insurers.', 'desc'],
    roe:           ['Return on Equity', 'Profitability', 'pct', 'Profit over shareholders’ equity.', 'desc'],
    roa:           ['Return on Assets', 'Profitability', 'pct', 'Profit over total assets.', 'desc'],
    profit_years:  ['Profitable Years (of 5)', 'Profitability', 'of5', 'Years with a profit out of the last 5.', 'desc'],
    fcf_conv:      ['Cash Conversion', 'Profitability', 'pct', 'Free cash flow over net income. Above 100% means profits arrive as cash.', 'desc'],
    rnd_pct:       ['R&D % of Revenue', 'Profitability', 'pct', 'Research and development spending as a share of sales, last fiscal year.', 'desc'],
    sga_pct:       ['SG&A % of Revenue', 'Profitability', 'pct', 'Selling, general and admin costs as a share of sales, last fiscal year.', 'asc'],

    debt:          ['Total Debt', 'Balance Sheet', 'big', 'All borrowings.', 'asc'],
    cash:          ['Cash & Equivalents', 'Balance Sheet', 'big', 'Cash and cash equivalents.', 'desc'],
    net_debt:      ['Net Debt', 'Balance Sheet', 'big', 'Debt minus cash. Negative means more cash than debt.', 'asc'],
    de:            ['Debt / Equity', 'Balance Sheet', 'ratio', 'Debt over shareholders’ equity.', 'asc'],
    current_ratio: ['Current Ratio', 'Balance Sheet', 'ratio', 'Short-term assets over short-term liabilities.', 'desc'],
    debt_ebitda:   ['Debt / EBITDA', 'Balance Sheet', 'x', 'Years of EBITDA it would take to repay debt.', 'asc'],
    int_cover:     ['Interest Coverage', 'Balance Sheet', 'x', 'Operating profit over interest expense.', 'desc'],
    cash_runway:   ['Cash Runway', 'Balance Sheet', 'yrs1', 'For companies burning cash: years until the cash runs out at the last 12 months’ rate.', 'desc'],

    rev_growth:    ['Revenue Growth', 'Growth', 'chg', 'Last 12 months of sales against the 12 before.', 'desc'],
    rev_fwd:       ['Revenue Growth This Year (Est.)', 'Analysts & Earnings', 'chg', 'Analysts’ expected sales growth this fiscal year.', 'desc'],
    rev_3y:        ['Revenue Growth 3Y', 'Growth', 'chg', 'Yearly sales growth over 3 years.', 'desc'],
    rev_5y:        ['Revenue Growth 5Y', 'Growth', 'chg', 'Yearly sales growth over 5 years.', 'desc'],
    rev_streak:    ['Revenue Growth Years', 'Growth', 'yrs', 'Years in a row that sales grew.', 'desc'],
    gp_growth:     ['Gross Profit Growth', 'Growth', 'chg', 'Gross profit in the last fiscal year against the year before.', 'desc'],
    eps_growth:    ['EPS Growth', 'Growth', 'chg', 'Last 12 months of earnings per share against the 12 before.', 'desc'],
    eps_fwd:       ['EPS Growth This Year (Est.)', 'Analysts & Earnings', 'chg', 'Analysts’ expected earnings growth this fiscal year.', 'desc'],
    eps_3y:        ['EPS Growth 3Y', 'Growth', 'chg', 'Yearly earnings per share growth over 3 years.', 'desc'],
    fcf_3y:        ['FCF Growth 3Y', 'Growth', 'chg', 'Yearly free cash flow growth over 3 years.', 'desc'],
    rule40:        ['Rule of 40', 'Growth', 'pct', 'Revenue growth plus FCF margin. 40% or more is the classic bar for a healthy growth company.', 'desc'],
    gm_trend:      ['Gross Margin Trend', 'Growth', 'pts', 'Change in gross margin over 3 years, in percentage points.', 'desc'],

    pe_ttm:        ['P/E', 'Valuation', 'x', 'Price over the last 12 months of earnings per share.', 'asc'],
    pe_fwd:        ['Forward P/E', 'Valuation', 'x', 'Price over next year’s expected earnings per share.', 'asc'],
    pe_adj:        ['Adjusted P/E', 'Valuation', 'x', 'Price over adjusted EPS of the last 4 quarters (one-off gains and charges left out, as analysts count it).', 'asc'],
    peg:           ['PEG', 'Valuation', 'ratio', 'P/E divided by earnings growth. Under 1 is often called cheap for its growth.', 'asc'],
    ps:            ['Price / Sales', 'Valuation', 'x', 'Market cap over the last 12 months of sales.', 'asc'],
    p_gp:          ['Price / Gross Profit', 'Valuation', 'x', 'Market cap over the last 12 months of gross profit. Fairer than P/S across business models.', 'asc'],
    pb:            ['Price / Book', 'Valuation', 'x', 'Price over book value per share.', 'asc'],
    ev_sales:      ['EV / Sales', 'Valuation', 'x', 'Enterprise value over the last 12 months of sales.', 'asc'],
    ev_ebitda:     ['EV / EBITDA', 'Valuation', 'x', 'Enterprise value over the last 12 months of EBITDA.', 'asc'],
    ev_ebit:       ['EV / EBIT', 'Valuation', 'x', 'Enterprise value over the last 12 months of operating profit.', 'asc'],
    p_fcf:         ['Price / Free Cash Flow', 'Valuation', 'x', 'Market cap over the last 12 months of free cash flow.', 'asc'],
    p_ocf:         ['Price / Operating Cash Flow', 'Valuation', 'x', 'Market cap over operating cash flow, last fiscal year.', 'asc'],
    fcf_yield:     ['FCF Yield', 'Valuation', 'pct', 'Free cash flow as a share of market cap.', 'desc'],
    earn_yield:    ['Earnings Yield', 'Valuation', 'pct', 'Earnings per share over price: the P/E flipped, so losses show too.', 'desc'],

    div_yield:     ['Dividend Yield', 'Dividends & Buybacks', 'pct', 'Yearly dividend as a share of the price.', 'desc'],
    payout:        ['Payout Ratio', 'Dividends & Buybacks', 'pct', 'Share of last year’s profit paid out as dividends.', 'asc'],
    div_3y:        ['Dividend Growth 3Y', 'Dividends & Buybacks', 'chg', 'Yearly growth of the dividend per share over 3 years.', 'desc'],
    div_5y:        ['Dividend Growth 5Y', 'Dividends & Buybacks', 'chg', 'Yearly growth of the dividend per share over 5 years.', 'desc'],
    div_years:     ['Dividend Payment Years', 'Dividends & Buybacks', 'yrs', 'Years in a row with a dividend, in SEC filings since 2009.', 'desc'],
    buyback_yield: ['Buyback Yield', 'Dividends & Buybacks', 'pct', 'Shares bought back last fiscal year as a share of market cap.', 'desc'],
    sh_yield:      ['Shareholder Yield', 'Dividends & Buybacks', 'pct', 'Dividend yield plus buyback yield: all cash handed back to owners.', 'desc'],
    shares_1y:     ['Shares Change (YoY)', 'Dividends & Buybacks', 'chg', 'Change in diluted shares over the last fiscal year. Falling means each share owns more.', 'asc'],
    shares_3y:     ['Share Count Change 3Y', 'Dividends & Buybacks', 'chg', 'Yearly change in diluted shares over 3 years.', 'asc'],

    moat:          ['Moat Score', 'Moat & Business', 'moat', 'Our 0–10 score of how lasting the company’s edge over rivals is.', 'desc'],
    moat_level:    ['Moat', 'Moat & Business', 'tag', 'Wide, Narrow, Thin or None.', 'desc'],
    moat_dir:      ['Moat Direction', 'Moat & Business', 'tag', 'Whether returns, gross margin and share of sales against the industry rose or fell over 3 years.', 'desc'],
    pricing:       ['Pricing Power', 'Moat & Business', 'tag', 'Gross margin above the industry, helped by brand spending.', 'desc'],
    cost_adv:      ['Cost Advantage', 'Moat & Business', 'tag', 'Operating margin edge over the industry beyond the gross margin.', 'desc'],
    lockin:        ['Switching Costs', 'Moat & Business', 'tag', 'Sales signed or paid ahead and sales that rarely fall: signs customers stay.', 'desc'],
    scale_adv:     ['Scale Advantage', 'Moat & Business', 'tag', 'A large share of its industry’s sales, with margins rising as it grows.', 'desc'],
    predictability: ['Revenue Predictability', 'Moat & Business', 'tag', 'How smooth sales growth and margins have been over 10 years.', 'desc'],
    recession:     ['Recession Sales Change', 'Moat & Business', 'chg', 'Worst yearly sales change in the 2008–09 and 2020 recessions.', 'desc'],
    top_customer:  ['Top Customer Share', 'Moat & Business', 'pct', 'Sales from the largest customer (or group) named in the annual report. Only shown when 10% or more.', 'asc'],

    price:         ['Price', 'Price & Volume', 'price', 'Last price.', 'desc'],
    change_pct:    ['Price Change 1D', 'Price & Volume', 'chg', 'Change since yesterday’s close.', 'desc'],
    volume:        ['Volume', 'Price & Volume', 'vol', 'Shares traded today.', 'desc'],
    avg_volume:    ['Avg Volume (3M)', 'Price & Volume', 'vol', 'Average daily shares traded over 3 months.', 'desc'],
    rel_volume:    ['Relative Volume', 'Price & Volume', 'ratio', 'Today’s volume against the 3-month average.', 'desc'],
    perf_1w:       ['Price Change 1W', 'Performance', 'chg', 'Price change over 1 week.', 'desc'],
    perf_1m:       ['Price Change 1M', 'Performance', 'chg', 'Price change over 1 month.', 'desc'],
    perf_3m:       ['Price Change 3M', 'Performance', 'chg', 'Price change over 3 months.', 'desc'],
    perf_6m:       ['Price Change 6M', 'Performance', 'chg', 'Price change over 6 months.', 'desc'],
    perf_ytd:      ['Price Change YTD', 'Performance', 'chg', 'Price change since the start of the year.', 'desc'],
    perf_1y:       ['Price Change 1Y', 'Performance', 'chg', 'Price change over 1 year.', 'desc'],
    mom_12m:       ['12M Momentum', 'Performance', 'chg', 'Price change over 12 months, leaving out the latest month.', 'desc'],
    off_high:      ['Change From 52W High', 'Performance', 'chg', 'How far the price is below its 52-week high.', 'desc'],
    range_52w:     ['Position in 52W Range', 'Performance', 'pct', 'Where the price sits between its 52-week low (0%) and high (100%).', 'desc'],
    trend:         ['Trend', 'Technicals', 'trend', 'Uptrend when price is above the 50-day average and that is above the 200-day.', 'desc'],
    vs_ma50:       ['Price vs 50-Day MA', 'Technicals', 'chg', 'Price against its 50-day moving average.', 'desc'],
    vs_ma200:      ['Price vs 200-Day MA', 'Technicals', 'chg', 'Price against its 200-day moving average.', 'desc'],
    ma50:          ['50-Day Moving Average', 'Technicals', 'price', '50-day moving average price.', 'desc'],
    ma200:         ['200-Day Moving Average', 'Technicals', 'price', '200-day moving average price.', 'desc'],

    inst_pct:      ['Institutional Ownership', 'Ownership & Shorts', 'pct', 'Share of stock held by funds filing 13F reports.', 'desc'],
    inst_holders:  ['Institutional Holders', 'Ownership & Shorts', 'n', 'Funds holding the stock in their latest 13F.', 'desc'],
    ins_net:       ['Insider Net Buying (90D)', 'Ownership & Shorts', 'big', 'Insider buys minus sells over 90 days, in dollars.', 'desc'],
    ins_buyers:    ['Insider Buys (6M)', 'Ownership & Shorts', 'n', 'Open-market insider purchases filed in the last 6 months.', 'desc'],
    short_pct:     ['Short % of Shares Out', 'Ownership & Shorts', 'pct', 'Shares sold short as a share of the float.', 'desc'],
    vol_1y:        ['Volatility (1Y)', 'Technicals', 'pct', 'Yearly volatility of daily returns.', 'asc'],

    // ── 015: the wider catalog ──
    // Price & Volume
    open:          ['Open Price', 'Price & Volume', 'price', 'Price at today’s open.', 'desc'],
    day_low:       ['Low Price', 'Price & Volume', 'price', 'Lowest price today.', 'desc'],
    day_high:      ['High Price', 'Price & Volume', 'price', 'Highest price today.', 'desc'],
    prev_close:    ['Previous Close', 'Price & Volume', 'price', 'Closing price the trading day before.', 'desc'],
    price_date:    ['Stock Price Date', 'Price & Volume', 'day', 'Trading day of the last price.', 'desc'],
    dollar_vol:    ['Dollar Volume', 'Price & Volume', 'big', 'Shares traded today times the price.', 'desc'],
    avg_volume_10d: ['Avg Volume (10D)', 'Price & Volume', 'vol', 'Average shares traded a day over the last 10 days.', 'desc'],
    pre_price:     ['Premarket Price', 'Price & Volume', 'price', 'Latest premarket trade (4:00–9:30 am ET), refreshed every 30 minutes from 7 am on weekdays. Blank if none today.', 'desc'],
    pre_chg:       ['Premarket % Change', 'Price & Volume', 'chg', 'Premarket price against the previous close.', 'desc'],
    pre_close:     ['Premarket Close', 'Price & Volume', 'price', 'Last premarket price before the 9:30 am open (taken at 9:27 am ET).', 'desc'],
    post_price:    ['After-Hours Price', 'Price & Volume', 'price', 'Last trade after the close (4:00–8:00 pm ET). After the evening refresh, the after-hours close.', 'desc'],
    post_chg:      ['After-Hours % Change', 'Price & Volume', 'chg', 'After-hours price against today’s close.', 'desc'],
    low_52w:       ['52-Week Low', 'Price & Volume', 'price', 'Lowest price in the last 52 weeks.', 'desc'],
    high_52w:      ['52-Week High', 'Price & Volume', 'price', 'Highest price in the last 52 weeks.', 'desc'],
    gap:           ['Day’s Gap', 'Price & Volume', 'chg', 'Today’s open against the previous close.', 'desc'],
    chg_open:      ['Change From Open', 'Price & Volume', 'chg', 'Last price against today’s open.', 'desc'],
    day_pos:       ['Position in Day’s Range', 'Price & Volume', 'pct', 'Where the last price sits between today’s low (0%) and high (100%).', 'desc'],

    // Performance
    chg_52w_low:   ['Change From 52W Low', 'Performance', 'chg', 'Last price against the 52-week low.', 'desc'],
    hi52_day:      ['52-Week High Date', 'Performance', 'day', 'Day of the 52-week high.', 'desc'],
    lo52_day:      ['52-Week Low Date', 'Performance', 'day', 'Day of the 52-week low.', 'desc'],
    ath:           ['All-Time High', 'Performance', 'price', 'Highest price ever traded, split-adjusted.', 'desc'],
    ath_chg:       ['From All-Time High', 'Performance', 'chg', 'Last price against the all-time high.', 'desc'],
    ath_day:       ['All-Time High Date', 'Performance', 'day', 'When the all-time high was set (for highs over two years old, the week of it).', 'desc'],
    atl:           ['All-Time Low', 'Performance', 'price', 'Lowest price ever traded, split-adjusted.', 'asc'],
    atl_chg:       ['From All-Time Low', 'Performance', 'chg', 'Last price against the all-time low.', 'desc'],
    atl_day:       ['All-Time Low Date', 'Performance', 'day', 'When the all-time low was set (for lows over two years old, the week of it).', 'desc'],
    ret_first:     ['Return Since First Trade', 'Performance', 'chg', 'Price now against the open on its first trading day in the price record (the IPO for listings since the 1980s). Split-adjusted, before dividends.', 'desc'],
    ipo_ret:       ['Return From IPO Price', 'Performance', 'chg', 'Price now against the IPO offer price, split-adjusted, before dividends. US IPOs since 1996; blank for direct listings and spin-offs.', 'desc'],
    perf_3y:       ['Price Change 3Y', 'Performance', 'chg', 'Price change over 3 years, before dividends.', 'desc'],
    perf_5y:       ['Price Change 5Y', 'Performance', 'chg', 'Price change over 5 years, before dividends.', 'desc'],
    perf_10y:      ['Price Change 10Y', 'Performance', 'chg', 'Price change over 10 years, before dividends.', 'desc'],
    perf_15y:      ['Price Change 15Y', 'Performance', 'chg', 'Price change over 15 years, before dividends.', 'desc'],
    perf_20y:      ['Price Change 20Y', 'Performance', 'chg', 'Price change over 20 years, before dividends.', 'desc'],
    tr_1w:         ['Total Return 1W', 'Performance', 'chg', 'Change with dividends reinvested, over 1 week.', 'desc'],
    tr_1m:         ['Total Return 1M', 'Performance', 'chg', 'Change with dividends reinvested, over 1 month.', 'desc'],
    tr_3m:         ['Total Return 3M', 'Performance', 'chg', 'Change with dividends reinvested, over 3 months.', 'desc'],
    tr_6m:         ['Total Return 6M', 'Performance', 'chg', 'Change with dividends reinvested, over 6 months.', 'desc'],
    tr_ytd:        ['Total Return YTD', 'Performance', 'chg', 'Change with dividends reinvested, since the end of last year.', 'desc'],
    tr_1y:         ['Total Return 1Y', 'Performance', 'chg', 'Change with dividends reinvested, over 1 year.', 'desc'],
    tr_3y:         ['Total Return 3Y', 'Performance', 'chg', 'Change with dividends reinvested, over 3 years.', 'desc'],
    tr_5y:         ['Total Return 5Y', 'Performance', 'chg', 'Change with dividends reinvested, over 5 years.', 'desc'],
    tr_10y:        ['Total Return 10Y', 'Performance', 'chg', 'Change with dividends reinvested, over 10 years.', 'desc'],
    tr_15y:        ['Total Return 15Y', 'Performance', 'chg', 'Change with dividends reinvested, over 15 years.', 'desc'],
    tr_20y:        ['Total Return 20Y', 'Performance', 'chg', 'Change with dividends reinvested, over 20 years.', 'desc'],
    tr_all:        ['Total Return (Since First Trade)', 'Performance', 'chg', 'Change with dividends reinvested since its first trading day in the price record.', 'desc'],
    cagr_1y:       ['Return CAGR 1Y', 'Performance', 'chg', 'Yearly growth rate of the total return over 1 year.', 'desc'],
    cagr_3y:       ['Return CAGR 3Y', 'Performance', 'chg', 'Yearly growth rate of the total return over 3 years.', 'desc'],
    cagr_5y:       ['Return CAGR 5Y', 'Performance', 'chg', 'Yearly growth rate of the total return over 5 years.', 'desc'],
    cagr_10y:      ['Return CAGR 10Y', 'Performance', 'chg', 'Yearly growth rate of the total return over 10 years.', 'desc'],
    cagr_15y:      ['Return CAGR 15Y', 'Performance', 'chg', 'Yearly growth rate of the total return over 15 years.', 'desc'],
    cagr_20y:      ['Return CAGR 20Y', 'Performance', 'chg', 'Yearly growth rate of the total return over 20 years.', 'desc'],
    cagr_all:      ['Annual Return (Since First Trade)', 'Performance', 'chg', 'Yearly growth rate of the total return since its first trading day in the price record.', 'desc'],

    // Technicals and risk
    rsi:           ['RSI (14)', 'Technicals', 'n1', 'Relative Strength Index over 14 days: over 70 is often read as overbought, under 30 as oversold.', 'desc'],
    rsi_w:         ['Weekly RSI', 'Technicals', 'n1', 'RSI over 14 weeks.', 'desc'],
    rsi_m:         ['Monthly RSI', 'Technicals', 'n1', 'RSI over 14 months.', 'desc'],
    rs:            ['Relative Strength (RS)', 'Technicals', 'n', '1–99 rank of the last year’s price change against all US stocks, the latest quarter counted twice. 80+ is the top fifth.', 'desc'],
    atr:           ['Average True Range (ATR)', 'Technicals', 'price', 'Average daily trading range over 14 days, gaps included.', 'desc'],
    atr_pct:       ['ATR %', 'Technicals', 'pct', 'ATR as a share of the price: how far it typically moves in a day.', 'asc'],
    ma20:          ['20-Day Moving Average', 'Technicals', 'price', 'Average close over the last 20 trading days.', 'desc'],
    ma150:         ['150-Day Moving Average', 'Technicals', 'price', 'Average close over the last 150 trading days.', 'desc'],
    vs_ma20:       ['Price vs 20-Day MA', 'Technicals', 'chg', 'Last price against its 20-day average.', 'desc'],
    vs_ma150:      ['Price vs 150-Day MA', 'Technicals', 'chg', 'Last price against its 150-day average.', 'desc'],
    ma50_200:      ['50-Day vs 200-Day MA', 'Technicals', 'chg', 'How far the 50-day average is above (golden cross) or below (death cross) the 200-day.', 'desc'],
    beta_1y:       ['Beta (1Y)', 'Technicals', 'ratio', 'How much it moved with the S&P 500 over the last year of daily returns. 1 = in step, 2 = twice as much.', 'asc'],
    beta_2y:       ['Beta (2Y)', 'Technicals', 'ratio', 'Beta from two years of daily returns.', 'asc'],
    beta_5y:       ['Beta (5Y)', 'Technicals', 'ratio', 'Beta from five years of weekly returns.', 'asc'],
    sharpe_1y:     ['Sharpe Ratio (1Y)', 'Technicals', 'ratio', 'Total return above the T-bill rate per unit of volatility, over 1 year. Above 1 is strong.', 'desc'],
    sharpe_3y:     ['Sharpe Ratio (3Y)', 'Technicals', 'ratio', 'Sharpe ratio over 3 years (weekly returns).', 'desc'],
    sharpe_5y:     ['Sharpe Ratio (5Y)', 'Technicals', 'ratio', 'Sharpe ratio over 5 years (weekly returns).', 'desc'],
    sortino_1y:    ['Sortino Ratio (1Y)', 'Technicals', 'ratio', 'Like Sharpe, but only downside swings count as risk. Over 1 year.', 'desc'],
    sortino_3y:    ['Sortino Ratio (3Y)', 'Technicals', 'ratio', 'Sortino ratio over 3 years (weekly returns).', 'desc'],
    sortino_5y:    ['Sortino Ratio (5Y)', 'Technicals', 'ratio', 'Sortino ratio over 5 years (weekly returns).', 'desc'],
    mdd_1y:        ['Max Drawdown (1Y)', 'Technicals', 'chg', 'Largest fall from a peak over the last year, with dividends.', 'desc'],
    mdd_3y:        ['Max Drawdown (3Y)', 'Technicals', 'chg', 'Largest fall from a peak over 3 years (weekly closes).', 'desc'],
    mdd_5y:        ['Max Drawdown (5Y)', 'Technicals', 'chg', 'Largest fall from a peak over 5 years (weekly closes).', 'desc'],
    mdd_all:       ['Max Drawdown (All-Time)', 'Technicals', 'chg', 'Largest fall from a peak since its first trade (weekly closes).', 'desc'],
    calmar_1y:     ['Calmar Ratio (1Y)', 'Technicals', 'ratio', 'Total return divided by the max drawdown, over 1 year.', 'desc'],
    calmar_3y:     ['Calmar Ratio (3Y)', 'Technicals', 'ratio', 'Yearly return divided by the max drawdown, over 3 years.', 'desc'],
    calmar_5y:     ['Calmar Ratio (5Y)', 'Technicals', 'ratio', 'Yearly return divided by the max drawdown, over 5 years.', 'desc'],
    vol_3y:        ['Volatility (3Y)', 'Technicals', 'pct', 'Yearly standard deviation of weekly returns over 3 years.', 'asc'],
    vol_5y:        ['Volatility (5Y)', 'Technicals', 'pct', 'Yearly standard deviation of weekly returns over 5 years.', 'asc'],
    vol_10y:       ['Volatility (10Y)', 'Technicals', 'pct', 'Yearly standard deviation of weekly returns over 10 years.', 'asc'],

    // Company
    country:       ['Country', 'Company', 'text', 'Country of the headquarters.', 'asc'],
    state:         ['U.S. State', 'Company', 'text', 'State of the headquarters, for US companies.', 'asc'],
    employees:     ['Employees', 'Company', 'n', 'Full-time employees, from the latest annual report.', 'desc'],
    emp_chg:       ['Employees Change', 'Company', 'n', 'Change in employees between the last two annual reports.', 'desc'],
    emp_growth:    ['Employees Growth', 'Company', 'chg', 'Employee count in the last annual report against the one before.', 'desc'],
    founded:       ['Founded', 'Company', 'year', 'Year founded or incorporated, from the company description (else Wikidata).', 'asc'],
    ipo_date:      ['IPO / First Trade Date', 'Company', 'day', 'First trading day in the price record: the IPO for listings since the 1980s.', 'desc'],
    ipo_price:     ['IPO Price', 'Company', 'price', 'IPO offer price from the final prospectus, adjusted for later splits. US IPOs since 1996.', 'desc'],
    report_date:   ['Financial Report Date', 'Company', 'day', 'When the latest quarterly or annual report was filed with the SEC.', 'desc'],
    last_10k:      ['Last 10-K Release Date', 'Company', 'day', 'When the latest annual report was filed.', 'desc'],
    fy_end:        ['Fiscal Year End', 'Company', 'text', 'Month the fiscal year ends.', 'asc'],
    is_spac:       ['Is SPAC', 'Company', 'tag', 'Blank-check company that hasn’t merged yet.', 'asc'],
    primary:       ['Is Primary Listing', 'Company', 'tag', 'For companies with several share classes listed, the class with the most dollar volume.', 'desc'],
    options:       ['Options', 'Company', 'tag', 'Has listed options.', 'desc'],
    in_index:      ['In Index', 'Company', 'multi', 'Major US indexes it belongs to: S&P 500, Nasdaq-100, Dow Jones, Russell 2000.', 'asc'],
    themes:        ['Tags', 'Company', 'multi', 'Investment themes the business is part of, such as AI, Semiconductors, Cloud Software, Electric Vehicles or Nuclear & Uranium (34 in all), from its business description and industry. Up to 4, strongest first; blank when none apply.', 'asc'],
    w_sp500:       ['S&P 500 Weight', 'Company', 'pct2', 'Share of the S&P 500 (from the holdings of the SPDR S&P 500 ETF, SPY).', 'desc'],
    w_ndx:         ['Nasdaq-100 Weight', 'Company', 'pct2', 'Share of the Nasdaq-100 (from the holdings of the iShares Nasdaq 100 ETF).', 'desc'],
    w_dji:         ['Dow Jones Weight', 'Company', 'pct2', 'Share of the Dow Jones Industrial Average (from the holdings of the SPDR Dow ETF).', 'desc'],
    w_rut:         ['Russell 2000 Weight', 'Company', 'pct2', 'Share of the Russell 2000 (from the holdings of the iShares Russell 2000 ETF).', 'desc'],
    price_cur:     ['Price Currency', 'Company', 'text', 'Currency the stock trades in.', 'asc'],
    fin_cur:       ['Financial Currency', 'Company', 'text', 'Currency the company reports in.', 'asc'],
    split_type:    ['Last Stock Split', 'Company', 'text', 'Ratio of the latest split, such as 4-for-1 or 1-for-10 reverse.', 'asc'],
    split_date:    ['Last Stock Split Date', 'Company', 'day', 'When the latest split took effect.', 'desc'],

    // Analysts & Earnings
    last_earnings: ['Last Earnings Date', 'Analysts & Earnings', 'day', 'Date of the last earnings report (from the quote, else the company’s 8-K earnings release).', 'desc'],
    earnings_time: ['Earnings Time', 'Analysts & Earnings', 'tag', 'Whether the next report comes before the open or after the close; “Not confirmed” while the date is an estimate.', 'asc'],
    est_eps_q:     ['EPS Estimate (Next Report)', 'Analysts & Earnings', 'eps', 'Analysts’ average EPS estimate for the quarter reported next.', 'desc'],
    est_rev_q:     ['Revenue Estimate (Next Report)', 'Analysts & Earnings', 'big', 'Analysts’ average revenue estimate for the quarter reported next.', 'desc'],
    eps_g_q:       ['EPS Growth This Quarter (Est.)', 'Analysts & Earnings', 'chg', 'Estimated EPS for the quarter reported next against the same quarter a year earlier.', 'desc'],
    eps_g_nq:      ['EPS Growth Next Quarter (Est.)', 'Analysts & Earnings', 'chg', 'Estimated EPS for the quarter after against a year earlier.', 'desc'],
    eps_g_ny:      ['EPS Growth Next Year (Est.)', 'Analysts & Earnings', 'chg', 'Estimated EPS for next fiscal year against this year’s estimate.', 'desc'],
    eps_g_2y:      ['EPS Growth Next 2Y (Est., CAGR)', 'Analysts & Earnings', 'chg', 'Yearly growth from last fiscal year’s EPS to next fiscal year’s estimate.', 'desc'],
    rev_g_q:       ['Revenue Growth This Quarter (Est.)', 'Analysts & Earnings', 'chg', 'Estimated revenue for the quarter reported next against the same quarter a year earlier.', 'desc'],
    rev_g_nq:      ['Revenue Growth Next Quarter (Est.)', 'Analysts & Earnings', 'chg', 'Estimated revenue for the quarter after against a year earlier.', 'desc'],
    rev_g_ny:      ['Revenue Growth Next Year (Est.)', 'Analysts & Earnings', 'chg', 'Estimated revenue for next fiscal year against this year’s estimate.', 'desc'],
    rev_g_2y:      ['Revenue Growth Next 2Y (Est., CAGR)', 'Analysts & Earnings', 'chg', 'Yearly growth from last fiscal year’s revenue to next fiscal year’s estimate.', 'desc'],
    eps_surprise:  ['Last EPS Surprise', 'Analysts & Earnings', 'chg', 'Last reported EPS against the analysts’ estimate.', 'desc'],
    beat_streak:   ['EPS Beat Streak', 'Analysts & Earnings', 'n', 'Quarters in a row with EPS above the estimate (of the last four).', 'desc'],
    target:        ['Price Target', 'Analysts & Earnings', 'price', 'Average analyst price target.', 'desc'],
    target_median: ['Price Target (Median)', 'Analysts & Earnings', 'price', 'Median analyst price target.', 'desc'],
    target_low:    ['Price Target (Low)', 'Analysts & Earnings', 'price', 'Lowest analyst price target.', 'desc'],
    target_high:   ['Price Target (High)', 'Analysts & Earnings', 'price', 'Highest analyst price target.', 'desc'],
    upside_low:    ['Low Price Target Upside', 'Analysts & Earnings', 'chg', 'Lowest price target against the last price.', 'desc'],
    upside_high:   ['High Price Target Upside', 'Analysts & Earnings', 'chg', 'Highest price target against the last price.', 'desc'],

    // Valuation
    sector_pe:     ['Sector P/E', 'Valuation', 'x', 'Median P/E of the profitable stocks in its sector.', 'asc'],
    sector_pe_fwd: ['Sector Forward P/E', 'Valuation', 'x', 'Median forward P/E of the stocks in its sector.', 'asc'],
    industry_pe:   ['Industry P/E', 'Valuation', 'x', 'Median P/E of the profitable stocks in its industry (5 or more).', 'asc'],
    industry_pe_fwd: ['Industry Forward P/E', 'Valuation', 'x', 'Median forward P/E of the stocks in its industry (5 or more).', 'asc'],
    ps_fwd:        ['Forward P/S', 'Valuation', 'x', 'Market cap over next fiscal year’s revenue estimate.', 'asc'],
    ev_sales_fwd:  ['Forward EV/Sales', 'Valuation', 'x', 'Enterprise value over next fiscal year’s revenue estimate.', 'asc'],
    ev_earnings:   ['EV / Earnings', 'Valuation', 'x', 'Enterprise value over net income (TTM).', 'asc'],
    ev_fcf:        ['EV / FCF', 'Valuation', 'x', 'Enterprise value over free cash flow (TTM).', 'asc'],
    p_ebitda:      ['Price / EBITDA', 'Valuation', 'x', 'Market cap over EBITDA (TTM).', 'asc'],
    fcf_ev:        ['FCF / EV Yield', 'Valuation', 'pct', 'Free cash flow over enterprise value.', 'desc'],
    p_tbv:         ['Price / Tangible Book', 'Valuation', 'x', 'Market cap over book value less goodwill and intangibles.', 'asc'],
    p_fcf_sbc:     ['P/FCF-SBC Ratio', 'Valuation', 'x', 'Market cap over free cash flow after stock-based pay.', 'asc'],
    p_ocf_sbc:     ['P/OCF-SBC Ratio', 'Valuation', 'x', 'Market cap over operating cash flow after stock-based pay.', 'asc'],
    pe_avg_3y:     ['Average P/E (3Y)', 'Valuation', 'x', 'Average of the P/E at the last 3 fiscal year ends; loss years left out.', 'asc'],
    pe_avg_5y:     ['Average P/E (5Y)', 'Valuation', 'x', 'Average of the P/E at the last 5 fiscal year ends; loss years left out.', 'asc'],
    pe_avg_10y:    ['Average P/E (10Y)', 'Valuation', 'x', 'Average of the P/E at the last 10 fiscal year ends; loss years left out.', 'asc'],
    cape:          ['P/E 10 (CAPE)', 'Valuation', 'x', 'Market cap over average net income of the last 10 fiscal years (Shiller-style).', 'asc'],
    ffo:           ['Funds From Operations (FFO)', 'Valuation', 'big', 'REITs only: net income plus depreciation and amortization (TTM).', 'desc'],
    p_ffo:         ['P/FFO Ratio', 'Valuation', 'x', 'REITs only: market cap over FFO.', 'asc'],

    // Fair value and scores
    lynch_fv:      ['Lynch Fair Value', 'Fair Value & Scores', 'price', 'EPS times its 5-year growth rate (held between 5 and 25): Peter Lynch’s fair P/E equals growth.', 'desc'],
    lynch_up:      ['Lynch Upside', 'Fair Value & Scores', 'chg', 'Lynch fair value against the price.', 'desc'],
    graham_num:    ['Graham Number', 'Fair Value & Scores', 'price', '√(22.5 × EPS × book value per share): the most Graham would pay for a defensive stock.', 'desc'],
    graham_up:     ['Graham Upside', 'Fair Value & Scores', 'chg', 'Graham number against the price.', 'desc'],
    graham_fv:     ['Graham Formula Value', 'Fair Value & Scores', 'price', 'EPS × (8.5 + 2 × growth) × 4.4 ÷ Aaa bond yield. Growth: the 2-year EPS estimate, else the last 5 years, held between 0 and 15%.', 'desc'],
    graham_fv_up:  ['Graham Formula Upside', 'Fair Value & Scores', 'chg', 'Graham formula value against the price.', 'desc'],
    wacc:          ['WACC', 'Fair Value & Scores', 'pct', 'Weighted cost of capital: equity at the 10-year Treasury plus beta × 5%, debt at its interest rate after tax.', 'asc'],
    altman_z:      ['Altman Z-Score', 'Fair Value & Scores', 'ratio', 'Bankruptcy-risk score: over 3 is safe, under 1.8 distressed. Not for banks and insurers.', 'desc'],
    piotroski:     ['Piotroski F-Score', 'Fair Value & Scores', 'n', '0–9, a point each for: profit, cash flow, rising return on assets, cash above profit, less leverage, better liquidity, no new shares, wider gross margin, faster asset turnover.', 'desc'],
    sloan:         ['Sloan Ratio', 'Fair Value & Scores', 'pct', '(Net income − operating − investing cash flow) ÷ assets. Beyond ±10%, profit is running ahead of cash.', 'asc'],
    asset_turnover: ['Asset Turnover', 'Fair Value & Scores', 'ratio', 'Revenue over total assets.', 'desc'],
    inv_turnover:  ['Inventory Turnover', 'Fair Value & Scores', 'ratio', 'Cost of sales over inventory.', 'desc'],
    gp_assets:     ['Gross Profitability', 'Fair Value & Scores', 'pct', 'Gross profit over total assets (Novy-Marx): a strong predictor of returns.', 'desc'],
    ncav_ps:       ['Net Current Asset Value / Share', 'Fair Value & Scores', 'eps', 'Current assets minus all liabilities, per share (Graham’s net-net value).', 'desc'],
    p_ncav:        ['Price / NCAV', 'Fair Value & Scores', 'x', 'Price over net current asset value per share. Under 0.67 is a classic net-net.', 'asc'],

    // Financials (trailing twelve months)
    eps_ttm:       ['EPS (TTM)', 'Financials', 'eps', 'Diluted earnings per share over the last 12 months.', 'desc'],
    eps_adj_ttm:   ['Adjusted EPS (TTM)', 'Financials', 'eps', 'Adjusted earnings per share over the last 4 reported quarters: one-off gains and charges left out.', 'desc'],
    gp:            ['Gross Profit', 'Financials', 'big', 'Revenue minus cost of sales (TTM).', 'desc'],
    op_income:     ['Operating Income', 'Financials', 'big', 'Profit from operations (TTM).', 'desc'],
    ebit:          ['EBIT', 'Financials', 'big', 'Pretax income plus interest expense (TTM).', 'desc'],
    ocf:           ['Operating Cash Flow', 'Financials', 'big', 'Cash from operations (TTM).', 'desc'],
    da:            ['Depreciation & Amortization', 'Financials', 'big', 'TTM.', 'desc'],
    capex:         ['Capital Expenditures', 'Financials', 'big', 'Spending on property and equipment (TTM).', 'desc'],
    cfi:           ['Investing Cash Flow', 'Financials', 'big', 'Net cash from investing (TTM).', 'desc'],
    cff:           ['Financing Cash Flow', 'Financials', 'big', 'Net cash from financing (TTM).', 'desc'],
    net_cf:        ['Net Cash Flow', 'Financials', 'big', 'Change in cash over the last 12 months.', 'desc'],
    net_borrowing: ['Net Borrowing', 'Financials', 'big', 'Debt issued minus debt repaid (TTM).', 'asc'],
    ocf_sbc:       ['Operating Cash Flow − SBC', 'Financials', 'big', 'Operating cash flow after stock-based pay (TTM).', 'desc'],
    fcf_sbc:       ['Free Cash Flow − SBC', 'Financials', 'big', 'Free cash flow after stock-based pay (TTM).', 'desc'],
    fcf_ps:        ['FCF / Share', 'Financials', 'eps', 'Free cash flow per share (TTM).', 'desc'],
    sbc:           ['Stock-Based Compensation', 'Financials', 'big', 'TTM.', 'asc'],
    rnd:           ['Research & Development', 'Financials', 'big', 'TTM.', 'desc'],
    tax:           ['Income Taxes', 'Financials', 'big', 'TTM.', 'desc'],

    // Profitability
    pretax_margin: ['Pretax Margin', 'Profitability', 'pct', 'Pretax income over revenue (TTM).', 'desc'],
    ebitda_margin: ['EBITDA Margin', 'Profitability', 'pct', 'EBITDA over revenue (TTM).', 'desc'],
    ebit_margin:   ['EBIT Margin', 'Profitability', 'pct', 'EBIT over revenue (TTM).', 'desc'],
    sbc_pct:       ['SBC / Revenue', 'Profitability', 'pct', 'Stock-based pay as a share of revenue.', 'asc'],
    tax_rate:      ['Effective Tax Rate', 'Profitability', 'pct', 'Income taxes over pretax income (TTM).', 'asc'],
    tax_rev:       ['Tax / Revenue', 'Profitability', 'pct', 'Income taxes over revenue (TTM).', 'asc'],
    capex_rev:     ['Capex / Revenue', 'Profitability', 'pct', 'Capital spending as a share of revenue.', 'asc'],
    capex_da:      ['Capex / D&A', 'Profitability', 'ratio', 'Capital spending over depreciation: over 1 means it’s growing its asset base.', 'desc'],
    roce:          ['Return on Capital Employed', 'Profitability', 'pct', 'EBIT over total assets minus current liabilities.', 'desc'],
    roe_5y:        ['Return on Equity (5Y)', 'Profitability', 'pct', 'Average return on equity over the last 5 fiscal years.', 'desc'],
    roa_5y:        ['Return on Assets (5Y)', 'Profitability', 'pct', 'Average return on assets over the last 5 fiscal years.', 'desc'],
    roic_5y:       ['Return on Capital (5Y)', 'Profitability', 'pct', 'Average after-tax operating income over equity plus net debt, last 5 fiscal years.', 'desc'],
    roic_chg_3y:   ['ROIC Change (3Y)', 'Profitability', 'pts', 'Return on capital now against 3 fiscal years ago.', 'desc'],
    roic_chg_5y:   ['ROIC Change (5Y)', 'Profitability', 'pts', 'Return on capital now against 5 fiscal years ago.', 'desc'],
    roic_chg_10y:  ['ROIC Change (10Y)', 'Profitability', 'pts', 'Return on capital now against 10 fiscal years ago.', 'desc'],
    profit_run_y:  ['Profitable Years', 'Profitability', 'yrs', 'Fiscal years in a row with a profit, counting back from the latest (up to 11).', 'desc'],
    profit_run_q:  ['Profitable Quarters', 'Profitability', 'n', 'Quarters in a row with a profit, counting back from the latest (up to 12).', 'desc'],
    rev_per_emp:   ['Revenue Per Employee', 'Profitability', 'big', 'Revenue (TTM) over employees.', 'desc'],
    profit_per_emp: ['Profits Per Employee', 'Profitability', 'big', 'Net income (TTM) over employees.', 'desc'],

    // Growth
    rev_g_qy:      ['Revenue Growth (Q)', 'Growth', 'chg', 'Latest quarter’s revenue against the same quarter a year earlier.', 'desc'],
    rev_qoq:       ['Revenue Growth (QoQ)', 'Growth', 'chg', 'Latest quarter’s revenue against the quarter before.', 'desc'],
    rev_10y:       ['Revenue Growth 10Y', 'Growth', 'chg', 'Yearly growth rate of revenue over 10 fiscal years.', 'desc'],
    rev_q_streak:  ['Revenue Growth Quarters', 'Growth', 'n', 'Quarters in a row with revenue above a year earlier (up to 8).', 'desc'],
    ni_growth:     ['Net Income Growth', 'Growth', 'chg', 'Net income (TTM) against the 12 months before. Only from a profit.', 'desc'],
    ni_g_qy:       ['Net Income Growth (Q)', 'Growth', 'chg', 'Latest quarter against the same quarter a year earlier.', 'desc'],
    ni_qoq:        ['Net Income Growth (QoQ)', 'Growth', 'chg', 'Latest quarter against the quarter before.', 'desc'],
    ni_3y:         ['Net Income Growth 3Y', 'Growth', 'chg', 'Yearly growth rate of net income over 3 fiscal years.', 'desc'],
    ni_5y:         ['Net Income Growth 5Y', 'Growth', 'chg', 'Yearly growth rate of net income over 5 fiscal years.', 'desc'],
    ni_streak:     ['Net Income Growth Years', 'Growth', 'yrs', 'Fiscal years in a row with higher net income.', 'desc'],
    ni_q_streak:   ['Net Income Growth Quarters', 'Growth', 'n', 'Quarters in a row with net income above a year earlier.', 'desc'],
    eps_g_qy:      ['EPS Growth (Q)', 'Growth', 'chg', 'Latest quarter’s EPS against the same quarter a year earlier.', 'desc'],
    eps_qoq:       ['EPS Growth (QoQ)', 'Growth', 'chg', 'Latest quarter’s EPS against the quarter before.', 'desc'],
    eps_5y:        ['EPS Growth 5Y', 'Growth', 'chg', 'Yearly growth rate of diluted EPS over 5 fiscal years (split-adjusted).', 'desc'],
    eps_10y:       ['EPS Growth 10Y', 'Growth', 'chg', 'Yearly growth rate of diluted EPS over 10 fiscal years (split-adjusted).', 'desc'],
    eps_streak:    ['EPS Growth Years', 'Growth', 'yrs', 'Fiscal years in a row with higher EPS.', 'desc'],
    eps_q_streak:  ['EPS Growth Quarters', 'Growth', 'n', 'Quarters in a row with EPS above a year earlier.', 'desc'],
    gp_g_qy:       ['Gross Profit Growth (Q)', 'Growth', 'chg', 'Latest quarter against the same quarter a year earlier.', 'desc'],
    gp_3y:         ['Gross Profit Growth 3Y', 'Growth', 'chg', 'Yearly growth rate over 3 fiscal years.', 'desc'],
    gp_5y:         ['Gross Profit Growth 5Y', 'Growth', 'chg', 'Yearly growth rate over 5 fiscal years.', 'desc'],
    oi_growth:     ['Op. Income Growth', 'Growth', 'chg', 'Operating income (TTM) against the 12 months before.', 'desc'],
    oi_g_qy:       ['Op. Income Growth (Q)', 'Growth', 'chg', 'Latest quarter against the same quarter a year earlier.', 'desc'],
    oi_3y:         ['Op. Income Growth 3Y', 'Growth', 'chg', 'Yearly growth rate over 3 fiscal years.', 'desc'],
    oi_5y:         ['Op. Income Growth 5Y', 'Growth', 'chg', 'Yearly growth rate over 5 fiscal years.', 'desc'],
    fcf_growth:    ['FCF Growth', 'Growth', 'chg', 'Free cash flow (TTM) against the 12 months before.', 'desc'],
    fcf_g_qy:      ['FCF Growth (Q)', 'Growth', 'chg', 'Latest quarter against the same quarter a year earlier.', 'desc'],
    fcf_qoq:       ['FCF Growth (QoQ)', 'Growth', 'chg', 'Latest quarter against the quarter before.', 'desc'],
    fcf_5y:        ['FCF Growth 5Y', 'Growth', 'chg', 'Yearly growth rate over 5 fiscal years.', 'desc'],
    ocf_growth:    ['OCF Growth', 'Growth', 'chg', 'Operating cash flow (TTM) against the 12 months before.', 'desc'],
    ocf_g_qy:      ['OCF Growth (Q)', 'Growth', 'chg', 'Latest quarter against the same quarter a year earlier.', 'desc'],
    ocf_qoq:       ['OCF Growth (QoQ)', 'Growth', 'chg', 'Latest quarter against the quarter before.', 'desc'],
    ocf_3y:        ['OCF Growth 3Y', 'Growth', 'chg', 'Yearly growth rate over 3 fiscal years.', 'desc'],
    ocf_5y:        ['OCF Growth 5Y', 'Growth', 'chg', 'Yearly growth rate over 5 fiscal years.', 'desc'],
    ocf_10y:       ['OCF Growth 10Y', 'Growth', 'chg', 'Yearly growth rate over 10 fiscal years.', 'desc'],
    bvps_3y:       ['Book Value Per Share Growth 3Y', 'Growth', 'chg', 'Yearly growth rate over 3 fiscal years (split-adjusted).', 'desc'],
    bvps_5y:       ['Book Value Per Share Growth 5Y', 'Growth', 'chg', 'Yearly growth rate over 5 fiscal years (split-adjusted).', 'desc'],
    bvps_10y:      ['Book Value Per Share Growth 10Y', 'Growth', 'chg', 'Yearly growth rate over 10 fiscal years (split-adjusted).', 'desc'],

    // Balance sheet
    total_cash:    ['Total Cash', 'Balance Sheet', 'big', 'Cash plus short-term investments.', 'desc'],
    net_cash:      ['Net Cash (Debt)', 'Balance Sheet', 'big', 'Total cash minus total debt; negative means net debt.', 'desc'],
    net_cash_ps:   ['Net Cash Per Share', 'Balance Sheet', 'eps', 'Net cash (debt) per share.', 'desc'],
    net_cash_g:    ['Net Cash Growth', 'Balance Sheet', 'chg', 'Net cash against a year earlier (only when it was positive).', 'desc'],
    cash_cap:      ['Cash / Market Cap', 'Balance Sheet', 'pct', 'Total cash as a share of market cap.', 'desc'],
    cash_debt:     ['Cash / Debt', 'Balance Sheet', 'ratio', 'Total cash over total debt.', 'desc'],
    debt_g_yoy:    ['Debt Growth (YoY)', 'Balance Sheet', 'chg', 'Total debt against a year earlier.', 'asc'],
    debt_g_qoq:    ['Debt Growth (QoQ)', 'Balance Sheet', 'chg', 'Total debt against the quarter before.', 'asc'],
    debt_3y:       ['Debt Growth 3Y', 'Balance Sheet', 'chg', 'Yearly growth rate of total debt over 3 fiscal years.', 'asc'],
    debt_5y:       ['Debt Growth 5Y', 'Balance Sheet', 'chg', 'Yearly growth rate of total debt over 5 fiscal years.', 'asc'],
    assets:        ['Total Assets', 'Balance Sheet', 'big', 'Latest balance sheet.', 'desc'],
    equity:        ['Shareholders’ Equity', 'Balance Sheet', 'big', 'Latest balance sheet.', 'desc'],
    bvps:          ['Book Value Per Share', 'Balance Sheet', 'eps', 'Shareholders’ equity per share.', 'desc'],
    tbv:           ['Tangible Book Value', 'Balance Sheet', 'big', 'Equity minus goodwill and intangible assets.', 'desc'],
    tbvps:         ['Tangible Book Value Per Share', 'Balance Sheet', 'eps', 'Tangible book value per share.', 'desc'],
    ppe:           ['Property, Plant & Equipment', 'Balance Sheet', 'big', 'Net of depreciation.', 'desc'],
    goodwill:      ['Goodwill', 'Balance Sheet', 'big', 'Latest balance sheet.', 'asc'],
    cur_assets:    ['Current Assets', 'Balance Sheet', 'big', 'Latest balance sheet.', 'desc'],
    lt_assets:     ['Long-Term Assets', 'Balance Sheet', 'big', 'Total assets minus current assets.', 'desc'],
    cur_liab:      ['Current Liabilities', 'Balance Sheet', 'big', 'Latest balance sheet.', 'asc'],
    lt_liab:       ['Long-Term Liabilities', 'Balance Sheet', 'big', 'Total liabilities minus current liabilities.', 'asc'],
    liabilities:   ['Total Liabilities', 'Balance Sheet', 'big', 'Latest balance sheet.', 'asc'],
    wc:            ['Working Capital', 'Balance Sheet', 'big', 'Current assets minus current liabilities.', 'desc'],
    nwc:           ['Net Working Capital', 'Balance Sheet', 'big', 'Current assets less cash, minus current liabilities less short-term debt.', 'desc'],
    wc_turnover:   ['Working Capital Turnover', 'Balance Sheet', 'ratio', 'Revenue over working capital.', 'desc'],
    quick_ratio:   ['Quick Ratio', 'Balance Sheet', 'ratio', 'Cash, short-term investments and receivables over current liabilities.', 'desc'],
    debt_fcf:      ['Debt / FCF', 'Balance Sheet', 'x', 'Years of free cash flow to repay all debt.', 'asc'],
    nd_equity:     ['Net Debt / Equity', 'Balance Sheet', 'ratio', 'Debt minus cash, over equity.', 'asc'],
    nd_ebitda:     ['Net Debt / EBITDA', 'Balance Sheet', 'x', 'Debt minus cash, over EBITDA.', 'asc'],
    nd_fcf:        ['Net Debt / FCF', 'Balance Sheet', 'x', 'Debt minus cash, over free cash flow.', 'asc'],
    dso:           ['Days Sales Outstanding', 'Balance Sheet', 'n', 'Receivables over revenue, in days: how long customers take to pay.', 'asc'],
    dio:           ['Days Inventory Outstanding', 'Balance Sheet', 'n', 'Inventory over cost of sales, in days.', 'asc'],
    dpo:           ['Days Payables Outstanding', 'Balance Sheet', 'n', 'Payables over cost of sales, in days.', 'desc'],
    ccc:           ['Cash Conversion Cycle', 'Balance Sheet', 'n', 'Days sales outstanding + inventory days − payables days.', 'asc'],

    // Dividends
    dps:           ['Dividend Per Share', 'Dividends & Buybacks', 'eps', 'Yearly dividend at the current rate.', 'desc'],
    last_div:      ['Last Dividend', 'Dividends & Buybacks', 'eps', 'Amount of the latest dividend.', 'desc'],
    div_ttm:       ['Dividends (TTM)', 'Dividends & Buybacks', 'eps', 'Dividends per share with ex-dates in the last 12 months.', 'desc'],
    yield_ttm:     ['Dividend Yield (TTM)', 'Dividends & Buybacks', 'pct', 'Dividends of the last 12 months over the price.', 'desc'],
    avg_yield_5y:  ['5Y Avg Dividend Yield', 'Dividends & Buybacks', 'pct', 'Average dividend yield over 5 years.', 'desc'],
    div_1y:        ['Dividend Growth (1Y)', 'Dividends & Buybacks', 'chg', 'Dividends of the last 12 months against the 12 before.', 'desc'],
    div_up_years:  ['Dividend Growth Years', 'Dividends & Buybacks', 'yrs', 'Calendar years in a row the dividend rate rose. Records back to 1962; longer published streaks (e.g. Procter & Gamble’s) are used where the records run out.', 'desc'],
    div_10y:       ['Dividend Growth 10Y', 'Dividends & Buybacks', 'chg', 'Yearly growth rate of dividends per share over 10 fiscal years.', 'desc'],
    fcf_payout:    ['FCF Payout Ratio', 'Dividends & Buybacks', 'pct', 'Dividends paid over free cash flow (TTM).', 'asc'],
    div_freq:      ['Dividend Payout Frequency', 'Dividends & Buybacks', 'tag', 'How often it paid over the last two years.', 'asc'],
    ex_div:        ['Ex-Dividend Date', 'Dividends & Buybacks', 'day', 'Buy before this day to get the next (or latest) dividend.', 'desc'],
    pay_date:      ['Dividend Payment Date', 'Dividends & Buybacks', 'day', 'When the next (or latest) dividend is paid.', 'desc'],
    net_buyback:   ['Buyback Yield / Dilution', 'Dividends & Buybacks', 'chg', 'Fall in the diluted share count over the last fiscal year: positive means buybacks outpaced new shares.', 'desc'],

    // Ownership and short interest
    float_shares:  ['Float', 'Ownership & Shorts', 'vol', 'Shares available to trade (excludes insiders and other locked-up holders).', 'desc'],
    float_pct:     ['Float %', 'Ownership & Shorts', 'pct', 'Float as a share of shares outstanding.', 'desc'],
    shares_qoq:    ['Shares Change (QoQ)', 'Ownership & Shorts', 'chg', 'Shares outstanding against the quarter before.', 'asc'],
    insider_pct:   ['Shares Held by Insiders', 'Ownership & Shorts', 'pct', 'Share of stock held by officers, directors and 10% owners.', 'desc'],
    short_float:   ['Short % of Float', 'Ownership & Shorts', 'pct', 'Shares sold short as a share of the float.', 'asc'],
    short_ratio:   ['Short Ratio (Days to Cover)', 'Ownership & Shorts', 'ratio', 'Shares short over average daily volume.', 'asc'],
    short_chg:     ['Short Interest Change', 'Ownership & Shorts', 'chg', 'Shares short against a month earlier.', 'asc'],
    // advanced screener (paid)
    ins_buyers_90: ['Insider Buyers (90D)', 'Ownership & Shorts', 'n', 'Different insiders who bought shares on the open market in the last 90 days. Several buying at once says more than one.', 'desc'],
    ins_buy_90:    ['Insider Buying (90D)', 'Ownership & Shorts', 'big', 'Dollars insiders spent buying shares on the open market in 90 days. Sales are left out: many are planned months ahead.', 'desc'],
    inst_chg:      ['Fund Shares Change (QoQ)', 'Ownership & Shorts', 'chg', 'Change in shares held by funds filing 13F reports, from the quarter before to the latest reported quarter. Counts only funds that reported both quarters.', 'desc'],
    inst_holders_chg: ['Fund Holders Change (QoQ)', 'Ownership & Shorts', 'chg', 'Change in the number of funds holding the stock in their 13F reports, quarter over quarter. Counts only funds that reported both quarters.', 'desc'],
  };
  const CATEGORIES = ['At a Glance', 'Ratings', 'Analysts & Earnings', 'Company', 'Price & Volume', 'Performance', 'Technicals',
                      'Valuation', 'Fair Value & Scores', 'Financials', 'Profitability', 'Growth', 'Balance Sheet',
                      'Dividends & Buybacks', 'Ownership & Shorts', 'Moat & Business', 'Keyn Formulas'];
  const METRICS = Object.fromEntries(Object.entries(M).map(([k, [l, c, f, d, dir]]) => [k, { key: k, label: l, cat: c, fmt: f, desc: d, dir }]));
  // Free: the filters the common free screeners offer. Everything else is the advanced screener, part
  // of Keyn Unlocked; the server leaves those columns out of the data for users without it
  // (screener_data.FREE_KEYS has the same list: keep the two the same).
  const FREE = new Set([
    'sector', 'industry', 'exchange', 'country', 'cap', 'market_cap', 'in_index', 'ipo_date',
    'price', 'change_pct', 'volume', 'avg_volume', 'rel_volume', 'low_52w', 'high_52w', 'gap',
    'perf_1w', 'perf_1m', 'perf_3m', 'perf_6m', 'perf_ytd', 'perf_1y', 'off_high',
    'pe_ttm', 'pe_fwd', 'peg', 'ps', 'pb', 'p_fcf', 'ev_ebitda',
    'div_yield', 'payout',
    'gross_margin', 'op_margin', 'net_margin', 'roe', 'roa',
    'rev_growth', 'eps_growth', 'rev_5y', 'eps_5y',
    'de', 'current_ratio', 'quick_ratio',
    'shares_out', 'float_shares', 'inst_pct', 'insider_pct', 'short_pct', 'short_float', 'short_ratio',
    'wall_street', 'analysts', 'target', 'upside', 'earnings_at',
    'rsi', 'vs_ma20', 'vs_ma50', 'vs_ma200', 'beta_1y',
  ]);
  for (const k in METRICS) METRICS[k].paid = !FREE.has(k);
  const PAID = Object.keys(METRICS).filter(k => METRICS[k].paid);
  // The filters most people reach for first
  const POPULAR = ['keyn', 'val_view', 'growth_view', 'profitable', 'health', 'risk', 'mgmt', 'moat_level', 'moat_dir',
                   'phase', 'resilience', 'concentration', 'div_status', 'cap', 'sector', 'trend'];

  // Labels with a fixed order and a tone (g good, f good but not the best, m middle, l low, b bad, n neutral)
  const TAGS = {
    phase: [['Startup', 'p1'], ['Hypergrowth', 'p2'], ['Self-funding', 'p3'], ['Scaling profits', 'p4'], ['Mature', 'p5'], ['Declining', 'p6']],
    moat_level: [['Wide', 'g'], ['Narrow', 'f'], ['Thin', 'l'], ['None', 'b']],
    moat_dir: [['Widening', 'g'], ['Stable', 'm'], ['Narrowing', 'b']],
    pricing: [['Strong', 'g'], ['Some', 'm'], ['None', 'n']],
    cost_adv: [['Strong', 'g'], ['Some', 'm'], ['None', 'n']],
    lockin: [['Strong', 'g'], ['Some', 'm'], ['None', 'n']],
    scale_adv: [['Strong', 'g'], ['Some', 'm'], ['None', 'n']],
    predictability: [['Steady', 'g'], ['Mixed', 'm'], ['Volatile', 'b']],
    val_view: [['Cheap', 'g'], ['Slightly cheap', 'f'], ['In line', 'm'], ['Slightly expensive', 'l'], ['Expensive', 'b']],
    growth_view: [['Hypergrowth', 'g'], ['Fast', 'g'], ['Steady', 'f'], ['Slow', 'm'], ['Shrinking', 'b']],
    profitable: [['Yes', 'g'], ['No', 'b']],
    health: [['Strong', 'g'], ['Solid', 'f'], ['Fair', 'm'], ['Weak', 'l'], ['Distressed', 'b']],
    risk: [['Low', 'g'], ['Moderate', 'm'], ['High', 'l'], ['Very high', 'b']],
    fail_risk: [['Low', 'g'], ['Elevated', 'm'], ['High', 'l'], ['Very high', 'b']],
    mgmt: [['Excellent', 'g'], ['Good', 'f'], ['Mixed', 'm'], ['Poor', 'b']],
    resilience: [['Resilient', 'g'], ['Cyclical', 'm'], ['Highly cyclical', 'b']],
    concentration: [['Diversified', 'g'], ['Some', 'm'], ['Concentrated', 'b']],
    div_status: [['Grower', 'g'], ['Established', 'f'], ['Starter', 'f'], ['Cut', 'b'], ['None', 'n']],
    is_spac: [['No', 'n'], ['Yes', 'm']],
    primary: [['Yes', 'g'], ['No', 'n']],
    options: [['Yes', 'g'], ['No', 'n']],
    div_freq: [['Monthly', 'g'], ['Quarterly', 'g'], ['Semi-Annual', 'm'], ['Annual', 'm'], ['Irregular', 'n']],
    earnings_time: [['Before open', 'n'], ['After close', 'n'], ['During market', 'n'], ['Not confirmed', 'm']],
  };
  const TONE = {};
  for (const [k, list] of Object.entries(TAGS)) {   // on a five-step scale the two ends are the darker green and red
    const has = t => list.some(x => x[1] === t), at = { g: has('f') ? 'g2' : 'g', f: 'g', l: 'b', b: has('l') ? 'b2' : 'b' };
    TONE[k] = Object.fromEntries(list.map(([w, t]) => [w, at[t] || t]));
  }

  // Short column headers for the table
  const SHORT = { keyn: 'Keyn', keyn_pts: 'Keyn Pts', technical: 'Technical', wall_street: 'Wall St.', valuation: 'Valuation', growth: 'Growth',
                  profitability: 'Profit', momentum: 'Momentum', revisions: 'Revisions', change_pct: 'Today',
                  moat_level: 'Moat', moat: 'Moat Score', market_cap: 'Mkt Cap', avg_volume: 'Avg Vol', rel_volume: 'Rel Vol',
                  inst_pct: 'Inst. Own', ins_net: 'Insider Net', ins_buyers: 'Insider Buys', earnings_at: 'Earnings',
                  gross_margin: 'Gross Mgn', op_margin: 'Op. Mgn', net_margin: 'Net Mgn', fcf_margin: 'FCF Mgn',
                  roe: 'ROE', roa: 'ROA', roic: 'ROIC', rev_growth: 'Rev Growth', rev_fwd: 'Rev Est.', eps_fwd: 'EPS Est.',
                  eps_growth: 'EPS Growth', div_yield: 'Yield', div_years: 'Div Streak', fcf_yield: 'FCF Yield',
                  range_52w: '52W Pos.', off_high: 'From High', short_pct: 'Short Int.', eps_up: 'Est. Up', eps_down: 'Est. Down',
                  eps_rev: 'Est. Chg', int_cover: 'Int. Cover', current_ratio: 'Curr. Ratio', inst_holders: 'Holders',
                  shares_out: 'Shares', p_fcf: 'P/FCF', vs_ma50: 'vs 50D', vs_ma200: 'vs 200D', mom_12m: '12M Mom.',
                  rev_3y: 'Rev 3Y', rev_5y: 'Rev 5Y', eps_3y: 'EPS 3Y', div_3y: 'Div Gr. 3Y', div_5y: 'Div Gr. 5Y',
                  rev_streak: 'Rev Streak', gp_growth: 'GP Growth', fcf_3y: 'FCF 3Y', gm_trend: 'GM Trend',
                  profit_years: 'Profitable', fcf_conv: 'Cash Conv.', rnd_pct: 'R&D %', sga_pct: 'SG&A %',
                  p_gp: 'P/GP', ev_ebit: 'EV/EBIT', ev_sales: 'EV/Sales', ev_ebitda: 'EV/EBITDA', p_ocf: 'P/OCF', ps: 'P/S', pb: 'P/B',
                  earn_yield: 'Earn. Yield', buyback_yield: 'Buyback Yld', sh_yield: 'Sh. Yield', shares_1y: 'Shares 1Y',
                  shares_3y: 'Shares 3Y', moat_dir: 'Moat Dir.', val_view: 'Valuation', growth_view: 'Growth', profitable: 'Profitable', health: 'Health',
                  risk: 'Risk', mgmt: 'Capital Alloc.', resilience: 'Resilience', concentration: 'Customers', div_status: 'Dividend',
                  health_score: 'Health Sc.', risk_score: 'Risk Sc.', mgmt_score: 'Cap. Alloc. Sc.', quality_value: 'Qual+Value',
                  rps_3y: 'Rev/Sh 3Y', gevs: 'Growth-Adj EV/S', ret_risk: 'Return/Risk', net_cash_pct: 'Net Cash %', adj_fcf_yield: 'Adj. FCF Yld', ins_cap: 'Insider % Cap', net_rev: 'Net Revisions', pricing: 'Pricing', cost_adv: 'Cost Adv.', lockin: 'Switching',
                  scale_adv: 'Scale', predictability: 'Predictable', recession: 'Recession', top_customer: 'Top Cust.',
                  cash_runway: 'Runway', debt_ebitda: 'Debt/EBITDA', de: 'D/E', pe_fwd: 'Fwd P/E', perf_1w: '1W', perf_1m: '1M',
                  perf_3m: '3M', perf_6m: '6M', perf_ytd: 'YTD', perf_1y: '1Y', net_debt: 'Net Debt', fcf: 'FCF',
                  perf_3y: '3Y', perf_5y: '5Y', perf_10y: '10Y', perf_15y: '15Y', perf_20y: '20Y',
                  tr_1w: 'TR 1W', tr_1m: 'TR 1M', tr_3m: 'TR 3M', tr_6m: 'TR 6M', tr_ytd: 'TR YTD', tr_1y: 'TR 1Y', tr_3y: 'TR 3Y',
                  tr_5y: 'TR 5Y', tr_10y: 'TR 10Y', tr_15y: 'TR 15Y', tr_20y: 'TR 20Y', tr_all: 'TR All',
                  cagr_1y: 'CAGR 1Y', cagr_3y: 'CAGR 3Y', cagr_5y: 'CAGR 5Y', cagr_10y: 'CAGR 10Y', cagr_15y: 'CAGR 15Y',
                  cagr_20y: 'CAGR 20Y', cagr_all: 'CAGR All', ret_first: 'Since 1st Trade', ipo_ret: 'From IPO Px',
                  prev_close: 'Prev Close', day_low: 'Low', day_high: 'High', price_date: 'Price Date', dollar_vol: '$ Volume',
                  avg_volume_10d: 'Avg Vol 10D', pre_price: 'Pre-Mkt', pre_chg: 'Pre-Mkt %', pre_close: 'Pre-Mkt Close', post_price: 'After Hrs',
                  post_chg: 'After Hrs %', low_52w: '52W Low', high_52w: '52W High', chg_open: 'From Open', day_pos: 'Day Pos.',
                  chg_52w_low: 'From Low', hi52_day: '52W High Date', lo52_day: '52W Low Date', ath: 'ATH', ath_chg: 'From ATH',
                  ath_day: 'ATH Date', atl: 'ATL', atl_chg: 'From ATL', atl_day: 'ATL Date',
                  rsi: 'RSI', rsi_w: 'RSI (W)', rsi_m: 'RSI (M)', rs: 'RS', atr: 'ATR', atr_pct: 'ATR %',
                  ma20: 'MA 20', ma50: 'MA 50', ma150: 'MA 150', ma200: 'MA 200', vs_ma20: 'vs 20D', vs_ma150: 'vs 150D',
                  ma50_200: '50D vs 200D', beta_1y: 'Beta 1Y', beta_2y: 'Beta 2Y', beta_5y: 'Beta 5Y',
                  sharpe_1y: 'Sharpe 1Y', sharpe_3y: 'Sharpe 3Y', sharpe_5y: 'Sharpe 5Y', sortino_1y: 'Sortino 1Y',
                  sortino_3y: 'Sortino 3Y', sortino_5y: 'Sortino 5Y', mdd_1y: 'Max DD 1Y', mdd_3y: 'Max DD 3Y',
                  mdd_5y: 'Max DD 5Y', mdd_all: 'Max DD All', calmar_1y: 'Calmar 1Y', calmar_3y: 'Calmar 3Y',
                  calmar_5y: 'Calmar 5Y', vol_1y: 'Vol 1Y', vol_3y: 'Vol 3Y', vol_5y: 'Vol 5Y', vol_10y: 'Vol 10Y',
                  emp_chg: 'Emp. Chg', emp_growth: 'Emp. Growth', ipo_date: 'IPO Date', ipo_price: 'IPO Price', report_date: 'Report Date',
                  last_10k: 'Last 10-K', fy_end: 'FY End', is_spac: 'SPAC', primary: 'Primary', in_index: 'Index', themes: 'Tags',
                  w_sp500: 'S&P Wt.', w_ndx: 'NDX Wt.', w_dji: 'Dow Wt.', w_rut: 'R2K Wt.', price_cur: 'Currency',
                  fin_cur: 'Fin. Currency', split_type: 'Last Split', split_date: 'Split Date',
                  last_earnings: 'Last Earnings', earnings_time: 'Time', est_eps_q: 'Next EPS Est.', est_rev_q: 'Next Rev Est.',
                  eps_g_q: 'EPS Gr. This Q', eps_g_nq: 'EPS Gr. Next Q', eps_g_ny: 'EPS Gr. Next Y', eps_g_2y: 'EPS Gr. 2Y Est.',
                  rev_g_q: 'Rev Gr. This Q', rev_g_nq: 'Rev Gr. Next Q', rev_g_ny: 'Rev Gr. Next Y', rev_g_2y: 'Rev Gr. 2Y Est.',
                  eps_surprise: 'EPS Surprise', beat_streak: 'Beats', target: 'Target', target_median: 'Target Med.',
                  target_low: 'Target Low', target_high: 'Target High', upside: 'Upside', upside_low: 'Upside Low', upside_high: 'Upside High',
                  sector_pe: 'Sector P/E', sector_pe_fwd: 'Sector Fwd P/E', industry_pe: 'Ind. P/E', industry_pe_fwd: 'Ind. Fwd P/E',
                  ps_fwd: 'Fwd P/S', ev_sales_fwd: 'Fwd EV/S', ev_earnings: 'EV/E', ev_fcf: 'EV/FCF', p_ebitda: 'P/EBITDA',
                  fcf_ev: 'FCF/EV', p_tbv: 'P/TBV', p_fcf_sbc: 'P/FCF-SBC', p_ocf_sbc: 'P/OCF-SBC',
                  pe_avg_3y: 'Avg P/E 3Y', pe_avg_5y: 'Avg P/E 5Y', pe_avg_10y: 'Avg P/E 10Y', cape: 'CAPE', p_ffo: 'P/FFO',
                  lynch_fv: 'Lynch FV', lynch_up: 'Lynch Up.', graham_num: 'Graham #', graham_up: 'Graham Up.',
                  graham_fv: 'Graham FV', graham_fv_up: 'Graham FV Up.', altman_z: 'Altman Z', piotroski: 'F-Score',
                  sloan: 'Sloan', asset_turnover: 'Asset Turn.', inv_turnover: 'Inv. Turn.', gp_assets: 'GP/Assets',
                  ncav_ps: 'NCAV/Sh', p_ncav: 'P/NCAV', eps_ttm: 'EPS', eps_adj_ttm: 'Adj. EPS', pe_adj: 'Adj. P/E', op_income: 'Op. Income', ocf: 'OCF',
                  da: 'D&A', capex: 'Capex', cfi: 'CF Invest.', cff: 'CF Financing', net_cf: 'Net CF', net_borrowing: 'Net Borrow.',
                  ocf_sbc: 'OCF-SBC', fcf_sbc: 'FCF-SBC', fcf_ps: 'FCF/Sh', rnd: 'R&D',
                  pretax_margin: 'Pretax Mgn', ebitda_margin: 'EBITDA Mgn', ebit_margin: 'EBIT Mgn', sbc_pct: 'SBC %',
                  tax_rate: 'Tax Rate', tax_rev: 'Tax/Rev', capex_rev: 'Capex/Rev', capex_da: 'Capex/D&A', roce: 'ROCE',
                  roe_5y: 'ROE 5Y', roa_5y: 'ROA 5Y', roic_5y: 'ROIC 5Y', roic_chg_3y: 'ROIC Chg 3Y', roic_chg_5y: 'ROIC Chg 5Y',
                  roic_chg_10y: 'ROIC Chg 10Y', profit_run_y: 'Profit Yrs', profit_run_q: 'Profit Qtrs',
                  rev_per_emp: 'Rev/Emp.', profit_per_emp: 'Profit/Emp.',
                  rev_g_qy: 'Rev Gr. (Q)', rev_qoq: 'Rev QoQ', rev_10y: 'Rev 10Y', rev_q_streak: 'Rev Gr. Qtrs',
                  ni_growth: 'NI Growth', ni_g_qy: 'NI Gr. (Q)', ni_qoq: 'NI QoQ', ni_3y: 'NI 3Y', ni_5y: 'NI 5Y',
                  ni_streak: 'NI Gr. Yrs', ni_q_streak: 'NI Gr. Qtrs', eps_g_qy: 'EPS Gr. (Q)', eps_qoq: 'EPS QoQ',
                  eps_5y: 'EPS 5Y', eps_10y: 'EPS 10Y', eps_streak: 'EPS Gr. Yrs', eps_q_streak: 'EPS Gr. Qtrs',
                  gp_g_qy: 'GP Gr. (Q)', gp_3y: 'GP 3Y', gp_5y: 'GP 5Y', oi_growth: 'OI Growth', oi_g_qy: 'OI Gr. (Q)',
                  oi_3y: 'OI 3Y', oi_5y: 'OI 5Y', fcf_growth: 'FCF Growth', fcf_g_qy: 'FCF Gr. (Q)', fcf_qoq: 'FCF QoQ',
                  fcf_5y: 'FCF 5Y', ocf_growth: 'OCF Growth', ocf_g_qy: 'OCF Gr. (Q)', ocf_qoq: 'OCF QoQ', ocf_3y: 'OCF 3Y',
                  ocf_5y: 'OCF 5Y', ocf_10y: 'OCF 10Y', bvps_3y: 'BVPS 3Y', bvps_5y: 'BVPS 5Y', bvps_10y: 'BVPS 10Y',
                  total_cash: 'Total Cash', net_cash: 'Net Cash', net_cash_ps: 'Net Cash/Sh', net_cash_g: 'Net Cash Gr.',
                  cash_cap: 'Cash/Cap', cash_debt: 'Cash/Debt', debt_g_yoy: 'Debt YoY', debt_g_qoq: 'Debt QoQ',
                  debt_3y: 'Debt 3Y', debt_5y: 'Debt 5Y', equity: 'Equity', bvps: 'BVPS', tbv: 'Tang. Book', tbvps: 'TBVPS',
                  ppe: 'PP&E', cur_assets: 'Curr. Assets', lt_assets: 'LT Assets', cur_liab: 'Curr. Liab.', lt_liab: 'LT Liab.',
                  liabilities: 'Liabilities', wc: 'Work. Cap.', nwc: 'Net WC', wc_turnover: 'WC Turn.', quick_ratio: 'Quick',
                  debt_fcf: 'Debt/FCF', nd_equity: 'ND/Equity', nd_ebitda: 'ND/EBITDA', nd_fcf: 'ND/FCF',
                  dso: 'DSO', dio: 'DIO', dpo: 'DPO', ccc: 'CCC', dps: 'DPS', last_div: 'Last Div.', div_ttm: 'Div. TTM',
                  yield_ttm: 'Yield TTM', avg_yield_5y: 'Avg Yield 5Y', div_1y: 'Div Gr. 1Y', div_up_years: 'Div Gr. Yrs',
                  div_10y: 'Div Gr. 10Y', fcf_payout: 'FCF Payout', div_freq: 'Frequency', ex_div: 'Ex-Div',
                  pay_date: 'Pay Date', net_buyback: 'Net Buyback', float_shares: 'Float', float_pct: 'Float %',
                  shares_qoq: 'Shares QoQ', insider_pct: 'Insider Own', short_float: 'Short % Float', short_ratio: 'Days to Cover',
                  short_chg: 'Short Chg',
                  ins_buyers_90: 'Insider Buyers', ins_buy_90: 'Insider Buying', inst_chg: 'Fund Shares', inst_holders_chg: 'Fund Holders',
                  target_chg: 'Target Chg', net_upgrades: 'Net Upgrades',
                  top_rating: 'Top Analysts', top_count: 'Top #', top_target: 'Top Target', top_upside: 'Top Upside' };
  const head = k => SHORT[k] || METRICS[k].label;

  // Table views: column sets for the result tabs
  const VIEWS = [
    ['overview', 'Overview', ['price', 'change_pct', 'market_cap', 'sector', 'keyn', 'val_view', 'growth_view', 'profitable', 'health', 'moat_level', 'risk']],
    ['glance', 'At a Glance', ['market_cap', 'phase', 'val_view', 'growth_view', 'profitable', 'health', 'risk', 'mgmt', 'moat_dir', 'resilience', 'div_status']],
    ['ratings', 'Ratings', ['price', 'market_cap', 'keyn', 'keyn_pts', 'technical', 'wall_street', 'upside', 'valuation', 'growth', 'profitability', 'momentum', 'revisions']],
    ['quality', 'Quality', ['market_cap', 'moat_level', 'moat_dir', 'roic', 'gross_margin', 'fcf_margin', 'profit_years', 'fcf_conv', 'predictability', 'debt_ebitda']],
    ['growth', 'Growth', ['market_cap', 'phase', 'rev_growth', 'rev_3y', 'rev_streak', 'rev_fwd', 'eps_growth', 'eps_3y', 'fcf_3y', 'rule40', 'gm_trend']],
    ['valuation', 'Valuation', ['price', 'market_cap', 'pe_ttm', 'pe_fwd', 'peg', 'p_gp', 'ev_ebitda', 'p_fcf', 'fcf_yield', 'valuation', 'upside']],
    ['income', 'Income', ['price', 'market_cap', 'div_yield', 'payout', 'div_5y', 'div_years', 'buyback_yield', 'sh_yield', 'shares_3y']],
    ['momentum', 'Momentum', ['price', 'change_pct', 'market_cap', 'perf_1m', 'perf_ytd', 'perf_1y', 'off_high', 'vs_ma200', 'trend', 'rel_volume', 'technical']],
    ['price', 'Price & Volume', ['price', 'change_pct', 'open', 'day_low', 'day_high', 'volume', 'avg_volume', 'dollar_vol', 'pre_chg', 'post_chg', 'low_52w', 'high_52w']],
    ['returns', 'Returns', ['price', 'market_cap', 'tr_ytd', 'tr_1y', 'tr_3y', 'tr_5y', 'tr_10y', 'cagr_5y', 'cagr_10y', 'ath_chg', 'ret_first', 'ipo_ret']],
    ['technicals', 'Technicals', ['price', 'change_pct', 'rsi', 'rs', 'atr_pct', 'vs_ma50', 'vs_ma200', 'ma50_200', 'beta_1y', 'vol_1y', 'mdd_1y']],
    ['risk', 'Risk', ['market_cap', 'beta_5y', 'vol_3y', 'sharpe_3y', 'sortino_3y', 'mdd_5y', 'altman_z', 'piotroski', 'nd_ebitda', 'short_float']],
    ['dividends', 'Dividends', ['price', 'div_yield', 'dps', 'payout', 'fcf_payout', 'div_5y', 'div_up_years', 'div_freq', 'ex_div', 'pay_date']],
    ['financials', 'Financials', ['market_cap', 'revenue', 'gp', 'op_income', 'net_income', 'ebitda', 'eps_ttm', 'ocf', 'fcf', 'sbc']],
    ['balance', 'Balance Sheet', ['market_cap', 'total_cash', 'debt', 'net_cash', 'assets', 'equity', 'bvps', 'current_ratio', 'quick_ratio', 'de']],
    ['earnings', 'Earnings', ['price', 'earnings_at', 'earnings_time', 'est_eps_q', 'eps_g_q', 'rev_g_q', 'last_earnings', 'eps_surprise', 'beat_streak', 'eps_rev']],
    ['fairvalue', 'Fair Value', ['price', 'target', 'upside', 'lynch_fv', 'lynch_up', 'graham_num', 'graham_up', 'graham_fv', 'pe_avg_5y', 'pe_ttm']],
    ['shorts', 'Short Interest', ['price', 'market_cap', 'float_shares', 'short_float', 'short_pct', 'short_ratio', 'short_chg', 'insider_pct', 'inst_pct']],
    ['company', 'Company', ['market_cap', 'sector', 'industry', 'themes', 'country', 'employees', 'founded', 'ipo_date', 'in_index', 'w_sp500', 'fy_end']],
  ];
  // "Alphabet Inc. - Class C Capital Stock" -> "Alphabet Inc. Class C"; "Coca-Cola Company (The)" -> "Coca-Cola Company"
  const shortName = n => String(n || '').replace(/\s*\(The\)$/i, '').replace(/\s+-\s+(Class [A-Z]).*$/i, ' $1')
    .replace(/\s+-?\s*American Depositary.*$/i, '').replace(/\s+-\s+.*$/, '');

  // ── Formatting ──
  const NA = '<span class="sc-na">–</span>';
  const bigN = v => { const a = Math.abs(v), s = v < 0 ? '−' : '';
    return a >= 1e12 ? s + (a / 1e12).toFixed(2) + 'T' : a >= 1e9 ? s + (a / 1e9).toFixed(1) + 'B' : a >= 1e6 ? s + (a / 1e6).toFixed(1) + 'M' : a >= 1e3 ? s + (a / 1e3).toFixed(0) + 'K' : s + a.toFixed(0); };
  // over 1,000%: whole numbers with separators (+263,100%)
  const pctS = (v, d = 1) => Math.abs(v) >= 10 ? Math.round(v * 100).toLocaleString('en-US') + '%' : (v * 100).toFixed(d) + '%';
  const sign = v => v > 0 ? '+' : v < 0 ? '−' : '';
  const dirCls = v => v == null || Math.abs(v) < 1e-9 ? 'sc-flat' : v > 0 ? 'sc-up' : 'sc-dn';
  const pill = l => l ? `<span class="sc-pill ${LABEL_CLS[l]}">${l}</span>` : NA;
  const SHORT_MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  // Days from today to an ISO date (negative: past)
  const daysTo = v => (new Date(v + 'T12:00:00') - new Date()) / 864e5;
  // Date metrics that can be ahead or behind (the others are in the past)
  const BOTH_WAYS = new Set(['ex_div', 'pay_date']);

  function cell(k, v) {
    if (v == null || v === '') return NA;
    switch (METRICS[k] ? METRICS[k].fmt : 'text') {
      case 'cap': return esc(CAPS[v] || v);
      case 'big': return (v < 0 ? '−$' : '$') + bigN(Math.abs(v));
      case 'price': return '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      case 'pct': return pctS(v);
      case 'chg': return `<span class="${dirCls(v)}">${sign(v)}${pctS(Math.abs(v))}</span>`;
      case 'x': return v.toFixed(1) + 'x';
      case 'ratio': return v.toFixed(2);
      case 'n': return Math.round(v).toLocaleString('en-US');
      case 'sn': return `<span class="${dirCls(v)}">${sign(v)}${Math.abs(Math.round(v)).toLocaleString('en-US')}</span>`;
      case 'vol': return bigN(v);
      case 'keyn': return `<span class="sc-rt"><b>${v}</b>${pill(keynLabel(v))}</span>`;
      case 'five': return `<span class="sc-rt"><b>${v.toFixed(2)}</b>${pill(fiveLabel(v))}</span>`;
      case 'grade': return `<span class="sc-chip g${grade(v)[0]}">${grade(v)}</span>`;
      case 'moat': return `<span class="sc-ms"><b>${v.toFixed(1)}</b><i><i style="width:${v * 10}%"></i></i></span>`;
      case 'tag': return `<span class="sc-tag t-${(TONE[k] || {})[v] || 'n'}">${esc(v)}</span>`;
      case 'pts': return `<span class="${dirCls(v)}">${sign(v)}${(Math.abs(v) * 100).toFixed(1)} pts</span>`;
      case 'yrs': return `${Math.round(v)} ${Math.round(v) === 1 ? 'yr' : 'yrs'}`;
      case 'yrs1': return `${v.toFixed(1)} yrs`;
      case 'of5': return `<span class="sc-of5 n${v}"><b>${v}</b>/5</span>`;
      case 'date': { const d = new Date(v + 'T12:00:00'); return `${SHORT_MONTH[d.getMonth()]} ${d.getDate()}`; }
      case 'day': { const d = new Date(v + 'T12:00:00'); return `${SHORT_MONTH[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`; }
      case 'year': return String(v);
      case 'eps': return (v < 0 ? '−$' : '$') + Math.abs(v).toFixed(2);
      case 'n1': return v.toFixed(1);
      case 'pct2': return pctS(v, 2);
      case 'multi': return esc(v);
      case 'trend': return `<span class="sc-tag t-${v > 0 ? 'g' : v < 0 ? 'b' : 'm'}">${TRENDS[v]}</span>`;
      default: return esc(v);
    }
  }
  // Plain-text value (filter hints, card stats)
  function plain(k, v) {
    if (v == null || v === '') return '';
    const f = METRICS[k] ? METRICS[k].fmt : 'text';
    if (f === 'keyn') return `${v} ${keynLabel(v)}`;
    if (f === 'five') return `${v.toFixed(2)} ${fiveLabel(v)}`;
    if (f === 'grade') return grade(v);
    if (f === 'trend') return TRENDS[v];
    if (f === 'cap') return CAPS[v] || v;
    if (f === 'chg') return sign(v) + pctS(Math.abs(v));
    if (f === 'sn') return sign(v) + Math.abs(Math.round(v));
    if (f === 'pts' || f === 'yrs' || f === 'yrs1' || f === 'of5') return cell(k, v).replace(/<[^>]+>/g, '');
    return cell(k, v).replace(/<[^>]+>/g, '');
  }

  // ── Filters ──
  // {k, min, max} on numbers (stored in the column's own units: fractions for %);
  // {k, in: [...]} on text, size, ratings (labels), grades (letters), moat level, trend;
  // {k, days: N} on dates (next N days).
  function kindOf(k) {
    const f = METRICS[k].fmt;
    if (['text', 'cap', 'tag', 'trend', 'multi'].includes(f)) return 'set';
    if (f === 'keyn' || f === 'five') return 'rating';
    if (f === 'grade') return 'grade';
    if (f === 'date') return 'date';
    if (f === 'day') return 'day';
    return 'num';
  }
  function test(f, v) {
    const kind = kindOf(f.k);
    if (v == null || v === '') return false;
    if (kind === 'rating') return f.in.includes(METRICS[f.k].fmt === 'keyn' ? keynLabel(v) : fiveLabel(v));
    if (kind === 'grade') return f.in.includes(grade(v)[0]);
    if (kind === 'set') return METRICS[f.k].fmt === 'multi' ? String(v).split(', ').some(x => f.in.includes(x)) : f.in.includes(String(v));
    if (kind === 'date') {
      const d = daysTo(v);
      return d >= -1 && d <= f.days;
    }
    if (kind === 'day') {
      const d = daysTo(v);
      if (f.ago > 0) return d <= -f.ago;
      return f.days > 0 ? d >= -1 && d <= f.days : d <= 1 && d >= f.days;
    }
    return (f.min == null || v >= f.min) && (f.max == null || v <= f.max);
  }
  // Units used to type a number into a filter
  function unit(k) {
    const f = METRICS[k].fmt;
    if (f === 'pct' || f === 'chg' || f === 'pct2') return { s: '%', m: 100 };
    if (f === 'eps') return { s: '$', m: 1 };
    if (f === 'pts') return { s: ' pts', m: 100 };
    if (f === 'yrs' || f === 'yrs1') return { s: ' yrs', m: 1 };
    if (f === 'big') return { s: '$B', m: 1e-9 };
    if (f === 'vol') return { s: 'M', m: 1e-6 };
    if (f === 'x') return { s: 'x', m: 1 };
    return { s: '', m: 1 };
  }
  const trimNum = n => String(+n.toFixed(4));
  const dayText = n => n >= 365 && n % 365 === 0 ? (n === 365 ? '1 year' : `${n / 365} years`) : `${n} days`;
  function describe(f) {
    const m = METRICS[f.k], kind = kindOf(f.k);
    if (kind === 'date') return `${m.label}: next ${f.days} days`;
    if (kind === 'day') return `${m.label}: ${f.ago > 0 ? `over ${dayText(f.ago)} ago` : f.days > 0 ? `next ${dayText(f.days)}` : `last ${dayText(-f.days)}`}`;
    if (kind !== 'num') {
      const vals = f.in.map(v => f.k === 'cap' ? CAPS[v] : f.k === 'trend' ? TRENDS[v] : v);
      return `${m.label}: ${vals.length > 2 ? vals.slice(0, 2).join(', ') + ` +${vals.length - 2}` : vals.join(', ')}`;
    }
    const u = unit(f.k), show = v => {
      const n = v * u.m;
      return u.s === '$B' ? `$${trimNum(n)}B` : u.s === 'M' ? `${trimNum(n)}M` : u.s === '$' ? `$${trimNum(n)}` : `${trimNum(n)}${u.s}`;
      // n.b. trimNum keeps up to 4 decimals
    };
    // "just above / below zero" presets read better by name than as ≥ 0.0001%
    const tiny = v => v != null && Math.abs(v) === 0.000001;
    const named = (tiny(f.min) || tiny(f.max)) && (PRESETS[f.k] || []).find(p => p[1] === f.min && p[2] === f.max);
    if (named) return `${m.label}: ${named[0]}`;
    if (f.min != null && f.max != null) return `${m.label}: ${show(f.min)} to ${show(f.max)}`;
    if (f.min != null) return `${m.label} ≥ ${show(f.min)}`;
    return `${m.label} ≤ ${show(f.max)}`;
  }

  // A filter counts once it has a bound, a choice or a window
  // Labels renamed since a screen or link was saved
  const RENAMED = { val_view: { 'Undervalued': 'Cheap', 'Slightly undervalued': 'Slightly cheap', 'Fairly valued': 'In line',
                                'Slightly overvalued': 'Slightly expensive', 'Overvalued': 'Expensive' } };
  const upgrade = f => (RENAMED[f.k] && Array.isArray(f.in) ? { ...f, in: f.in.map(v => RENAMED[f.k][v] || v) } : f);

  function active(f) {
    const kind = kindOf(f.k);
    if (kind === 'num') return f.min != null || f.max != null;
    if (kind === 'date') return f.days > 0;
    if (kind === 'day') return !!f.days || f.ago > 0;
    return Array.isArray(f.in) && f.in.length > 0;
  }
  function run(screen, rows) {
    const fs = screen.filters.filter(active);
    let out = rows.filter(r => fs.every(f => test(f, r[f.k])));
    const k = screen.sort || 'market_cap', sg = screen.dir === 'asc' ? 1 : -1;
    const order = TAGS[k] ? Object.fromEntries(TAGS[k].map(([v], i) => [v, -i])) : k === 'cap' ? { mega: 5, large: 4, mid: 3, small: 2, micro: 1, nano: 0 } : null;
    const txt = !order && (['symbol', 'name'].includes(k) || kindOf(k) === 'set');
    const tie = { keyn: 'keyn_pts', wall_street: 'analysts' }[k] || 'market_cap';
    out.sort((a, b) => {
      const x = order && a[k] != null ? order[a[k]] : a[k], y = order && b[k] != null ? order[b[k]] : b[k];
      if (x == null || y == null) return (x == null) - (y == null);
      if (txt) return sg * String(x).localeCompare(String(y));
      return sg * (x < y ? -1 : x > y ? 1 : 0) || (b[tie] || 0) - (a[tie] || 0);
    });
    return out;
  }

  const needs = screen => [...new Set(['market_cap', ...screen.cols, ...screen.filters.map(f => f.k), screen.sort].filter(Boolean))];

  // ── Quick picks for number filters: [label, min, max] in the column's own units ──
  const P = (l, min = null, max = null) => [l, min, max];
  const UP = [P('Growing', 0), P('Over 10%', 0.1), P('Over 20%', 0.2), P('Over 30%', 0.3), P('Over 50%', 0.5), P('Shrinking', null, 0)];
  const MARGIN = [P('Positive', 0), P('Over 10%', 0.1), P('Over 20%', 0.2), P('Over 30%', 0.3), P('Over 50%', 0.5), P('Negative', null, 0)];
  const MULT = [P('Under 10x', 0, 10), P('Under 15x', 0, 15), P('Under 20x', 0, 20), P('Under 30x', 0, 30), P('Over 50x', 50)];
  const DOLLARS = [P('Over $100M', 1e8), P('Over $1B', 1e9), P('Over $10B', 1e10), P('Over $100B', 1e11), P('Negative', null, 0)];
  const PERF = [P('Up', 0), P('Up 10%+', 0.1), P('Up 25%+', 0.25), P('Up 50%+', 0.5), P('Down', null, 0), P('Down 20%+', null, -0.2)];
  const PRESETS = {
    market_cap: [P('Over $300M', 3e8), P('Over $2B', 2e9), P('Over $10B', 1e10), P('Over $200B', 2e11), P('Under $2B', null, 2e9)],
    ev: DOLLARS, revenue: DOLLARS, net_income: DOLLARS, fcf: DOLLARS, ebitda: DOLLARS, cash: DOLLARS.slice(0, 4), debt: DOLLARS.slice(0, 4),
    net_debt: [P('Net cash', null, 0), P('Net debt', 0)],
    price: [P('Under $5', null, 5), P('$5 to $50', 5, 50), P('Over $50', 50), P('Over $100', 100), P('Over $500', 500)],
    change_pct: [P('Up', 0), P('Up 2%+', 0.02), P('Up 5%+', 0.05), P('Down', null, 0), P('Down 5%+', null, -0.05)],
    analysts: [P('3 or more', 3), P('10 or more', 10), P('20 or more', 20)],
    top_count: [P('1 or more', 1), P('3 or more', 3), P('5 or more', 5)],
    top_upside: [P('Any upside', 0), P('Over 10%', 0.1), P('Over 25%', 0.25), P('Below target price', null, 0)],
    upside: [P('Any upside', 0), P('Over 10%', 0.1), P('Over 25%', 0.25), P('Over 50%', 0.5), P('Below target price', null, 0)],
    eps_up: [P('1 or more', 1), P('3 or more', 3), P('5 or more', 5)], eps_down: [P('None', null, 0), P('1 or more', 1)],
    eps_rev: [P('Raised', 0), P('Raised 5%+', 0.05), P('Cut', null, 0), P('Cut 5%+', null, -0.05)],
    rev_growth: UP, rev_fwd: UP, rev_3y: UP, rev_5y: UP, gp_growth: UP, eps_growth: UP, eps_fwd: UP, eps_3y: UP, fcf_3y: UP,
    rev_streak: [P('2+ years', 2), P('3+ years', 3), P('5+ years', 5), P('10+ years', 10)],
    rule40: [P('40% or more', 0.4), P('30% or more', 0.3), P('20% or more', 0.2), P('Under 0%', null, 0)],
    gm_trend: [P('Expanding', 0.02), P('Holding', -0.02, 0.02), P('Shrinking', null, -0.02)],
    gross_margin: MARGIN, op_margin: MARGIN, net_margin: MARGIN, fcf_margin: MARGIN, roe: MARGIN, roa: MARGIN.slice(0, 4), roic: MARGIN,
    profit_years: [P('All 5 years', 5), P('4 or more', 4), P('3 or more', 3), P('None', null, 0)],
    fcf_conv: [P('80% or more', 0.8), P('100% or more', 1), P('Under 50%', null, 0.5)],
    rnd_pct: [P('Any R&D', 0.001), P('Over 5%', 0.05), P('Over 10%', 0.1), P('Over 20%', 0.2)],
    sga_pct: [P('Under 10%', null, 0.1), P('Under 20%', null, 0.2), P('Under 30%', null, 0.3)],
    de: [P('Under 0.5', null, 0.5), P('Under 1', null, 1), P('Under 2', null, 2), P('Over 2', 2)],
    current_ratio: [P('Over 1', 1), P('Over 1.5', 1.5), P('Over 2', 2), P('Under 1', null, 1)],
    debt_ebitda: [P('Under 1x', null, 1), P('Under 2x', null, 2), P('Under 3x', null, 3), P('Over 4x', 4)],
    int_cover: [P('Over 5x', 5), P('Over 10x', 10), P('Under 2x', null, 2)],
    cash_runway: [P('Under 1 year', null, 1), P('Under 2 years', null, 2), P('Over 3 years', 3)],
    pe_ttm: MULT, pe_fwd: MULT, ev_ebitda: MULT, ev_ebit: MULT, p_fcf: MULT, p_ocf: MULT,
    ps: [P('Under 1x', 0, 1), P('Under 2x', 0, 2), P('Under 5x', 0, 5), P('Under 10x', 0, 10), P('Over 20x', 20)],
    ev_sales: [P('Under 1x', 0, 1), P('Under 2x', 0, 2), P('Under 5x', 0, 5), P('Under 10x', 0, 10), P('Over 20x', 20)],
    p_gp: [P('Under 2x', 0, 2), P('Under 5x', 0, 5), P('Under 10x', 0, 10), P('Over 20x', 20)],
    pb: [P('Under 1x', 0, 1), P('Under 2x', 0, 2), P('Under 5x', 0, 5)],
    peg: [P('Under 1', 0, 1), P('Under 1.5', 0, 1.5), P('Under 2', 0, 2)],
    fcf_yield: [P('Positive', 0), P('Over 5%', 0.05), P('Over 8%', 0.08), P('Over 12%', 0.12)],
    earn_yield: [P('Positive', 0), P('Over 5%', 0.05), P('Over 8%', 0.08), P('Over 12%', 0.12)],
    div_yield: [P('Pays a dividend', 0.0001), P('Over 2%', 0.02), P('Over 3%', 0.03), P('Over 5%', 0.05), P('None', null, 0)],
    payout: [P('Under 50%', null, 0.5), P('Under 75%', null, 0.75), P('Over 100%', 1)],
    div_3y: UP.slice(0, 4), div_5y: UP.slice(0, 4),
    div_years: [P('5+ years', 5), P('10+ years', 10), P('15+ years', 15)],
    buyback_yield: [P('Any buybacks', 0.001), P('Over 2%', 0.02), P('Over 5%', 0.05)],
    sh_yield: [P('Over 2%', 0.02), P('Over 4%', 0.04), P('Over 6%', 0.06), P('Over 10%', 0.1)],
    shares_1y: [P('Shrinking', null, -0.005), P('Down 2%+', null, -0.02), P('Flat', -0.005, 0.005), P('Up 2%+', 0.02), P('Up 10%+', 0.1)],
    shares_3y: [P('Shrinking', null, -0.005), P('Down 2%+ a year', null, -0.02), P('Flat', -0.005, 0.005), P('Up 2%+ a year', 0.02), P('Up 10%+ a year', 0.1)],
    health_score: [P('80 or more', 80), P('60 or more', 60), P('Under 40', null, 39.9)],
    risk_score: [P('Under 20', null, 19.9), P('Under 40', null, 39.9), P('60 or more', 60)],
    mgmt_score: [P('75 or more', 75), P('55 or more', 55), P('Under 35', null, 34.9)],
    quality_value: [P('80 or more', 80), P('70 or more', 70), P('Under 30', null, 30)],
    rps_3y: UP, net_cash_pct: [P('Net cash', 0), P('Net cash 10%+', 0.1), P('Net cash 25%+', 0.25), P('Net debt over 50%', null, -0.5)],
    gevs: [P('Under 0.1', 0, 0.1), P('Under 0.2', 0, 0.2), P('Under 0.5', 0, 0.5)],
    ret_risk: [P('Over 1', 1), P('Over 0.5', 0.5), P('Negative', null, 0)],
    adj_fcf_yield: [P('Positive', 0), P('Over 5%', 0.05), P('Over 8%', 0.08)],
    ins_cap: [P('Net buying', 0.000001), P('Over 0.1% of cap', 0.001), P('Selling over 0.5%', null, -0.005)],
    net_rev: [P('More raising', 0.000001), P('Half or more raising', 0.5), P('More cutting', null, -0.000001)],
    moat: [P('8 or more', 8), P('6 or more', 6), P('Under 4', null, 4)],
    recession: [P('Sales grew', 0), P('Fell under 10%', -0.1), P('Fell 20%+', null, -0.2)],
    top_customer: [P('Over 10%', 0.1), P('Over 25%', 0.25), P('Over 50%', 0.5)],
    volume: [P('Over 100K', 1e5), P('Over 1M', 1e6), P('Over 10M', 1e7)],
    avg_volume: [P('Over 100K', 1e5), P('Over 500K', 5e5), P('Over 1M', 1e6), P('Over 10M', 1e7)],
    rel_volume: [P('Over 1.5x', 1.5), P('Over 2x', 2), P('Over 3x', 3), P('Under 0.5x', null, 0.5)],
    perf_1w: PERF, perf_1m: PERF, perf_3m: PERF, perf_6m: PERF, perf_ytd: PERF, perf_1y: PERF, mom_12m: PERF,
    off_high: [P('Within 3%', -0.03), P('Within 10%', -0.1), P('Down 20%+', null, -0.2), P('Down 30%+', null, -0.3), P('Down 50%+', null, -0.5)],
    range_52w: [P('Top quarter', 0.75), P('Upper half', 0.5), P('Bottom quarter', null, 0.25)],
    vs_ma50: [P('Above', 0), P('Below', null, 0), P('10%+ above', 0.1), P('10%+ below', null, -0.1)],
    vs_ma200: [P('Above', 0), P('Below', null, 0), P('10%+ above', 0.1), P('10%+ below', null, -0.1)],
    inst_pct: [P('Over 25%', 0.25), P('Over 50%', 0.5), P('Over 75%', 0.75), P('Under 10%', null, 0.1)],
    inst_holders: [P('50 or more', 50), P('250 or more', 250), P('1,000 or more', 1000)],
    ins_net: [P('Net buying', 1), P('Net selling', null, -1)], ins_buyers: [P('1 or more', 1), P('2 or more', 2), P('3 or more', 3)],
    ins_buyers_90: [P('1 or more', 1), P('2 or more', 2), P('3 or more', 3)],
    ins_buy_90: [P('Any buying', 1), P('Over $100K', 1e5), P('Over $1M', 1e6), P('Over $10M', 1e7)],
    inst_chg: [P('Funds adding', 0.000001), P('Up 5%+', 0.05), P('Up 10%+', 0.1), P('Funds selling', null, -0.000001), P('Down 10%+', null, -0.1)],
    inst_holders_chg: [P('More funds', 0.000001), P('Up 10%+', 0.1), P('Up 25%+', 0.25), P('Fewer funds', null, -0.000001)],
    target_chg: [P('Raised', 0.000001), P('Raised 10%+', 0.1), P('Cut', null, -0.000001), P('Cut 10%+', null, -0.1)],
    net_upgrades: [P('More upgrades', 1), P('2 or more net', 2), P('More downgrades', null, -1)],
    short_pct: [P('Under 2%', null, 0.02), P('Over 10%', 0.1), P('Over 20%', 0.2)],
    vol_1y: [P('Under 20%', null, 0.2), P('Under 30%', null, 0.3), P('Over 50%', 0.5)],
  };
  {
    const set = (keys, list) => keys.split(' ').forEach(k => { PRESETS[k] = list; });
    const RISK_ADJ = [P('Over 0.5', 0.5), P('Over 1', 1), P('Over 2', 2), P('Negative', null, 0)];
    const DD = [P('Under 10%', -0.1), P('Under 20%', -0.2), P('Under 35%', -0.35), P('Over 50%', null, -0.5)];
    const VOLAT = [P('Under 20%', null, 0.2), P('Under 30%', null, 0.3), P('Over 50%', 0.5)];
    const BETA = [P('Under 0.5', null, 0.5), P('0.5 to 1', 0.5, 1), P('1 to 1.5', 1, 1.5), P('Over 1.5', 1.5), P('Negative', null, 0)];
    const MA = [P('Above', 0), P('Below', null, 0), P('10%+ above', 0.1), P('10%+ below', null, -0.1)];
    const STREAK_Y = [P('2+ years', 2), P('3+ years', 3), P('5+ years', 5), P('10+ years', 10)];
    const STREAK_Q = [P('2+ quarters', 2), P('4+ quarters', 4), P('8+ quarters', 8)];
    const BIG_PRICE = [P('Under $5', null, 5), P('$5 to $50', 5, 50), P('Over $50', 50), P('Over $100', 100)];
    const UPSIDE = [P('Any upside', 0), P('Over 10%', 0.1), P('Over 25%', 0.25), P('Over 50%', 0.5), P('Downside', null, 0)];
    const RATIO = [P('Under 1', 0, 1), P('Under 2', 0, 2), P('Under 5', 0, 5), P('Over 10', 10)];
    const SMALL_PCT = [P('Under 1%', null, 0.01), P('Under 5%', null, 0.05), P('Over 10%', 0.1), P('Over 20%', 0.2)];
    const OWN = [P('Over 5%', 0.05), P('Over 10%', 0.1), P('Over 25%', 0.25), P('Over 50%', 0.5)];
    const MOVE = [P('Up', 0), P('Up 2%+', 0.02), P('Up 5%+', 0.05), P('Down', null, 0), P('Down 5%+', null, -0.05)];
    set('perf_3y perf_5y perf_10y perf_15y perf_20y tr_1w tr_1m tr_3m tr_6m tr_ytd tr_1y tr_3y tr_5y tr_10y tr_15y tr_20y tr_all ret_first ipo_ret', PERF);
    set('cagr_1y cagr_3y cagr_5y cagr_10y cagr_15y cagr_20y cagr_all', [P('Positive', 0), P('Over 7%', 0.07), P('Over 10%', 0.1), P('Over 15%', 0.15), P('Over 25%', 0.25), P('Negative', null, 0)]);
    set('pre_chg post_chg gap chg_open', MOVE);
    set('ma50 ma200 open day_low day_high prev_close pre_price pre_close post_price top_target ipo_price low_52w high_52w ath atl ma20 ma150 atr target target_median target_low target_high lynch_fv graham_num graham_fv', BIG_PRICE);
    set('dollar_vol', [P('Over $1M', 1e6), P('Over $10M', 1e7), P('Over $100M', 1e8), P('Over $1B', 1e9)]);
    set('avg_volume_10d float_shares', [P('Over 1M', 1e6), P('Over 10M', 1e7), P('Over 100M', 1e8), P('Under 20M', null, 2e7)]);
    set('day_pos', [P('Top quarter', 0.75), P('Upper half', 0.5), P('Bottom quarter', null, 0.25)]);
    set('chg_52w_low atl_chg', [P('Within 10%', null, 0.1), P('Up 25%+', 0.25), P('Up 50%+', 0.5), P('Doubled', 1)]);
    set('ath_chg', [P('At a high (within 3%)', -0.03), P('Within 10%', -0.1), P('Down 25%+', null, -0.25), P('Down 50%+', null, -0.5), P('Down 80%+', null, -0.8)]);
    set('rsi rsi_w rsi_m', [P('Overbought (70+)', 70), P('Over 50', 50), P('Under 50', null, 50), P('Oversold (under 30)', null, 30)]);
    set('rs', [P('80 or more', 80), P('90 or more', 90), P('Under 30', null, 30)]);
    set('atr_pct', [P('Under 2%', null, 0.02), P('Under 4%', null, 0.04), P('Over 5%', 0.05)]);
    set('vs_ma20 vs_ma150', MA);
    set('ma50_200', [P('Golden cross (50 above 200)', 0), P('Death cross (50 below 200)', null, 0)]);
    set('beta_1y beta_2y beta_5y', BETA);
    set('sharpe_1y sharpe_3y sharpe_5y sortino_1y sortino_3y sortino_5y calmar_1y calmar_3y calmar_5y', RISK_ADJ);
    set('mdd_1y mdd_3y mdd_5y mdd_all', DD);
    set('vol_3y vol_5y vol_10y', VOLAT);
    set('employees', [P('Under 100', null, 100), P('Over 1,000', 1000), P('Over 10,000', 1e4), P('Over 100,000', 1e5)]);
    set('emp_chg', [P('Hiring', 1), P('Cutting', null, -1)]);
    set('emp_growth', [P('Growing', 0.000001), P('Over 10%', 0.1), P('Shrinking', null, -0.000001)]);
    set('founded', [P('Before 1900', null, 1899), P('Before 1950', null, 1949), P('Since 2000', 2000), P('Since 2010', 2010)]);
    set('w_sp500 w_ndx w_dji w_rut', [P('Over 0.1%', 0.001), P('Over 1%', 0.01), P('Over 3%', 0.03)]);
    set('est_eps_q eps_ttm eps_adj_ttm fcf_ps', [P('Positive', 0.000001), P('Over $1', 1), P('Over $5', 5), P('Negative', null, 0)]);
    set('est_rev_q', DOLLARS.slice(0, 4));
    set('eps_g_q eps_g_nq eps_g_ny eps_g_2y rev_g_q rev_g_nq rev_g_ny rev_g_2y', UP);
    set('eps_surprise', [P('Beat', 0), P('Beat 5%+', 0.05), P('Beat 10%+', 0.1), P('Missed', null, 0)]);
    set('beat_streak', [P('1 or more', 1), P('2 or more', 2), P('All 4', 4), P('None', null, 0)]);
    set('upside_low upside_high', UPSIDE);
    set('lynch_up graham_up graham_fv_up', UPSIDE);
    set('pe_adj sector_pe sector_pe_fwd industry_pe industry_pe_fwd ev_earnings ev_fcf p_ebitda p_fcf_sbc p_ocf_sbc pe_avg_3y pe_avg_5y pe_avg_10y cape p_ffo nd_fcf debt_fcf', MULT);
    set('ps_fwd ev_sales_fwd p_tbv p_ncav', [P('Under 0.67x', 0, 0.67), P('Under 1x', 0, 1), P('Under 2x', 0, 2), P('Under 5x', 0, 5), P('Over 10x', 10)]);
    set('fcf_ev', [P('Positive', 0), P('Over 5%', 0.05), P('Over 8%', 0.08), P('Over 12%', 0.12)]);
    set('wacc', [P('Under 7%', null, 0.07), P('Under 9%', null, 0.09), P('Over 11%', 0.11)]);
    set('altman_z', [P('Safe (over 3)', 3), P('Grey zone (1.8 to 3)', 1.8, 3), P('Distressed (under 1.8)', null, 1.8)]);
    set('piotroski', [P('8 or 9', 8), P('6 or more', 6), P('3 or less', null, 3)]);
    set('sloan', [P('Within ±10%', -0.1, 0.1), P('Over 10%', 0.1), P('Under −10%', null, -0.1)]);
    set('asset_turnover inv_turnover', [P('Over 0.5', 0.5), P('Over 1', 1), P('Over 2', 2), P('Over 5', 5)]);
    set('gp_assets roce roe_5y roa_5y roic_5y pretax_margin ebitda_margin ebit_margin', MARGIN);
    set('ncav_ps net_cash_ps bvps tbvps dps last_div div_ttm', [P('Positive', 0.000001), P('Over $1', 1), P('Over $5', 5), P('Negative', null, 0)]);
    set('gp op_income ebit ocf da capex cfi cff net_cf net_borrowing ocf_sbc fcf_sbc sbc rnd tax ffo total_cash net_cash assets equity tbv ppe goodwill cur_assets lt_assets cur_liab lt_liab liabilities wc nwc rev_per_emp profit_per_emp', DOLLARS);
    set('sbc_pct tax_rev capex_rev', SMALL_PCT);
    set('tax_rate', [P('Under 15%', null, 0.15), P('15% to 25%', 0.15, 0.25), P('Over 25%', 0.25)]);
    set('capex_da', [P('Over 1', 1), P('Over 2', 2), P('Under 1', null, 1)]);
    set('roic_chg_3y roic_chg_5y roic_chg_10y', [P('Rising', 0), P('Up 5+ pts', 0.05), P('Falling', null, 0), P('Down 5+ pts', null, -0.05)]);
    set('profit_run_y ni_streak eps_streak div_up_years', STREAK_Y);
    set('profit_run_q rev_q_streak ni_q_streak eps_q_streak', STREAK_Q);
    set('rev_g_qy rev_qoq rev_10y ni_growth ni_g_qy ni_qoq ni_3y ni_5y eps_g_qy eps_qoq eps_5y eps_10y gp_g_qy gp_3y gp_5y oi_growth oi_g_qy oi_3y oi_5y fcf_growth fcf_g_qy fcf_qoq fcf_5y ocf_growth ocf_g_qy ocf_qoq ocf_3y ocf_5y ocf_10y bvps_3y bvps_5y bvps_10y net_cash_g div_1y div_10y', UP);
    set('debt_g_yoy debt_g_qoq debt_3y debt_5y', [P('Paying down', null, 0), P('Down 10%+', null, -0.1), P('Rising', 0), P('Up 20%+', 0.2)]);
    set('cash_cap', [P('Over 10%', 0.1), P('Over 25%', 0.25), P('Over 50%', 0.5)]);
    set('cash_debt quick_ratio wc_turnover', [P('Over 0.5', 0.5), P('Over 1', 1), P('Over 2', 2), P('Under 0.5', null, 0.5)]);
    set('nd_equity', [P('Net cash', null, 0), P('Under 0.5', null, 0.5), P('Under 1', null, 1), P('Over 2', 2)]);
    set('nd_ebitda', [P('Net cash', null, 0), P('Under 1x', null, 1), P('Under 3x', null, 3), P('Over 4x', 4)]);
    set('dso dio dpo', [P('Under 30 days', null, 30), P('Under 60 days', null, 60), P('Over 90 days', 90)]);
    set('ccc', [P('Negative', null, 0), P('Under 30 days', null, 30), P('Over 90 days', 90)]);
    set('yield_ttm avg_yield_5y', [P('Pays a dividend', 0.0001), P('Over 2%', 0.02), P('Over 3%', 0.03), P('Over 5%', 0.05)]);
    set('fcf_payout', [P('Under 50%', null, 0.5), P('Under 75%', null, 0.75), P('Over 100%', 1)]);
    set('net_buyback', [P('Net buybacks', 0.000001), P('Over 2%', 0.02), P('Diluting', null, -0.000001), P('Diluting 5%+', null, -0.05)]);
    set('float_pct', [P('Under 50%', null, 0.5), P('Over 80%', 0.8), P('Over 95%', 0.95)]);
    set('shares_qoq', [P('Shrinking', null, -0.001), P('Flat', -0.001, 0.001), P('Up 1%+', 0.01), P('Up 5%+', 0.05)]);
    set('insider_pct', OWN);
    set('short_float', [P('Under 2%', null, 0.02), P('Over 10%', 0.1), P('Over 20%', 0.2), P('Over 30%', 0.3)]);
    set('short_ratio', [P('Under 2 days', null, 2), P('Over 5 days', 5), P('Over 10 days', 10)]);
    set('short_chg', [P('Rising', 0), P('Up 20%+', 0.2), P('Falling', null, 0), P('Down 20%+', null, -0.2)]);
  }
  // value at percentile q of a column (rows with a value only)
  function quantile(rows, k, q) {
    const v = rows.map(r => r[k]).filter(x => x != null).sort((a, b) => a - b);
    return v.length ? v[Math.min(v.length - 1, Math.floor(q * v.length))] : null;
  }
  // Relative picks from the data: the best/worst slice of stocks that report the measure
  function relative(rows, k) {
    const m = METRICS[k], hi = m.dir !== 'asc', out = [];
    for (const [l, q] of [['Best 10%', 0.1], ['Best 25%', 0.25], ['Better half', 0.5], ['Worst 25%', -0.25]]) {
      const top = q > 0 === hi, t = quantile(rows, k, top ? 1 - Math.abs(q) : Math.abs(q));
      if (t == null) continue;
      out.push(top ? P(l, t) : P(l, null, t));
    }
    return out;
  }

  // ── Keyn's screens ──
  const R_BUY = ['Strong Buy', 'Buy'];
  const BASE = ['price', 'change_pct', 'market_cap'];
  const S = (id, group, icon, name, desc, filters, cols, sort, dir = 'desc') => ({ id, group, icon, name, desc, filters, cols, sort, dir });
  const SCREENS = [
    S('all', 'Start here', 'grid', 'All stocks', 'Every US-listed stock we cover, biggest first. Add filters and columns to make it yours.',
      [], ['price', 'change_pct', 'market_cap', 'sector', 'keyn', 'val_view', 'growth_view', 'profitable', 'health', 'moat_level', 'risk'], 'market_cap'),
    S('top-keyn', 'Ratings', 'star', 'Top Keyn rated', 'Stocks with a Keyn rating of 9 or 10, our strongest call to beat the S&P 500.',
      [{ k: 'keyn', in: ['Strong Buy'] }], [...BASE, 'keyn', 'keyn_pts', 'technical', 'wall_street', 'valuation', 'growth', 'profitability', 'momentum'], 'keyn'),
    S('all-agree', 'Ratings', 'check', 'Everyone agrees', 'Buy or better from Keyn, the technicals and Wall Street at once.',
      [{ k: 'keyn', in: R_BUY }, { k: 'technical', in: R_BUY }, { k: 'wall_street', in: R_BUY }, { k: 'analysts', min: 3 }],
      [...BASE, 'keyn', 'technical', 'wall_street', 'analysts', 'upside'], 'keyn'),
    S('street-favorites', 'Ratings', 'users', 'Wall Street favorites', 'Strong Buy from brokerage analysts, with at least 10 covering the stock.',
      [{ k: 'wall_street', in: ['Strong Buy'] }, { k: 'analysts', min: 10 }], [...BASE, 'wall_street', 'analysts', 'upside', 'keyn', 'eps_up'], 'wall_street'),
    S('target-upside', 'Ratings', 'target', 'Most upside to targets', 'Where the average analyst price target sits furthest above the price. $2B and up, 5+ analysts.',
      [{ k: 'analysts', min: 5 }, { k: 'market_cap', min: 2e9 }], [...BASE, 'upside', 'analysts', 'wall_street', 'keyn'], 'upside'),
    S('rising-estimates', 'Ratings', 'arrow-up', 'Estimates on the rise', 'Analysts raising this year’s earnings estimates, with none cutting in the last 30 days.',
      [{ k: 'eps_up', min: 3 }, { k: 'eps_down', max: 0 }], [...BASE, 'eps_up', 'eps_down', 'eps_rev', 'revisions', 'keyn'], 'eps_up'),

    S('wide-moats', 'Quality', 'shield', 'Wide moats', 'Companies whose returns have stayed well above their industry for years.',
      [{ k: 'moat_level', in: ['Wide'] }], [...BASE, 'moat', 'moat_level', 'roe', 'op_margin', 'rev_5y', 'keyn'], 'moat'),
    S('moats-fair-price', 'Quality', 'tag', 'Moats at a fair price', 'Wide or narrow moats with a valuation grade of B or better.',
      [{ k: 'moat_level', in: ['Wide', 'Narrow'] }, { k: 'valuation', in: ['A', 'B'] }], [...BASE, 'moat_level', 'valuation', 'pe_ttm', 'fcf_yield', 'keyn'], 'moat'),
    S('profit-machines', 'Quality', 'bolt', 'Profit machines', 'Net margins and returns on equity of 20% or more. $1B and up.',
      [{ k: 'net_margin', min: 0.2 }, { k: 'roe', min: 0.2 }, { k: 'market_cap', min: 1e9 }],
      [...BASE, 'net_margin', 'roe', 'fcf_margin', 'rev_growth', 'profitability'], 'fcf_margin'),
    S('compounders-roic', 'Quality', 'layers', 'Capital compounders', 'Returns of 20%+ on the money in the business, profitable all 5 years, sales up 8%+ a year.',
      [{ k: 'roic', min: 0.2 }, { k: 'profit_years', min: 5 }, { k: 'rev_5y', min: 0.08 }],
      [...BASE, 'roic', 'profit_years', 'rev_5y', 'fcf_conv', 'moat_level', 'keyn'], 'roic'),
    S('widening-moats', 'Quality', 'trend', 'Widening moats', 'Wide or narrow moats whose edge over the industry grew over the last 3 years.',
      [{ k: 'moat_level', in: ['Wide', 'Narrow'] }, { k: 'moat_dir', in: ['Widening'] }],
      [...BASE, 'moat_level', 'moat_dir', 'pricing', 'cost_adv', 'roic', 'keyn'], 'moat'),
    S('all-weather', 'Quality', 'calendar', 'All-weather businesses', 'Steady sales that held up in the last two recessions, profitable every year for 5.',
      [{ k: 'predictability', in: ['Steady'] }, { k: 'recession', min: -0.02 }, { k: 'profit_years', min: 5 }],
      [...BASE, 'predictability', 'recession', 'profit_years', 'op_margin', 'keyn'], 'market_cap'),
    S('fortress', 'Quality', 'castle', 'Fortress balance sheets', 'Profitable, more cash than debt, and twice the short-term assets it needs.',
      [{ k: 'net_debt', max: 0 }, { k: 'current_ratio', min: 2 }, { k: 'net_margin', min: 0 }, { k: 'market_cap', min: 1e9 }],
      [...BASE, 'cash', 'net_debt', 'current_ratio', 'net_margin', 'keyn'], 'cash'),

    S('cheap-profitable', 'Value', 'coin', 'Cheap and profitable', 'P/E under 15 with a profitability grade of B or better. $1B and up.',
      [{ k: 'pe_ttm', min: 0, max: 15 }, { k: 'profitability', in: ['A', 'B'] }, { k: 'market_cap', min: 1e9 }],
      [...BASE, 'pe_ttm', 'ev_ebitda', 'fcf_yield', 'profitability', 'keyn'], 'pe_ttm', 'asc'),
    S('cash-on-sale', 'Value', 'cash', 'Cash machines on sale', 'Free cash flow yields of 8% or more. $1B and up.',
      [{ k: 'fcf_yield', min: 0.08 }, { k: 'market_cap', min: 1e9 }], [...BASE, 'fcf_yield', 'p_fcf', 'fcf_margin', 'net_debt', 'keyn'], 'fcf_yield'),
    S('fallen-quality', 'Value', 'arrow-down', 'Fallen quality', 'Highly profitable companies 30% or more below their 52-week high. $2B and up.',
      [{ k: 'off_high', max: -0.3 }, { k: 'profitability', in: ['A'] }, { k: 'market_cap', min: 2e9 }],
      [...BASE, 'off_high', 'profitability', 'pe_ttm', 'moat_level', 'keyn'], 'off_high', 'asc'),

    S('fast-growers', 'Growth', 'rocket', 'Fast growers', 'Sales up 25% or more, with analysts expecting 15%+ this year.',
      [{ k: 'rev_growth', min: 0.25 }, { k: 'rev_fwd', min: 0.15 }], [...BASE, 'rev_growth', 'rev_fwd', 'eps_growth', 'gross_margin', 'growth'], 'rev_growth'),
    S('compounders', 'Growth', 'layers', 'Steady compounders', 'Sales growing 10%+ a year for 5 years and EPS 10%+ for 3, with ROE of 15% or more.',
      [{ k: 'rev_5y', min: 0.1 }, { k: 'eps_3y', min: 0.1 }, { k: 'roe', min: 0.15 }], [...BASE, 'rev_5y', 'eps_3y', 'roe', 'moat_level', 'keyn'], 'rev_5y'),
    S('rule-of-40', 'Growth', 'bolt', 'Rule of 40 leaders', 'Revenue growth plus FCF margin of 40% or more, growing 15%+. $1B and up.',
      [{ k: 'rule40', min: 0.4 }, { k: 'rev_growth', min: 0.15 }, { k: 'market_cap', min: 1e9 }],
      [...BASE, 'rule40', 'rev_growth', 'fcf_margin', 'gross_margin', 'phase', 'keyn'], 'rule40'),
    S('scaling-profits', 'Growth', 'up', 'Scaling profits', 'Past the cash-burning stage, profits growing faster than sales, margins widening. $1B and up.',
      [{ k: 'phase', in: ['Scaling profits'] }, { k: 'gm_trend', min: 0 }, { k: 'market_cap', min: 1e9 }],
      [...BASE, 'phase', 'rev_growth', 'eps_growth', 'gm_trend', 'op_margin', 'keyn'], 'rev_growth'),
    S('momentum-leaders', 'Growth', 'trend', 'Momentum leaders', 'In an uptrend with a momentum grade of A. $1B and up.',
      [{ k: 'trend', in: ['1'] }, { k: 'momentum', in: ['A'] }, { k: 'market_cap', min: 1e9 }],
      [...BASE, 'mom_12m', 'vs_ma200', 'off_high', 'momentum', 'technical'], 'mom_12m'),
    S('near-highs', 'Growth', 'peak', 'Near 52-week highs', 'Within 3% of the 52-week high. $2B and up.',
      [{ k: 'off_high', min: -0.03 }, { k: 'market_cap', min: 2e9 }], [...BASE, 'off_high', 'range_52w', 'vs_ma50', 'technical', 'keyn'], 'off_high'),
    S('small-caps-rising', 'Growth', 'seed', 'Small caps on the rise', 'Small companies in an uptrend with a Keyn rating of Buy or better.',
      [{ k: 'cap', in: ['small'] }, { k: 'trend', in: ['1'] }, { k: 'keyn', in: R_BUY }], [...BASE, 'keyn', 'rev_growth', 'mom_12m', 'technical'], 'keyn'),

    S('reliable-dividends', 'Income', 'calendar', 'Reliable dividends', 'Yields of 2.5%+ paid 10 years running, with no more than 75% of profit paid out.',
      [{ k: 'div_yield', min: 0.025 }, { k: 'div_years', min: 10 }, { k: 'payout', max: 0.75 }],
      [...BASE, 'div_yield', 'payout', 'div_years', 'div_5y', 'keyn'], 'div_yield'),
    S('dividend-growers', 'Income', 'sprout', 'Dividend growers', 'Dividends per share up 7%+ a year over 5 years, with room to keep growing.',
      [{ k: 'div_5y', min: 0.07 }, { k: 'div_yield', min: 0.01 }, { k: 'payout', max: 0.7 }],
      [...BASE, 'div_yield', 'div_5y', 'div_3y', 'payout', 'keyn'], 'div_5y'),
    S('high-yield', 'Income', 'percent', 'High yield, not a trap', 'Yields of 6%+ that profits cover, without a Sell rating from KEYN.',
      [{ k: 'div_yield', min: 0.06 }, { k: 'payout', max: 0.9 }, { k: 'keyn', in: ['Strong Buy', 'Buy', 'Hold'] }],
      [...BASE, 'div_yield', 'payout', 'div_years', 'net_debt', 'keyn'], 'div_yield'),

    S('cannibals', 'Income', 'coin', 'Share cannibals', 'Buying back 3%+ of their shares a year, profitable in 4 of the last 5 years.',
      [{ k: 'shares_3y', max: -0.03 }, { k: 'buyback_yield', min: 0.02 }, { k: 'profit_years', min: 4 }],
      [...BASE, 'shares_3y', 'buyback_yield', 'sh_yield', 'div_yield', 'keyn'], 'shares_3y', 'asc'),
    S('insiders-buying', 'Signals', 'key', 'Insiders buying', 'Two or more insider purchases in 6 months, and insiders net buyers over the last 90 days.',
      [{ k: 'ins_buyers', min: 2 }, { k: 'ins_net', min: 0 }], [...BASE, 'ins_buyers', 'ins_net', 'off_high', 'keyn'], 'ins_net'),
    S('unusual-volume', 'Signals', 'pulse', 'Unusual volume', 'Trading at twice its usual volume or more today. $300M and up.',
      [{ k: 'rel_volume', min: 2 }, { k: 'market_cap', min: 3e8 }], [...BASE, 'rel_volume', 'volume', 'avg_volume', 'keyn'], 'rel_volume'),
    S('gainers', 'Signals', 'up', 'Today’s top gainers', 'Biggest rises today among companies worth $2B or more.',
      [{ k: 'market_cap', min: 2e9 }], [...BASE, 'rel_volume', 'sector', 'keyn', 'technical'], 'change_pct'),
    S('losers', 'Signals', 'down', 'Today’s top losers', 'Biggest falls today among companies worth $2B or more.',
      [{ k: 'market_cap', min: 2e9 }], [...BASE, 'rel_volume', 'sector', 'keyn', 'technical'], 'change_pct', 'asc'),
    S('earnings-week', 'Signals', 'clock', 'Reporting this week', 'Companies with earnings due in the next 7 days, biggest first.',
      [{ k: 'earnings_at', days: 7 }], ['earnings_at', ...BASE, 'eps_fwd', 'eps_up', 'eps_down', 'keyn'], 'market_cap'),
    S('most-shorted', 'Signals', 'flag', 'Most shorted', 'Stocks where 15% or more of the float is sold short.',
      [{ k: 'short_pct', min: 0.15 }], [...BASE, 'short_pct', 'off_high', 'technical', 'keyn'], 'short_pct'),
    S('low-on-cash', 'Signals', 'clock', 'Running low on cash', 'Burning cash with less than 18 months left at the current rate. $300M and up.',
      [{ k: 'cash_runway', max: 1.5 }, { k: 'market_cap', min: 3e8 }], [...BASE, 'cash_runway', 'cash', 'fcf', 'rev_growth', 'keyn'], 'cash_runway', 'asc'),
  ];
  const GROUPS = ['Start here', 'Ratings', 'Quality', 'Value', 'Growth', 'Income', 'Signals'];
  const GROUP_NAMES = { 'Start here': 'Start here', Ratings: 'Ratings and analysts', Quality: 'Quality and moats',
                        Value: 'Value', Growth: 'Growth and momentum', Income: 'Income', Signals: 'Market signals' };

  // Line icons (24px, stroke)
  const ICONS = {
    grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
    star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.9z"/>',
    check: '<circle cx="12" cy="12" r="8.5"/><path d="M8 12.3l2.7 2.7L16.2 9.5"/>',
    users: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19c.6-3.2 2.7-5 5.5-5s4.9 1.8 5.5 5"/><circle cx="16.5" cy="9" r="2.6"/><path d="M16 14.2c2.4.1 4 1.7 4.5 4.8"/>',
    target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1"/>',
    'arrow-up': '<path d="M12 19V5M6 11l6-6 6 6"/>',
    'arrow-down': '<path d="M12 5v14M6 13l6 6 6-6"/>',
    shield: '<path d="M12 3.5l7 2.8v5.4c0 4.3-2.9 7.6-7 8.8-4.1-1.2-7-4.5-7-8.8V6.3z"/>',
    tag: '<path d="M3.8 12.6V4.8a1 1 0 011-1h7.8l7.6 7.6a1.4 1.4 0 010 2l-5.8 5.8a1.4 1.4 0 01-2 0z"/><circle cx="8.3" cy="8.3" r="1.4"/>',
    bolt: '<path d="M13 3L5 13.5h6L10.5 21 19 10.5h-6z"/>',
    castle: '<path d="M4 20V8h3v2.5h2.5V8h5v2.5H17V8h3v12z"/><path d="M10 20v-4.5a2 2 0 014 0V20"/>',
    coin: '<ellipse cx="12" cy="7" rx="7" ry="3"/><path d="M5 7v5c0 1.7 3.1 3 7 3s7-1.3 7-3V7"/><path d="M5 12v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5"/>',
    cash: '<rect x="3" y="6.5" width="18" height="11" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6.5 9.5v5M17.5 9.5v5"/>',
    rocket: '<path d="M12 3c3.5 2.2 5 5.8 4.4 10.4L12 17.5l-4.4-4.1C7 8.8 8.5 5.2 12 3z"/><circle cx="12" cy="9.5" r="1.6"/><path d="M7.6 13.4L5 16.5l3.2.4M16.4 13.4l2.6 3.1-3.2.4M10.5 19.5L12 21l1.5-1.5"/>',
    layers: '<path d="M12 4l8.5 4.5L12 13 3.5 8.5z"/><path d="M3.5 12.5L12 17l8.5-4.5"/><path d="M3.5 16.5L12 21l8.5-4.5"/>',
    trend: '<path d="M3.5 17l5.5-5.5 3.5 3.5 7.5-7.5"/><path d="M15 7.5h5v5"/>',
    peak: '<path d="M3 19l6.5-11 4 6.5 2.5-3.5L21 19z"/><path d="M9.5 4.5v3.5"/>',
    seed: '<path d="M12 20v-7"/><path d="M12 13c0-4.4 2.9-7 7.5-7-.2 4.6-3 7-7.5 7z"/><path d="M12 15c0-3.3-2.3-5.5-6.5-5.5.1 3.5 2.4 5.5 6.5 5.5z"/>',
    calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8.5 3v4M15.5 3v4"/><path d="M8.5 14.5l2.2 2 4.8-4.5"/>',
    sprout: '<path d="M5 20h14"/><path d="M8 20v-4M12 20v-8M16 20v-12"/>',
    percent: '<path d="M18.5 5.5l-13 13"/><circle cx="7.5" cy="7.5" r="2.5"/><circle cx="16.5" cy="16.5" r="2.5"/>',
    key: '<circle cx="8" cy="12" r="4"/><path d="M12 12h8.5M17 12v3.5M20 12v2.5"/>',
    pulse: '<path d="M3 12h4l2.5-6 4 12 2.5-6H21"/>',
    up: '<path d="M4 16.5l6-6 3.5 3.5L20 7.5"/><path d="M15 7.5h5v5"/>',
    down: '<path d="M4 7.5l6 6 3.5-3.5L20 16.5"/><path d="M15 16.5h5v-5"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    flag: '<path d="M5.5 21V4M5.5 4.5h11l-2 4 2 4h-11"/>',
    user: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-3.8 3.6-6 7-6s6.2 2.2 7 6"/>',
  };
  const icon = (name, cls) => `<svg class="${cls || ''}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ICONS.grid}</svg>`;

  // ── My screens ──
  // Signed in with the advanced screener (Keyn Unlocked, or anyone while the paywall is off): saved to
  // the account (/api/screens), and this browser's own list is copied there once. Signed out while the
  // feature is free: this browser only (keyn_screens), as before. Otherwise "locked": the browser's
  // screens are kept and shown locked, and come back on upgrade.
  const STORE = 'keyn_screens', FEATURE = 'advanced_screener';
  // mode: 'pending' while a signed-in visitor's account is still answering (no screens to show yet,
  // so a stale copy in this browser never stands in for the account's), then local, server or locked
  const signedIn = () => { try { return !!(window.KEYNAccount && KEYNAccount.hasSession()); } catch (e) { return false; } };
  const acct = { mode: signedIn() ? 'pending' : 'local', list: [], max: 50, extra: null };   // extra: may use the paid filters (null: not known yet)
  function localMine() {
    try { const a = JSON.parse(localStorage.getItem(STORE) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function saveLocal(list) { try { localStorage.setItem(STORE, JSON.stringify(list)); return true; } catch (e) { return false; } }
  function clean(s) {   // keep only known columns and well-formed filters
    const cols = (s.cols || []).filter(k => METRICS[k]);
    const filters = (s.filters || []).filter(f => f && METRICS[f.k]).map(upgrade);
    return { id: s.id, group: 'Mine', icon: 'user', name: String(s.name || 'My screen').slice(0, 60),
             desc: String(s.desc || '').slice(0, 200), cols, filters,
             sort: METRICS[s.sort] || s.sort === 'symbol' ? s.sort : 'market_cap', dir: s.dir === 'asc' ? 'asc' : 'desc',
             updated: s.updated || Date.now(), alerts: !!s.alerts, new: s.new || 0 };
  }
  const mine = () => acct.mode === 'server' ? acct.list : acct.mode === 'pending' ? [] : localMine();
  function find(id) {
    const p = SCREENS.find(s => s.id === id);
    if (p) return JSON.parse(JSON.stringify(p));
    const m = mine().find(s => s.id === id);
    return m ? clean(m) : null;
  }
  const A = () => window.KEYNAccount;
  // Which store applies to this visitor; loads the account's screens once. Resolves to the mode.
  let inited = null;
  const initMine = () => inited || (inited = initNow());
  async function initNow() {
    const L = window.KeynLock, a = A(), signed = !!(a && a.hasSession && a.hasSession());
    let can = true;
    if (L) can = await L.has(FEATURE).catch(() => false);
    acct.extra = can;
    if (!can) return (acct.mode = 'locked');
    if (!signed || !(a.live && a.live())) return (acct.mode = 'local');
    try {
      let d = await a.api('/api/screens');
      // the browser's screens go to the account once each (a list of ids already sent, per account)
      const me = await a.me().catch(() => null), key = me && 'keyn_screens_sent:' + me.id;
      let sent = [];
      try { sent = key ? JSON.parse(localStorage.getItem(key) || '[]') : []; } catch (e) { sent = []; }
      const fresh = key ? localMine().filter(s => s && s.id && !sent.includes(s.id)) : [];
      if (fresh.length) {
        d = await a.api('/api/screens/import', { method: 'POST', body: { screens: fresh.map(clean) } });
        try { localStorage.setItem(key, JSON.stringify([...sent, ...fresh.map(s => s.id)])); } catch (e) { /* full */ }
      }
      acct.list = d.screens.map(clean); acct.max = d.max || acct.max;
      return (acct.mode = 'server');
    } catch (e) {
      if (L && L.isLocked(e)) { acct.extra = false; return (acct.mode = 'locked'); }
      return (acct.mode = 'local');   // the account didn't answer: this browser's list, as before
    }
  }
  const toServer = c => ({ name: c.name, desc: c.desc, cols: c.cols, filters: c.filters, sort: c.sort, dir: c.dir });
  function keep(c) {   // put a screen the server returned into the list, newest first
    const x = clean(c), i = acct.list.findIndex(s => s.id === x.id);
    if (i >= 0) acct.list.splice(i, 1);
    acct.list.unshift(x);
    return x;
  }
  // Save a screen: resolves to the saved screen; rejects with the server's error (too many, ...)
  async function upsert(s) {
    if (acct.mode === 'pending') await initMine();
    const c = clean(Object.assign({}, s, { updated: Date.now() }));
    if (acct.mode === 'server') {
      const d = await A().api('/api/screens/' + encodeURIComponent(c.id), { method: 'PUT', body: toServer(c) });
      return keep(d.screen);
    }
    if (acct.mode === 'locked') { const e = new Error('locked'); e.status = 402; throw e; }
    const list = localMine(), i = list.findIndex(x => x.id === c.id);
    if (i >= 0) list[i] = c; else list.unshift(c);
    if (!saveLocal(list)) throw new Error('Couldn’t save in this browser. Check that site storage is allowed.');
    return c;
  }
  async function remove(id) {
    if (acct.mode === 'pending') await initMine();
    if (acct.mode === 'server') {
      await A().api('/api/screens/' + encodeURIComponent(id), { method: 'DELETE' });
      acct.list = acct.list.filter(s => s.id !== id);
    } else saveLocal(localMine().filter(s => s.id !== id));
  }
  async function setAlerts(id, on) {
    const d = await A().api('/api/screens/' + encodeURIComponent(id), { method: 'PATCH', body: { alerts: !!on } });
    return keep(d.screen);
  }
  // New matches (alert-on screens): {items, unread, byScreen}
  async function newMatches(id) {
    return A().api('/api/screens/alerts' + (id ? '?screen=' + encodeURIComponent(id) : ''));
  }
  async function markRead(id) {
    const d = await A().api('/api/screens/alerts/read', { method: 'POST', body: id ? { screen: id } : {} });
    for (const s of acct.list) s.new = (d.byScreen || {})[s.id] || 0;
    return d;
  }
  const newId = () => 'my-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // ── Data ── one request per set of columns; rows are cached by key so later requests add columns.
  // Columns the server withholds (paid, see PAID) come back in "locked" and aren't asked for again.
  const cache = { rows: null, have: new Set(), locked: new Set(), asOf: null, counts: {} };
  const isLocked = k => !!(METRICS[k] && METRICS[k].paid) && (cache.locked.has(k) || acct.extra === false);
  const ready = k => cache.have.has(k) || isLocked(k);
  async function load(keys) {
    const want = keys.filter(k => METRICS[k] && !ready(k));
    if (cache.rows && !want.length) return cache.rows;
    const r = await fetch('/api/screener/data?cols=' + encodeURIComponent(want.join(',')));
    if (!r.ok) throw new Error(r.status);
    const d = await r.json(), c = d.cols, n = c.symbol.length;
    if (!cache.rows) cache.rows = Array.from({ length: n }, (_, i) => ({ symbol: c.symbol[i], name: c.name[i] }));
    for (const k of Object.keys(c)) {
      if (k === 'symbol' || k === 'name') continue;
      const v = c[k];
      for (let i = 0; i < n; i++) cache.rows[i][k] = v[i];
      cache.have.add(k);
    }
    for (const k of d.locked || []) cache.locked.add(k);
    cache.asOf = d.as_of;
    cache.counts = Object.assign({}, cache.counts, d.counts || {});
    return cache.rows;
  }

  window.SCR = { upgrade, METRICS, CATEGORIES, POPULAR, TAGS, TONE, VIEWS, PRESETS, relative, keynLabel, fiveLabel,
                 SCREENS, GROUPS, GROUP_NAMES, LABELS, CAPS, CAP_TIP, MOAT_LEVELS, TRENDS, PAID, FEATURE,
                 head, shortName, cell, plain, kindOf, test, active, unit, describe, run, needs, icon, esc, grade,
                 mine, localMine, find, initMine, upsert, remove, setAlerts, newMatches, markRead, newId,
                 acct, load, cache, isLocked, ready };
})();
