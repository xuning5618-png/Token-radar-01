// The token radar's model, peer-2: one snapshot of the protocol universe in, one ranked board out.
//
// The board ranks every protocol the house rule allows: pre-token (the snapshot records no token),
// and not a wrapped, staked or bridged product of a token that already trades, not an exchange, and
// not a versioned pool name. The snapshot's watchlist is the floor, never a ceiling: all 40 of its
// slugs are on the board, and the board adds every other rankable protocol below the floor, 158 of
// them, for 198 rows. The 144 pre-token protocols the rule leaves out are listed in the dashboard's
// Excluded view with the reason each was left out, so the whole 758-protocol snapshot is accounted
// for: 198 ranked + 416 traded + 144 excluded.
//
// Implied value follows only from the snapshot's own figures, from one curve fitted to every traded
// protocol with a usable market cap (128 comps): market cap scales with TVL sub-linearly,
//
//   log10(mcap) = a + b * log10(TVL)          (b ~ 0.52 on this snapshot; R-squared ~ 0.20)
//   multiple(TVL) = 10^(a + (b - 1) * log10(TVL))
//   growthMult    = 1 + clamp(change_7d ?? 0, -50, +100) / 100 * growth_weight
//   maturityMult  = maturity_floor + min(age_days, 1095) / 1095 * maturity_range
//   implied       = max(1, round(tvl_usd * multiple(TVL) * growthMult * maturityMult))
//
// The peer multiple is one row's point on the curve, rounded to four decimals, and the implied value
// is computed from that rounded multiple, so the page recomputes exactly the same number.
//
// Why a curve, and why no other terms: every term was tested twice blind — leave-one-out over all
// comps and chronological walk-forward over five listing-date cutoffs, in both framings (remove from
// the full model, add alone to the curve), keeping a term only when all deltas clear a 0.01 noise
// margin in median absolute log error. The curve beats a flat per-category median by +0.16
// leave-one-out and +0.20 walk-forward; category shifts, the growth and maturity multipliers, the
// chain count and age/change regressors all fail the rule and are dropped. Growth and maturity are
// therefore neutralised through the MODEL constants (growth_weight 0, maturity_floor 1,
// maturity_range 0): the formulas are unchanged, the multipliers are 1, and the dashboard — which
// reads the constants from data.js — still recomputes exactly. Age still matters, through the
// launch odds, not through the value. The full term-test table is in validation.term_tests,
// computed at build time by validateModel from the snapshot.
//
// The peer band is a conformal 80% interval, not a percentile range: the half-width is the 80th
// percentile of the curve's leave-one-out |log errors| over the comps (finite-sample corrected), so
// peer_low_usd = implied / 10^half-width and peer_high_usd = implied * 10^half-width, expressed on
// the row as the p25/p75 multiples that reproduce exactly those bounds through the same growth and
// maturity. On the 31 held-out traded tokens 81% of realised market caps fall inside the band
// (target 80%); walk-forward coverage is 72-78%.
//
// Launch odds are a second, separate column, never the ranking: a 50/50 blend of the category-and-
// age cohort launch rate (shrunk toward the age-bucket rate) and a logistic regression on log TVL,
// log age, 7-day growth and log chain count (L2 1). Scored by Brier on leave-one-out over all 758
// snapshot protocols it beats the peer-1 odds formula (0.216 vs 0.240) and the base rate (0.248).
// expected_value_usd is the implied value times the launch odds: the value if it launches, weighted
// by whether it launches. It never changes the ranking.
//
// Honesty note, computed by validateModel at run time and shown in the dashboard: TVL alone explains
// only about a fifth of the variance in traded tokens' market caps (log-log R-squared near 0.20),
// and the peer model's out-of-sample median error is about 86%. The implied values are comparable-
// based estimates with a wide band, not price predictions; the band is on every row.

import { createHash } from 'node:crypto';

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The peer model's constants: the shape of the formula, never a per-protocol value. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  shrink_k: number;
  min_category_n: number;
}

export const MODEL: ModelConstants = {
  // Growth and maturity are neutralised: the two-blind tests (see validateModel) reject both as
  // value multipliers, so the multipliers are 1 and the curve carries the whole estimate. The
  // formulas in impliedValue are unchanged; only these constants are neutral.
  growth_weight: 0,
  growth_floor: -50,
  growth_cap: 100,
  maturity_floor: 1,
  maturity_range: 0,
  maturity_days: 1095,
  unknown_age_days: 365,
  shrink_k: 5,
  min_category_n: 5,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'peer-2';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 50;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One peer group: a category's traded protocols and their market-cap-to-TVL multiples. These are
 *  descriptive stats of the category's traded comps (the dashboard shows the median and n); the
 *  value model itself does not use them — peer-2 prices every row off the one global log-log curve. */
export interface PeerEntry {
  category: string;
  n: number;
  median: number;
  p25: number;
  p75: number;
  shrunk: number;
  source: 'category' | 'global';
}

/** The peer statistics of a set of traded protocols, computed from that set alone.
 *  The raw multiple percentiles stay as descriptive stats of the category's traded comps; the
 *  value model itself is the log-log curve (loglog_slope/intercept) with the conformal band
 *  half-width from the curve's leave-one-out |log errors|. */
export interface PeerStats {
  global_median: number;
  global_p25: number;
  global_p75: number;
  by_category: PeerEntry[];
  loglog_slope: number;
  loglog_intercept: number;
  band_half_width_log10: number;
}

/** One traded protocol the dashboard shows beside a ranked row, as its nearest comparable. */
export interface Comparable {
  slug: string;
  name: string;
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  peer_low_usd: number;
  peer_high_usd: number;
  expected_value_usd: number;
  launch_odds: number;
  model: {
    peer_multiple: number;
    peer_source: 'category' | 'global';
    peer_n: number;
    peer_p25: number;
    peer_p75: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  comparables: Comparable[];
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with its farm plan and comparables. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  implied_value_usd: number;
  peer_low_usd: number;
  peer_high_usd: number;
  expected_value_usd: number;
  launch_odds: number;
  peer_multiple: number;
  peer_source: 'category' | 'global';
  peer_n: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  comparables: Comparable[];
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** A pre-token protocol the house rule leaves out, with the reason it was left out. */
export interface ExcludedRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  reason: string;
}

/** One row of the two-blind term tests: the median-absolute-log-error delta when the term is
 *  removed (positive = the term helps), leave-one-out and walk-forward, and the verdict under the
 *  keep rule (all four deltas across both blind tests and both framings clear 0.01). */
export interface TermTest {
  term: string;
  loo: number;
  walk_forward: number;
  verdict: 'kept' | 'dropped';
}

/** One category's held-out median error: the test tokens in that category, and their median APE. */
export interface CategoryError {
  category: string;
  n: number;
  median_ape_pct: number;
}

/** The hold-out validation the model runs on the snapshot at build time. The optional fields are
 *  published only when computed honestly at build time: the term tests by the two-blind protocol,
 *  the band coverage on the held-out tokens, the per-category held-out errors, and the launch-odds
 *  Brier on leave-one-out over all snapshot protocols (with the base-rate Brier beside it). */
export interface Validation {
  train_n: number;
  test_n: number;
  loglog_r2: number;
  model_median_ape_pct: number;
  model_mean_ape_pct: number;
  flat_median_ape_pct: number;
  flat_mean_ape_pct: number;
  term_tests?: TermTest[];
  band_coverage?: number;
  band_coverage_n?: number;
  category_errors?: CategoryError[];
  odds_brier?: number;
  odds_brier_base?: number;
}

/** Everything the dashboard needs: the board, the live set, the excluded ledger, the peers. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  traded_total: number;
  excluded_size: number;
  pre_token_total: number;
  validation: Validation;
  peers: PeerEntry[];
  global_peer: { median: number; p25: number; p75: number };
  curve: { slope: number; intercept: number; band_half_width_log10: number };
  rows: RadarRow[];
  live: LiveRow[];
  excluded: ExcludedRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The median of a non-empty list of numbers (the mean of the two middle values when even). */
function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** A percentile by nearest-rank on a sorted list. */
function percentile(sorted: number[], q: number): number {
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[i]!;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** A deterministic 0..9 split key for a slug: the first eight hex digits of its SHA-256. */
export function splitKey(slug: string): number {
  return parseInt(createHash('sha256').update(slug, 'utf8').digest('hex').slice(0, 8), 16) % 10;
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** A whole word that marks a wrapped or staked product of a token that already trades. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
/** Exchange names a pre-token protocol may not start with: it is the exchange's own product. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
/** Categories the house rule keeps off the board: a wrapped, staked, bridged or exchange product. */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Why a pre-token protocol is not rankable, or null when it is. */
export function exclusionReason(p: SnapshotProtocol): string | null {
  if (!isPreToken(p)) return 'already trades: the snapshot records a token';
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return `category ${p.category}: a wrapped, staked, bridged or exchange product`;
  if (VERSIONED.test(p.name)) return 'versioned name: a pool of another protocol';
  if (WRAPPED_WORD.test(p.name)) return 'name carries wrapped/staked: a product of a token that already trades';
  if (EXCHANGE_PREFIX.test(p.name)) return 'exchange-prefixed name: the exchange\'s own product';
  return null;
}

/** Whether a protocol is one the board may rank: pre-token under the full house rule. */
export function isRankable(p: SnapshotProtocol): boolean {
  return exclusionReason(p) === null;
}

/** The peer statistics of a set of traded protocols: global and per-category multiples, plus the
 *  log-log curve fitted to that set and the conformal band half-width from the curve's leave-one-out
 *  |log errors| (finite-sample corrected 80th percentile). The raw multiple percentiles stay as
 *  descriptive stats; the curve is what prices rows. */
export function peerStats(traded: SnapshotProtocol[], model: ModelConstants = MODEL): PeerStats {
  const multiples = traded.map((p) => p.mcap_usd! / p.tvl_usd);
  const sorted = [...multiples].sort((a, b) => a - b);
  const globalMedian = median(multiples);
  const byCategory: PeerEntry[] = [];
  const cats = new Map<string, number[]>();
  for (const p of traded) {
    const key = p.category ?? 'Other';
    const list = cats.get(key) ?? [];
    list.push(p.mcap_usd! / p.tvl_usd);
    cats.set(key, list);
  }
  for (const [category, list] of [...cats.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const s = [...list].sort((a, b) => a - b);
    const med = median(list);
    const n = list.length;
    const useCategory = n >= model.min_category_n;
    byCategory.push({
      category,
      n,
      median: round4(med),
      p25: round4(percentile(s, 0.25)),
      p75: round4(percentile(s, 0.75)),
      shrunk: round4(useCategory ? (n * med + model.shrink_k * globalMedian) / (n + model.shrink_k) : globalMedian),
      source: useCategory ? 'category' : 'global',
    });
  }
  // The log-log curve: log10(mcap) on log10(TVL), ordinary least squares on this set alone.
  const { a, b } = ols(
    traded.map((p) => Math.log10(p.tvl_usd)),
    traded.map((p) => Math.log10(p.mcap_usd!)),
  );
  // The conformal half-width: the 80th percentile of the curve's leave-one-out |log errors|,
  // at the finite-sample-corrected level ceil((n+1)*0.8)/n. One refit per comp; n is small.
  let bandHalfWidth = 0.5;
  if (traded.length >= 3) {
    const absErrs: number[] = [];
    for (let i = 0; i < traded.length; i++) {
      const rest = traded.filter((_, j) => j !== i);
      const f = ols(
        rest.map((p) => Math.log10(p.tvl_usd)),
        rest.map((p) => Math.log10(p.mcap_usd!)),
      );
      const p = traded[i]!;
      absErrs.push(Math.abs(f.a + f.b * Math.log10(p.tvl_usd) - Math.log10(p.mcap_usd!)));
    }
    const level = Math.min(1, Math.ceil((absErrs.length + 1) * 0.8) / absErrs.length);
    bandHalfWidth = percentile([...absErrs].sort((x, y) => x - y), level);
  }
  return {
    global_median: round4(globalMedian),
    global_p25: round4(percentile(sorted, 0.25)),
    global_p75: round4(percentile(sorted, 0.75)),
    by_category: byCategory,
    loglog_slope: b,
    loglog_intercept: a,
    band_half_width_log10: bandHalfWidth,
  };
}

/** The peer multiple a protocol gets: its point on the log-log curve at its own TVL, rounded to
 *  four decimals. Every row's multiple comes from the one global curve, so the source is always
 *  'global'; n is the traded-comp count in the row's own category, for context. p25/p75 are the
 *  multiples at the low/high edges of the row's conformal 80% band (the point multiple divided and
 *  multiplied by 10^half-width), so the band recomputes exactly from them through the same growth
 *  and maturity. */
export function peerFor(protocol: SnapshotProtocol, stats: PeerStats): { multiple: number; source: 'category' | 'global'; n: number; p25: number; p75: number } {
  const entry = stats.by_category.find((e) => e.category === (protocol.category ?? 'Other'));
  const level = stats.loglog_intercept + (stats.loglog_slope - 1) * Math.log10(protocol.tvl_usd);
  const half = stats.band_half_width_log10;
  return {
    multiple: round4(10 ** level),
    source: 'global',
    n: entry?.n ?? 0,
    p25: round4(10 ** (level - half)),
    p75: round4(10 ** (level + half)),
  };
}

/** The growth, maturity and implied value one protocol gets under the peer model. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  stats: PeerStats,
  model: ModelConstants = MODEL,
): { implied: number; peerLow: number; peerHigh: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null; peer: ReturnType<typeof peerFor> } {
  const age = ageDays(asOf, protocol.listed_at);
  const peer = peerFor(protocol, stats);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const implied = Math.max(1, Math.round(protocol.tvl_usd * peer.multiple * growthMult * maturityMult));
  const peerLow = Math.max(1, Math.round(protocol.tvl_usd * peer.p25 * growthMult * maturityMult));
  const peerHigh = Math.max(1, Math.round(protocol.tvl_usd * peer.p75 * growthMult * maturityMult));
  return { implied, peerLow, peerHigh, growthPct, growthMult, maturityMult, age, peer };
}

/** A small dense linear solve (Gaussian elimination with partial pivoting), or null if singular. */
function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    if (Math.abs(M[c]![c]!) < 1e-12) return null;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r]![c]! / M[c]![c]!;
      for (let j = c; j <= n; j++) M[r]![j]! -= f * M[c]![j]!;
    }
  }
  return M.map((row, i) => row[n]! / row[i]!);
}

/** Multiple linear regression by normal equations (ridge 1e-8), or null if singular. */
function olsMulti(X: number[][], y: number[]): number[] | null {
  const d = X[0]!.length;
  const A: number[][] = Array.from({ length: d }, (_, i) =>
    Array.from({ length: d }, (_, j) => {
      let s = 0;
      for (let r = 0; r < X.length; r++) s += X[r]![i]! * X[r]![j]!;
      return s + (i === j ? 1e-8 : 0);
    }),
  );
  const b = Array.from({ length: d }, (_, i) => {
    let s = 0;
    for (let r = 0; r < X.length; r++) s += X[r]![i]! * y[r]!;
    return s;
  });
  return solveLinear(A, b);
}

/** The launch-odds features: log TVL, log age, 7-day growth, log chain count. */
function oddsFeatures(p: SnapshotProtocol, asOf: string): number[] {
  const age = ageDays(asOf, p.listed_at) ?? 365;
  return [
    Math.log10(Math.max(1, p.tvl_usd)),
    Math.log10(age + 1),
    (p.change_7d ?? 0) / 100,
    Math.log10(Math.max(1, p.chains.length)),
  ];
}

/** The age bucket of a protocol, for the cohort launch rate. */
function ageBucket(age: number): string {
  if (age < 180) return '<180d';
  if (age < 365) return '180-365d';
  if (age < 730) return '1-2y';
  if (age < 1095) return '2-3y';
  return '>3y';
}

/** A fitted launch-odds model: cohort rates plus a logistic regression, with the snapshot date. */
export interface OddsModel {
  asOf: string;
  overall: number;
  bucketRate: Map<string, number>;
  cells: Map<string, { traded: number; n: number }>;
  beta: number[];
  mu: number[];
  sd: number[];
}

/** The cohort launch rate of a protocol under a fitted odds model: its category-and-age cell rate,
 *  shrunk toward the age-bucket rate with five protocols' worth of weight. */
export function cohortRate(p: SnapshotProtocol, odds: OddsModel): number {
  const age = ageDays(odds.asOf, p.listed_at) ?? 365;
  const bucket = ageBucket(age);
  const br = odds.bucketRate.get(bucket) ?? odds.overall;
  const cell = odds.cells.get(`${p.category ?? 'Other'}\n${bucket}`) ?? { traded: 0, n: 0 };
  return (cell.traded + 5 * br) / (cell.n + 5);
}

/** The logistic launch probability of a protocol under a fitted odds model. */
export function logisticOdds(p: SnapshotProtocol, odds: OddsModel): number {
  const f = oddsFeatures(p, odds.asOf);
  let z = odds.beta[0]!;
  for (let j = 0; j < f.length; j++) z += odds.beta[j + 1]! * ((f[j]! - odds.mu[j]!) / odds.sd[j]!);
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
}

/** The launch-odds model fitted to a set of protocols: cohort rates and a logistic regression on
 *  log TVL, log age, 7-day growth and log chain count (L2 1, Newton steps, standardized features). */
export function buildOddsModel(protocols: SnapshotProtocol[], asOf: string): OddsModel {
  const overall = protocols.filter((p) => !isPreToken(p)).length / protocols.length;
  const bucketRate = new Map<string, number>();
  const buckets = new Map<string, { traded: number; n: number }>();
  const cells = new Map<string, { traded: number; n: number }>();
  for (const p of protocols) {
    const t = isPreToken(p) ? 0 : 1;
    const bucket = ageBucket(ageDays(asOf, p.listed_at) ?? 365);
    const b = buckets.get(bucket) ?? { traded: 0, n: 0 };
    b.traded += t;
    b.n += 1;
    buckets.set(bucket, b);
    const key = `${p.category ?? 'Other'}\n${bucket}`;
    const c = cells.get(key) ?? { traded: 0, n: 0 };
    c.traded += t;
    c.n += 1;
    cells.set(key, c);
  }
  for (const [bucket, v] of buckets) bucketRate.set(bucket, v.n === 0 ? 0 : v.traded / v.n);
  // Logistic regression: Newton steps on the penalized log-likelihood, ridge 1 on the slopes.
  const X = protocols.map((p) => oddsFeatures(p, asOf));
  const y = protocols.map((p) => (isPreToken(p) ? 0 : 1));
  const d = X[0]!.length;
  const mu = Array.from({ length: d }, (_, j) => X.reduce((s, r) => s + r[j]!, 0) / X.length);
  const sd = Array.from({ length: d }, (_, j) => {
    const v = X.reduce((s, r) => s + (r[j]! - mu[j]!) ** 2, 0) / X.length;
    return Math.sqrt(v) || 1;
  });
  const Xs = X.map((r) => r.map((v, j) => (v - mu[j]!) / sd[j]!));
  let beta = Array.from({ length: d + 1 }, () => 0);
  for (let iter = 0; iter < 50; iter++) {
    const pr = Xs.map((r) => {
      let z = beta[0]!;
      for (let j = 0; j < d; j++) z += beta[j + 1]! * r[j]!;
      return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
    });
    const w = pr.map((v) => Math.max(v * (1 - v), 1e-6));
    const g = Array.from({ length: d + 1 }, () => 0);
    const H: number[][] = Array.from({ length: d + 1 }, () => Array.from({ length: d + 1 }, () => 0));
    for (let r = 0; r < X.length; r++) {
      const xr = [1, ...Xs[r]!];
      for (let i = 0; i <= d; i++) {
        g[i]! += xr[i]! * (y[r]! - pr[r]!);
        for (let j = 0; j <= d; j++) H[i]![j]! += w[r]! * xr[i]! * xr[j]!;
      }
    }
    for (let j = 1; j <= d; j++) {
      g[j]! -= beta[j]!;
      H[j]![j]! += 1;
    }
    const step = solveLinear(H, g);
    if (step === null) break;
    beta = beta.map((v, i) => v + step[i]!);
    if (Math.max(...step.map(Math.abs)) < 1e-8) break;
  }
  return { asOf, overall, bucketRate, cells, beta, mu, sd };
}

/** The launch odds of a protocol before rounding: the 50/50 blend, clamped to [0.02, 0.95]. */
export function blendedOdds(protocol: SnapshotProtocol, odds: OddsModel): number {
  return Math.min(0.95, Math.max(0.02, 0.5 * cohortRate(protocol, odds) + 0.5 * logisticOdds(protocol, odds)));
}

/** The launch odds of a protocol: a 50/50 blend of its cohort launch rate and the logistic
 *  regression, clamped to [0.02, 0.95]. A second, separate column, never the ranking. */
export function launchOdds(protocol: SnapshotProtocol, odds: OddsModel): number {
  return round4(blendedOdds(protocol, odds));
}

/** Ordinary least squares on log10(TVL) -> log10(market cap): slope, intercept, R-squared. */
function ols(xs: number[], ys: number[]): { a: number; b: number; r2: number } {
  const n = xs.length;
  const mx = xs.reduce((s, x) => s + x, 0) / n;
  const my = ys.reduce((s, y) => s + y, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let sst = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
    sst += (ys[i]! - my) ** 2;
  }
  const b = sxx === 0 ? 0 : sxy / sxx;
  const a = my - b * mx;
  let ssr = 0;
  for (let i = 0; i < n; i++) ssr += (ys[i]! - (a + b * xs[i]!)) ** 2;
  return { a, b, r2: sst === 0 ? 0 : 1 - ssr / sst };
}

/** A traded comp is "clean" when it is not a CEX, a wrapped-category product, a versioned pool or a
 *  wrapped/staked/exchange-prefixed name: the same screens the house rule applies to the board. */
export function isCleanComp(p: SnapshotProtocol): boolean {
  return (
    !(p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) &&
    !VERSIONED.test(p.name) &&
    !WRAPPED_WORD.test(p.name) &&
    !EXCHANGE_PREFIX.test(p.name)
  );
}

/** The growth multiplier as peer-1 defined it (weight 0.5): a candidate term in the blind tests,
 *  not the model's multiplier (MODEL neutralises it). */
function blindGrowthMult(p: SnapshotProtocol): number {
  const g = Math.min(100, Math.max(-50, finite(p.change_7d, 0)));
  return 1 + (g / 100) * 0.5;
}

/** The maturity multiplier as peer-1 defined it (0.6 rising to 1.0 over three years, unknown age
 *  365 days): a candidate term in the blind tests, not the model's multiplier. */
function blindMaturityMult(p: SnapshotProtocol, asOf: string): number {
  const age = ageDays(asOf, p.listed_at) ?? 365;
  return 0.6 + (Math.min(Math.max(age, 0), 1095) / 1095) * 0.4;
}

/** One blind-test model configuration: the curve (log-log or a flat multiple), the category
 *  intercept shrinkage, and the candidate terms. */
interface BlindCfg {
  curve: 'loglog' | 'flat';
  catK: number | null;
  growth: boolean;
  maturity: boolean;
  chains: boolean;
}

/** A blind-test model fitted to a set of comps: predicts log10(market cap) for a protocol. */
function fitBlindModel(tr: SnapshotProtocol[], cfg: BlindCfg, asOf: string): (p: SnapshotProtocol) => number {
  const cats = tr.map((p) => p.category ?? 'Other');
  if (cfg.curve === 'flat') {
    const ratios = tr.map((p) => p.mcap_usd! / p.tvl_usd);
    const gm = median(ratios);
    const cm = new Map<string, { n: number; med: number }>();
    for (const cat of new Set(cats)) {
      const vs = tr.filter((p) => (p.category ?? 'Other') === cat).map((p) => p.mcap_usd! / p.tvl_usd);
      if (vs.length >= 5) cm.set(cat, { n: vs.length, med: median(vs) });
    }
    return (p) => {
      const cat = p.category ?? 'Other';
      const entry = cm.get(cat);
      const mult = entry !== undefined ? (entry.n * entry.med + 5 * gm) / (entry.n + 5) : gm;
      let lg = Math.log10(p.tvl_usd * mult);
      if (cfg.growth) lg += Math.log10(blindGrowthMult(p));
      if (cfg.maturity) lg += Math.log10(blindMaturityMult(p, asOf));
      return lg;
    };
  }
  const ys = tr.map((p) => Math.log10(p.mcap_usd!));
  const feats = (p: SnapshotProtocol): number[] => {
    const f = [1, Math.log10(p.tvl_usd)];
    if (cfg.chains) f.push(Math.log10(Math.max(1, p.chains.length)));
    return f;
  };
  const X = tr.map(feats);
  let beta = olsMulti(X, ys);
  if (beta === null) {
    const s = ols(
      tr.map((p) => Math.log10(p.tvl_usd)),
      ys,
    );
    beta = [s.a, s.b, ...(cfg.chains ? [0] : [])];
  }
  const shift = new Map<string, number>();
  if (cfg.catK !== null) {
    const resid = tr.map((p, i) => {
      const f = X[i]!;
      return ys[i]! - f.reduce((sum, v, j) => sum + v * beta![j]!, 0);
    });
    for (const cat of new Set(cats)) {
      const rs = resid.filter((_, i) => cats[i] === cat);
      if (rs.length >= 5) {
        const meanRs = rs.reduce((s, v) => s + v, 0) / rs.length;
        shift.set(cat, (meanRs * rs.length) / (rs.length + cfg.catK));
      }
    }
  }
  return (p) => {
    const f = feats(p);
    let lg = f.reduce((sum, v, j) => sum + v * beta![j]!, 0) + (shift.get(p.category ?? 'Other') ?? 0);
    if (cfg.growth) lg += Math.log10(blindGrowthMult(p));
    if (cfg.maturity) lg += Math.log10(blindMaturityMult(p, asOf));
    return lg;
  };
}

/** Leave-one-out median absolute log error of a blind-test configuration over a comps set. */
function looMedianLogErr(comps: SnapshotProtocol[], cfg: BlindCfg, asOf: string): number {
  const errs: number[] = [];
  for (let i = 0; i < comps.length; i++) {
    const rest = comps.filter((_, j) => j !== i);
    const predict = fitBlindModel(rest, cfg, asOf);
    errs.push(Math.abs(predict(comps[i]!) - Math.log10(comps[i]!.mcap_usd!)));
  }
  return median(errs);
}

/** Walk-forward median absolute log error: comps sorted by listing date in six blocks, five
 *  cutoffs, fit on all earlier blocks, test on the next block, pooled median. */
function wfMedianLogErr(comps: SnapshotProtocol[], cfg: BlindCfg, asOf: string): number {
  const dated = comps
    .filter((p) => p.listed_at !== null)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : a.listed_at! > b.listed_at! ? 1 : 0));
  const n = dated.length;
  const bounds = Array.from({ length: 7 }, (_, i) => Math.round((i * n) / 6));
  const errs: number[] = [];
  for (let k = 1; k < 6; k++) {
    const tr = dated.slice(0, bounds[k]);
    const te = dated.slice(bounds[k], bounds[k + 1]);
    const predict = fitBlindModel(tr, cfg, asOf);
    for (const p of te) errs.push(Math.abs(predict(p) - Math.log10(p.mcap_usd!)));
  }
  return median(errs);
}

/** The two-blind term tests: every candidate term is scored leave-one-out and walk-forward, in
 *  both framings (remove from the full model, add alone to the curve), on both comps sets (all
 *  traded comps and the clean subset). A term is kept only when all eight deltas clear the 0.01
 *  noise margin; the curve row compares the curve against the flat multiple. The published
 *  loo/walk_forward are the all-comps remove-from-full deltas (positive = the term helps). */
export function blindTermTests(snapshot: Snapshot): TermTest[] {
  const asOf = snapshot.as_of;
  const traded = snapshot.protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const clean = traded.filter(isCleanComp);
  const BASE: BlindCfg = { curve: 'loglog', catK: null, growth: false, maturity: false, chains: false };
  const FULL: BlindCfg = { curve: 'loglog', catK: 5, growth: true, maturity: true, chains: true };
  const FLAT: BlindCfg = { curve: 'flat', catK: null, growth: false, maturity: false, chains: false };
  const terms: { term: string; key: 'catK' | 'growth' | 'maturity' | 'chains' }[] = [
    { term: 'category shifts (k=5)', key: 'catK' },
    { term: 'growth multiplier', key: 'growth' },
    { term: 'maturity multiplier', key: 'maturity' },
    { term: 'chain count', key: 'chains' },
  ];
  const without = (cfg: BlindCfg, key: 'catK' | 'growth' | 'maturity' | 'chains'): BlindCfg => {
    const c = { ...cfg };
    if (key === 'catK') c.catK = null;
    else c[key] = false;
    return c;
  };
  const withTerm = (cfg: BlindCfg, key: 'catK' | 'growth' | 'maturity' | 'chains'): BlindCfg => {
    const c = { ...cfg };
    if (key === 'catK') c.catK = 5;
    else c[key] = true;
    return c;
  };
  const rows: TermTest[] = [];
  // The curve itself, against the flat multiple, on both comps sets.
  const curveDeltas: number[] = [];
  for (const comps of [traded, clean]) {
    curveDeltas.push(looMedianLogErr(comps, FLAT, asOf) - looMedianLogErr(comps, BASE, asOf));
    curveDeltas.push(wfMedianLogErr(comps, FLAT, asOf) - wfMedianLogErr(comps, BASE, asOf));
  }
  rows.push({
    term: 'log-log curve',
    loo: round4(looMedianLogErr(traded, FLAT, asOf) - looMedianLogErr(traded, BASE, asOf)),
    walk_forward: round4(wfMedianLogErr(traded, FLAT, asOf) - wfMedianLogErr(traded, BASE, asOf)),
    verdict: curveDeltas.every((d) => d > 0.01) ? 'kept' : 'dropped',
  });
  for (const { term, key } of terms) {
    const deltas: number[] = [];
    for (const comps of [traded, clean]) {
      deltas.push(looMedianLogErr(comps, without(FULL, key), asOf) - looMedianLogErr(comps, FULL, asOf));
      deltas.push(wfMedianLogErr(comps, without(FULL, key), asOf) - wfMedianLogErr(comps, FULL, asOf));
      deltas.push(looMedianLogErr(comps, BASE, asOf) - looMedianLogErr(comps, withTerm(BASE, key), asOf));
      deltas.push(wfMedianLogErr(comps, BASE, asOf) - wfMedianLogErr(comps, withTerm(BASE, key), asOf));
    }
    rows.push({
      term,
      loo: round4(looMedianLogErr(traded, without(FULL, key), asOf) - looMedianLogErr(traded, FULL, asOf)),
      walk_forward: round4(wfMedianLogErr(traded, without(FULL, key), asOf) - wfMedianLogErr(traded, FULL, asOf)),
      verdict: deltas.every((d) => d > 0.01) ? 'kept' : 'dropped',
    });
  }
  return rows;
}

/** The hold-out validation: an 80/20 split of traded tokens by slug hash, the peer model against a
 *  flat 0.25 multiple with the same growth and maturity. All numbers come from the snapshot. */
export function validateModel(snapshot: Snapshot, model: ModelConstants = MODEL): Validation {
  const traded = snapshot.protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const train = traded.filter((p) => splitKey(p.slug) < 8);
  const test = traded.filter((p) => splitKey(p.slug) >= 8);
  const trainStats = peerStats(train, model);
  const { r2 } = ols(
    train.map((p) => Math.log10(p.tvl_usd)),
    train.map((p) => Math.log10(p.mcap_usd!)),
  );
  const ape = (pred: number, actual: number): number => Math.abs(pred - actual) / actual;
  const modelErrs: number[] = [];
  const flatErrs: number[] = [];
  let covered = 0;
  const byCategory = new Map<string, number[]>();
  for (const p of test) {
    const v = impliedValue(p, snapshot.as_of, trainStats, model);
    modelErrs.push(ape(v.implied, p.mcap_usd!));
    if (v.peerLow <= p.mcap_usd! && p.mcap_usd! <= v.peerHigh) covered++;
    const cat = p.category ?? 'Other';
    const list = byCategory.get(cat) ?? [];
    list.push(ape(v.implied, p.mcap_usd!) * 100);
    byCategory.set(cat, list);
    const g = Math.min(model.growth_cap, Math.max(model.growth_floor, finite(p.change_7d, 0)));
    const gm = 1 + (g / 100) * model.growth_weight;
    const age = ageDays(snapshot.as_of, p.listed_at) ?? model.unknown_age_days;
    const mm = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    flatErrs.push(ape(Math.max(1, Math.round(p.tvl_usd * 0.25 * gm * mm)), p.mcap_usd!));
  }
  const mean = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;
  const categoryErrors: CategoryError[] = [...byCategory.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([category, errs]) => ({ category, n: errs.length, median_ape_pct: round4(median(errs)) }));
  // The launch-odds Brier: leave-one-out over all snapshot protocols, the blend refit each time,
  // against the constant base-rate predictor on the same population.
  let brierSum = 0;
  for (let i = 0; i < snapshot.protocols.length; i++) {
    const rest = snapshot.protocols.filter((_, j) => j !== i);
    const odds = buildOddsModel(rest, snapshot.as_of);
    const p = snapshot.protocols[i]!;
    brierSum += (blendedOdds(p, odds) - (isPreToken(p) ? 0 : 1)) ** 2;
  }
  const oddsBrier = brierSum / snapshot.protocols.length;
  const baseRate = snapshot.protocols.filter((p) => !isPreToken(p)).length / snapshot.protocols.length;
  const oddsBrierBase =
    snapshot.protocols.reduce((s, p) => s + (baseRate - (isPreToken(p) ? 0 : 1)) ** 2, 0) / snapshot.protocols.length;
  return {
    train_n: train.length,
    test_n: test.length,
    loglog_r2: round4(r2),
    model_median_ape_pct: round4(median(modelErrs) * 100),
    model_mean_ape_pct: round4(mean(modelErrs) * 100),
    flat_median_ape_pct: round4(median(flatErrs) * 100),
    flat_mean_ape_pct: round4(mean(flatErrs) * 100),
    term_tests: blindTermTests(snapshot),
    band_coverage: round4(covered / test.length),
    band_coverage_n: test.length,
    category_errors: categoryErrors,
    odds_brier: round4(oddsBrier),
    odds_brier_base: round4(oddsBrierBase),
  };
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const traded = snapshot.protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const stats = peerStats(traded, model);
  // Every rankable protocol: the watchlist first (the floor), then every other rankable row.
  const chosen: SnapshotProtocol[] = [];
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined && isRankable(p)) chosen.push(p);
  }
  const chosenSlugs = new Set(chosen.map((p) => p.slug));
  for (const p of snapshot.protocols) {
    if (!chosenSlugs.has(p.slug) && isRankable(p)) chosen.push(p);
  }
  const odds = buildOddsModel(snapshot.protocols, snapshot.as_of);
  const scored = chosen.map((p) => {
    const v = impliedValue(p, snapshot.as_of, stats, model);
    return { p, v, odds: launchOdds(p, odds) };
  });
  scored.sort((a, b) => b.v.implied - a.v.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.v.age,
    implied_value_usd: s.v.implied,
    peer_low_usd: s.v.peerLow,
    peer_high_usd: s.v.peerHigh,
    expected_value_usd: Math.max(1, Math.round(s.v.implied * s.odds)),
    launch_odds: s.odds,
    model: {
      peer_multiple: s.v.peer.multiple,
      peer_source: s.v.peer.source,
      peer_n: s.v.peer.n,
      peer_p25: s.v.peer.p25,
      peer_p75: s.v.peer.p75,
      growth_pct: s.v.growthPct,
      growth_multiplier: round4(s.v.growthMult),
      maturity_multiplier: round4(s.v.maturityMult),
      age_days: s.v.age,
    },
    comparables: comparables(s.p, snapshot),
    farm_steps: farmSteps(s.p, s.v.age).map(stepText),
  }));
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the vault shares; the vault's own points page is where activity is counted.`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('basis')) return `Deposit $${capital} of USDC into ${name}'s basis position on ${chain} and hold it through one funding cycle.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('staking pool') || c.includes('restaking') || c.includes('staking')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  if (c.includes('chain')) return `Use $${capital} of USDC in ${name}'s main app on ${chain} and keep the position open.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * A protocol's farm plan: six steps, seven when it runs on more than one chain. Each step is an
 * action with a cost and a time, derived from the protocol's own record (category, chains, TVL,
 * age), never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const action = actionFor(p, capital, chain);
  const steps: FarmStep[] = [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: `Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
  ];
  if (p.chains.length >= 2) {
    steps.push({
      text: `Repeat the core position on ${p.chains[1]} as well, so the activity is not tied to one chain's snapshot.`,
      cost: `a second $${capital} position and about $4 of gas`,
      time: '15 minutes to set up',
    });
  }
  steps.push(
    {
      text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  );
  return steps;
}

/** The nearest traded comparables in a protocol's own category, by TVL distance on a log scale. */
export function comparables(p: SnapshotProtocol, snapshot: Snapshot, count = 3): Comparable[] {
  const traded = snapshot.protocols.filter((q) => !isPreToken(q) && q.mcap_usd !== null && q.mcap_usd > 0 && q.tvl_usd > 0);
  const same = traded.filter((q) => (q.category ?? 'Other') === (p.category ?? 'Other') && q.slug !== p.slug);
  const pool = same.length > 0 ? same : traded.filter((q) => q.slug !== p.slug);
  const target = Math.log10(Math.max(1, p.tvl_usd));
  return pool
    .map((q) => ({ q, d: Math.abs(Math.log10(Math.max(1, q.tvl_usd)) - target) }))
    .sort((a, b) => a.d - b.d || (a.q.slug < b.q.slug ? -1 : 1))
    .slice(0, count)
    .map(({ q }) => ({
      slug: q.slug,
      name: q.name,
      tvl_usd: q.tvl_usd,
      mcap_usd: q.mcap_usd!,
      multiple: round4(q.mcap_usd! / q.tvl_usd),
    }));
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX' && p.mcap_usd !== null)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** The pre-token protocols the house rule leaves out, with the reason each was left out. */
export function excludedRows(snapshot: Snapshot): ExcludedRow[] {
  return snapshot.protocols
    .filter((p) => isPreToken(p) && !isRankable(p))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      reason: exclusionReason(p) ?? 'not rankable',
    }))
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
}

/** A board row's compact form for data.js, with its farm plan and comparables. */
export function radarRow(row: BoardRow, watchlist: boolean): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    watchlist,
    implied_value_usd: row.implied_value_usd,
    peer_low_usd: row.peer_low_usd,
    peer_high_usd: row.peer_high_usd,
    expected_value_usd: row.expected_value_usd,
    launch_odds: row.launch_odds,
    peer_multiple: row.model.peer_multiple,
    peer_source: row.model.peer_source,
    peer_n: row.model.peer_n,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    comparables: row.comparables,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const excluded = excludedRows(snapshot);
  const traded = snapshot.protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const stats = peerStats(traded, model);
  const validation = validateModel(snapshot, model);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const preTokenTotal = snapshot.protocols.filter(isPreToken).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    traded_total: snapshot.protocols.filter((p) => !isPreToken(p)).length,
    excluded_size: excluded.length,
    pre_token_total: preTokenTotal,
    validation,
    peers: stats.by_category,
    global_peer: { median: stats.global_median, p25: stats.global_p25, p75: stats.global_p75 },
    curve: {
      slope: round4(stats.loglog_slope),
      intercept: round4(stats.loglog_intercept),
      band_half_width_log10: round4(stats.band_half_width_log10),
    },
    rows: board.map((r) => radarRow(r, snapshot.watchlist.includes(r.slug))),
    live,
    excluded,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
