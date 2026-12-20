// Prints docs/KEYN-Metrics.pdf from spec.js and the screener catalog (screener-lib.js).
//   node docs/metrics/build.js
// Fails if a screener measure has no entry in spec.js, or spec.js has one the screener lacks.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { chromium } = require('playwright');
const { SOURCES, S, DETAIL, TIERS } = require('./spec');

const ROOT = path.join(__dirname, '..', '..');
const OUT = path.join(ROOT, 'docs', 'KEYN-Metrics.pdf');

function catalog() {
  const store = {};
  const ctx = { window: {}, localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'screener-lib.js'), 'utf8'), ctx);
  return ctx.window.SCR;
}

// Backtest results (research/verdicts/backtest.py) turn 'BT:<key>' proofs into plain lines.
const BT = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'verdicts_backtest.json'), 'utf8'));
const pc = (v, sign) => (v == null ? 'n/a' : `${sign && v > 0 ? '+' : ''}${(v * 100).toFixed(1).replace(/\.0$/, '')}%`);
const row = (key, field, sign) => BT[key].table.filter(r => r[field] != null && r.n).map(r => `${r.label} ${pc(r[field], sign)}`).join(', ');
function proof(p) {
  if (!p.startsWith('BT:')) return [p];
  const k = p.slice(3), m = BT.meta;
  const span = `${m.first_fy}–${m.last_fy}, ${m.company_years.toLocaleString('en-US')} company-years from ${m.companies.toLocaleString('en-US')} companies, including ones that later failed or were acquired.`;
  const g = BT.grades;
  return {
    health: [span,
      `Share hitting trouble within 2 years (25%+ dilution, dividend cut or negative equity): ${row('health', 'distress')}.`,
      `Worst drop over the next year: ${row('health', 'mdd_f')}.`,
      `Rank correlation with trouble ${BT.health.ic.distress.ic} (t ${BT.health.ic.distress.t}); the old formula scored −0.147, interest cover alone −0.202.`],
    risk: [span,
      `Volatility over the next year: ${row('risk', 'vol_f')}.`,
      `Worst drop over the next year: ${row('risk', 'mdd_f')}.`,
      `Trouble within 2 years: ${row('risk', 'distress')}.`,
      `Tradeoff: past volatility alone ranks next-year swings slightly better (0.795 vs ${BT.risk.ic.vol_f.ic}); the score adds company trouble, which volatility misses.`],
    mgmt: [span,
      `ROIC over the next 3 years: ${row('mgmt', 'roic_f')}.`,
      `3-year return vs S&P 500: ${row('mgmt', 'xret36', true)}.`,
      `Trouble within 2 years: ${row('mgmt', 'distress')}.`,
      `Rank correlation with 3-year return ${BT.mgmt.ic.xret36.ic} (t ${BT.mgmt.ic.xret36.t}).`],
    phase: [span,
      `Revenue growth over the next 3 years: ${row('phase', 'rev_f3')}.`,
      `ROIC over the next 3 years: ${row('phase', 'roic_f')}.`,
      `Trouble within 2 years: ${row('phase', 'distress')}.`,
      'Descriptive, not a buy signal: Hypergrowth companies grew fastest but lagged the S&P 500 by 6.8% a year.'],
    moat_direction: [`${BT.moat_direction.years}, ${BT.moat_direction.table.reduce((a, r) => a + r.n, 0).toLocaleString('en-US')} company-years.`,
      `Return gap vs industry 3 years later: ${row('moat_direction', 'fut_gap', true)}.`,
      'The label ranks the future level correctly, but part of a narrowing reverses: changes tend to revert toward the industry.'],
    grades: ['Monthly sector-percentile grades, 2010–2025. Rank correlation with next-12-month return vs S&P 500:',
      ...Object.entries(g).map(([n, v]) => `${n} ${v.ic.ic} (t ${v.ic.t})${Math.abs(v.ic.t) < 2 ? ', not reliable' : ''}.`),
      'Grades describe a company; none is a dependable return signal on its own.'],
  }[k] || (() => { throw new Error('No backtest result for ' + p); })();
}

const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
// formula text: × ÷ − and ^ get a little room and color
const math = s => esc(s).replace(/ ([×÷−+]) /g, ' <i class="op">$1</i> ').replace(/\^\(([^)]+)\)/g, '<sup>$1</sup>');

function build() {
  const SCR = catalog();
  const keys = Object.keys(SCR.METRICS);
  const missing = keys.filter(k => !S[k]);
  const extra = Object.keys(S).filter(k => !SCR.METRICS[k]);
  if (missing.length || extra.length) {
    throw new Error(`spec.js out of step. Missing: ${missing.join(', ') || 'none'}. Not in screener: ${extra.join(', ') || 'none'}`);
  }
  const byTier = t => SCR.CATEGORIES.map(cat => [cat, keys.filter(k => S[k].t === t && SCR.METRICS[k].cat === cat)])
    .filter(([, ks]) => ks.length);
  const count = t => keys.filter(k => S[k].t === t).length;

  const row = k => {
    const m = SCR.METRICS[k], s = S[k], [src, when] = SOURCES[s.s];
    return `<tr><td class="nm"><b>${esc(m.label)}</b><span class="k">${k}</span></td>
      <td class="fx">${math(s.f)}${s.why ? `<div class="why">${esc(s.why)}</div>` : ''}</td>
      <td class="src">${esc(src)}<span>${esc(when)}</span></td></tr>`;
  };
  const table = ks => `<table class="m"><thead><tr><th>Measure</th><th>How it’s calculated</th><th>Source and refresh</th></tr></thead>
    <tbody>${ks.map(row).join('')}</tbody></table>`;

  const part = (n, t) => `
    <section class="part">
      <div class="ph"><span class="pn">Part ${n}</span><h1>${TIERS[t].name}</h1><p class="ps">${TIERS[t].short}</p></div>
      <p class="lead">${esc(TIERS[t].desc)}</p>
      ${byTier(t).map(([cat, ks]) => `<h3>${esc(t !== 'formula' && cat === 'Keyn Formulas' ? 'Scores' : cat)}<span>${ks.length}</span></h3>${table(ks)}`).join('')}
    </section>`;

  const grid = rows => `<table class="pts"><thead><tr>${rows[0].map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.slice(1).map(r => `<tr>${r.map((c, i) => `<td${i === 0 ? ' class="pt"' : ''}>${math(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

  const used = id => keys.filter(k => S[k].more === id).map(k => SCR.METRICS[k].label);
  const detail = id => {
    const d = DETAIL[id];
    return `<article class="det">
      <div class="dh"><h2>${esc(d.title)}</h2><div class="q">${esc(d.q)}</div>
        ${used(id).length ? `<div class="uses">Screener measures: ${used(id).map(esc).join(', ')}</div>` : ''}</div>
      ${d.data ? `<h4>Data</h4><p>${esc(d.data)}</p>` : ''}
      ${d.how ? `<h4>Method</h4><ol>${d.how.map(x => `<li>${math(x)}</li>`).join('')}</ol>` : ''}
      ${d.table ? `<h4>${d.how ? 'Inputs' : 'Scoring'}</h4>${grid(d.table)}` : ''}
      ${d.proof ? `<div class="box ok"><b>Tested</b>${proof(d.proof).map(esc).join('<br>')}</div>` : ''}
      ${d.gaps ? `<div class="box gap"><b>Gaps and next data</b>${esc(d.gaps)}</div>` : ''}
    </article>`;
  };

  const tiers = ['fact', 'forecast', 'judgment', 'formula'];
  const date = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Keyn Metrics</title><style>
  @page { size: Letter; margin: 0.65in 0.6in 0.7in; }
  :root { --ink:#0d1220; --mute:#5b6475; --faint:#8a93a3; --line:#e5e8ee; --panel:#f5f7fa; --accent:#2f6bdc;
          --fact:#2f6bdc; --forecast:#8a5cf6; --judgment:#d97706; --formula:#0a9f3c; }
  * { box-sizing: border-box; }
  body { margin:0; font: 9.2pt/1.45 Inter, sans-serif; color: var(--ink); font-feature-settings: 'tnum' 1, 'cv11' 1; }
  h1,h2,h3,h4 { margin:0; letter-spacing:-0.01em; }
  .cover { height: 9.6in; display:flex; flex-direction:column; page-break-after: always; }
  .brand { font-weight:700; font-size:11pt; letter-spacing:0.14em; }
  .brand i { display:inline-block; width:9px; height:9px; background:var(--accent); border-radius:2px; margin-right:8px; }
  .cover h1 { font-size:40pt; line-height:1.02; letter-spacing:-0.035em; margin-top:1.7in; font-weight:700; }
  .cover .sub { font-size:13pt; color:var(--mute); margin-top:14px; max-width:5.2in; line-height:1.4; }
  .tiers { display:grid; grid-template-columns:repeat(4,1fr); gap:10px; margin-top:auto; }
  .tier { border:1px solid var(--line); border-radius:10px; padding:14px 14px 12px; border-top:3px solid var(--c); }
  .tier .n { font-size:24pt; font-weight:700; letter-spacing:-0.03em; }
  .tier .t { font-weight:600; margin-top:2px; }
  .tier .s { color:var(--mute); font-size:8.2pt; margin-top:2px; }
  .meta { display:flex; justify-content:space-between; color:var(--faint); font-size:8pt; margin-top:18px; }
  .intro { page-break-after: always; }
  .intro h2 { font-size:18pt; margin-bottom:10px; letter-spacing:-0.02em; }
  .intro p, .intro li { color:#2a3242; max-width:6.6in; }
  .intro h4 { margin-top:18px; }
  .callout { background:var(--panel); border-radius:10px; padding:12px 14px; margin:14px 0; }
  .callout b { display:block; margin-bottom:3px; }
  .part { page-break-before: always; }
  .ph { border-bottom:2px solid var(--ink); padding-bottom:10px; margin-bottom:10px; }
  .pn { font-size:8pt; font-weight:600; letter-spacing:0.12em; text-transform:uppercase; color:var(--c); }
  .ph h1 { font-size:24pt; letter-spacing:-0.03em; margin-top:4px; }
  .ps { margin:2px 0 0; color:var(--mute); font-size:10.5pt; }
  .lead { color:#2a3242; max-width:6.4in; margin:0 0 6px; }
  h3 { font-size:10.5pt; margin:18px 0 6px; display:flex; align-items:center; gap:8px; break-after: avoid; }
  h3 span { font-size:7.6pt; font-weight:600; color:var(--mute); background:var(--panel); border-radius:20px; padding:1px 7px; }
  table { width:100%; border-collapse:collapse; }
  table.m th { text-align:left; font-size:7.2pt; font-weight:600; letter-spacing:0.06em; text-transform:uppercase; color:var(--faint);
               padding:0 8px 5px 0; border-bottom:1px solid var(--line); }
  table.m td { vertical-align:top; padding:7px 10px 7px 0; border-bottom:1px solid var(--line); }
  table.m tr { break-inside: avoid; }
  td.nm { width:1.7in; } td.nm b { font-weight:600; display:block; } td.nm .k { font: 7pt ui-monospace, Menlo, monospace; color:var(--faint); }
  td.fx { color:#1d2433; } td.src { width:1.2in; font-size:8pt; color:#2a3242; } td.src span { display:block; color:var(--faint); font-size:7.6pt; }
  i.op { font-style:normal; color:var(--accent); font-weight:600; padding:0 1px; }
  sup { font-size:6.6pt; }
  .why { color:var(--mute); font-size:8.2pt; margin-top:3px; }
  .det { break-inside: auto; margin-top:22px; padding-top:16px; border-top:1px solid var(--line); }
  .det:first-of-type { border-top:0; margin-top:8px; }
  .dh h2 { font-size:15pt; letter-spacing:-0.02em; }
  .dh .q { font-size:10.5pt; color:var(--c); font-weight:500; margin-top:2px; }
  .dh .uses { font-size:8pt; color:var(--faint); margin-top:3px; }
  .det h4 { font-size:7.4pt; letter-spacing:0.1em; text-transform:uppercase; color:var(--faint); margin:12px 0 4px; break-after: avoid; }
  .det p { margin:0; color:#2a3242; }
  .det ol { margin:0; padding-left:16px; color:#2a3242; } .det li { margin:2px 0; }
  table.pts th { text-align:left; font-size:7.2pt; font-weight:600; letter-spacing:0.06em; text-transform:uppercase; color:var(--faint); padding:0 10px 4px 0; }
  table.pts td { padding:6px 10px 6px 0; border-top:1px solid var(--line); vertical-align:top; }
  table.pts tr { break-inside: avoid; }
  table.pts td.pt { font-weight:600; width:1.7in; white-space:nowrap; }
  table.pts td:nth-child(3) { width:0.6in; text-align:right; font-weight:600; }
  .box { border-radius:8px; padding:9px 12px; margin-top:10px; font-size:8.6pt; break-inside: avoid; }
  .box b { display:block; font-size:7.4pt; letter-spacing:0.1em; text-transform:uppercase; margin-bottom:2px; }
  .box.ok { background:#ecf8f0; } .box.ok b { color:#0a7a30; }
  .box.gap { background:#fdf4e7; } .box.gap b { color:#a15c00; }
  .src-t td { padding:6px 10px 6px 0; border-top:1px solid var(--line); }
  .src-t td:first-child { font-weight:600; width:2.6in; }
  </style></head><body>

  <div class="cover">
    <div class="brand"><i></i>Keyn</div>
    <h1>Every measure,<br>and how we calculate it</h1>
    <div class="sub">All ${keys.length} measures in the Keyn screener, sorted by how much judgment goes into each one, with the formula, the data behind it and how often it refreshes.</div>
    <div class="tiers">${tiers.map(t => `<div class="tier" style="--c:var(--${t})"><div class="n">${count(t)}</div>
      <div class="t">${TIERS[t].name}</div><div class="s">${TIERS[t].short}</div></div>`).join('')}</div>
    <div class="meta"><span>Methodology guide</span><span>${date}</span></div>
  </div>

  <div class="intro">
    <h2>Four kinds of measure</h2>
    <p>Facts and opinions are not the only two kinds of number in a screener. Analysts’ forecasts are opinions that aren’t ours, and our own composites are new formulas rather than judgments, so the guide uses four groups.</p>
    <ol>${tiers.map(t => `<li><b>${TIERS[t].name}</b>: ${esc(TIERS[t].desc)}</li>`).join('')}</ol>
    <div class="callout"><b>Why Forecasts are their own group</b>A forward P/E or a price target looks like a fact but rests on analysts’ guesses. Mixing them with reported numbers hides that. Keeping them apart also keeps our own judgments separate from Wall Street’s.</div>
    <div class="callout"><b>On wording</b>Overweight, Equal weight and Underweight are how brokers say Buy, Hold and Sell: they describe what to do, not what something is. Valuation says Cheap, In line or Expensive against the sector, not Undervalued or Overvalued: in our backtest the grade barely predicted returns, so it describes price, not opportunity. Buy-to-Sell words stay with ratings.</div>
    <h4>Terms used throughout</h4>
    <ul>
      <li><b>Last 12 months (TTM)</b>: the sum of the latest four quarters from 10-Q and 10-K filings.</li>
      <li><b>Last fiscal year</b>: the latest 10-K.</li>
      <li><b>Yearly growth over N years</b>: (end ÷ start)<sup>1/N</sup> − 1. Blank when either end is zero or negative.</li>
      <li><b>Percentile</b>: share of companies at or below a value, ties counted half.</li>
      <li><b>Industry</b>: companies with the same SEC industry code (8 or more), else the same sector. Industry medians need 5 or more companies.</li>
      <li><b>Blank</b>: when an input is missing or the result would mislead (a P/E on a loss, a margin over 100%), the cell is left blank rather than guessed.</li>
    </ul>
  </div>

  ${part(1, 'fact').replace('class="part"', 'class="part" style="--c:var(--fact)"')}
  ${part(2, 'forecast').replace('class="part"', 'class="part" style="--c:var(--forecast)"')}
  ${part(3, 'judgment').replace('class="part"', 'class="part" style="--c:var(--judgment)"')}
  <section class="part" style="--c:var(--judgment)">
    <div class="ph"><span class="pn">Part 3, continued</span><h1>How each judgment works</h1>
      <p class="ps">The question, the data, the scoring, what’s tested and what’s missing</p></div>
    ${['moat', 'moatdir', 'risk', 'mgmt', 'health', 'keyn', 'grades', 'phase'].map(detail).join('')}
  </section>
  ${part(4, 'formula').replace('class="part"', 'class="part" style="--c:var(--formula)"')}

  <section class="part" style="--c:var(--accent)">
    <div class="ph"><span class="pn">Appendix</span><h1>Data and refresh</h1><p class="ps">Where every number comes from and how it stays current</p></div>
    <table class="src-t"><tbody>${Object.entries(SOURCES).filter(([k]) => k !== 'calc').map(([k, [, b, a]]) =>
      `<tr><td>${esc(a)}</td><td>${esc(b)}</td><td>${keys.filter(x => S[x].s === k).length} measures</td></tr>`).join('')}</tbody></table>
    <p class="lead" style="margin-top:14px">Nightly jobs run after the US close: prices and quotes, SEC filings (only companies that filed that day, found through the SEC daily index), insider filings, analyst data and technical ratings. The Keyn Rating, factor grades, volatility and short interest are rebuilt each weekday morning. Moat, phase and the business measures recompute whenever a company files a new 10-K. Every source is free and public; no measure depends on a paid feed.</p>
  </section>
  </body></html>`;
  return html;
}

(async () => {
  const html = build();
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.pdf({
    path: OUT, format: 'Letter', printBackground: true, preferCSSPageSize: true,
    displayHeaderFooter: true, headerTemplate: '<span></span>',
    footerTemplate: `<div style="width:100%;font:7pt Inter,sans-serif;color:#8a93a3;padding:0 0.6in;display:flex;justify-content:space-between">
      <span>Keyn Metrics</span><span><span class="pageNumber"></span></span></div>`,
  });
  if (process.argv.includes('--html')) fs.writeFileSync(OUT.replace('.pdf', '.html'), html);
  await browser.close();
  console.log('wrote', path.relative(ROOT, OUT));
})().catch(e => { console.error(e.message); process.exit(1); });
