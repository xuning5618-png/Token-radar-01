# Token Radar · peer-1

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/xuning5618-png/Token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/xuning5618-png/Token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar for make.fun's `token-radar-01` bounty: it reads DefiLlama's sealed
snapshot of all protocols, finds the ones that have not launched a token yet and are not a
wrapped, staked or bridged product of a token that already trades, ranks them by implied value,
and serves the ranking as a static dashboard with a farm plan for each protocol.

## What it does

- **Board: 198 rows.** All 40 watchlist slugs, plus every other rankable protocol below the
  $50M floor (158 more). The 144 pre-token protocols the house rule leaves out are listed in the
  dashboard's Excluded view with the reason each was left out — all 758 snapshot protocols are
  accounted for (198 ranked + 416 traded + 144 excluded).
- **Model peer-1.** Implied value = TVL × peer multiple × growth × maturity. The peer multiple is
  the median market-cap/TVL of the traded protocols in the same category, shrunk toward the global
  median (0.214) with weight 5; a category with fewer than five traded comps uses the global
  median and says so on the row. Growth clamps 7-day change to −50…+100% (weight 0.5); maturity
  rises 0.6→1.0 over three years (unknown age: 365 days). Launch odds are a separate column: the
  category's traded share in this snapshot, smoothed, adjusted for size and discounted past three
  years with no token. Every row also shows its peer band (the category's 25th–75th percentile
  multiples) and its nearest traded comparables.
- **Honest limits.** On 31 traded tokens the model never saw, the median error is 85.0% and TVL
  explains only ~20% of market-cap variance (log-log R² 0.20). Implied values are
  comparable-based estimates, not price predictions; the dashboard says so.
- **Farm plan.** Six steps per protocol (seven when it runs on more than one chain): action by
  category, capital by TVL ($50/$100/$150/$250), hold by age (60/45/30 days), each step with a
  cost and a time. Derived from the protocol's own record; no name is special-cased.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>
```

Node 22.18+ (the grader runs Node 22), standard library only, no install, no network. The program
writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` into the output
directory, and runs twice to the same bytes. `dashboard/` is a static page that reads `data.js`
and needs no network; it recomputes each row's implied value from the snapshot figures and checks
it against `board.json`, and re-derives each farm plan in the page the same way.

## Files

- `main.ts` — entry point: reads the snapshot, writes the board, the dashboard data, the
  screenshots and the dossier.
- `lib/model.ts` — the peer-1 model, the hold-out validation, the farm plans, the board.
- `dashboard/` — the static page (`index.html`, `app.css`, `app.js`).
- `vendor/makefun-board.ts` — make.fun's dossier library, vendored unchanged.
- `screenshots/` — the board, a protocol detail and a filtered view (1440×900).
