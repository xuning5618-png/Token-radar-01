# Method — Token Radar · model peer-2

Snapshot: DefiLlama protocols, 2026-11-14, 758 protocols, $50M floor. The board ranks the
198 pre-token protocols the house rule allows; the other 560 are accounted for in section 7.

## 1. The model

Implied value is one fitted curve, priced off TVL alone:

    log10(mcap) = 3.0247 + 0.5223 * log10(TVL)     fitted on 128 traded comps
    multiple(TVL) = 10^(3.0247 + (0.5223 - 1) * log10(TVL))
    implied = TVL * multiple(TVL) * growth * maturity

Market cap scales with TVL sub-linearly (slope 0.52): a protocol ten times larger trades at
a multiple about 3x smaller. Growth and maturity are neutralised — growth_weight 0,
maturity_floor 1, maturity_range 0 — so both multipliers are 1 and the curve carries the
whole estimate. The formulas are unchanged from peer-1; only the constants are neutral, so
the dashboard still recomputes every row from them and checks it against board.json. The
category medians the dashboard shows are descriptive stats of traded comps; the value
model does not use them.

## 2. Two-blind term tests

Every candidate term was scored leave-one-out over all comps and chronological
walk-forward over five listing-date cutoffs, in both framings (remove from the full model /
add alone to the curve-only model), on both comps sets (all 128 traded comps and the clean
92). A term is kept only when all eight deltas clear a 0.01 noise margin in median
absolute log error. (This two-blind protocol — leave-one-out plus walk-forward, both
framings — is also used by peer entries; the numbers below are ours, computed at build
time from this snapshot.)

| Term | LOO delta | Walk-forward delta | Verdict |
|---|---|---|---|
| log-log curve (vs flat multiple) | +0.164 | +0.197 | kept |
| category shifts (k=5) | +0.003 | -0.021 | dropped |
| growth multiplier | +0.026 | -0.003 | dropped |
| maturity multiplier | +0.009 | +0.001 | dropped |
| chain count | -0.015 | -0.071 | dropped |

Delta is the change in median absolute log error when the term is removed (positive = the
term helps). The published deltas are the all-comps remove-from-full values; the verdicts
also used the add-alone framing and the clean-comps set. Only the curve clears the margin
on both tests: +0.164 leave-one-out and +0.197 walk-forward against a flat multiple.
Category shifts help leave-one-out by 0.003 — inside the noise margin — and hurt
walk-forward; the effect only helps when shrunk almost to zero, i.e. it is noise. Growth
helps leave-one-out (+0.026) but hurts walk-forward; maturity clears neither test; chain
count hurts both. The clean-comps fit (n=92) lost to the all-comps fit (n=128)
head-to-head, so the curve is fitted on all 128.

## 3. Hold-out validation — one evaluation, 31 traded tokens

An 80/20 split by slug hash (97 train / 31 test), run once:

| Model | Median APE | Mean APE |
|---|---|---|
| peer-2 (curve) | 85.9% | 678.7% |
| peer-1 (category medians) | 85.0% | 590.6% |
| flat 0.25x multiple | 82.7% | 809.0% |

Log-log R-squared 0.1983: TVL explains about a fifth of the variance in traded market
caps. Band coverage: 81% (25/31) of realised market caps fall inside the printed band;
peer-1's was 58%.

The honest reading: peer-2 does not win the small hold-out. Its median error is slightly
worse than peer-1's and worse than a flat multiple's, and its mean error is worse than
peer-1's. What peer-2 wins is the evidence that is harder to game: the curve beats the
flat multiple by +0.164 / +0.197 on 128 leave-one-out and 79 walk-forward predictions, and
the band is calibrated (81% inside an 80% band, against 58% before). The hold-out is 31
tokens and one split; a single-token outlier moves the mean by hundreds of points — the
worst categories are Yield (median error 7,222%, n=2) and Liquidity Manager (2,849%, n=1),
the best RWA (49%, n=3). We report the hold-out as it is rather than tuning the model to
it.

## 4. Launch odds — a separate column, never the ranking

Odds are a 50/50 blend of (a) the age-matched cohort launch rate — the protocol's
category-and-age cell rate, shrunk toward its age-bucket rate with five protocols' worth
of weight — and (b) a logistic regression on log TVL, log age, 7-day growth and log chain
count (L2 lambda=1). Scored by Brier on leave-one-out over all 758 snapshot protocols:
0.2164 against a constant base-rate predictor's 0.2476. Expected value per row is implied
x odds: the value if it launches, weighted by whether it launches. It never changes the
ranking.

## 5. Honest limits

- The hold-out tension in section 3 is real: on 31 unseen tokens this model is no more
  accurate than a flat multiple, and its mean error is dominated by outliers. The curve's
  case rests on the blind tests and the band, not on the hold-out.
- The band is wide: a conformal 80% interval with half-width 1.0589 in log10, i.e. the
  printed band runs from implied / 11.5 to implied x 11.5. Four of five realised caps fall
  inside it; the point value is the centre of a wide range, not a price.
- Implied values are comparable-based estimates, not price predictions. TVL explains ~20%
  of market-cap variance; the other ~80% is everything this snapshot does not measure —
  team, traction, narrative, timing, token design. A launch may never happen.
- The odds are a snapshot statistic: they describe protocols like this one, not a promise
  about this one.

## 6. Farm plans

Each row carries 6 steps (7 when the protocol runs on more than one chain), derived from
the protocol's own record — never from a hand-written list of names. The action follows
the category (vault deposit for curators, supply for lenders, liquidity for DEXes); the
capital follows TVL ($50 below $100M, $100 below $1B, $150 below $5B, $250 above); the
hold follows age (60 days under 180 days old, 45 under a year, 30 otherwise). Every step
states its cost and time. Read the plan against the expected value: expected = implied x
launch odds is the value if it launches, weighted by whether it launches — the plan costs
real capital and weeks of attention for a payout that may never arrive.

## 7. Coverage — all 758 protocols accounted for

198 ranked (all 40 watchlist slugs plus 158 more below the $50M floor — the watchlist is
a floor, never a ceiling) + 416 already trade + 144 pre-token protocols excluded with a
reason = 758. Excluded means the house rule leaves it out: a wrapped, staked, bridged or
exchange product of a token that already trades, a versioned pool name, or one of the six
excluded categories (Bridge, Canonical Bridge, Liquid Staking, Liquid Restaking, Restaked
BTC, CEX). The board tops out at Sentora Curator, $90,173,049, and ends at Nucleus,
$3,339,282; the curve compresses large TVL, so the top is far below peer-1's $464.9M for
Steakhouse Financial.
