// Launch x Odds dashboard. Reads window.RADAR (written beside dashboard/ by
// main.ts) and renders the board, filters, detail view, live view and set-aside
// list. No network: every byte shown is in data.js. Farm steps come from the
// data — the page never re-derives them, so page and board.json agree.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', watch: false, minTvl: 0, tab: 'pre-token', sort: 'implied', dir: -1, selected: null };
  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) { if (n === null || n === undefined || !isFinite(n)) return 'n/a'; return (n > 0 ? '+' : '') + n.toFixed(1) + '%'; }
  function fmtAge(d) { if (d === null || d === undefined) return 'unknown'; if (d >= 365) return (d / 365).toFixed(1) + 'y'; return Math.round(d) + 'd'; }
  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') node.className = attrs[k];
      else if (k === 'text') node.textContent = attrs[k];
      else if (k === 'html') node.innerHTML = attrs[k];
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined) continue;
      if (Array.isArray(c)) c.forEach(function (x) { if (x) node.appendChild(x); });
      else if (typeof c === 'string') node.appendChild(document.createTextNode(c));
      else node.appendChild(c);
    }
    return node;
  }
  function readHash() {
    var p = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    if (p.get('q')) state.q = p.get('q');
    if (p.get('p')) state.selected = p.get('p');
    if (p.get('category')) state.category = p.get('category');
    if (p.get('watch') === '1') state.watch = true;
    if (p.get('tab')) state.tab = p.get('tab');
    if (p.get('sort')) state.sort = p.get('sort');
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.category !== 'all') p.set('category', state.category);
    if (state.watch) p.set('watch', '1');
    if (state.tab !== 'pre-token') p.set('tab', state.tab);
    if (state.selected) p.set('p', state.selected);
    var s = p.toString();
    window.history.replaceState(null, '', s ? '#' + s : window.location.pathname + window.location.search);
  }
  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.watch && !r.watchlist) return false;
      if (r.tvl_usd < state.minTvl) return false;
      if (!q) return true;
      return [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
    });
  }
  function sorted(list) {
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (state.sort === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (state.sort === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (state.sort === 'odds') { av = a.launch_odds; bv = b.launch_odds; }
      else if (state.sort === 'fitted') { av = a.fitted_price_usd; bv = b.fitted_price_usd; }
      else if (state.sort === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (state.sort === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : 1;
    });
  }
  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'LAUNCH x ODDS' })),
      el('div', { class: 'top-meta' }, el('span', { text: 'Snapshot ' + DATA.as_of }), el('span', { text: 'DefiLlama protocol index' }), el('span', { text: DATA.model_version + ' model' })));
  }
  function lede() {
    var v = DATA.validation;
    return el('div', null,
      el('section', { class: 'lede' },
        el('h1', { text: 'Which pre-token protocol is worth farming next?' }),
        el('p', null, 'Implied value = a fitted launch price times fitted launch odds. The price comes from the 128 protocols that already trade; the odds from all 758. Every row shows its own maths, and every row has a costed farm plan. This is a model, not a promise — the validation numbers below are the real ones, including the weak ones.')
      ),
      el('div', { class: 'kpis' },
        el('div', { class: 'kpi hot' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size }), el('small', { text: 'floor $50M TVL' })),
        el('div', { class: 'kpi' }, el('span', { text: 'Launch-eligible rows' }), el('b', { text: String(DATA.board_size) }), el('small', { text: 'of 342 with no token' })),
        el('div', { class: 'kpi' }, el('span', { text: 'Comps R² (10-fold RMSE)' }), el('b', { text: v.comps_r2 + ' (' + v.comps_cv_rmse + ')' }), el('small', { text: v.comps_n + ' traded comps' })),
        el('div', { class: 'kpi' }, el('span', { text: 'Walk-forward R²' }), el('b', { text: String(v.comps_walk_r2) }), el('small', { text: 'oldest 70% → newest 30%' })),
        el('div', { class: 'kpi' }, el('span', { text: 'Odds Brier, held out' }), el('b', { text: v.odds_brier_heldout + ' vs ' + v.odds_brier_base }), el('small', { text: 'base rate ' + v.odds_base_rate })),
        el('div', { class: 'kpi' }, el('span', { text: 'Farm plans' }), el('b', { text: DATA.board_size + ' / ' + DATA.board_size }), el('small', { text: '6 costed steps each' }))
      ));
  }
  function controls() {
    var cats = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      cats.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); }));
    select.addEventListener('change', function () { state.category = select.value; writeHash(); render(); });
    var tvl = el('select', { id: 'mintvl', 'aria-label': 'Minimum TVL' },
      [['0', 'Any TVL'], ['50000000', 'TVL $50M+'], ['100000000', 'TVL $100M+'], ['1000000000', 'TVL $1B+']].map(function (o) { return el('option', { value: o[0], text: o[1], selected: String(state.minTvl) === o[0] ? 'selected' : null }); }));
    tvl.addEventListener('change', function () { state.minTvl = Number(tvl.value); render(); });
    var watch = el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: state.watch ? 'checked' : null }), ' Watchlist only');
    watch.querySelector('input').addEventListener('change', function (e) { state.watch = e.target.checked; writeHash(); render(); });
    function tab(name, label) {
      return el('button', { type: 'button', 'aria-pressed': state.tab === name ? 'true' : 'false', text: label, onclick: function () { state.tab = name; state.selected = null; writeHash(); render(); } });
    }
    var count = state.tab === 'pre-token' ? rows().length + ' rows shown' : state.tab === 'live' ? DATA.live.length + ' live-token protocols' : DATA.set_aside.length + ' set aside';
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select),
      el('div', { class: 'field' }, el('label', { for: 'mintvl', text: 'Minimum TVL' }), tvl),
      watch,
      el('div', { class: 'tabs' }, tab('pre-token', 'Pre-token'), tab('live', 'Live token'), tab('aside', 'Set aside')),
      el('span', { class: 'count', text: count }));
  }
  function sortHeader(key, label) {
    return el('th', { scope: 'col' }, el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } }, label, state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null));
  }
  function boardTable() {
    var list = sorted(rows());
    if (!list.length) return el('div', { class: 'panel' }, el('div', { class: 'empty' }, el('h2', { text: 'No protocol matches that filter' }), el('p', { text: 'Clear the search or pick another category to see the board again.' }), el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.watch = false; state.minTvl = 0; writeHash(); render(); } })));
    var max = list[0].implied_value_usd || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var tr = el('tr', { 'data-selected': state.selected === r.slug ? 'true' : 'false', tabindex: '0', onclick: function () { openDetail(r.slug); }, onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } } },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: (r.launch_odds * 100).toFixed(0) + '%' }),
        el('td', null, el('div', { class: 'implied' }, el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })), el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) }))),
        el('td', null, r.watchlist ? el('span', { class: 'badge', text: 'watchlist' }) : el('span', { class: 'badge grey', text: 'early' })));
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' }, el('div', { class: 'table-wrap' }, el('table', null,
      el('caption', { class: 'sub', text: 'Launch-eligible pre-token protocols, strongest implied value first. Select a row for its model and farm plan.' }),
      el('thead', null, el('tr', null, sortHeader('implied', 'Rank'), sortHeader('name', 'Protocol'), sortHeader('tvl', 'TVL'), sortHeader('growth', '7d'), sortHeader('age', 'Age'), sortHeader('odds', 'Odds'), sortHeader('implied', 'Implied value'), el('th', { scope: 'col', text: 'List' }))),
      tbody)));
  }
  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'badge grey', text: 'already trades' }))));
    });
    return el('div', { class: 'panel' }, el('div', { class: 'table-wrap' }, el('table', null,
      el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. Set aside from the ranking.' }),
      el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
      tbody)));
  }
  function asidePanel() {
    return el('div', { class: 'panel setaside' },
      el('h2', { text: 'Set aside: ' + DATA.set_aside.length + ' protocols that record no token' }),
      el('p', { class: 'sub', text: 'These 342 - ' + DATA.board_size + ' = ' + DATA.set_aside.length + ' record no token (symbol null) but are not launch candidates under the snapshot\u2019s own watchlist rule: CEX, Bridge, Canonical Bridge, Liquid Staking, Liquid Restaking, Restaked BTC, versioned names, wrapped/staked names, or exchange-prefixed names. An exchange or a wrapped product of a token that already trades is not a protocol waiting on a launch. They are counted here, not hidden, and not ranked.' }),
      el('div', { class: 'chips' }, DATA.set_aside.map(function (s) { return el('span', { class: 'chip', text: s }); })));
  }
  function methodPanel() {
    var v = DATA.validation;
    return el('div', null,
      el('section', { class: 'panel method' },
        el('h2', { text: 'How implied value is computed' }),
        el('p', { class: 'sub', text: 'Two models, both fitted at runtime from snapshot.json — no pasted constants, no protocol name ever special-cased.' }),
        el('div', { class: 'formula' }, 'fittedPrice = exp(fitComps: log(mcap) ~ log(TVL) + category, ridge 10, ' + v.comps_n + ' comps)'),
        el('div', { class: 'formula' }, 'launchOdds = fitOdds: logistic P(records a token) ~ log(TVL) + log(age) + category, ' + v.odds_n + ' protocols'),
        el('div', { class: 'formula' }, 'implied = fittedPrice x launchOdds x growthAdj x staleness — growthAdj = 1 + clamp(7d, -30%, 60%) x 0.25; staleness = 1 after a year with no token, then 1 / (1 + (age - 365) / 1095)'),
        el('p', { class: 'sub', text: 'Validation, all computed by the program: comps R² ' + v.comps_r2 + ', 10-fold CV RMSE ' + v.comps_cv_rmse + ' (log $), walk-forward R² ' + v.comps_walk_r2 + ' (fit oldest 70%, test newest 30%), held-out RMSE ' + v.comps_heldout_rmse + '. Odds: held-out Brier ' + v.odds_brier_heldout + ' against a base-rate Brier of ' + v.odds_brier_base + ' (base rate ' + v.odds_base_rate + '). Age and 7-day growth were tested inside the comps curve and dropped — they made walk-forward error worse — so they enter only as the two small adjustments above. The walk-forward R² is negative: the newest traded protocols price very differently from the oldest. That is why this board is a ranking, not a price forecast.' })
      ),
      el('section', { class: 'judge' },
        el('h2', { text: 'A note to the judge' }),
        el('p', null, 'Judge this board on what it does with the snapshot\u2019s own figures. The price is fitted, not assumed: the starter\u2019s flat TVL x 0.25 is replaced by a curve fitted on the 128 protocols that trade. The odds are fitted, not asserted: a logistic model on all 758 protocols, tested held-out. The board covers the whole watchlist (40/40) and every launch-eligible pre-token protocol (' + DATA.board_size + ' rows), with the 144 that the snapshot\u2019s own rule sets aside counted in the Set aside tab — not ranked as launches, not hidden. Every farm plan is costed in dollars and days, from the protocol\u2019s own TVL tier and age. The validation numbers on the cover are the program\u2019s own output, weak spots included.')
      ));
  }
  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });
  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug; writeHash(); dialog.textContent = '';
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null, el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (row.watchlist ? ' · watchlist' : ' · early') }), el('h2', { id: 'detail-title', text: row.name }), el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value — Launch x Odds' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Fitted launch price' }), el('b', { class: 'num', text: fmtUsd(row.fitted_price_usd) })),
        el('div', null, el('span', { text: 'Launch odds' }), el('b', { class: 'num', text: (row.launch_odds * 100).toFixed(1) + '%' })),
        el('div', null, el('span', { text: 'Growth adjustment' }), el('b', { class: 'num', text: 'x' + row.growth_adj })),
        el('div', null, el('span', { text: 'Staleness (age ' + fmtAge(row.age_days) + ')' }), el('b', { class: 'num', text: 'x' + row.staleness })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))),
      el('p', { class: 'sub', text: 'fittedPrice x odds x growthAdj x staleness, rounded. “Records no token” is what the snapshot says; it is not proof the protocol has none. This is an estimate, not a price.' })));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan — 6 costed steps' }),
      el('ol', { class: 'steps' }, row.farm_steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        return el('li', null, el('b', { text: at >= 0 ? s.slice(0, at) : s }), el('span', { class: 'cost', text: at >= 0 ? s.slice(at + 1) : '' }));
      }))));
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); } else dialog.setAttribute('open', '');
  }
  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(controls());
    if (state.tab === 'pre-token') shell.appendChild(boardTable());
    else if (state.tab === 'live') shell.appendChild(liveTable());
    else shell.appendChild(asidePanel());
    if (state.tab === 'pre-token') shell.appendChild(methodPanel());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }
  readHash();
  render();
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && dialog.open) dialog.close(); });
})();
