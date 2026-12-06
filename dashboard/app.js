// Token Radar peer-1's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, the live-token set and the excluded ledger, plus a per-protocol detail
// drawer with the model's own inputs and the protocol's farm plan. No network: every byte it shows
// is in data.js.
//
// The page recomputes each row from the snapshot figures and checks the number board.json carries,
// so the page's code and the board's data are visibly the same arithmetic:
//
//   peer multiple  = the category's traded median mcap/TVL, shrunk toward the global median:
//                    (n * median + 5 * global) / (n + 5); under five traded comps the global median
//   growthMult     = 1 + clamp(change_7d ?? 0, -50, +100) / 100 * 0.5
//   maturityMult   = 0.6 + min(age_days ?? 365, 1095) / 1095 * 0.4
//   implied        = max(1, round(tvl * peerMultiple * growthMult * maturityMult))
//
// The farm plan is the same derivation main.ts writes to board.json: category, chains, TVL and age
// decide the action, the capital, the hold and every cost and time. No name is special-cased.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var M = DATA.model;
  var state = { tab: 'ranked', q: '', category: 'all', chain: 'all', sort: 'implied', dir: -1, selected: null };

  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtMult(n) { return n === null || n === undefined ? 'n/a' : '×' + n.toFixed(3); }
  function fmtOdds(n) { return (n * 100).toFixed(0) + '%'; }

  // ---- the model, recomputed in the page from the row's own snapshot figures ----
  function growthOf(row) {
    var g = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    return Math.min(M.growth_cap, Math.max(M.growth_floor, g));
  }
  function impliedOf(row) {
    var growthMult = 1 + (growthOf(row) / 100) * M.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? M.unknown_age_days : row.age_days;
    var maturityMult = M.maturity_floor + (Math.min(Math.max(age, 0), M.maturity_days) / M.maturity_days) * M.maturity_range;
    return Math.max(1, Math.round(row.tvl_usd * row.peer_multiple * growthMult * maturityMult));
  }
  function shrunkMultiple(n, med, global) {
    return Math.round(((n * med + M.shrink_k * global) / (n + M.shrink_k)) * 1e4) / 1e4;
  }
  function peerEntry(cat) {
    for (var i = 0; i < DATA.peers.length; i++) if (DATA.peers[i].category === (cat || 'Other')) return DATA.peers[i];
    return null;
  }

  // ---- the farm plan, derived in the page exactly as lib/model.ts derives it ----
  function chainOf(row) { return row.chains && row.chains.length > 0 ? row.chains[0] : 'its main chain'; }
  function capitalFor(row) {
    if (row.tvl_usd >= 5e9) return 250;
    if (row.tvl_usd >= 1e9) return 150;
    if (row.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function actionFor(row, capital, chain) {
    var c = (row.category || '').toLowerCase();
    var name = row.name;
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the vault shares; the vault\'s own points page is where activity is counted.';
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Provide $' + capital + ' of liquidity to ' + name + '\'s main pool on ' + chain + ' and keep the position open.';
    if (c.indexOf('basis') >= 0) return 'Deposit $' + capital + ' of USDC into ' + name + '\'s basis position on ' + chain + ' and hold it through one funding cycle.';
    if (c.indexOf('rwa') >= 0) return 'Mint $' + capital + ' of the protocol\'s yield asset on ' + chain + ' and hold it.';
    if (c.indexOf('staking pool') >= 0 || c.indexOf('restaking') >= 0 || c.indexOf('staking') >= 0) return 'Stake $' + capital + ' of the chain\'s staking asset through ' + name + ' and keep the receipt.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + capital + ' and place one market position on ' + name + '.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.';
    if (c.indexOf('chain') >= 0) return 'Use $' + capital + ' of USDC in ' + name + '\'s main app on ' + chain + ' and keep the position open.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + ' Hold the position and check the protocol\'s own page.';
    return s;
  }
  function farmStepsFor(row) {
    var chain = chainOf(row);
    var capital = capitalFor(row);
    var hold = holdDaysFor(row.age_days);
    var steps = [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: actionFor(row, capital, chain), cost: '$' + capital + ' of capital and about $' + (capital >= 150 ? 8 : 4) + ' of gas', time: '15 minutes to set up' },
      { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' }
    ];
    if (row.chains.length >= 2) steps.push({ text: 'Repeat the core position on ' + row.chains[1] + ' as well, so the activity is not tied to one chain\'s snapshot.', cost: 'a second $' + capital + ' position and about $4 of gas', time: '15 minutes to set up' });
    steps.push(
      { text: 'Before you withdraw, open the protocol\'s own points or rewards page and claim only from the link it publishes.', cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' }
    );
    return steps.map(stepText);
  }

  // ---- small DOM helpers ----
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
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // ---- header counts and methodology ----
  function renderCounts() {
    var box = document.getElementById('counts');
    box.innerHTML = '';
    [['Ranked', DATA.board_size], ['Watchlist', DATA.watchlist_size], ['Traded', DATA.traded_total], ['Excluded', DATA.excluded_size], ['Snapshot', DATA.as_of]].forEach(function (pair) {
      box.appendChild(el('div', {}, el('dt', { text: pair[0] }), el('dd', { text: String(pair[1]) })));
    });
  }
  function renderMethod() {
    var v = DATA.validation;
    var box = document.getElementById('method');
    box.innerHTML = '';
    box.appendChild(el('h2', { text: 'How the ranking works · model peer-1' }));
    box.appendChild(el('p', { html: 'Implied value = TVL × <b>peer multiple</b> × growth × maturity. The peer multiple is the median market-cap/TVL of the traded protocols in the same category, shrunk toward the global median ' + DATA.global_peer.median.toFixed(3) + ' with weight 5; a category with fewer than five traded comps uses the global median and says so on the row. Growth clamps 7-day change to −50…+100% (weight 0.5); maturity rises 0.6→1.0 over three years (unknown age: 365 days).' }));
    box.appendChild(el('p', { html: 'Coverage: <b>' + DATA.board_size + ' ranked</b> (all ' + DATA.watchlist_size + ' watchlist slugs plus ' + DATA.early_size + ' more below the floor), ' + DATA.traded_total + ' already trade, ' + DATA.excluded_size + ' pre-token protocols are excluded with a reason — all ' + (DATA.board_size + DATA.traded_total + DATA.excluded_size) + ' snapshot protocols accounted for. Wrapped, staked and bridged products of traded tokens (WBTC, Binance staked ETH, USDT0…) are excluded even at $7B+ TVL: they are not launches.' }));
    box.appendChild(el('p', { class: 'warn', html: 'Honest limits: on ' + v.test_n + ' traded tokens the model never saw, the median error is <b>' + v.model_median_ape_pct.toFixed(1) + '%</b> (a flat 0.25× multiple: ' + v.flat_median_ape_pct.toFixed(1) + '%) and TVL explains only ~' + Math.round(v.loglog_r2 * 100) + '% of market-cap variance (log-log R² ' + v.loglog_r2.toFixed(2) + '). Implied values are comparable-based estimates — read the peer band on each row, not the point number as a price.' }));
  }

  // ---- controls ----
  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('q')) state.q = params.get('q');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('sort')) state.sort = params.get('sort');
    if (params.get('p')) state.selected = params.get('p');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.tab !== 'ranked') params.set('tab', state.tab);
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.sort !== 'implied') params.set('sort', state.sort);
    if (state.selected) params.set('p', state.selected);
    var h = params.toString();
    history.replaceState(null, '', h ? '#' + h : window.location.pathname + window.location.search);
  }
  function renderControls() {
    var box = document.getElementById('controls');
    box.innerHTML = '';
    var tabs = el('div', { class: 'tabs' });
    [['ranked', 'Ranked'], ['live', 'Live tokens'], ['excluded', 'Excluded']].forEach(function (t) {
      tabs.appendChild(el('button', { type: 'button', 'aria-pressed': state.tab === t[0] ? 'true' : 'false', text: t[1] + (t[0] === 'ranked' ? ' (' + DATA.board_size + ')' : t[0] === 'live' ? ' (' + DATA.live_size + ')' : ' (' + DATA.excluded_size + ')'), onclick: function () { state.tab = t[0]; state.selected = null; writeHash(); render(); } }));
    });
    box.appendChild(tabs);
    var search = el('input', { type: 'search', placeholder: 'Search a protocol…', value: state.q, 'aria-label': 'Search protocols' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); renderTable(); });
    box.appendChild(search);
    if (state.tab === 'ranked') {
      var cats = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
      var sel = el('select', { 'aria-label': 'Category' }, el('option', { value: 'all', text: 'All categories' }), cats.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); }));
      sel.addEventListener('change', function () { state.category = sel.value; writeHash(); renderTable(); });
      box.appendChild(sel);
      var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains); }, []))).sort();
      var ch = el('select', { 'aria-label': 'Chain' }, el('option', { value: 'all', text: 'All chains' }), chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); }));
      ch.addEventListener('change', function () { state.chain = ch.value; writeHash(); renderTable(); });
      box.appendChild(ch);
      var sort = el('select', { 'aria-label': 'Sort by' }, [['implied', 'Sort: implied value'], ['tvl', 'Sort: TVL'], ['growth', 'Sort: 7d change'], ['age', 'Sort: age'], ['odds', 'Sort: launch odds'], ['name', 'Sort: name']].map(function (o) { return el('option', { value: o[0], text: o[1], selected: o[0] === state.sort ? 'selected' : null }); }));
      sort.addEventListener('change', function () { state.sort = sort.value; state.dir = -1; writeHash(); renderTable(); });
      box.appendChild(sort);
    }
    box.appendChild(el('span', { class: 'spacer' }));
    box.appendChild(el('span', { class: 'count', id: 'rowcount' }));
  }

  // ---- tables ----
  function matches(row) {
    if (state.q) {
      var q = state.q.toLowerCase();
      if (row.name.toLowerCase().indexOf(q) < 0 && row.slug.toLowerCase().indexOf(q) < 0) return false;
    }
    if (state.category !== 'all' && (row.category || 'Other') !== state.category) return false;
    if (state.chain !== 'all' && (!row.chains || row.chains.indexOf(state.chain) < 0)) return false;
    return true;
  }
  function sortKey(row) {
    if (state.sort === 'tvl') return row.tvl_usd;
    if (state.sort === 'growth') return row.change_7d === null ? -Infinity : row.change_7d;
    if (state.sort === 'age') return row.age_days === null ? -1 : row.age_days;
    if (state.sort === 'odds') return row.launch_odds;
    if (state.sort === 'name') return row.name.toLowerCase();
    return row.implied_value_usd;
  }
  function sortHeader(key, label) {
    return el('th', {}, el('button', { type: 'button', class: 'thbtn', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } writeHash(); renderTable(); } },
      label, state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' ↓' : ' ↑' }) : null));
  }
  function pctCell(n) {
    if (n === null || n === undefined) return el('td', { class: 'num muted', text: 'n/a' });
    return el('td', { class: 'num ' + (n > 0 ? 'pos' : n < 0 ? 'neg' : ''), text: fmtPct(n) });
  }
  function rankedTable() {
    var list = DATA.rows.filter(matches).slice().sort(function (a, b) {
      var ka = sortKey(a), kb = sortKey(b);
      if (typeof ka === 'string') return state.dir * (ka < kb ? -1 : ka > kb ? 1 : 0);
      return state.dir * (kb - ka);
    });
    var count = document.getElementById('rowcount');
    if (count) count.textContent = list.length + ' of ' + DATA.board_size + ' rows';
    if (list.length === 0) return el('div', { class: 'empty' }, el('h2', { text: 'No protocol matches that filter' }), el('button', { type: 'button', class: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; writeHash(); render(); } }));
    var table = el('table', {},
      el('thead', {}, el('tr', {}, sortHeader('implied', 'Rank'), el('th', { text: 'Protocol' }), el('th', { text: 'Category' }), el('th', { text: 'Chains' }), sortHeader('tvl', 'TVL'), sortHeader('growth', '7d'), sortHeader('age', 'Age'), sortHeader('implied', 'Implied value'), el('th', { text: 'Peer band' }), sortHeader('odds', 'Launch odds'))),
      el('tbody', {}, list.map(function (r) {
        return el('tr', { class: state.selected === r.slug ? 'sel' : null, tabindex: '0', onclick: function () { openDetail(r.slug); }, onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } } },
          el('td', { class: 'rk', text: String(r.rank) }),
          el('td', {}, el('span', { class: 'name', text: r.name }), r.watchlist ? el('span', { class: 'watch', text: 'WATCH' }) : null, el('br'), el('span', { class: 'slug', text: r.slug })),
          el('td', { class: 'cat', text: r.category || 'Other' }),
          el('td', { class: 'muted', text: (r.chains || []).slice(0, 3).join(', ') }),
          el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
          pctCell(r.change_7d),
          el('td', { class: 'num muted', text: fmtAge(r.age_days) }),
          el('td', { class: 'num', html: '<b>' + fmtUsd(r.implied_value_usd) + '</b>' }),
          el('td', { class: 'num muted', text: fmtUsd(r.peer_low_usd) + '–' + fmtUsd(r.peer_high_usd) }),
          el('td', { class: 'num odds', text: fmtOdds(r.launch_odds) }));
      })));
    return table;
  }
  function liveTable() {
    var list = DATA.live.filter(function (r) {
      if (!state.q) return true;
      var q = state.q.toLowerCase();
      return r.name.toLowerCase().indexOf(q) >= 0 || r.slug.toLowerCase().indexOf(q) >= 0;
    });
    var count = document.getElementById('rowcount');
    if (count) count.textContent = 'Top ' + list.length + ' of ' + DATA.traded_total + ' traded protocols by market cap';
    return el('table', {},
      el('thead', {}, el('tr', {}, el('th', { text: 'Protocol' }), el('th', { text: 'Category' }), el('th', { text: 'Chains' }), el('th', { text: 'TVL' }), el('th', { text: 'Market cap' }), el('th', { text: 'mcap / TVL' }), el('th', { text: '7d' }))),
      el('tbody', {}, list.map(function (r) {
        return el('tr', { class: 'plain' },
          el('td', {}, el('span', { class: 'name', text: r.name }), el('br'), el('span', { class: 'slug', text: r.slug })),
          el('td', { class: 'cat', text: r.category || 'Other' }),
          el('td', { class: 'muted', text: (r.chains || []).slice(0, 3).join(', ') }),
          el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
          el('td', { class: 'num', html: '<b>' + fmtUsd(r.mcap_usd) + '</b>' }),
          el('td', { class: 'num', text: r.mcap_usd !== null && r.tvl_usd > 0 ? '×' + (r.mcap_usd / r.tvl_usd).toFixed(3) : 'n/a' }),
          pctCell(r.change_7d));
      })));
  }
  function excludedTable() {
    var list = DATA.excluded.filter(function (r) {
      if (!state.q) return true;
      var q = state.q.toLowerCase();
      return r.name.toLowerCase().indexOf(q) >= 0 || r.slug.toLowerCase().indexOf(q) >= 0;
    });
    var count = document.getElementById('rowcount');
    if (count) count.textContent = list.length + ' of ' + DATA.excluded_size + ' excluded pre-token protocols';
    return el('table', {},
      el('thead', {}, el('tr', {}, el('th', { text: 'Protocol' }), el('th', { text: 'Category' }), el('th', { text: 'TVL' }), el('th', { text: 'Why it is not ranked' }))),
      el('tbody', {}, list.map(function (r) {
        return el('tr', { class: 'plain' },
          el('td', {}, el('span', { class: 'name', text: r.name }), el('br'), el('span', { class: 'slug', text: r.slug })),
          el('td', { class: 'cat', text: r.category || 'Other' }),
          el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
          el('td', { class: 'muted', text: r.reason }));
      })));
  }
  function renderTable() {
    var main = document.getElementById('board');
    main.innerHTML = '';
    var search = document.querySelector('.controls input[type="search"]');
    if (search && search.value !== state.q) search.value = state.q;
    main.appendChild(state.tab === 'ranked' ? rankedTable() : state.tab === 'live' ? liveTable() : excludedTable());
  }

  // ---- detail drawer ----
  function openDetail(slug) {
    var row = null;
    for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === slug) row = DATA.rows[i];
    if (!row) return;
    state.selected = slug;
    writeHash();
    renderTable();
    var d = document.getElementById('drawer');
    d.hidden = false;
    d.innerHTML = '';
    var recomputed = impliedOf(row);
    var check = recomputed === row.implied_value_usd;
    var steps = farmStepsFor(row);
    var stepsMatch = steps.length === row.farm_steps.length && steps.every(function (s, i) { return s === row.farm_steps[i]; });
    var pe = peerEntry(row.category);
    d.appendChild(el('button', { class: 'close', type: 'button', text: 'Close ×', onclick: function () { state.selected = null; d.hidden = true; writeHash(); renderTable(); } }));
    d.appendChild(el('h2', { text: '#' + row.rank + ' ' + row.name }));
    d.appendChild(el('p', { class: 'muted', text: (row.category || 'Other') + ' · ' + (row.chains || []).join(', ') + ' · listed ' + (row.listed_at || 'unknown') + ' · snapshot ' + DATA.as_of }));
    d.appendChild(el('h3', { text: 'Model breakdown' }));
    var kv = el('dl', { class: 'kv' });
    kv.appendChild(el('dt', { text: 'TVL' })); kv.appendChild(el('dd', { text: fmtUsd(row.tvl_usd) }));
    kv.appendChild(el('dt', { text: 'Peer multiple' })); kv.appendChild(el('dd', { text: fmtMult(row.peer_multiple) + (row.peer_source === 'category' ? ' (category, n=' + row.peer_n + ')' : ' (global median; no category multiple)') }));
    if (pe && row.peer_source === 'category') kv.appendChild(el('dd', { class: 'wide', text: 'Category median ' + pe.median.toFixed(3) + ' over ' + pe.n + ' traded comps, shrunk toward the global ' + DATA.global_peer.median.toFixed(3) + ' with weight 5 → ' + row.peer_multiple.toFixed(4) + '.' }));
    if (row.peer_source === 'global') kv.appendChild(el('dd', { class: 'wide', text: pe ? 'Only ' + pe.n + ' traded ' + (row.category || 'Other') + ' protocol(s) in the snapshot — too thin for a category multiple, so the global median ' + DATA.global_peer.median.toFixed(3) + ' is used.' : 'No traded protocol in this category — the global median ' + DATA.global_peer.median.toFixed(3) + ' is used.' }));
    kv.appendChild(el('dt', { text: 'Growth (7d ' + fmtPct(row.change_7d) + ')' })); kv.appendChild(el('dd', { text: '×' + row.growth_multiplier.toFixed(4) }));
    kv.appendChild(el('dt', { text: 'Maturity (' + fmtAge(row.age_days) + ')' })); kv.appendChild(el('dd', { text: '×' + row.maturity_multiplier.toFixed(4) }));
    kv.appendChild(el('dt', { text: 'Implied value' })); kv.appendChild(el('dd', { html: '<b>' + fmtUsd(row.implied_value_usd) + '</b>' }));
    kv.appendChild(el('dt', { text: 'Peer band (p25–p75)' })); kv.appendChild(el('dd', { text: fmtUsd(row.peer_low_usd) + ' – ' + fmtUsd(row.peer_high_usd) }));
    kv.appendChild(el('dt', { text: 'Launch odds' })); kv.appendChild(el('dd', { text: fmtOdds(row.launch_odds) + ' (estimate)' }));
    kv.appendChild(el('dd', { class: 'wide', text: 'Odds: this category’s traded share in the snapshot, smoothed, adjusted for size and discounted past three years with no token. It never changes the ranking.' }));
    kv.appendChild(el('dd', { class: 'wide', text: 'Page recompute from the snapshot figures: ' + fmtUsd(recomputed) + ' — ' + (check ? 'matches board.json.' : 'MISMATCH with board.json.') + ' Farm plan re-derived in the page: ' + (stepsMatch ? 'matches board.json.' : 'MISMATCH with board.json.') }));
    d.appendChild(kv);
    d.appendChild(el('h3', { text: 'Nearest traded comparables' }));
    if (row.comparables && row.comparables.length > 0) {
      d.appendChild(el('table', { class: 'comp' },
        el('thead', {}, el('tr', {}, el('th', { text: 'Protocol' }), el('th', { text: 'TVL' }), el('th', { text: 'Market cap' }), el('th', { text: 'mcap / TVL' }))),
        el('tbody', {}, row.comparables.map(function (c) {
          return el('tr', { class: 'plain' }, el('td', { text: c.name }), el('td', { class: 'num', text: fmtUsd(c.tvl_usd) }), el('td', { class: 'num', text: fmtUsd(c.mcap_usd) }), el('td', { class: 'num', text: '×' + c.multiple.toFixed(3) }));
        }))));
    } else {
      d.appendChild(el('p', { class: 'muted', text: 'No traded comparable in this category.' }));
    }
    d.appendChild(el('h3', { text: 'Farm plan — what to do if it launches' }));
    d.appendChild(el('ol', { class: 'steps' }, row.farm_steps.map(function (s) { return el('li', { text: s }); })));
    d.appendChild(el('p', { class: 'muted', text: 'Each step is derived from this protocol’s own record (category, chains, TVL, age). Nothing here is financial advice; a token may never launch.' }));
    d.scrollTop = 0;
  }

  function render() {
    renderCounts();
    renderMethod();
    renderControls();
    renderTable();
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
})();
