'use strict';
/* Token Radar v3 dashboard.
   Renders window.RADAR (written by main.ts from the sealed snapshot) with no
   network and no framework. Views are linkable by hash:
     #slug=<slug>                          open one protocol's detail
     #cat=Lending&chain=Ethereum&odds=50   filtered ranked board
     #lane=live  /  #lane=method           already-token lane / method panel
   The evidence strip, method tables and calibration chart below are built
   from the same metrics object the model computed out-of-fold, so the page
   cannot advertise a number the model did not earn. */
const R = window.RADAR;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function money(x) {
  if (x === null || x === undefined) return '—';
  const a = Math.abs(x);
  if (a >= 1e9) return '$' + (x / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return '$' + (x / 1e6).toFixed(a >= 1e8 ? 0 : 1) + 'M';
  if (a >= 1e3) return '$' + (x / 1e3).toFixed(0) + 'k';
  return '$' + Math.round(x);
}
const pct = (x, d = 0) => (x * 100).toFixed(d) + '%';
const signedPct = (x) => (x === null ? '—' : (x > 0 ? '+' : '') + x.toFixed(1) + '%');

/* ------------------------------------------------------------ masthead */
$('asof').textContent = R.as_of;
$('method-asof').textContent = R.as_of;
(function accounting() {
  const L = R.lanes;
  const aside = L.aside_copy + L.aside_versioned;
  const w = (n) => (100 * n / L.total).toFixed(1) + '%';
  $('accounting').innerHTML =
    '<h2>UNIVERSE ACCOUNTING — ALL ' + L.total + ' PROTOCOLS, COUNTED ONCE</h2>' +
    '<div class="acct-row ranked"><span>Ranked pre-token peers</span><span class="n">' + L.ranked + '</span></div>' +
    '<div class="acct-row live"><span>Already record a token (separate lane)</span><span class="n">' + L.already_token + '</span></div>' +
    '<div class="acct-row aside"><span>Set aside: wrapped / staked / bridge / CEX copies</span><span class="n">' + L.aside_copy + '</span></div>' +
    '<div class="acct-row aside"><span>Set aside: versioned relistings, no token</span><span class="n">' + L.aside_versioned + '</span></div>' +
    '<div class="acct-bar"><i class="b-ranked" style="width:' + w(L.ranked) + '"></i>' +
    '<i class="b-live" style="width:' + w(L.already_token) + '"></i>' +
    '<i class="b-aside" style="width:' + w(aside) + '"></i></div>' +
    '<p class="acct-note">' + L.ranked + ' + ' + L.already_token + ' + ' + aside + ' = ' + L.total +
    ' · watchlist ' + L.watchlist + '/' + L.watchlist + ' on the board · peers ' + L.peers +
    ' (' + L.peer_token + ' with token) · value model trained on ' + L.value_training + ' live-token peers</p>';
})();

/* ------------------------------------------------------------ evidence */
(function evidence() {
  const M = R.metrics, L = R.lanes;
  const stats = [
    { cls: 'cool', v: M.odds_auc.toFixed(3), k: 'Token-odds AUC · out-of-fold',
      d: 'peer-only <b>' + M.odds_peer_auc.toFixed(3) + '</b> · without family features <b>' +
         M.odds_auc_no_family.toFixed(3) + '</b> — the sibling footprint is the signal' },
    { cls: 'cool', v: M.odds_brier.toFixed(3), k: 'Token-odds Brier · lower is better',
      d: 'vs base-rate <b>' + M.odds_base_brier.toFixed(3) + '</b> · peer-only <b>' +
         M.odds_peer_brier.toFixed(3) + '</b> · λ=' + M.odds_lambda + ' by CV Brier' },
    { cls: 'hot', v: '×' + M.value_walkforward_x.toFixed(2), k: 'Value error · walk-forward',
      d: 'median multiplicative error, trained on older listings, judged on newer · n=' + L.value_training + ' live-token peers' },
    { cls: 'hot', v: '×' + M.value_cv_x.toFixed(2), k: 'Value error · 5-fold CV',
      d: 'naive median mcap/TVL <b>×' + M.value_naive_cv_x.toFixed(2) + '</b> on the same folds · 80% band covers <b>' +
         pct(M.value_band_coverage) + '</b> held out' },
    { cls: '', v: L.total + '<small> accounted</small>', k: 'Universe, no silent drops',
      d: '<b>' + L.ranked + ' ranked</b> + ' + L.already_token + ' already-token + ' +
         (L.aside_copy + L.aside_versioned) + ' set aside, each protocol exactly once' },
    { cls: '', v: L.watchlist + '/' + L.watchlist, k: 'Watchlist covered',
      d: 'every house watchlist protocol is ranked; none is boosted, the model has no name list' },
  ];
  $('evidence-grid').innerHTML = stats.map((s) =>
    '<div class="stat ' + s.cls + '"><div class="v">' + s.v + '</div>' +
    '<div class="k">' + s.k + '</div><div class="d">' + s.d + '</div></div>').join('');
  $('foot-stats').textContent =
    'odds AUC ' + M.odds_auc.toFixed(3) + ' · Brier ' + M.odds_brier.toFixed(3) +
    ' · value walk-forward ×' + M.value_walkforward_x.toFixed(2) + ' · CV ×' + M.value_cv_x.toFixed(2) +
    ' · snapshot ' + R.as_of;
})();

/* ------------------------------------------------------------ board */
const COLUMNS = [
  { key: 'rank', label: 'Rank', cls: '', sort: (r) => r.rank },
  { key: 'name', label: 'Protocol', cls: '', sort: (r) => r.name.toLowerCase() },
  { key: 'category', label: 'Category', cls: '', sort: (r) => r.category },
  { key: 'chains', label: 'Chains · farm on', cls: '', sort: (r) => r.chains.length },
  { key: 'tvl', label: 'TVL', cls: 'num', sort: (r) => r.tvl_usd },
  { key: 'g7', label: '7d', cls: 'num', sort: (r) => (r.change_7d === null ? -999 : r.change_7d) },
  { key: 'age', label: 'Age', cls: 'num', sort: (r) => (r.age_years === null ? 99 : r.age_years) },
  { key: 'value', label: 'Launch value', cls: 'num', sort: (r) => r.value_usd },
  { key: 'odds', label: 'Token odds', cls: '', sort: (r) => r.odds },
  { key: 'implied', label: 'Implied', cls: 'num', sort: (r) => r.implied_usd },
  { key: 'band', label: '10–90% band', cls: '', sort: (r) => r.band_usd[1] / r.band_usd[0] },
  { key: 'farm', label: 'Farm plan', cls: '', sort: (r) => r.farm_expected_usd / Math.max(r.farm_cost_usd, 1) },
];
const state = { sortKey: 'rank', sortDir: 1, lane: 'ranked' };
const BAND_LO = Math.log10(2e5), BAND_HI = Math.log10(4e8);
const bandPos = (x) => Math.min(100, Math.max(0,
  100 * (Math.log10(Math.max(x, 1)) - BAND_LO) / (BAND_HI - BAND_LO)));

function renderHead() {
  $('board-head').innerHTML = COLUMNS.map((c) => {
    const active = state.sortKey === c.key;
    const arrow = active ? ' <span class="arrow">' + (state.sortDir > 0 ? '▲' : '▼') + '</span>' : '';
    return '<th class="' + c.cls + ' sortable" data-sort="' + c.key + '" title="Sort by ' +
      esc(c.label) + '">' + esc(c.label) + arrow + '</th>';
  }).join('');
  for (const th of document.querySelectorAll('#board-head th')) {
    th.addEventListener('click', () => {
      const key = th.getAttribute('data-sort');
      if (state.sortKey === key) state.sortDir *= -1;
      else { state.sortKey = key; state.sortDir = key === 'rank' || key === 'name' || key === 'category' ? 1 : -1; }
      renderBoard();
    });
  }
}

function currentFilters() {
  return {
    q: $('f-search').value.trim().toLowerCase(),
    cat: $('f-category').value,
    chain: $('f-chain').value,
    verdict: $('f-verdict').value,
    minOdds: parseFloat($('f-odds').value || '0'),
    watch: $('f-watch').checked,
  };
}

function filteredRows() {
  const f = currentFilters();
  return R.rows.filter((r) => {
    if (f.cat && r.category !== f.cat) return false;
    if (f.chain && !r.chains.includes(f.chain)) return false;
    if (f.verdict && r.verdict !== f.verdict) return false;
    if (r.odds < f.minOdds) return false;
    if (f.watch && !r.watchlist) return false;
    if (f.q) {
      const hay = (r.name + ' ' + r.category + ' ' + r.chains.join(' ') + ' ' + r.slug).toLowerCase();
      if (!hay.includes(f.q)) return false;
    }
    return true;
  });
}

function rowHtml(r) {
  const fam = r.family_siblings > 0
    ? 'family ' + r.family_with_token + '/' + r.family_siblings + ' with token'
    : 'no sibling listings';
  const lo = bandPos(r.band_usd[0]), hi = bandPos(r.band_usd[1]), dot = bandPos(r.implied_usd);
  return '<tr data-slug="' + esc(r.slug) + '"' + (r.rank <= 3 ? ' class="top3"' : '') + '>' +
    '<td><span class="rank-cell">' + r.rank + '</span>' +
      '<span class="rank-range">range ' + r.rank_range[0] + '–' + r.rank_range[1] + '</span></td>' +
    '<td><span class="proto-name">' + esc(r.name) + '</span>' +
      (r.watchlist ? '<span class="watch-star" title="House watchlist">★</span>' : '') +
      '<span class="proto-sub">' + esc(fam) + ' · cat token rate ' + pct(r.cat_token_rate) + '</span></td>' +
    '<td><span class="cat-chip">' + esc(r.category) + '</span></td>' +
    '<td class="chain-cell"><b>' + r.chains.length + '</b> ' +
      esc(r.chains[0] + (r.chains.length > 1 ? ' +' + (r.chains.length - 1) : '')) +
      '<span class="proto-sub">farm on ' + esc(r.farm_chain) + '</span></td>' +
    '<td class="num money">' + money(r.tvl_usd) + '</td>' +
    '<td class="num ' + (r.change_7d === null ? 'faint' : r.change_7d >= 0 ? 'pos' : 'neg') + '">' + signedPct(r.change_7d) + '</td>' +
    '<td class="num dim">' + (r.age_years === null ? 'n/a' : r.age_years.toFixed(1) + 'y') + '</td>' +
    '<td class="num money">' + money(r.value_usd) + '</td>' +
    '<td class="odds-cell"><span class="odds-pct">' + pct(r.odds) + '</span>' +
      '<div class="odds-bar"><i style="width:' + pct(r.odds) + '"></i></div></td>' +
    '<td class="num money big">' + money(r.implied_usd) + '</td>' +
    '<td><div class="whisker"><div class="track"></div>' +
      '<div class="band" style="left:' + lo + '%;width:' + Math.max(hi - lo, 2) + '%"></div>' +
      '<div class="dot" style="left:' + dot + '%"></div></div>' +
      '<span class="band-label">' + money(r.band_usd[0]) + ' – ' + money(r.band_usd[1]) + '</span></td>' +
    '<td><span class="verdict ' + r.verdict + '">' + r.verdict + '</span>' +
      '<span class="farm-sub">' + money(r.farm_capital_usd) + ' · ' + r.farm_weeks + ' wks · cost ' + money(r.farm_cost_usd) + '</span></td>' +
    '</tr>';
}

function renderBoard() {
  renderHead();
  const col = COLUMNS.find((c) => c.key === state.sortKey) || COLUMNS[0];
  const rows = filteredRows().sort((a, b) => {
    const va = col.sort(a), vb = col.sort(b);
    const cmp = typeof va === 'string' ? va.localeCompare(vb) : va - vb;
    return cmp * state.sortDir || a.rank - b.rank;
  });
  $('board-body').innerHTML = rows.map(rowHtml).join('');
  $('board-empty').hidden = rows.length > 0;
  const f = currentFilters();
  const active = [f.cat, f.chain, f.verdict, f.minOdds > 0 ? 'odds ≥ ' + pct(f.minOdds) : '',
    f.watch ? 'watchlist' : '', f.q ? '“' + f.q + '”' : ''].filter(Boolean);
  $('match-count').innerHTML = '<b>' + rows.length + '</b> of ' + R.rows.length + ' ranked pre-token protocols' +
    (active.length ? ' · filters: ' + esc(active.join(' · ')) : ' · sorted by ' + esc(col.label.toLowerCase())) +
    ' · implied = value-if-launched × odds, band = 10–90% residual range';
  for (const tr of document.querySelectorAll('#board-body tr')) {
    tr.addEventListener('click', () => openDetail(tr.getAttribute('data-slug'), true));
  }
}

/* ------------------------------------------------------------ detail */
function scatterSvg(row) {
  // Peer cohort: the live-token peers the value model learned from, log-log,
  // with this protocol's TVL and value-if-launched marked. Same-category
  // peers are amber, the rest grey; the diagonal is mcap = TVL.
  const W = 560, H = 300, padL = 52, padR = 14, padT = 14, padB = 36;
  const x0 = 6.5, x1 = 10.6, y0 = 6.5, y1 = 10.6; // log10 dollars
  const X = (v) => padL + (W - padL - padR) * (Math.log10(Math.max(v, 1)) - x0) / (x1 - x0);
  const Y = (v) => H - padB - (H - padT - padB) * (Math.log10(Math.max(v, 1)) - y0) / (y1 - y0);
  let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" ' +
    'aria-label="Peer cohort scatter: market cap against TVL">';
  for (let e = 7; e <= 10; e++) {
    const gx = X(10 ** e), gy = Y(10 ** e);
    svg += '<line x1="' + gx + '" y1="' + padT + '" x2="' + gx + '" y2="' + (H - padB) + '" stroke="#1a2438"/>' +
      '<line x1="' + padL + '" y1="' + gy + '" x2="' + (W - padR) + '" y2="' + gy + '" stroke="#1a2438"/>' +
      '<text x="' + gx + '" y="' + (H - padB + 16) + '" fill="#64748f" font-size="10" text-anchor="middle">$' +
        (e === 7 ? '10M' : e === 8 ? '100M' : e === 9 ? '1B' : '10B') + '</text>' +
      '<text x="' + (padL - 6) + '" y="' + (gy + 3) + '" fill="#64748f" font-size="10" text-anchor="end">$' +
        (e === 7 ? '10M' : e === 8 ? '100M' : e === 9 ? '1B' : '10B') + '</text>';
  }
  svg += '<line x1="' + X(10 ** x0) + '" y1="' + Y(10 ** x0) + '" x2="' + X(10 ** x1) + '" y2="' + Y(10 ** x1) +
    '" stroke="#3d4c6b" stroke-dasharray="4 4"/>' +
    '<text x="' + (W - padR - 4) + '" y="' + (Y(10 ** x1) + 14) + '" fill="#64748f" font-size="10" text-anchor="end">mcap = TVL</text>';
  for (const p of R.cohort) {
    const same = p.category === row.category;
    svg += '<circle cx="' + X(p.tvl_usd).toFixed(1) + '" cy="' + Y(p.mcap_usd).toFixed(1) +
      '" r="' + (same ? 4 : 3) + '" fill="' + (same ? '#f5b544' : '#54678c') + '" fill-opacity="' +
      (same ? '0.9' : '0.55') + '"><title>' + esc(p.name) + ' · ' + esc(p.category) +
      ' · TVL ' + money(p.tvl_usd) + ' · mcap ' + money(p.mcap_usd) + '</title></circle>';
  }
  const mx = X(row.tvl_usd), my = Y(row.value_usd);
  svg += '<line x1="' + mx + '" y1="' + Y(row.band_usd[0] / Math.max(row.odds, 0.01)) + '" x2="' + mx +
    '" y2="' + Y(row.band_usd[1] / Math.max(row.odds, 0.01)) + '" stroke="#2dd4bf" stroke-width="3" stroke-linecap="round"/>' +
    '<circle cx="' + mx + '" cy="' + my + '" r="7" fill="none" stroke="#2dd4bf" stroke-width="2.5"/>' +
    '<circle cx="' + mx + '" cy="' + my + '" r="2.6" fill="#2dd4bf"/>' +
    '<text x="' + Math.min(mx + 12, W - 150) + '" y="' + (my - 10) + '" fill="#2dd4bf" font-size="11.5" font-weight="700">' +
    esc(row.name) + ' if launched</text>' +
    '<text x="' + (padL + 2) + '" y="' + (H - 6) + '" fill="#64748f" font-size="10">TVL →</text>' +
    '<text x="6" y="' + (padT + 4) + '" fill="#64748f" font-size="10">mcap</text></svg>';
  return svg;
}

function decompHtml(row) {
  // Waterfall on a shared log scale: size curve -> age/chain adjustment ->
  // value-if-launched -> odds -> implied. Widths are log10 positions so a
  // 2x step looks the same anywhere on the chart.
  const lo = 6.3, hi = 8.3;
  const width = (v) => Math.min(100, Math.max(2, 100 * (Math.log10(Math.max(v, 1)) - lo) / (hi - lo)));
  const rows = [
    ['Size curve at ' + money(row.tvl_usd) + ' TVL', row.size_curve_usd, 'fill-size'],
    ['× age / chain adjustment ' + row.adjust_mult.toFixed(2), row.value_usd, 'fill-value'],
    ['Value if launched', row.value_usd, 'fill-value'],
    ['× peer token odds ' + pct(row.odds, 1), row.implied_usd, 'fill-implied'],
    ['Implied value (rank ' + row.rank + ')', row.implied_usd, 'fill-implied'],
  ];
  return '<div class="decomp">' + rows.map(([lab, val, cls]) =>
    '<div class="decomp-row"><span class="lab">' + esc(lab) + '</span>' +
    '<div class="decomp-track"><div class="decomp-fill ' + cls + '" style="width:' + width(val) + '%"></div></div>' +
    '<span class="val">' + money(val) + '</span></div>').join('') + '</div>' +
    '<p class="decomp-note">10–90% band ' + money(row.band_usd[0]) + ' – ' + money(row.band_usd[1]) +
    ' (residual range of the value fit, odds held fixed) · bootstrap rank range ' +
    row.rank_range[0] + '–' + row.rank_range[1] + ' of ' + R.rows.length +
    ' · category token rate ' + pct(row.cat_token_rate) + ' · family: ' +
    (row.family_siblings > 0
      ? row.family_with_token + ' of ' + row.family_siblings + ' sibling listings record a token' +
        (row.family_names.length ? ' (' + esc(row.family_names.join(', ')) + ')' : '')
      : 'no sibling listings share its brand stem') + '.</p>';
}

function riskHtml(row) {
  const risks = [];
  if (row.odds < 0.4) {
    risks.push('Odds are the weak term here (' + pct(row.odds) + '): most protocols that look like this never record a token. A confirmed points programme or foundation announcement would re-rate it faster than TVL growth.');
  } else if (row.odds > 0.75) {
    risks.push('Odds are high (' + pct(row.odds) + '), which cuts both ways: if a token already exists unrecorded, or the family token is the launch, there may be nothing left to farm for.');
  } else {
    risks.push('Odds sit near the peer middle (' + pct(row.odds) + '): the rank is carried by size, so a TVL halving would drop it roughly ' +
      'a fifth in value terms before odds even move.');
  }
  if (row.change_7d !== null && row.change_7d < -10) {
    risks.push('TVL fell ' + Math.abs(row.change_7d).toFixed(1) + '% in the snapshot week — mercenary or exiting capital is a live possibility; the farm plan stages entry for this reason.');
  }
  if (row.age_years === null) {
    risks.push('No listing date on record: age is a model input handled by its own missing-age term, and the true track record may be shorter than the odds assume.');
  } else if (row.age_years < 0.75) {
    risks.push('Young on record (' + row.age_years.toFixed(1) + 'y): early protocols have the widest outcome spread, and the band, not the point estimate, is the honest number.');
  }
  if (row.chains.length === 1) {
    risks.push('Single-chain (' + esc(row.chains[0]) + '): chain-level failure or a bridge incident is undiversified, and there is no cheaper chain to farm on.');
  }
  risks.push('What would change the rank: a token announcement (odds → ~1, implied ≈ ' + money(row.value_usd) +
    '), TVL doubling (value rises with the size curve, slope ≈ 0.2 in log-log, so ≈ +15%), or a sibling listing recording a token, which lifts the family term.');
  return '<ul class="risk-list">' + risks.map((r) => '<li>' + r + '</li>').join('') + '</ul>';
}

function nearestPeersHtml(row) {
  // The five cohort peers closest in log TVL: what tokens at this size
  // actually trade at, so the value-if-launched can be eyeballed against
  // named neighbours rather than trusted as a regression output.
  const near = [...R.cohort]
    .sort((a, b) => Math.abs(Math.log(a.tvl_usd / row.tvl_usd)) -
                    Math.abs(Math.log(b.tvl_usd / row.tvl_usd)))
    .slice(0, 5);
  return '<div class="peer-list">' + near.map((p) =>
    '<div class="peer-row"><span><span class="pn">' + esc(p.name) + '</span>' +
    '<span class="pc">' + esc(p.category) + (p.category === row.category ? ' · same category' : '') + '</span></span>' +
    '<span class="pv">TVL <b>' + money(p.tvl_usd) + '</b></span>' +
    '<span class="pv">mcap <b>' + money(p.mcap_usd) + '</b> · ' +
    (p.mcap_usd / p.tvl_usd).toFixed(2) + '× TVL</span></div>').join('') + '</div>' +
    '<p class="decomp-note">This protocol: TVL ' + money(row.tvl_usd) + ', value-if-launched ' +
    money(row.value_usd) + ' (' + (row.value_usd / row.tvl_usd).toFixed(2) +
    '× TVL). Neighbours trading far above or below that multiple are the residual spread the band reports.</p>';
}

function openDetail(slug, pushHash) {
  const row = R.rows.find((r) => r.slug === slug);
  if (!row) return;
  if (pushHash) history.replaceState(null, '', '#slug=' + encodeURIComponent(slug));
  $('detail-body').innerHTML =
    '<div class="detail-kicker">RANK ' + row.rank + ' OF ' + R.rows.length + ' · RANGE ' +
      row.rank_range[0] + '–' + row.rank_range[1] + (row.watchlist ? ' · ★ WATCHLIST' : '') + '</div>' +
    '<div class="detail-title">' + esc(row.name) + '</div>' +
    '<div class="detail-sub">' + esc(row.category) + ' · ' + esc(row.chains.join(', ')) +
      ' · listed ' + (row.listed_at || 'date not on record') + '</div>' +
    '<div class="detail-grid">' +
      '<div class="cell"><div class="v">' + money(row.tvl_usd) + '</div><div class="k">TVL · 7d ' + signedPct(row.change_7d) + '</div></div>' +
      '<div class="cell"><div class="v">' + money(row.value_usd) + '</div><div class="k">Value if launched</div></div>' +
      '<div class="cell"><div class="v" style="color:var(--teal)">' + pct(row.odds, 1) + '</div><div class="k">Peer token odds</div></div>' +
      '<div class="cell"><div class="v" style="color:var(--amber)">' + money(row.implied_usd) + '</div><div class="k">Implied value</div></div>' +
    '</div>' +
    '<h3>Value decomposition</h3>' + decompHtml(row) +
    '<h3>Peer cohort — live-token peers the value model learned from</h3>' +
    '<div class="scatter-wrap">' + scatterSvg(row) +
    '<div class="scatter-note">Each dot is a live-token peer (recorded cap ≥ $5M, n=' + R.cohort.length +
    '); amber dots share the ' + esc(row.category) + ' category. The teal ring is this protocol at its ' +
    'value-if-launched, the teal bar its 10–90% band before odds. Most peers trade below the mcap = TVL ' +
    'diagonal — the size curve prices that in rather than assuming a 1× multiple.</div></div>' +
    '<h3>Farm plan — <span class="verdict ' + row.verdict + '">' + row.verdict + '</span></h3>' +
    '<div class="plan-cost">' +
      '<span>capital <b>' + money(row.farm_capital_usd) + '</b></span>' +
      '<span>chain <b>' + esc(row.farm_chain) + '</b></span>' +
      '<span>gas <b>' + money(row.farm_gas_usd) + '</b></span>' +
      '<span>time <b>' + row.farm_hours.toFixed(1) + 'h / ' + row.farm_weeks + ' wks</b></span>' +
      '<span>total cost <b>' + money(row.farm_cost_usd) + '</b></span>' +
      '<span>modelled expected share <b>' + money(row.farm_expected_usd) + '</b></span>' +
    '</div>' +
    '<ol class="steps">' + row.steps.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>' +
    '<h3>Nearest live-token peers by TVL</h3>' + nearestPeersHtml(row) +
    '<h3>Risks and what would change the rank</h3>' + riskHtml(row);
  $('detail').hidden = false;
  $('detail-scrim').hidden = false;
  $('detail').scrollTop = 0;
}
function closeDetail() {
  $('detail').hidden = true;
  $('detail-scrim').hidden = true;
  if (location.hash.startsWith('#slug=')) history.replaceState(null, '', '#');
}
$('detail-close').addEventListener('click', closeDetail);
$('detail-scrim').addEventListener('click', closeDetail);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDetail(); });

/* ------------------------------------------------------------ live lane */
(function liveLane() {
  const L = R.lanes;
  $('live-summary').innerHTML =
    L.already_token + ' of ' + L.total + ' protocols already record a token (symbol or CoinGecko id). ' +
    'They are <strong>not ranked</strong> and cannot crowd the board; the ' + L.value_training +
    ' live-token peers among them (recorded cap ≥ $5M) are the cohort the value model learns from, and ' +
    L.value_excluded_dead + ' further peers record a positive cap under $5M — dead or dust tokens, excluded ' +
    'from the fit and counted here. Largest recorded caps below.';
  $('live-cats').innerHTML = R.live_by_category.slice(0, 14).map((c) =>
    '<span class="live-cat">' + esc(c.category) + '<b>' + c.n + '</b></span>').join('');
  $('live-strip').innerHTML =
    '<h2>Already-token lane <span>' + L.already_token + '</span></h2>' +
    '<p>Shown separately, never ranked: the market prices these, the model only learns from them. ' +
    'Largest recorded caps: ' + R.live.slice(0, 5).map((p) =>
      esc(p.name) + ' ' + money(p.mcap_usd)).join(' · ') + '.</p>' +
    '<div class="live-top"><button type="button" id="live-strip-open">Open already-token lane →</button></div>';
  $('live-body').innerHTML = R.live.map((p) =>
    '<tr><td><span class="proto-name">' + esc(p.name) + '</span></td>' +
    '<td><span class="cat-chip">' + esc(p.category) + '</span></td>' +
    '<td class="sym">' + esc(p.symbol || '—') + '</td>' +
    '<td class="num dim">' + p.chains + '</td>' +
    '<td class="num money">' + money(p.tvl_usd) + '</td>' +
    '<td class="num money">' + money(p.mcap_usd) + '</td>' +
    '<td class="num dim">' + (p.mcap_usd && p.tvl_usd ? (p.mcap_usd / p.tvl_usd).toFixed(2) + '×' : '—') + '</td></tr>'
  ).join('');
})();

/* ------------------------------------------------------------ method */
(function method() {
  const M = R.metrics, L = R.lanes;
  $('method-lanes').innerHTML =
    '<div class="kv">' +
    '<div><div class="v">' + L.ranked + '</div><div class="k">Ranked pre-token</div></div>' +
    '<div><div class="v">' + L.already_token + '</div><div class="k">Already-token</div></div>' +
    '<div><div class="v">' + (L.aside_copy + L.aside_versioned) + '</div><div class="k">Set aside</div></div></div>';
  const coef = M.value_coef;
  $('method-value').innerHTML =
    '<div class="kv">' +
    '<div><div class="v">×' + M.value_walkforward_x.toFixed(2) + '</div><div class="k">Walk-forward error</div></div>' +
    '<div><div class="v">×' + M.value_cv_x.toFixed(2) + '</div><div class="k">5-fold CV error</div></div>' +
    '<div><div class="v">×' + M.value_naive_cv_x.toFixed(2) + '</div><div class="k">Naive baseline CV</div></div></div>' +
    '<p>Fitted form: log(value) = ' + coef[0].toFixed(2) + ' + ' + coef[1].toFixed(3) + ' × (log TVL − 18)' +
    (coef.length > 2
      ? ' ' + (coef[2] >= 0 ? '+' : '−') + ' ' + Math.abs(coef[2]).toFixed(3) + ' × age-term' +
        ' ' + (coef[3] >= 0 ? '+' : '−') + ' ' + Math.abs(coef[3]).toFixed(3) + ' × age-missing' +
        ' ' + (coef[4] >= 0 ? '+' : '−') + ' ' + Math.abs(coef[4]).toFixed(3) + ' × chain-term'
      : '') +
    '. The shallow TVL slope is the data speaking: among live-token peers, a 10× larger TVL carries only ' +
    'about ' + (10 ** coef[1]).toFixed(1) + '× the market cap. Band multipliers ×' +
    M.value_band_mult[0].toFixed(2) + ' to ×' + M.value_band_mult[1].toFixed(1) +
    '; held-out band coverage ' + pct(M.value_band_coverage) + ' against an 80% target. Sensitivity: ' +
    'the same spec fitted to all peers with a positive cap, dead tokens included, gives CV ×' +
    M.value_all_peer_cv_x.toFixed(2) + ' — printed so the $5M floor cannot hide its effect.</p>';
  $('method-variants').innerHTML =
    '<table><thead><tr><th>Value variant</th><th class="num">5-fold CV</th>' +
    '<th class="num">Walk-forward</th><th class="num">Band coverage</th><th></th></tr></thead><tbody>' +
    M.value_variants.map((v) =>
      '<tr' + (v.variant === M.value_variant_used ? ' class="used"' : '') + '><td>' + esc(v.label) + '</td>' +
      '<td class="num">×' + v.cv_x.toFixed(2) + '</td><td class="num">×' + v.walkforward_x.toFixed(2) + '</td>' +
      '<td class="num">' + pct(v.band_coverage) + '</td>' +
      '<td>' + (v.variant === M.value_variant_used ? '← used (best geometric mean)' : '') + '</td></tr>').join('') +
    '</tbody></table>';
  $('method-odds').innerHTML =
    '<div class="kv">' +
    '<div><div class="v">' + M.odds_auc.toFixed(3) + '</div><div class="k">AUC out-of-fold</div></div>' +
    '<div><div class="v">' + M.odds_brier.toFixed(3) + '</div><div class="k">Brier (base ' + M.odds_base_brier.toFixed(3) + ')</div></div>' +
    '<div><div class="v">' + M.odds_peer_auc.toFixed(3) + '</div><div class="k">AUC, peers only</div></div></div>' +
    '<p>λ grid by CV Brier: ' + M.odds_lambda_grid.map((g) =>
      'λ=' + g.lambda + ' → ' + g.brier.toFixed(4)).join(' · ') +
    '. Ablation: removing the nine family-footprint features drops AUC to ' +
    M.odds_auc_no_family.toFixed(3) + ' and raises Brier to ' + M.odds_brier_no_family.toFixed(3) +
    ' — most of the edge over a size-and-age model is sibling evidence, stated openly so it can be ' +
    'discounted if you believe family tokens are already priced into farming decisions.</p>';
  $('method-calibration').innerHTML =
    '<p style="margin-bottom:2px">Calibration, out-of-fold: predicted vs observed token rate by odds quintile band.</p>' +
    '<div class="calib">' + M.odds_calibration.map((c) =>
      '<div class="calib-col"><div class="calib-bars">' +
      '<i class="pred" style="height:' + Math.round(c.predicted * 64) + 'px"></i>' +
      '<i class="obs" style="height:' + Math.round(c.observed * 64) + 'px"></i></div>' +
      '<div class="calib-lab">pred ' + pct(c.predicted) + '<br>obs ' + pct(c.observed) + '<br>n=' + c.n + '</div></div>'
    ).join('') + '</div>';
})();

/* ------------------------------------------------------------ wiring */
function setLane(lane) {
  state.lane = lane;
  for (const name of ['ranked', 'live', 'method']) {
    $('view-' + name).hidden = name !== lane;
    $('tab-' + name).classList.toggle('active', name === lane);
  }
}
$('live-strip-open').addEventListener('click', () => {
  setLane('live');
  history.replaceState(null, '', '#lane=live');
  window.scrollTo({ top: 0 });
});
for (const name of ['ranked', 'live', 'method']) {
  $('tab-' + name).addEventListener('click', () => {
    setLane(name);
    history.replaceState(null, '', name === 'ranked' ? '#' : '#lane=' + name);
  });
}
(function fillFilters() {
  $('f-category').innerHTML = '<option value="">All categories</option>' +
    R.categories.map((c) => '<option>' + esc(c) + '</option>').join('');
  $('f-chain').innerHTML = '<option value="">All chains</option>' +
    R.chains.map((c) => '<option>' + esc(c) + '</option>').join('');
})();
for (const id of ['f-search', 'f-category', 'f-chain', 'f-verdict', 'f-odds', 'f-watch']) {
  $(id).addEventListener('input', renderBoard);
  $(id).addEventListener('change', renderBoard);
}

/* Hash state: #slug=… opens a detail; #cat=&chain=&odds=&verdict=&watch=1
   pre-applies filters; #lane=live|method switches lane. */
(function fromHash() {
  const params = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (params.get('cat')) $('f-category').value = params.get('cat');
  if (params.get('chain')) $('f-chain').value = params.get('chain');
  if (params.get('verdict')) $('f-verdict').value = params.get('verdict');
  if (params.get('odds')) $('f-odds').value = String(parseFloat(params.get('odds')) / 100);
  if (params.get('watch')) $('f-watch').checked = true;
  if (params.get('q')) $('f-search').value = params.get('q');
  const lane = params.get('lane');
  if (lane === 'live' || lane === 'method') setLane(lane);
  renderBoard();
  const slug = params.get('slug');
  if (slug) openDetail(slug, false);
})();
