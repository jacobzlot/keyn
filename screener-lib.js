// Shared by screener.html (screen gallery) and screen.html (one screen):
// the column catalog, KEYN's ready-made screens, filtering, formatting and saved screens.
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
  // formats: text | cap | big (dollars) | price | pct | chg (signed %) | x (multiple) | n (count) | vol (shares)
  //          ratio | keyn | five | grade | moat | level | date | trend
  const M = {
    sector:        ['Sector', 'Company', 'text', 'Broad sector the company belongs to.', 'asc'],
    industry:      ['Industry', 'Company', 'text', 'Industry, from the SEC filing code.', 'asc'],
    exchange:      ['Exchange', 'Company', 'text', 'Where the stock is listed.', 'asc'],
    cap:           ['Size', 'Company', 'cap', 'Size group by market value.', 'desc'],
    market_cap:    ['Market Cap', 'Company', 'big', 'Total value of all shares.', 'desc'],
    ev:            ['Enterprise Value', 'Company', 'big', 'Market cap plus debt, minus cash.', 'desc'],
    shares_out:    ['Shares Outstanding', 'Company', 'vol', 'Shares the company has issued.', 'desc'],

    keyn:          ['KEYN Rating', 'Ratings', 'keyn', 'Our 1–10 rating of how likely a stock is to beat the S&P 500 over the next 12 months.', 'desc'],
    technical:     ['Technical Rating', 'Ratings', 'five', 'Price trend, nearness to the 52-week high and steadiness, on a 1–5 scale.', 'desc'],
    wall_street:   ['Wall Street Rating', 'Ratings', 'five', 'Average brokerage analyst rating, on a 1–5 scale.', 'desc'],
    analysts:      ['Analysts', 'Ratings', 'n', 'Number of analysts covering the stock.', 'desc'],
    upside:        ['Target Upside', 'Ratings', 'chg', 'Average analyst price target against today’s price.', 'desc'],
    moat:          ['Moat Score', 'Ratings', 'moat', 'Our 0–10 score of how lasting the company’s edge over rivals is.', 'desc'],
    moat_level:    ['Moat', 'Ratings', 'level', 'Wide, Narrow, Thin or None.', 'desc'],

    valuation:     ['Valuation Grade', 'KEYN Grades', 'grade', 'How cheap the stock is against others in its sector.', 'desc'],
    growth:        ['Growth Grade', 'KEYN Grades', 'grade', 'Sales, earnings and asset growth against its sector.', 'desc'],
    profitability: ['Profitability Grade', 'KEYN Grades', 'grade', 'Returns and margins against its sector.', 'desc'],
    momentum:      ['Momentum Grade', 'KEYN Grades', 'grade', 'Price performance over the past year against its sector.', 'desc'],
    revisions:     ['Revisions Grade', 'KEYN Grades', 'grade', 'Recent changes to analyst estimates against its sector.', 'desc'],

    price:         ['Price', 'Trading', 'price', 'Last price.', 'desc'],
    change_pct:    ['Today', 'Trading', 'chg', 'Change since yesterday’s close.', 'desc'],
    volume:        ['Volume', 'Trading', 'vol', 'Shares traded today.', 'desc'],
    avg_volume:    ['Avg Volume (3M)', 'Trading', 'vol', 'Average daily shares traded over 3 months.', 'desc'],
    rel_volume:    ['Relative Volume', 'Trading', 'ratio', 'Today’s volume against the 3-month average.', 'desc'],

    perf_1w:       ['1W Performance', 'Performance', 'chg', 'Price change over 1 week.', 'desc'],
    perf_1m:       ['1M Performance', 'Performance', 'chg', 'Price change over 1 month.', 'desc'],
    perf_3m:       ['3M Performance', 'Performance', 'chg', 'Price change over 3 months.', 'desc'],
    perf_6m:       ['6M Performance', 'Performance', 'chg', 'Price change over 6 months.', 'desc'],
    perf_ytd:      ['YTD Performance', 'Performance', 'chg', 'Price change since the start of the year.', 'desc'],
    perf_1y:       ['1Y Performance', 'Performance', 'chg', 'Price change over 1 year.', 'desc'],
    mom_12m:       ['12M Momentum', 'Performance', 'chg', 'Price change over 12 months, leaving out the latest month.', 'desc'],
    off_high:      ['From 52W High', 'Performance', 'chg', 'How far the price is below its 52-week high.', 'desc'],
    range_52w:     ['52W Range Position', 'Performance', 'pct', 'Where the price sits between its 52-week low (0%) and high (100%).', 'desc'],

    trend:         ['Trend', 'Momentum', 'trend', 'Uptrend when price is above the 50-day average and that is above the 200-day.', 'desc'],
    vs_ma50:       ['vs 50D Average', 'Momentum', 'chg', 'Price against its 50-day moving average.', 'desc'],
    vs_ma200:      ['vs 200D Average', 'Momentum', 'chg', 'Price against its 200-day moving average.', 'desc'],
    ma50:          ['50D Average', 'Momentum', 'price', '50-day moving average price.', 'desc'],
    ma200:         ['200D Average', 'Momentum', 'price', '200-day moving average price.', 'desc'],

    pe_ttm:        ['P/E', 'Valuation', 'x', 'Price over the last 12 months of earnings per share.', 'asc'],
    pe_fwd:        ['Forward P/E', 'Valuation', 'x', 'Price over next year’s expected earnings per share.', 'asc'],
    peg:           ['PEG', 'Valuation', 'ratio', 'P/E divided by earnings growth. Under 1 is often called cheap for its growth.', 'asc'],
    ps:            ['Price / Sales', 'Valuation', 'x', 'Market cap over the last 12 months of sales.', 'asc'],
    pb:            ['Price / Book', 'Valuation', 'x', 'Price over book value per share.', 'asc'],
    ev_sales:      ['EV / Sales', 'Valuation', 'x', 'Enterprise value over the last 12 months of sales.', 'asc'],
    ev_ebitda:     ['EV / EBITDA', 'Valuation', 'x', 'Enterprise value over the last 12 months of EBITDA.', 'asc'],
    p_fcf:         ['Price / Free Cash Flow', 'Valuation', 'x', 'Market cap over the last 12 months of free cash flow.', 'asc'],
    fcf_yield:     ['Free Cash Flow Yield', 'Valuation', 'pct', 'Free cash flow as a share of market cap.', 'desc'],

    div_yield:     ['Dividend Yield', 'Dividends', 'pct', 'Yearly dividend as a share of the price.', 'desc'],
    payout:        ['Payout Ratio', 'Dividends', 'pct', 'Share of last year’s profit paid out as dividends.', 'asc'],
    div_3y:        ['Dividend Growth 3Y', 'Dividends', 'chg', 'Yearly growth of the dividend per share over 3 years.', 'desc'],
    div_5y:        ['Dividend Growth 5Y', 'Dividends', 'chg', 'Yearly growth of the dividend per share over 5 years.', 'desc'],
    div_years:     ['Years Paid', 'Dividends', 'n', 'Years in a row with a dividend, in SEC filings since 2009.', 'desc'],

    rev_growth:    ['Revenue Growth', 'Growth', 'chg', 'Last 12 months of sales against the 12 before.', 'desc'],
    rev_fwd:       ['Revenue Growth (Est.)', 'Growth', 'chg', 'Analysts’ expected sales growth this fiscal year.', 'desc'],
    rev_3y:        ['Revenue Growth 3Y', 'Growth', 'chg', 'Yearly sales growth over 3 years.', 'desc'],
    rev_5y:        ['Revenue Growth 5Y', 'Growth', 'chg', 'Yearly sales growth over 5 years.', 'desc'],
    eps_growth:    ['EPS Growth', 'Growth', 'chg', 'Last 12 months of earnings per share against the 12 before.', 'desc'],
    eps_fwd:       ['EPS Growth (Est.)', 'Growth', 'chg', 'Analysts’ expected earnings growth this fiscal year.', 'desc'],
    eps_3y:        ['EPS Growth 3Y', 'Growth', 'chg', 'Yearly earnings per share growth over 3 years.', 'desc'],

    revenue:       ['Revenue', 'Profitability', 'big', 'Sales over the last 12 months.', 'desc'],
    net_income:    ['Net Income', 'Profitability', 'big', 'Profit over the last 12 months.', 'desc'],
    fcf:           ['Free Cash Flow', 'Profitability', 'big', 'Cash from operations minus capital spending, last 12 months.', 'desc'],
    ebitda:        ['EBITDA', 'Profitability', 'big', 'Earnings before interest, tax, depreciation and amortization, last 12 months.', 'desc'],
    gross_margin:  ['Gross Margin', 'Profitability', 'pct', 'Sales left after the direct cost of what was sold.', 'desc'],
    op_margin:     ['Operating Margin', 'Profitability', 'pct', 'Sales left after all running costs.', 'desc'],
    net_margin:    ['Net Margin', 'Profitability', 'pct', 'Sales left as profit.', 'desc'],
    fcf_margin:    ['FCF Margin', 'Profitability', 'pct', 'Sales left as free cash flow.', 'desc'],
    roe:           ['Return on Equity', 'Profitability', 'pct', 'Profit over shareholders’ equity.', 'desc'],
    roa:           ['Return on Assets', 'Profitability', 'pct', 'Profit over total assets.', 'desc'],

    earnings_at:   ['Next Earnings', 'Earnings', 'date', 'Date of the next earnings report.', 'asc'],
    eps_up:        ['Estimates Raised (30D)', 'Earnings', 'n', 'Analysts who raised this year’s EPS estimate in the last 30 days.', 'desc'],
    eps_down:      ['Estimates Cut (30D)', 'Earnings', 'n', 'Analysts who cut this year’s EPS estimate in the last 30 days.', 'asc'],
    eps_rev:       ['EPS Estimate Change (90D)', 'Earnings', 'chg', 'Change in the average EPS estimate over 90 days.', 'desc'],

    short_pct:     ['Short Interest', 'Risk', 'pct', 'Shares sold short as a share of the float.', 'desc'],
    vol_1y:        ['Volatility (1Y)', 'Risk', 'pct', 'Yearly volatility of daily returns.', 'asc'],

    inst_pct:      ['Institutional Ownership', 'Ownership', 'pct', 'Share of stock held by funds filing 13F reports.', 'desc'],
    inst_holders:  ['Institutional Holders', 'Ownership', 'n', 'Funds holding the stock in their latest 13F.', 'desc'],
    ins_net:       ['Insider Net Buying (90D)', 'Ownership', 'big', 'Insider buys minus sells over 90 days, in dollars.', 'desc'],
    ins_buyers:    ['Insider Buyers (90D)', 'Ownership', 'n', 'Insiders who bought on the open market in 90 days.', 'desc'],

    debt:          ['Total Debt', 'Debt', 'big', 'All borrowings.', 'asc'],
    cash:          ['Cash', 'Debt', 'big', 'Cash and short-term investments.', 'desc'],
    net_debt:      ['Net Debt', 'Debt', 'big', 'Debt minus cash. Negative means more cash than debt.', 'asc'],
    de:            ['Debt / Equity', 'Debt', 'ratio', 'Debt over shareholders’ equity.', 'asc'],
    current_ratio: ['Current Ratio', 'Debt', 'ratio', 'Short-term assets over short-term liabilities.', 'desc'],
    debt_ebitda:   ['Debt / EBITDA', 'Debt', 'x', 'Years of EBITDA it would take to repay debt.', 'asc'],
    int_cover:     ['Interest Coverage', 'Debt', 'x', 'Operating profit over interest expense.', 'desc'],
  };
  const CATEGORIES = ['Company', 'Ratings', 'KEYN Grades', 'Trading', 'Performance', 'Momentum', 'Valuation',
                      'Dividends', 'Growth', 'Profitability', 'Earnings', 'Risk', 'Ownership', 'Debt'];
  const METRICS = Object.fromEntries(Object.entries(M).map(([k, [l, c, f, d, dir]]) => [k, { key: k, label: l, cat: c, fmt: f, desc: d, dir }]));

  // Short column headers for the table
  const SHORT = { keyn: 'KEYN', technical: 'Technical', wall_street: 'Wall St.', valuation: 'Valuation', growth: 'Growth',
                  profitability: 'Profit', momentum: 'Momentum', revisions: 'Revisions', change_pct: 'Today',
                  moat_level: 'Moat', moat: 'Moat Score', market_cap: 'Mkt Cap', avg_volume: 'Avg Vol', rel_volume: 'Rel Vol',
                  inst_pct: 'Inst. Own', ins_net: 'Insider Net', ins_buyers: 'Insider Buyers', earnings_at: 'Earnings',
                  gross_margin: 'Gross Mgn', op_margin: 'Op. Mgn', net_margin: 'Net Mgn', fcf_margin: 'FCF Mgn',
                  roe: 'ROE', roa: 'ROA', rev_growth: 'Rev Growth', rev_fwd: 'Rev Est.', eps_fwd: 'EPS Est.',
                  eps_growth: 'EPS Growth', div_yield: 'Yield', div_years: 'Yrs Paid', fcf_yield: 'FCF Yield',
                  range_52w: '52W Pos.', off_high: 'From High', short_pct: 'Short Int.', eps_up: 'Est. Up', eps_down: 'Est. Down',
                  eps_rev: 'Est. Chg', int_cover: 'Int. Cover', current_ratio: 'Curr. Ratio', inst_holders: 'Holders',
                  shares_out: 'Shares', p_fcf: 'P/FCF', vs_ma50: 'vs 50D', vs_ma200: 'vs 200D', mom_12m: '12M Mom.' };
  const head = k => SHORT[k] || METRICS[k].label;
  // "Alphabet Inc. - Class C Capital Stock" -> "Alphabet Inc. Class C"; "Coca-Cola Company (The)" -> "Coca-Cola Company"
  const shortName = n => String(n || '').replace(/\s*\(The\)$/i, '').replace(/\s+-\s+(Class [A-Z]).*$/i, ' $1')
    .replace(/\s+-?\s*American Depositary.*$/i, '').replace(/\s+-\s+.*$/, '');

  // ── Formatting ──
  const NA = '<span class="sc-na">—</span>';
  const bigN = v => { const a = Math.abs(v), s = v < 0 ? '−' : '';
    return a >= 1e12 ? s + (a / 1e12).toFixed(2) + 'T' : a >= 1e9 ? s + (a / 1e9).toFixed(1) + 'B' : a >= 1e6 ? s + (a / 1e6).toFixed(1) + 'M' : a >= 1e3 ? s + (a / 1e3).toFixed(0) + 'K' : s + a.toFixed(0); };
  const pctS = (v, d = 1) => (v * 100).toFixed(d) + '%';
  const sign = v => v > 0 ? '+' : v < 0 ? '−' : '';
  const dirCls = v => v == null || Math.abs(v) < 1e-9 ? 'sc-flat' : v > 0 ? 'sc-up' : 'sc-dn';
  const pill = l => l ? `<span class="sc-pill ${LABEL_CLS[l]}">${l}</span>` : NA;
  const SHORT_MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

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
      case 'vol': return bigN(v);
      case 'keyn': return `<span class="sc-rt"><b>${v}</b>${pill(keynLabel(v))}</span>`;
      case 'five': return `<span class="sc-rt"><b>${v.toFixed(2)}</b>${pill(fiveLabel(v))}</span>`;
      case 'grade': return `<span class="sc-chip g${grade(v)[0]}">${grade(v)}</span>`;
      case 'moat': return `<span class="sc-ms"><b>${v.toFixed(1)}</b><i><i style="width:${v * 10}%"></i></i></span>`;
      case 'level': return `<span class="sc-lv l-${String(v).toLowerCase()}">${esc(v)}</span>`;
      case 'date': { const d = new Date(v + 'T12:00:00'); return `${SHORT_MONTH[d.getMonth()]} ${d.getDate()}`; }
      case 'trend': return `<span class="sc-tr t${v}">${TRENDS[v]}</span>`;
      default: return esc(v);
    }
  }
  // Plain-text value (CSV export, card stats)
  function plain(k, v) {
    if (v == null || v === '') return '';
    const f = METRICS[k] ? METRICS[k].fmt : 'text';
    if (f === 'keyn') return `${v} ${keynLabel(v)}`;
    if (f === 'five') return `${v.toFixed(2)} ${fiveLabel(v)}`;
    if (f === 'grade') return grade(v);
    if (f === 'trend') return TRENDS[v];
    if (f === 'cap') return CAPS[v] || v;
    if (f === 'chg') return sign(v) + pctS(Math.abs(v));
    return cell(k, v).replace(/<[^>]+>/g, '');
  }

  // ── Filters ──
  // {k, min, max} on numbers (stored in the column's own units: fractions for %);
  // {k, in: [...]} on text, size, ratings (labels), grades (letters), moat level, trend;
  // {k, days: N} on dates (next N days).
  function kindOf(k) {
    const f = METRICS[k].fmt;
    if (['text', 'cap', 'level', 'trend'].includes(f)) return 'set';
    if (f === 'keyn' || f === 'five') return 'rating';
    if (f === 'grade') return 'grade';
    if (f === 'date') return 'date';
    return 'num';
  }
  function test(f, v) {
    const kind = kindOf(f.k);
    if (v == null || v === '') return false;
    if (kind === 'rating') return f.in.includes(METRICS[f.k].fmt === 'keyn' ? keynLabel(v) : fiveLabel(v));
    if (kind === 'grade') return f.in.includes(grade(v)[0]);
    if (kind === 'set') return f.in.includes(String(v));
    if (kind === 'date') {
      const d = (new Date(v + 'T12:00:00') - new Date()) / 864e5;
      return d >= -1 && d <= f.days;
    }
    return (f.min == null || v >= f.min) && (f.max == null || v <= f.max);
  }
  // Units used to type a number into a filter
  function unit(k) {
    const f = METRICS[k].fmt;
    if (f === 'pct' || f === 'chg') return { s: '%', m: 100 };
    if (f === 'big') return { s: '$B', m: 1e-9 };
    if (f === 'vol') return { s: 'M', m: 1e-6 };
    if (f === 'x') return { s: 'x', m: 1 };
    return { s: '', m: 1 };
  }
  const trimNum = n => String(+n.toFixed(4));
  function describe(f) {
    const m = METRICS[f.k], kind = kindOf(f.k);
    if (kind === 'date') return `${m.label}: next ${f.days} days`;
    if (kind !== 'num') {
      const vals = f.in.map(v => f.k === 'cap' ? CAPS[v] : f.k === 'trend' ? TRENDS[v] : v);
      return `${m.label}: ${vals.length > 2 ? vals.slice(0, 2).join(', ') + ` +${vals.length - 2}` : vals.join(', ')}`;
    }
    const u = unit(f.k), show = v => {
      const n = v * u.m;
      return u.s === '$B' ? `$${trimNum(n)}B` : u.s === 'M' ? `${trimNum(n)}M` : `${trimNum(n)}${u.s}`;
    };
    if (f.min != null && f.max != null) return `${m.label}: ${show(f.min)} to ${show(f.max)}`;
    if (f.min != null) return `${m.label} ≥ ${show(f.min)}`;
    return `${m.label} ≤ ${show(f.max)}`;
  }

  // A filter counts once it has a bound, a choice or a window
  function active(f) {
    const kind = kindOf(f.k);
    if (kind === 'num') return f.min != null || f.max != null;
    if (kind === 'date') return f.days > 0;
    return Array.isArray(f.in) && f.in.length > 0;
  }
  function run(screen, rows) {
    const fs = screen.filters.filter(active);
    let out = rows.filter(r => fs.every(f => test(f, r[f.k])));
    const k = screen.sort || 'market_cap', sg = screen.dir === 'asc' ? 1 : -1, txt = ['symbol', 'name'].includes(k) || kindOf(k) === 'set';
    const tie = { keyn: 'market_cap', wall_street: 'analysts' }[k] || 'market_cap';
    out.sort((a, b) => {
      const x = a[k], y = b[k];
      if (x == null || y == null) return (x == null) - (y == null);
      if (txt) return sg * String(x).localeCompare(String(y));
      return sg * (x < y ? -1 : x > y ? 1 : 0) || (b[tie] || 0) - (a[tie] || 0);
    });
    return out;
  }

  const needs = screen => [...new Set(['market_cap', ...screen.cols, ...screen.filters.map(f => f.k), screen.sort].filter(Boolean))];

  // ── KEYN's screens ──
  const R_BUY = ['Strong Buy', 'Buy'];
  const BASE = ['price', 'change_pct', 'market_cap'];
  const S = (id, group, icon, name, desc, filters, cols, sort, dir = 'desc') => ({ id, group, icon, name, desc, filters, cols, sort, dir });
  const SCREENS = [
    S('all', 'Start here', 'grid', 'All stocks', 'Every US-listed stock we cover, biggest first. Add filters and columns to make it yours.',
      [], [...BASE, 'sector', 'keyn', 'technical', 'wall_street', 'valuation', 'growth', 'profitability', 'momentum', 'revisions'], 'market_cap'),
    S('top-keyn', 'Ratings', 'star', 'Top KEYN rated', 'Stocks with a KEYN rating of 9 or 10, our strongest call to beat the S&P 500.',
      [{ k: 'keyn', in: ['Strong Buy'] }], [...BASE, 'keyn', 'technical', 'wall_street', 'valuation', 'growth', 'profitability', 'momentum'], 'keyn'),
    S('all-agree', 'Ratings', 'check', 'Everyone agrees', 'Buy or better from KEYN, the technicals and Wall Street at once.',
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
    S('momentum-leaders', 'Growth', 'trend', 'Momentum leaders', 'In an uptrend with a momentum grade of A. $1B and up.',
      [{ k: 'trend', in: ['1'] }, { k: 'momentum', in: ['A'] }, { k: 'market_cap', min: 1e9 }],
      [...BASE, 'mom_12m', 'vs_ma200', 'off_high', 'momentum', 'technical'], 'mom_12m'),
    S('near-highs', 'Growth', 'peak', 'Near 52-week highs', 'Within 3% of the 52-week high. $2B and up.',
      [{ k: 'off_high', min: -0.03 }, { k: 'market_cap', min: 2e9 }], [...BASE, 'off_high', 'range_52w', 'vs_ma50', 'technical', 'keyn'], 'off_high'),
    S('small-caps-rising', 'Growth', 'seed', 'Small caps on the rise', 'Small companies in an uptrend with a KEYN rating of Buy or better.',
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

    S('insiders-buying', 'Signals', 'key', 'Insiders buying', 'Two or more insiders bought shares with their own money in the last 90 days.',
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

  // ── My screens (this browser only, like the portfolio) ──
  const STORE = 'keyn_screens';
  function mine() {
    try { const a = JSON.parse(localStorage.getItem(STORE) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function saveMine(list) { try { localStorage.setItem(STORE, JSON.stringify(list)); return true; } catch (e) { return false; } }
  function clean(s) {   // keep only known columns and well-formed filters
    const cols = (s.cols || []).filter(k => METRICS[k]);
    const filters = (s.filters || []).filter(f => f && METRICS[f.k]);
    return { id: s.id, group: 'Mine', icon: 'user', name: String(s.name || 'My screen').slice(0, 60),
             desc: String(s.desc || '').slice(0, 200), cols, filters,
             sort: METRICS[s.sort] || s.sort === 'symbol' ? s.sort : 'market_cap', dir: s.dir === 'asc' ? 'asc' : 'desc',
             updated: s.updated || Date.now() };
  }
  function find(id) {
    const p = SCREENS.find(s => s.id === id);
    if (p) return JSON.parse(JSON.stringify(p));
    const m = mine().find(s => s.id === id);
    return m ? clean(m) : null;
  }
  function upsert(s) {
    const list = mine(), i = list.findIndex(x => x.id === s.id), c = clean(Object.assign({}, s, { updated: Date.now() }));
    if (i >= 0) list[i] = c; else list.unshift(c);
    return saveMine(list) ? c : null;
  }
  function remove(id) { saveMine(mine().filter(s => s.id !== id)); }
  const newId = () => 'my-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // ── Data ── one request per set of columns; rows are cached by key so later requests add columns
  const cache = { rows: null, have: new Set(), asOf: null, counts: {} };
  async function load(keys) {
    const want = keys.filter(k => METRICS[k] && !cache.have.has(k));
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
    cache.asOf = d.as_of;
    cache.counts = d.counts || cache.counts;
    return cache.rows;
  }

  window.SCR = { METRICS, CATEGORIES, SCREENS, GROUPS, GROUP_NAMES, LABELS, CAPS, CAP_TIP, MOAT_LEVELS, TRENDS,
                 head, shortName, cell, plain, kindOf, test, active, unit, describe, run, needs, icon, esc, grade,
                 mine, find, upsert, remove, newId, load, cache };
})();
