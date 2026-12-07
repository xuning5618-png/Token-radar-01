# Token Radar · peer-2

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
- **Model peer-2.** Implied value = TVL × peer multiple, where the peer multiple is the
  point on one fitted log-log curve: log10(mcap) = 3.0247 + 0.5223 · log10(TVL) over 128
  traded comps, so multiple(TVL) = 10^(3.0247 + (0.5223 − 1) · log10(TVL)). Growth and
  maturity multipliers are neutralised (both 1): two-blind tests — leave-one-out plus
  chronological walk-forward, both framings — rejected them as value terms, along with
  category shifts and chain count; only the curve clears the margin (+0.164 LOO,
  +0.197 walk-forward vs a flat multiple). Launch odds are a separate column: a 50/50 blend
  of the age-matched cohort launch rate and a logistic regression (log TVL, log age, 7-day
  growth, log chains), Brier 0.2164 vs base rate 0.2476; they never change the ranking.
  Every row also shows its peer band — a conformal 80% interval, implied ÷ 11.5 to
  implied × 11.5 — and its nearest traded comparables. Top row: Sentora Curator, $90.2M.
  Full method: `dashboard/METHOD.md`.
- **Honest limits.** On 31 traded tokens the model never saw, the median error is 85.9%
  (mean 678.7%) and TVL explains only ~20% of market-cap variance (log-log R² 0.20) —
  slightly worse than peer-1's 85.0% median and worse than a flat 0.25× multiple's 82.7%.
  The curve's case is the blind tests and the band: 81% of held-out market caps (25/31)
  fall inside the printed 80% band, against 58% for peer-1. Implied values are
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
- `lib/model.ts` — the peer-2 model, the hold-out validation, the farm plans, the board.
- `dashboard/` — the static page (`index.html`, `app.css`, `app.js`).
- `vendor/makefun-board.ts` — make.fun's dossier library, vendored unchanged.
- `screenshots/` — the board, a protocol detail and a filtered view (1440×900).
