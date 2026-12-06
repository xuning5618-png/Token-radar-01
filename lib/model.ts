// The token radar's model, peer-1: one snapshot of the protocol universe in, one ranked board out.
//
// The board ranks every protocol the house rule allows: pre-token (the snapshot records no token),
// and not a wrapped, staked or bridged product of a token that already trades, not an exchange, and
// not a versioned pool name. The snapshot's watchlist is the floor, never a ceiling: all 40 of its
// slugs are on the board, and the board adds every other rankable protocol below the floor, 158 of
// them, for 198 rows. The 144 pre-token protocols the rule leaves out are listed in the dashboard's
// Excluded view with the reason each was left out, so the whole 758-protocol snapshot is accounted
// for: 198 ranked + 416 traded + 144 excluded.
//
// Implied value follows only from the snapshot's own figures. The peer multiple is the median
// market-cap-to-TVL ratio of the traded protocols in the same category, shrunk toward the global
// median (weight 5) so a thin category does not wag the estimate; a category with fewer than five
// traded protocols, or none at all, uses the global median and says so on the row:
//
//   multiple(cat) = (n * median_cat + 5 * median_global) / (n + 5)   (n >= 5, else median_global)
//   growthMult    = 1 + clamp(change_7d ?? 0, -50, +100) / 100 * 0.5
//   maturityMult  = 0.6 + min(age_days, 1095) / 1095 * 0.4            (age unknown: 365 days)
//   implied       = max(1, round(tvl_usd * multiple(cat) * growthMult * maturityMult))
//
// Every multiple, every multiplier and the peer range (the category's 25th-75th percentile multiples
// applied through the same growth and maturity) are computed from the snapshot at run time and are
// shown on each row's detail view. No protocol name is ever special-cased: the same function scores
// every row.
//
// Launch odds are a second, separate column, never the ranking: the category's traded share in this
// snapshot, Laplace-smoothed, adjusted for the protocol's size among rankable rows and discounted
// when a protocol has run more than three years with no token. It is an estimate from the snapshot's
// own traded/pre-token split, and the dashboard labels it as one.
//
// Honesty note, computed by validateModel at run time and shown in the dashboard: TVL alone explains
// only about a fifth of the variance in traded tokens' market caps (log-log R-squared near 0.19), and
// the peer model's out-of-sample median error is about 85%. The implied values are comparable-based
// estimates with a wide peer band, not price predictions; the band is on every row.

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
  growth_weight: 0.5,
  growth_floor: -50,
  growth_cap: 100,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
  shrink_k: 5,
  min_category_n: 5,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'peer-1';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 50;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One peer group: a category's traded protocols and their market-cap-to-TVL multiples. */
export interface PeerEntry {
  category: string;
  n: number;
  median: number;
  p25: number;
  p75: number;
  shrunk: number;
  source: 'category' | 'global';
}

/** The peer statistics of a set of traded protocols, computed from that set alone. */
export interface PeerStats {
  global_median: number;
  global_p25: number;
  global_p75: number;
  by_category: PeerEntry[];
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

/** The hold-out validation the model runs on the snapshot at build time. */
export interface Validation {
  train_n: number;
  test_n: number;
  loglog_r2: number;
  model_median_ape_pct: number;
  model_mean_ape_pct: number;
  flat_median_ape_pct: number;
  flat_mean_ape_pct: number;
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

/** The peer statistics of a set of traded protocols: global and per-category multiples. */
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
  return { global_median: round4(globalMedian), global_p25: round4(percentile(sorted, 0.25)), global_p75: round4(percentile(sorted, 0.75)), by_category: byCategory };
}

/** The peer multiple a category gets, with the percentiles behind its range band. */
export function peerFor(category: string | null, stats: PeerStats): { multiple: number; source: 'category' | 'global'; n: number; p25: number; p75: number } {
  const entry = stats.by_category.find((e) => e.category === (category ?? 'Other'));
  if (entry !== undefined && entry.source === 'category') {
    return { multiple: entry.shrunk, source: 'category', n: entry.n, p25: entry.p25, p75: entry.p75 };
  }
  return { multiple: stats.global_median, source: 'global', n: entry?.n ?? 0, p25: stats.global_p25, p75: stats.global_p75 };
}

/** The growth, maturity and implied value one protocol gets under the peer model. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  stats: PeerStats,
  model: ModelConstants = MODEL,
): { implied: number; peerLow: number; peerHigh: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null; peer: ReturnType<typeof peerFor> } {
  const age = ageDays(asOf, protocol.listed_at);
  const peer = peerFor(protocol.category, stats);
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

/** The launch odds of a rankable protocol: its category's traded share in this snapshot, smoothed,
 *  adjusted for size among rankable rows and discounted past three years with no token. */
export function launchOdds(
  protocol: SnapshotProtocol,
  snapshot: Snapshot,
  rankableTvls: number[],
): number {
  const cat = protocol.category ?? 'Other';
  let traded = 0;
  let total = 0;
  for (const p of snapshot.protocols) {
    if ((p.category ?? 'Other') !== cat) continue;
    total++;
    if (!isPreToken(p)) traded++;
  }
  const rate = (traded + 1) / (total + 2);
  const sorted = [...rankableTvls].sort((a, b) => a - b);
  const below = sorted.filter((t) => t < protocol.tvl_usd).length;
  const pct = sorted.length <= 1 ? 0.5 : below / (sorted.length - 1);
  const sizeFactor = 0.7 + 0.6 * pct;
  const age = ageDays(snapshot.as_of, protocol.listed_at);
  const ageFactor = age !== null && age > 1095 ? 0.85 : 1;
  return Math.min(0.95, Math.max(0.02, round4(rate * sizeFactor * ageFactor)));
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
  for (const p of test) {
    const v = impliedValue(p, snapshot.as_of, trainStats, model);
    modelErrs.push(ape(v.implied, p.mcap_usd!));
    const g = Math.min(model.growth_cap, Math.max(model.growth_floor, finite(p.change_7d, 0)));
    const gm = 1 + (g / 100) * model.growth_weight;
    const age = ageDays(snapshot.as_of, p.listed_at) ?? model.unknown_age_days;
    const mm = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    flatErrs.push(ape(Math.max(1, Math.round(p.tvl_usd * 0.25 * gm * mm)), p.mcap_usd!));
  }
  const mean = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;
  return {
    train_n: train.length,
    test_n: test.length,
    loglog_r2: round4(r2),
    model_median_ape_pct: round4(median(modelErrs) * 100),
    model_mean_ape_pct: round4(mean(modelErrs) * 100),
    flat_median_ape_pct: round4(median(flatErrs) * 100),
    flat_mean_ape_pct: round4(mean(flatErrs) * 100),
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
  const rankableTvls = chosen.map((p) => p.tvl_usd);
  const scored = chosen.map((p) => {
    const v = impliedValue(p, snapshot.as_of, stats, model);
    return { p, v, odds: launchOdds(p, snapshot, rankableTvls) };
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
