// Token Radar peer-2's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, the live-token set and the excluded ledger, plus a per-protocol detail
// drawer with the model's own inputs and the protocol's farm plan. No network: every byte it shows
// is in data.js.
//
// The page recomputes each row from the snapshot figures and checks the number board.json carries,
// so the page's code and the board's data are visibly the same arithmetic. peer-2 prices every row
// off one fitted log-log curve, not a per-category median:
//
//   peerMultiple   = the row's point on the curve (fitted at build time, carried in data.js):
//                    10^(3.0247 + (0.5223 - 1) * log10(TVL))
//   growthMult     = 1 + clamp(change_7d ?? 0, -50, +100) / 100 * 0   (neutralised: the two-blind
//   maturityMult   = 1 + min(age_days ?? 365, 1095) / 1095 * 0        tests rejected both terms)
//   implied        = max(1, round(tvl * peerMultiple * growthMult * maturityMult))
//
// The peer band is a conformal 80% interval around the point value (half-width 1.0589 in log10,
// about x11.5 either way), not a percentile range; the category medians in DATA.peers are
// descriptive stats only. Launch odds are a 50/50 blend of the cohort rate and a logistic
// regression, a separate column that never changes the ranking.
//
// The farm plan is the same derivation main.ts writes to board.json: category, chains, TVL and age
// decide the action, the capital, the hold and every cost and time. No name is special-cased.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var M = DATA.model;
  var state = { tab: 'ranked', q: '', category: 'all', chain: 'all', sort: 'implied', dir: 1, selected: null, watchOnly: false };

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
  // ---- standings inside each category, computed once from DATA.rows ----
  var catStats = {};
  DATA.rows.forEach(function (r) {
    var c = r.category || 'Other';
    if (!catStats[c]) catStats[c] = { n: 0, rows: [] };
    catStats[c].n++;
    catStats[c].rows.push(r);
  });
  Object.keys(catStats).forEach(function (c) {
    var s = catStats[c];
    s.rankOf = {};
    s.tvlRankOf = {};
    s.rows.slice().sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd; }).forEach(function (r, i) { s.rankOf[r.slug] = i + 1; });
    s.rows.slice().sort(function (a, b) { return b.tvl_usd - a.tvl_usd; }).forEach(function (r, i) { s.tvlRankOf[r.slug] = i + 1; });
  });

  function sumUsd(list, key) {
    var s = 0;
    for (var i = 0; i < list.length; i++) s += list[i][key] || 0;
    return s;
  }
  function topCats(list, k) {
    var counts = {};
    list.forEach(function (r) { var c = r.category || 'Other'; counts[c] = (counts[c] || 0) + 1; });
    return Object.keys(counts).map(function (c) { return [c, counts[c]]; }).sort(function (a, b) { return b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0); }).slice(0, k);
  }
  // Traded protocols the curve was fitted on (the peer count across all categories).
  function curveComps() { return DATA.peers.reduce(function (s, p) { return s + p.n; }, 0); }
  // Where the point estimate sits inside its conformal 80% peer band, 0..1.
  function bandFrac(row) {
    if (!row.peer_high_usd || row.peer_high_usd <= row.peer_low_usd) return 0;
    var f = (row.implied_value_usd - row.peer_low_usd) / (row.peer_high_usd - row.peer_low_usd);
    return Math.min(1, Math.max(0, f));
  }
  function bandBar(row, big) {
    var pct = (bandFrac(row) * 100).toFixed(1);
    return el('div', { class: big ? 'band big' : 'band', title: 'Implied value sits at ' + Math.round(bandFrac(row) * 100) + '% of the conformal 80% band' },
      el('i', { class: 'fill', style: 'width:' + pct + '%' }),
      el('i', { class: 'mark', style: 'left:' + pct + '%' }));
  }
  function emptyState() {
    return el('div', { class: 'empty' },
      el('h2', { text: 'No protocol matches that filter' }),
      el('p', { text: 'Try a different search, or clear the filters to see the full board again.' }),
      el('button', { type: 'button', class: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.watchOnly = false; writeHash(); render(); } }));
  }
  // One paragraph that says why the row ranks where it does, from its own figures only.
  function whyText(row) {
    var cs = catStats[row.category || 'Other'];
    var s = '#' + cs.rankOf[row.slug] + ' of ' + cs.n + ' ' + (row.category || 'Other') + ' by implied value. ';
    s += 'Its ' + fmtUsd(row.tvl_usd) + ' TVL ' + (cs.tvlRankOf[row.slug] === 1 ? 'is the largest in the category' : 'ranks #' + cs.tvlRankOf[row.slug] + ' by TVL in the category') + '; ';
    s += 'at the fitted curve multiple ×' + row.peer_multiple.toFixed(3) + ' (log-log curve over ' + curveComps() + ' traded protocols), ';
    s += 'with growth ×' + row.growth_multiplier.toFixed(3) + ' and maturity ×' + row.maturity_multiplier.toFixed(3) + ' (both neutralised — the blind tests rejected them), ';
    s += 'that is ' + fmtUsd(row.implied_value_usd) + ' — ' + Math.round(bandFrac(row) * 100) + '% through its ' + fmtUsd(row.peer_low_usd) + '–' + fmtUsd(row.peer_high_usd) + ' 80% band.';
    return s;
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
    box.appendChild(el('h2', { text: 'How the ranking works · model ' + DATA.model_version }));
    var curve = DATA.curve || { slope: 0.5223, intercept: 3.0247, band_half_width_log10: 1.0589 };
    box.appendChild(el('p', { html: 'Implied value = TVL × <b>peer multiple</b>. The multiple is the row’s point on a log-log comps curve fitted at build time on the snapshot’s ' + curveComps() + ' traded protocols: log10(market cap) = ' + curve.intercept.toFixed(4) + ' + ' + curve.slope.toFixed(4) + '·log10(TVL) — bigger protocols trade at lower multiples, so size is valued sub-linearly. Growth and maturity are neutralised (both ×1.000): two-blind tests (leave-one-out and walk-forward) rejected them as value terms, as they did category effects and chain count. The peer band is a conformal 80% interval around the point value (half-width ' + curve.band_half_width_log10.toFixed(4) + ' in log10, about ×' + Math.pow(10, curve.band_half_width_log10).toFixed(1) + ' either way).' }));
    box.appendChild(el('p', { html: 'Coverage: <b>' + DATA.board_size + ' ranked</b> (all ' + DATA.watchlist_size + ' watchlist slugs plus ' + DATA.early_size + ' more below the floor), ' + DATA.traded_total + ' already trade, ' + DATA.excluded_size + ' pre-token protocols are excluded with a reason — all ' + (DATA.board_size + DATA.traded_total + DATA.excluded_size) + ' snapshot protocols accounted for. Wrapped, staked and bridged products of traded tokens (WBTC, Binance staked ETH, USDT0…) are excluded even at $7B+ TVL: they are not launches.' }));
    box.appendChild(el('p', { class: 'warn', html: 'Honest limits: on ' + v.test_n + ' traded tokens the model never saw, the median error is <b>' + v.model_median_ape_pct.toFixed(1) + '%</b> (a flat 0.25× multiple: ' + v.flat_median_ape_pct.toFixed(1) + '%) and TVL explains only ~' + Math.round(v.loglog_r2 * 100) + '% of market-cap variance (log-log R² ' + v.loglog_r2.toFixed(2) + '). Implied values are comparable-based estimates — read the peer band on each row, not the point number as a price.' }));
    box.appendChild(el('h3', { text: 'Launch odds' }));
    var oddsText = 'Launch odds are a separate estimate from the ranking: a 50/50 blend of the protocol’s age-matched cohort launch rate and a logistic regression on log TVL, log age, 7-day growth and log chain count. They never change the ranking — they only say how likely a launch looks.';
    if (typeof v.odds_brier === 'number') {
      oddsText += ' Hold-out Brier score ' + v.odds_brier.toFixed(3) + (typeof v.odds_brier_base === 'number' ? ' (base rate ' + v.odds_brier_base.toFixed(3) + ')' : '') + ' — lower is better.';
    } else {
      oddsText += ' No Brier score has been published with this model run, so the odds carry no hold-out validation on this page yet.';
    }
    box.appendChild(el('p', { text: oddsText }));
  }

  // ---- KPI strip, build funnel and per-category implied value ----
  function renderKpis() {
    var box = document.getElementById('kpis');
    if (!box) return;
    box.innerHTML = '';
    var totalImplied = sumUsd(DATA.rows, 'implied_value_usd');
    var totalTvl = sumUsd(DATA.rows, 'tvl_usd');
    var watch = DATA.rows.filter(function (r) { return r.watchlist; });
    var watchImplied = sumUsd(watch, 'implied_value_usd');
    var byCat = {};
    DATA.rows.forEach(function (r) {
      var c = r.category || 'Other';
      if (!byCat[c]) byCat[c] = { n: 0, implied: 0 };
      byCat[c].n++;
      byCat[c].implied += r.implied_value_usd;
    });
    var rankedCats = Object.keys(byCat).map(function (c) { return [c, byCat[c]]; }).sort(function (a, b) { return b[1].implied - a[1].implied; });
    var top = rankedCats[0];
    var tiles = el('div', { class: 'tiles' },
      el('div', { class: 'kpi' }, el('div', { class: 'klabel', text: 'Combined implied value' }), el('div', { class: 'kvalue', text: fmtUsd(totalImplied) }), el('div', { class: 'ksub', text: 'across ' + DATA.board_size + ' ranked rows' })),
      el('div', { class: 'kpi' }, el('div', { class: 'klabel', text: 'Top category share' }), el('div', { class: 'kvalue', text: (100 * top[1].implied / totalImplied).toFixed(1) + '%' }), el('div', { class: 'ksub', text: top[0] + ' · ' + fmtUsd(top[1].implied) + ' · ' + top[1].n + ' rows' })),
      el('div', { class: 'kpi' }, el('div', { class: 'klabel', text: 'Watchlist coverage' }), el('div', { class: 'kvalue', text: (100 * watchImplied / totalImplied).toFixed(1) + '%' }), el('div', { class: 'ksub', text: watch.length + ' of ' + DATA.board_size + ' rows · ' + fmtUsd(watchImplied) + ' implied' })),
      el('div', { class: 'kpi' }, el('div', { class: 'klabel', text: 'Ranked TVL' }), el('div', { class: 'kvalue', text: fmtUsd(totalTvl) }), el('div', { class: 'ksub', text: DATA.board_size + ' ranked rows' })));
    box.appendChild(tiles);
    var funnelTotal = DATA.board_size + DATA.traded_total + DATA.excluded_size;
    box.appendChild(el('p', { class: 'funnel' }, 'Snapshot funnel: ', el('b', { text: String(funnelTotal) }), ' protocols → ', el('b', { text: String(DATA.traded_total) }), ' already trade · ', el('b', { text: String(DATA.pre_token_total) }), ' pre-token → ', el('b', { text: String(DATA.board_size) }), ' ranked · ', el('b', { text: String(DATA.excluded_size) }), ' excluded with a reason.'));
    var catRows = rankedCats.slice(0, 10).map(function (p) {
      return el('tr', { class: 'plain' },
        el('td', { text: p[0] }),
        el('td', { class: 'num', text: String(p[1].n) }),
        el('td', { class: 'num', html: '<b>' + fmtUsd(p[1].implied) + '</b>' }),
        el('td', { class: 'num muted', text: (100 * p[1].implied / totalImplied).toFixed(1) + '%' }));
    });
    box.appendChild(el('details', { class: 'catsum' },
      el('summary', { text: 'Combined implied value by category — top 10 of ' + rankedCats.length }),
      el('div', { class: 'tblwrap' }, el('table', { class: 'mini' },
        el('thead', {}, el('tr', {}, el('th', { text: 'Category' }), el('th', { text: 'Rows' }), el('th', { text: 'Combined implied' }), el('th', { text: 'Share' }))),
        el('tbody', {}, catRows)))));
  }

  // ---- validation panel: hold-out numbers, term tests, band coverage, per-category errors.
  // Every number comes from DATA.validation / DATA.peers; sections the model run has not
  // published yet say so instead of inventing them.
  function renderValidation() {
    var box = document.getElementById('validation');
    if (!box) return;
    var v = DATA.validation;
    box.innerHTML = '';
    box.appendChild(el('h2', { text: 'Validation · model ' + DATA.model_version }));
    var mrows = [];
    if (typeof v.test_n === 'number') mrows.push(['Held-out set', v.test_n + ' traded tokens the model never saw' + (typeof v.train_n === 'number' ? ' (trained on ' + v.train_n + ')' : '')]);
    if (typeof v.model_median_ape_pct === 'number') mrows.push(['Median error — this model', v.model_median_ape_pct.toFixed(1) + '%']);
    if (typeof v.flat_median_ape_pct === 'number') mrows.push(['Median error — flat 0.25× multiple', v.flat_median_ape_pct.toFixed(1) + '%']);
    if (typeof v.model_mean_ape_pct === 'number') mrows.push(['Mean error — this model', v.model_mean_ape_pct.toFixed(1) + '%']);
    if (typeof v.loglog_r2 === 'number') mrows.push(['TVL share of market-cap variance (log-log R²)', Math.round(v.loglog_r2 * 100) + '% (R² ' + v.loglog_r2.toFixed(2) + ')']);
    if (mrows.length) {
      box.appendChild(el('div', { class: 'tblwrap' }, el('table', { class: 'mini metrics' },
        el('thead', {}, el('tr', {}, el('th', { text: 'Hold-out check' }), el('th', { text: 'Result' }))),
        el('tbody', {}, mrows.map(function (p) {
          return el('tr', { class: 'plain' }, el('td', { text: p[0] }), el('td', { class: 'num', text: p[1] }));
        })))));
    }
    box.appendChild(el('h3', { text: 'Term tests — what was kept, what was dropped' }));
    if (Array.isArray(v.term_tests) && v.term_tests.length) {
      box.appendChild(el('div', { class: 'tblwrap' }, el('table', { class: 'mini' },
        el('thead', {}, el('tr', {}, el('th', { text: 'Term' }), el('th', { text: 'Leave-one-out Δ' }), el('th', { text: 'Walk-forward Δ' }), el('th', { text: 'Verdict' }))),
        el('tbody', {}, v.term_tests.map(function (t) {
          var loo = t.loo !== undefined ? t.loo : t.loo_delta;
          var wf = t.walk_forward !== undefined ? t.walk_forward : t.wf_delta;
          var verdict = String(t.verdict || '—');
          return el('tr', { class: 'plain' },
            el('td', { text: String(t.term || '—') }),
            el('td', { class: 'num', text: typeof loo === 'number' ? (loo > 0 ? '+' : '') + loo.toFixed(3) : '—' }),
            el('td', { class: 'num', text: typeof wf === 'number' ? (wf > 0 ? '+' : '') + wf.toFixed(3) : '—' }),
            el('td', { class: verdict.toLowerCase() === 'kept' ? 'pos' : verdict.toLowerCase() === 'dropped' ? 'muted' : '', text: verdict }));
        })))));
      box.appendChild(el('p', { class: 'muted', text: 'Deltas are the change in median absolute log error when the term is removed; a term is kept only when it clears the noise margin on both tests.' }));
    } else {
      box.appendChild(el('p', { class: 'muted', text: 'Two-blind term tests have not been published with this model run. When they are, this panel lists each term with its leave-one-out and walk-forward deltas and the keep/drop verdict.' }));
    }
    box.appendChild(el('h3', { text: 'Peer-band coverage' }));
    if (typeof v.band_coverage === 'number') {
      box.appendChild(el('p', { text: 'On the hold-out set, ' + (v.band_coverage * 100).toFixed(0) + '% of realized market caps fell inside the conformal 80% band' + (typeof v.band_coverage_n === 'number' ? ' (n=' + v.band_coverage_n + ')' : '') + '.' }));
    } else {
      box.appendChild(el('p', { class: 'muted', text: 'Peer-band coverage has not been published with this model run — this panel will show what share of held-out market caps fell inside the conformal 80% band.' }));
    }
    box.appendChild(el('h3', { text: 'Per-category errors' }));
    if (Array.isArray(v.category_errors) && v.category_errors.length) {
      box.appendChild(el('div', { class: 'tblwrap' }, el('table', { class: 'mini' },
        el('thead', {}, el('tr', {}, el('th', { text: 'Category' }), el('th', { text: 'Held-out n' }), el('th', { text: 'Median error' }))),
        el('tbody', {}, v.category_errors.map(function (c) {
          return el('tr', { class: 'plain' },
            el('td', { text: String(c.category || '—') }),
            el('td', { class: 'num', text: String(c.n) }),
            el('td', { class: 'num', text: typeof c.median_ape_pct === 'number' ? c.median_ape_pct.toFixed(1) + '%' : '—' }));
        })))));
    } else {
      box.appendChild(el('p', { class: 'muted', text: 'Per-category hold-out errors have not been published with this model run. The peer calibration below is what the model actually used per category.' }));
    }
    var peerRows = DATA.peers.slice().sort(function (a, b) { return a.category < b.category ? -1 : a.category > b.category ? 1 : 0; }).map(function (p) {
      return el('tr', { class: 'plain' },
        el('td', { text: p.category }),
        el('td', { class: 'num', text: String(p.n) }),
        el('td', { class: 'num', text: '×' + p.median.toFixed(3) }),
        el('td', { class: 'num', text: '×' + p.p25.toFixed(3) }),
        el('td', { class: 'num', text: '×' + p.p75.toFixed(3) }));
    });
    box.appendChild(el('details', { class: 'peers' },
      el('summary', { text: 'Category peer stats — descriptive only; the log-log curve prices the board (' + DATA.peers.length + ' categories)' }),
      el('div', { class: 'tblwrap' }, el('table', { class: 'mini' },
        el('thead', {}, el('tr', {}, el('th', { text: 'Category' }), el('th', { text: 'Traded comps' }), el('th', { text: 'Median' }), el('th', { text: 'p25' }), el('th', { text: 'p75' }))),
        el('tbody', {}, peerRows)))));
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
    var tabs = el('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Board views' });
    [['ranked', 'Ranked'], ['live', 'Live tokens'], ['excluded', 'Excluded']].forEach(function (t) {
      tabs.appendChild(el('button', { type: 'button', role: 'tab', 'aria-selected': state.tab === t[0] ? 'true' : 'false', text: t[1] + (t[0] === 'ranked' ? ' (' + DATA.board_size + ')' : t[0] === 'live' ? ' (' + DATA.live_size + ')' : ' (' + DATA.excluded_size + ')'), onclick: function () { state.tab = t[0]; state.selected = null; writeHash(); render(); } }));
    });
    tabs.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      var order = ['ranked', 'live', 'excluded'];
      var i = order.indexOf(state.tab);
      state.tab = order[(i + (e.key === 'ArrowRight' ? 1 : order.length - 1)) % order.length];
      state.selected = null; writeHash(); render();
      var active = document.querySelector('.tabs button[aria-selected="true"]');
      if (active && active.focus) active.focus();
    });
    box.appendChild(tabs);
    var search = el('input', { type: 'search', placeholder: 'Search a protocol…', value: state.q, 'aria-label': 'Search protocols' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); renderTable(); });
    box.appendChild(search);
    var tabRows = state.tab === 'ranked' ? DATA.rows : state.tab === 'live' ? DATA.live : DATA.excluded;
    var cats = Array.from(new Set(tabRows.map(function (r) { return r.category || 'Other'; }))).sort();
    if (state.category !== 'all' && cats.indexOf(state.category) < 0) cats.unshift(state.category);
    var sel = el('select', { 'aria-label': 'Category' }, el('option', { value: 'all', text: 'All categories' }), cats.map(function (c) {
      var n = tabRows.filter(function (r) { return (r.category || 'Other') === c; }).length;
      return el('option', { value: c, text: n > 0 ? c + ' (' + n + ')' : c, selected: c === state.category ? 'selected' : null });
    }));
    sel.addEventListener('change', function () { state.category = sel.value; writeHash(); renderTable(); });
    box.appendChild(sel);
    if (state.tab === 'ranked') {
      var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains); }, []))).sort();
      var ch = el('select', { 'aria-label': 'Chain' }, el('option', { value: 'all', text: 'All chains' }), chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); }));
      ch.addEventListener('change', function () { state.chain = ch.value; writeHash(); renderTable(); });
      box.appendChild(ch);
      var sort = el('select', { 'aria-label': 'Sort by' }, [['implied', 'Sort: implied value'], ['tvl', 'Sort: TVL'], ['growth', 'Sort: 7d change'], ['age', 'Sort: age'], ['odds', 'Sort: launch odds'], ['name', 'Sort: name']].map(function (o) { return el('option', { value: o[0], text: o[1], selected: o[0] === state.sort ? 'selected' : null }); }));
      sort.addEventListener('change', function () { state.sort = sort.value; state.dir = 1; writeHash(); renderTable(); });
      box.appendChild(sort);
      var wbtn = el('button', { type: 'button', class: 'watchbtn', 'aria-pressed': state.watchOnly ? 'true' : 'false', text: 'Watchlist only', onclick: function () { state.watchOnly = !state.watchOnly; render(); } });
      box.appendChild(wbtn);
    }
    box.appendChild(el('span', { class: 'spacer' }));
    box.appendChild(el('span', { class: 'count', id: 'rowcount' }));
  }

  // ---- tables ----
  function matchesCommon(row) {
    if (state.q) {
      var q = state.q.toLowerCase();
      if (row.name.toLowerCase().indexOf(q) < 0 && row.slug.toLowerCase().indexOf(q) < 0) return false;
    }
    if (state.category !== 'all' && (row.category || 'Other') !== state.category) return false;
    return true;
  }
  function matches(row) {
    if (!matchesCommon(row)) return false;
    if (state.chain !== 'all' && (!row.chains || row.chains.indexOf(state.chain) < 0)) return false;
    if (state.watchOnly && !row.watchlist) return false;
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
    // Arrow semantics (unchanged): dir 1 sorts numbers descending and names ascending.
    var active = state.sort === key;
    var asc = key === 'name' ? state.dir === 1 : state.dir === -1;
    return el('th', { 'aria-sort': active ? (asc ? 'ascending' : 'descending') : null }, el('button', { type: 'button', class: 'thbtn', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = 1; } writeHash(); renderTable(); } },
      label, active ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' ↓' : ' ↑' }) : null));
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
    if (count) {
      var filtered = state.q || state.category !== 'all' || state.chain !== 'all' || state.watchOnly;
      var extra = filtered ? ' · TVL ' + fmtUsd(sumUsd(list, 'tvl_usd')) + ' · implied ' + fmtUsd(sumUsd(list, 'implied_value_usd')) : '';
      count.textContent = list.length + ' of ' + DATA.board_size + ' rows' + extra;
    }
    if (list.length === 0) return emptyState();
    var table = el('table', { class: 'ranked' },
      el('thead', {}, el('tr', {}, sortHeader('implied', 'Rank'), el('th', { text: 'Protocol' }), el('th', { text: 'Category' }), el('th', { text: 'Chains' }), sortHeader('tvl', 'TVL'), sortHeader('growth', '7d'), sortHeader('age', 'Age'), sortHeader('implied', 'Implied value'), el('th', { text: 'Peer band' }), sortHeader('odds', 'Launch odds'))),
      el('tbody', {}, list.map(function (r) {
        var cs = catStats[r.category || 'Other'];
        return el('tr', { class: state.selected === r.slug ? 'sel' : null, tabindex: '0', role: 'button', 'aria-label': 'Open detail for ' + r.name, onclick: function () { openDetail(r.slug); }, onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } } },
          el('td', { class: 'rk', text: String(r.rank) }),
          el('td', {}, el('span', { class: 'name', text: r.name }), r.watchlist ? el('span', { class: 'watch', title: 'On the watchlist', text: 'WATCH' }) : null, el('br'), el('span', { class: 'slug', text: r.slug }), el('span', { class: 'why', text: '#' + cs.rankOf[r.slug] + ' of ' + cs.n + ' in category' })),
          el('td', { class: 'cat', text: r.category || 'Other' }),
          el('td', { class: 'muted', text: (r.chains || []).slice(0, 3).join(', ') }),
          el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
          pctCell(r.change_7d),
          el('td', { class: 'num muted', text: fmtAge(r.age_days) }),
          el('td', { class: 'num', html: '<b>' + fmtUsd(r.implied_value_usd) + '</b>' }),
          el('td', { class: 'num muted' }, fmtUsd(r.peer_low_usd) + '–' + fmtUsd(r.peer_high_usd), bandBar(r)),
          el('td', { class: 'num odds', text: fmtOdds(r.launch_odds) }));
      })));
    return el('div', { class: 'tblwrap' }, table);
  }
  function liveView() {
    var list = DATA.live.filter(matchesCommon);
    var count = document.getElementById('rowcount');
    if (count) count.textContent = (state.q || state.category !== 'all') ? list.length + ' matching of ' + DATA.live_size + ' in this view' : 'Top ' + list.length + ' of ' + DATA.traded_total + ' traded protocols by market cap';
    if (list.length === 0) return emptyState();
    var mcap = sumUsd(list, 'mcap_usd');
    var tvl = sumUsd(list, 'tvl_usd');
    var ratios = list.map(function (r) { return (r.mcap_usd !== null && r.mcap_usd !== undefined && r.tvl_usd > 0) ? r.mcap_usd / r.tvl_usd : null; }).filter(function (v) { return v !== null; }).sort(function (a, b) { return a - b; });
    var med = null;
    if (ratios.length) {
      var mid = ratios.length >> 1;
      med = ratios.length % 2 ? ratios[mid] : (ratios[mid - 1] + ratios[mid]) / 2;
    }
    var cats = topCats(list, 5).map(function (p) { return p[0] + ' (' + p[1] + ')'; }).join(', ');
    var summary = el('div', { class: 'summary' },
      el('p', {}, 'Combined market cap ', el('b', { text: fmtUsd(mcap) }), ' on ', el('b', { text: fmtUsd(tvl) }), ' TVL · median mcap/TVL ', el('b', { text: med === null ? 'n/a' : '×' + med.toFixed(3) }), '.'),
      el('p', {}, 'Largest categories: ' + cats + '.'));
    var table = el('table', { class: 'live' },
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
    return el('div', {}, summary, el('div', { class: 'tblwrap' }, table));
  }
  function excludedView() {
    var list = DATA.excluded.filter(matchesCommon);
    var count = document.getElementById('rowcount');
    if (count) count.textContent = list.length + ' of ' + DATA.excluded_size + ' excluded pre-token protocols';
    if (list.length === 0) return emptyState();
    var tvl = sumUsd(list, 'tvl_usd');
    var boardTvl = sumUsd(DATA.rows, 'tvl_usd');
    var groups = {};
    list.forEach(function (r) { var k = r.reason.replace(/^category [^:]+: /, ''); groups[k] = (groups[k] || 0) + 1; });
    var reasons = Object.keys(groups).map(function (k) { return [k, groups[k]]; }).sort(function (a, b) { return b[1] - a[1]; }).map(function (p) { return p[1] + ' · ' + p[0]; }).join('; ');
    var summary = el('div', { class: 'summary' },
      el('p', {}, 'Total TVL ', el('b', { text: fmtUsd(tvl) }), ' — ' + (tvl / boardTvl).toFixed(1) + '× the ranked board’s TVL.'),
      el('p', {}, 'By reason: ' + reasons + '.'));
    var table = el('table', { class: 'excl' },
      el('thead', {}, el('tr', {}, el('th', { text: 'Protocol' }), el('th', { text: 'Category' }), el('th', { text: 'TVL' }), el('th', { text: 'Why it is not ranked' }))),
      el('tbody', {}, list.map(function (r) {
        return el('tr', { class: 'plain' },
          el('td', {}, el('span', { class: 'name', text: r.name }), el('br'), el('span', { class: 'slug', text: r.slug })),
          el('td', { class: 'cat', text: r.category || 'Other' }),
          el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
          el('td', { class: 'muted', text: r.reason }));
      })));
    return el('div', {}, summary, el('div', { class: 'tblwrap' }, table));
  }
  function renderTable() {
    var main = document.getElementById('board');
    main.innerHTML = '';
    var search = document.querySelector('.controls input[type="search"]');
    if (search && search.value !== state.q) search.value = state.q;
    main.appendChild(state.tab === 'ranked' ? rankedTable() : state.tab === 'live' ? liveView() : excludedView());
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
    var curve = DATA.curve || { slope: 0.5223, intercept: 3.0247, band_half_width_log10: 1.0589 };
    d.appendChild(el('button', { class: 'close', type: 'button', text: 'Close ×', onclick: function () { closeDrawer(); } }));
    d.appendChild(el('h2', {}, '#' + row.rank + ' ' + row.name, row.watchlist ? el('span', { class: 'watch', title: 'On the watchlist', text: 'WATCH' }) : null));
    d.appendChild(el('p', { class: 'muted', text: (row.category || 'Other') + ' · ' + (row.chains || []).join(', ') + ' · listed ' + (row.listed_at || 'unknown') + ' · snapshot ' + DATA.as_of }));
    d.appendChild(el('h3', { text: 'Why this rank' }));
    d.appendChild(el('p', { text: whyText(row) }));
    d.appendChild(el('h3', { text: 'Model breakdown' }));
    var kv = el('dl', { class: 'kv' });
    kv.appendChild(el('dt', { text: 'TVL' })); kv.appendChild(el('dd', { text: fmtUsd(row.tvl_usd) }));
    kv.appendChild(el('dt', { text: 'Peer multiple' })); kv.appendChild(el('dd', { text: fmtMult(row.peer_multiple) + ' (fitted curve)' }));
    kv.appendChild(el('dd', { class: 'wide', text: 'The row’s point on the log-log curve fitted on all ' + curveComps() + ' traded protocols: log10(market cap) = ' + curve.intercept.toFixed(4) + ' + ' + curve.slope.toFixed(4) + '·log10(TVL). Category medians are descriptive stats only — the blind tests rejected category effects.' }));
    kv.appendChild(el('dt', { text: 'Growth (7d ' + fmtPct(row.change_7d) + ')' })); kv.appendChild(el('dd', { text: '×' + row.growth_multiplier.toFixed(4) }));
    kv.appendChild(el('dt', { text: 'Maturity (' + fmtAge(row.age_days) + ')' })); kv.appendChild(el('dd', { text: '×' + row.maturity_multiplier.toFixed(4) }));
    kv.appendChild(el('dt', { text: 'Implied value' })); kv.appendChild(el('dd', { html: '<b>' + fmtUsd(row.implied_value_usd) + '</b>' }));
    kv.appendChild(el('dt', { text: 'Peer band (80% interval)' })); kv.appendChild(el('dd', { text: fmtUsd(row.peer_low_usd) + ' – ' + fmtUsd(row.peer_high_usd) }));
    kv.appendChild(el('dt', { text: 'Launch odds' })); kv.appendChild(el('dd', { text: fmtOdds(row.launch_odds) + ' (estimate)' }));
    kv.appendChild(el('dd', { class: 'wide', text: 'Odds: a 50/50 blend of the age-matched cohort launch rate and a logistic regression on log TVL, log age, 7-day growth and log chain count. It never changes the ranking.' }));
    kv.appendChild(el('dd', { class: 'wide', text: 'Page recompute from the snapshot figures: ' + fmtUsd(recomputed) + ' — ' + (check ? 'matches board.json.' : 'MISMATCH with board.json.') + ' Farm plan re-derived in the page: ' + (stepsMatch ? 'matches board.json.' : 'MISMATCH with board.json.') }));
    d.appendChild(kv);
    var frac = bandFrac(row);
    d.appendChild(el('div', { class: 'bandviz' },
      bandBar(row, true),
      el('div', { class: 'labs' }, el('span', { text: fmtUsd(row.peer_low_usd) }), el('b', { text: fmtUsd(row.implied_value_usd) }), el('span', { text: fmtUsd(row.peer_high_usd) })),
      el('p', { class: 'muted', text: 'The point estimate sits ' + Math.round(frac * 100) + '% through the 80% band — read the band, not the point, as the estimate.' })));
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
    var c = d.querySelector('.close');
    if (c && c.focus) c.focus({ preventScroll: true });
  }

  function closeDrawer() {
    state.selected = null;
    var d = document.getElementById('drawer');
    if (d) d.hidden = true;
    writeHash();
    renderTable();
    var m = document.getElementById('board');
    if (m && m.focus) m.focus({ preventScroll: true });
  }
  if (document.addEventListener) {
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.selected) closeDrawer();
    });
  }

  function render() {
    renderCounts();
    renderKpis();
    renderMethod();
    renderValidation();
    renderControls();
    renderTable();
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
})();
