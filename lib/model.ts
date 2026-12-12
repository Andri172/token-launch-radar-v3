// Token Radar v3 — model.
//
// One frozen DefiLlama snapshot in, one ranked board out. Every protocol in
// the snapshot is accounted for exactly once:
//
//   ranked pre-token  peers that record no token yet (the board)
//   already-token     a symbol or CoinGecko id is on record (never ranked)
//   set aside         wrapped / staked / bridge / CEX copies and versioned
//                     relistings that record no token of their own
//
// For each ranked protocol the board claims
//
//   implied = value_if_launched x peer_token_odds
//
// value_if_launched is a Huber-robust log-log regression of market cap on
// TVL fitted to live-token peers (peer protocols whose token already trades
// at >= $5M, the snapshot's own TVL floor applied to market cap, so dead
// micro-cap corpses do not price a future launch). peer_token_odds is an
// L2 logistic regression over the whole snapshot predicting "records a
// token", whose strongest evidence is the protocol's family footprint:
// sibling listings sharing its brand stem, and whether they record a token.
//
// Both models are validated out-of-fold at runtime and the numbers travel
// with the data into the dashboard, next to the claims they support. Folds
// come from a slug hash and the bootstrap from a fixed seed, so the same
// snapshot always produces a byte-identical board. No protocol name is
// special-cased anywhere below; names enter only through generic features
// (brand-stem sibling groups, shared-word groups, length, version tail).

export interface Protocol {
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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  watchlist: boolean;
  token_status: 'pre-token';
  value_if_launched_usd: number;
  peer_token_odds: number;
  implied_value_usd: number;
  implied_band_usd: [number, number];
  rank_range_10_90: [number, number];
  verdict: 'FARM' | 'MARGINAL' | 'WAIT';
  farm_cost_usd: number;
  farm_steps: string[];
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Record<string, unknown>;
  if (typeof raw.as_of !== 'string' || !Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot.json is not the shape this radar reads');
  }
  const num = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;
  const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
  return {
    as_of: raw.as_of,
    source: typeof raw.source === 'string' ? raw.source : '',
    floor_usd: num(raw.floor_usd) ?? 50_000_000,
    watchlist: raw.watchlist.filter((s): s is string => typeof s === 'string'),
    protocols: (raw.protocols as Record<string, unknown>[]).map((p) => ({
      slug: String(p.slug),
      name: String(p.name),
      category: str(p.category),
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: num(p.tvl_usd) ?? 0,
      change_7d: num(p.change_7d),
      mcap_usd: num(p.mcap_usd),
      listed_at: str(p.listed_at),
      gecko_id: str(p.gecko_id),
      symbol: str(p.symbol),
    })),
  };
}

// ------------------------------------------------------------------ lanes
// The watchlist rule, generalised: a launch candidate is not itself a copy
// of a token that already trades (wrapped / staked / bridge / CEX product,
// exchange-branded staking) and not a versioned relisting of a parent.
const COPY_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const EXCHANGE_BRANDS = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_TAIL = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const COPY_WORD = /\b(wrapped|staked|staking)\b/i;

export const recordsToken = (p: Protocol): boolean => p.gecko_id !== null || p.symbol !== null;
const isVersioned = (p: Protocol): boolean => VERSION_TAIL.test(p.name);
function isCopyProduct(p: Protocol): boolean {
  if (p.category !== null && COPY_CATEGORIES.has(p.category)) return true;
  if (COPY_WORD.test(p.name)) return true;
  return EXCHANGE_BRANDS.some((brand) => p.name.startsWith(brand));
}
/** A peer: neither a copy product nor a versioned relisting, token or not. */
const isPeer = (p: Protocol): boolean => !isCopyProduct(p) && !isVersioned(p);
const isRanked = (p: Protocol): boolean => isPeer(p) && !recordsToken(p);

export interface Lanes {
  total: number;
  ranked: number;
  already_token: number;
  aside_copy: number;
  aside_versioned: number;
  peers: number;
  peer_token: number;
  value_training: number;
  value_excluded_dead: number;
  watchlist: number;
}

function accountLanes(snap: Snapshot, valueTraining: number, valueExcluded: number): Lanes {
  let ranked = 0, live = 0, copy = 0, versioned = 0, peers = 0, peerToken = 0;
  for (const p of snap.protocols) {
    if (isPeer(p)) { peers++; if (recordsToken(p)) peerToken++; }
    if (recordsToken(p)) live++;
    else if (isRanked(p)) ranked++;
    else if (isVersioned(p)) versioned++;
    else copy++;
  }
  return {
    total: snap.protocols.length,
    ranked,
    already_token: live,
    aside_copy: copy,
    aside_versioned: versioned,
    peers,
    peer_token: peerToken,
    value_training: valueTraining,
    value_excluded_dead: valueExcluded,
    watchlist: snap.watchlist.length,
  };
}

// ------------------------------------------------------------- small math
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const round = (x: number, digits: number): number => {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
};

function quantile(sortedAsc: number[], q: number): number {
  if (sortedAsc.length === 0) return 0;
  const pos = q * (sortedAsc.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sortedAsc[lo]!;
  return sortedAsc[lo]! + (sortedAsc[hi]! - sortedAsc[lo]!) * (pos - lo);
}
const median = (xs: number[]): number => quantile([...xs].sort((a, b) => a - b), 0.5);

/** Deterministic slug hash (FNV-1a); validation folds derive from it. */
function hashSlug(slug: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Stratified 5-fold assignment: within each stratum, protocols are ordered
 * by slug hash and dealt round-robin into folds, so every fold carries the
 * same label mix (odds) or market-cap mix (value) as the whole set and no
 * fold is accidentally all-easy or all-hard. Fully deterministic.
 */
function stratifiedFolds(rows: Protocol[], stratum: (p: Protocol) => string): Map<string, number> {
  const groups = new Map<string, Protocol[]>();
  for (const p of rows) {
    const list = groups.get(stratum(p)) ?? [];
    list.push(p);
    groups.set(stratum(p), list);
  }
  const folds = new Map<string, number>();
  for (const group of groups.values()) {
    [...group]
      .sort((a, b) => hashSlug(a.slug) - hashSlug(b.slug) || (a.slug < b.slug ? -1 : 1))
      .forEach((p, i) => folds.set(p.slug, i % 5));
  }
  return folds;
}

/** Seeded PRNG (mulberry32) for the bootstrap; same seed, same board. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Gaussian draw (Box-Muller) from a uniform PRNG, for odds jitter. */
function gaussian(rand: () => number): number {
  const u = Math.max(rand(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

/** Solve A x = b by Gaussian elimination with partial pivoting. */
function solveLinear(Ain: number[][], bin: number[]): number[] | null {
  const n = bin.length;
  const M = Ain.map((row, i) => [...row, bin[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r]![col]!) > Math.abs(M[pivot]![col]!)) pivot = r;
    }
    if (Math.abs(M[pivot]![col]!) < 1e-12) return null;
    [M[col], M[pivot]] = [M[pivot]!, M[col]!];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r]![col]! / M[col]![col]!;
      if (factor === 0) continue;
      for (let c = col; c <= n; c++) M[r]![c]! -= factor * M[col]![c]!;
    }
  }
  return M.map((row, i) => row[n]! / row[i]!);
}

const DAY_MS = 86_400_000;
function ageYears(p: Protocol, asOfMs: number): number | null {
  if (p.listed_at === null) return null;
  const t = Date.parse(`${p.listed_at}T00:00:00Z`);
  if (!Number.isFinite(t)) return null;
  return (asOfMs - t) / (365.25 * DAY_MS);
}
const catOf = (p: Protocol): string => p.category ?? 'Uncategorised';
const nameWords = (p: Protocol): string[] => p.name.toLowerCase().match(/[a-z0-9]+/g) ?? [];

// ---------------------------------------------------------- token odds
// L2 logistic regression for P(records a token), trained on the whole
// snapshot. Features, in the order the dashboard lists them:
//   size (log TVL + square), age as a three-piece hinge (the token rate
//   steps up after ~2.5 years on record; a single linear age term dilutes
//   that step), age-missing, 7d growth split into up/down parts,
//   growth-missing, chain count / single-chain / 5+-chain flags, the
//   smoothed category token rate, the mean/max/min smoothed token rate of
//   the protocol's chains, versioned-name and copy-product flags, name
//   length and word count, smoothed token rates of the words in its name,
//   one-hot flags for the 14 largest categories and 15 largest chains, and
//   the family footprint: for the brand-stem group (first name word), the
//   slug-stem group and the rarest shared name word — sibling count, the
//   siblings' smoothed token rate, and whether any sibling records a token.
//
// Every rate / group / one-hot list is computed from the training rows
// only. In cross-validation that means the held-out fold contributes
// nothing to its own features: no leakage. For the final fit the training
// rows are the whole snapshot and a protocol's own label is always
// excluded from its sibling groups.
interface OddsContext {
  baseRate: number;
  catRate: Map<string, number>;
  chainRate: Map<string, number>;
  wordRate: Map<string, number>;
  topCategories: string[];
  topChains: string[];
  byFirstWord: Map<string, Protocol[]>;
  bySlugStem: Map<string, Protocol[]>;
  byWord: Map<string, Protocol[]>;
}

function smoothedRates(
  rows: Protocol[],
  keysOf: (p: Protocol) => string[],
  priorWeight: number,
  baseRate: number,
): Map<string, number> {
  const agg = new Map<string, { n: number; t: number }>();
  for (const p of rows) {
    for (const key of keysOf(p)) {
      const e = agg.get(key) ?? { n: 0, t: 0 };
      e.n++;
      if (recordsToken(p)) e.t++;
      agg.set(key, e);
    }
  }
  const rates = new Map<string, number>();
  for (const [key, e] of agg) {
    rates.set(key, (e.t + priorWeight * baseRate) / (e.n + priorWeight));
  }
  return rates;
}

function topKeys(rows: Protocol[], keysOf: (p: Protocol) => string[], keep: number): string[] {
  const counts = new Map<string, number>();
  for (const p of rows) for (const key of keysOf(p)) counts.set(key, (counts.get(key) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, keep)
    .map(([key]) => key);
}

function groupBy(rows: Protocol[], keysOf: (p: Protocol) => string[]): Map<string, Protocol[]> {
  const groups = new Map<string, Protocol[]>();
  for (const p of rows) {
    for (const key of keysOf(p)) {
      const list = groups.get(key) ?? [];
      list.push(p);
      groups.set(key, list);
    }
  }
  return groups;
}

function oddsContext(rows: Protocol[]): OddsContext {
  const baseRate = rows.filter(recordsToken).length / Math.max(rows.length, 1);
  // Name-word rates only for words at least 4 protocols share; rarer words
  // are names, not evidence.
  const wordCounts = new Map<string, number>();
  for (const p of rows) for (const w of new Set(nameWords(p))) wordCounts.set(w, (wordCounts.get(w) ?? 0) + 1);
  const wordRateAll = smoothedRates(rows, (p) => [...new Set(nameWords(p))], 10, baseRate);
  const wordRate = new Map([...wordRateAll].filter(([w]) => (wordCounts.get(w) ?? 0) >= 4));
  return {
    baseRate,
    catRate: smoothedRates(rows, (p) => [catOf(p)], 4, baseRate),
    chainRate: smoothedRates(rows, (p) => p.chains, 20, baseRate),
    wordRate,
    topCategories: topKeys(rows, (p) => [catOf(p)], 14),
    topChains: topKeys(rows, (p) => p.chains, 15),
    byFirstWord: groupBy(rows, (p) => {
      const w = nameWords(p);
      return w.length > 0 ? [w[0]!] : [];
    }),
    bySlugStem: groupBy(rows, (p) => [p.slug.split('-')[0]!]),
    byWord: groupBy(rows, (p) => [...new Set(nameWords(p).filter((w) => w.length >= 4))]),
  };
}

/** [count, smoothed sibling token rate, any sibling has a token] for a group. */
function siblingTriple(group: Protocol[] | undefined, self: Protocol, baseRate: number): number[] {
  const others = (group ?? []).filter((q) => q.slug !== self.slug);
  const tokens = others.filter(recordsToken).length;
  return [
    Math.min(others.length, 6) / 3,
    others.length > 0 ? (tokens + baseRate) / (others.length + 1) : baseRate,
    tokens > 0 ? 1 : 0,
  ];
}

function oddsFeatures(p: Protocol, ctx: OddsContext, asOfMs: number, withFamily: boolean): number[] {
  const logTvl = Math.log10(Math.max(p.tvl_usd, 1)) - 7.5;
  const age = ageYears(p, asOfMs);
  const ageForHinge = age ?? 3;
  const growth = clamp(p.change_7d ?? 0, -30, 30) / 30;
  const chainRates = p.chains.map((c) => ctx.chainRate.get(c) ?? ctx.baseRate);
  const words = nameWords(p);
  const wordRates = words
    .map((w) => ctx.wordRate.get(w))
    .filter((r): r is number => r !== undefined);
  const features = [
    1,
    logTvl,
    logTvl * logTvl,
    Math.min(ageForHinge, 1),
    clamp(ageForHinge - 1, 0, 1.5),
    clamp(ageForHinge - 2.5, 0, 2.5),
    age === null ? 1 : 0,
    growth,
    Math.max(0, growth),
    Math.max(0, -growth),
    p.change_7d === null ? 1 : 0,
    Math.min(p.chains.length, 10) / 4,
    p.chains.length === 1 ? 1 : 0,
    p.chains.length >= 5 ? 1 : 0,
    ctx.catRate.get(catOf(p)) ?? ctx.baseRate,
    chainRates.length > 0 ? chainRates.reduce((s, r) => s + r, 0) / chainRates.length : ctx.baseRate,
    chainRates.length > 0 ? Math.max(...chainRates) : ctx.baseRate,
    chainRates.length > 0 ? Math.min(...chainRates) : ctx.baseRate,
    isVersioned(p) ? 1 : 0,
    isCopyProduct(p) ? 1 : 0,
    p.name.length / 15,
    words.length,
    wordRates.length > 0 ? wordRates.reduce((s, r) => s + r, 0) / wordRates.length : ctx.baseRate,
    wordRates.length > 0 ? Math.max(...wordRates) : ctx.baseRate,
    wordRates.length > 0 ? Math.min(...wordRates) : ctx.baseRate,
    ...ctx.topCategories.map((c) => (catOf(p) === c ? 1 : 0)),
    ...ctx.topChains.map((c) => (p.chains.includes(c) ? 1 : 0)),
  ];
  if (withFamily) {
    // The rarest name word (4+ letters) shared with 1-11 other protocols:
    // the tightest brand family the name admits.
    let rarest: Protocol[] | undefined;
    for (const w of new Set(words.filter((x) => x.length >= 4))) {
      const group = ctx.byWord.get(w);
      if (group && group.length >= 2 && group.length <= 12) {
        if (!rarest || group.length < rarest.length) rarest = group;
      }
    }
    features.push(
      ...siblingTriple(words.length > 0 ? ctx.byFirstWord.get(words[0]!) : undefined, p, ctx.baseRate),
      ...siblingTriple(ctx.bySlugStem.get(p.slug.split('-')[0]!), p, ctx.baseRate),
      ...siblingTriple(rarest, p, ctx.baseRate),
    );
  }
  return features;
}

const sigmoid = (z: number): number => 1 / (1 + Math.exp(-clamp(z, -30, 30)));

interface OddsFit {
  weights: number[];
  ctx: OddsContext;
  lambda: number;
  withFamily: boolean;
}

/** L2 logistic regression by Newton steps with a halving line search. */
function fitOdds(rows: Protocol[], asOfMs: number, lambda: number, withFamily: boolean): OddsFit {
  const ctx = oddsContext(rows);
  const X = rows.map((p) => oddsFeatures(p, ctx, asOfMs, withFamily));
  const y = rows.map((p) => (recordsToken(p) ? 1 : 0));
  const d = X[0]!.length;
  const n = X.length;
  const loss = (w: number[]): number => {
    let total = 0;
    for (let i = 0; i < n; i++) {
      const z = X[i]!.reduce((s, x, j) => s + x * w[j]!, 0);
      total += Math.log1p(Math.exp(-Math.abs(z))) + Math.max(z, 0) - y[i]! * z;
    }
    let pen = 0;
    for (let j = 1; j < d; j++) pen += w[j]! * w[j]!;
    return total / n + (lambda / 2) * pen;
  };
  let w = new Array<number>(d).fill(0);
  for (let step = 0; step < 60; step++) {
    const grad = new Array<number>(d).fill(0);
    const hess = Array.from({ length: d }, () => new Array<number>(d).fill(0));
    for (let i = 0; i < n; i++) {
      const z = X[i]!.reduce((s, x, j) => s + x * w[j]!, 0);
      const pHat = sigmoid(z);
      const err = pHat - y[i]!;
      const v = Math.max(pHat * (1 - pHat), 1e-9);
      for (let j = 0; j < d; j++) {
        grad[j]! += err * X[i]![j]!;
        for (let m = j; m < d; m++) hess[j]![m]! += v * X[i]![j]! * X[i]![m]!;
      }
    }
    for (let j = 0; j < d; j++) {
      grad[j]! /= n;
      for (let m = j; m < d; m++) {
        hess[j]![m]! /= n;
        hess[m]![j] = hess[j]![m]!;
      }
      if (j > 0) { grad[j]! += lambda * w[j]!; hess[j]![j]! += lambda; }
    }
    if (Math.max(...grad.map(Math.abs)) < 1e-10) break;
    const delta = solveLinear(hess, grad);
    if (delta === null) break;
    const before = loss(w);
    let t = 1;
    let next = w.map((v, j) => v - delta[j]!);
    while (loss(next) > before && t > 1e-6) {
      t /= 2;
      next = w.map((v, j) => v - t * delta[j]!);
    }
    w = next;
  }
  return { weights: w, ctx, lambda, withFamily };
}

function predictOdds(fit: OddsFit, p: Protocol, asOfMs: number): number {
  const z = oddsFeatures(p, fit.ctx, asOfMs, fit.withFamily)
    .reduce((s, x, j) => s + x * fit.weights[j]!, 0);
  return clamp(sigmoid(z), 0.01, 0.97);
}

/** Family footprint of one protocol, for the detail view. */
function familyOf(p: Protocol, ctx: OddsContext): { siblings: number; withToken: number; names: string[] } {
  const words = nameWords(p);
  const group = (words.length > 0 ? ctx.byFirstWord.get(words[0]!) : undefined) ?? [];
  const others = group.filter((q) => q.slug !== p.slug);
  return {
    siblings: others.length,
    withToken: others.filter(recordsToken).length,
    names: others.slice(0, 6).map((q) => q.name),
  };
}

// ------------------------------------------------------- value if launched
// Huber-robust ridge regression of log(market cap) on log(TVL), fitted to
// live-token peers: peer protocols whose recorded market cap is at least
// $5M. Peers with a smaller recorded cap are dead or dust tokens; pricing a
// future launch off them would answer a different question, so they are
// counted and excluded, and the all-peer error is reported as a sensitivity
// check. Three variants compete — TVL only; TVL + age + chain count; that
// plus shrunk category offsets — and the variant used is the one with the
// lowest geometric mean of its two held-out errors: stratified 5-fold CV
// and the walk-forward test (train on the older half by listing date,
// judge on the newer half). Both errors are printed for every variant, so
// a variant that wins one test and loses the other is visible as such.
type ValueVariant = 'tvl' | 'tvl_age_chains' | 'tvl_age_chains_cat';
const VALUE_FLOOR_USD = 5_000_000;
const VALUE_RIDGE = 1;

const valueTrainingRows = (snap: Snapshot): Protocol[] =>
  snap.protocols.filter((p) => isPeer(p) && p.mcap_usd !== null && p.mcap_usd >= VALUE_FLOOR_USD);
const valueDeadRows = (snap: Snapshot): Protocol[] =>
  snap.protocols.filter((p) => isPeer(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.mcap_usd < VALUE_FLOOR_USD);

function valueFeatures(p: Protocol, variant: ValueVariant, asOfMs: number): number[] {
  const row = [1, Math.log(Math.max(p.tvl_usd, 1)) - 18];
  if (variant !== 'tvl') {
    const age = ageYears(p, asOfMs);
    row.push(
      age === null ? 0.7 : Math.min(age, 6) / 3,
      age === null ? 1 : 0,
      Math.min(p.chains.length, 10) / 4,
    );
  }
  return row;
}

interface ValueFit {
  variant: ValueVariant;
  coef: number[];
  catOffset: Map<string, number>;
  /** 10th/90th percentile of training log-residuals: the band multipliers. */
  bandLo: number;
  bandHi: number;
  trainN: number;
}

function fitValue(train: Protocol[], variant: ValueVariant, asOfMs: number): ValueFit {
  const X = train.map((p) => valueFeatures(p, variant, asOfMs));
  const y = train.map((p) => Math.log(p.mcap_usd!));
  const d = X[0]!.length;
  // Iteratively reweighted ridge: Huber weights cap the pull of the wildest
  // market caps, the ridge keeps the age-missing flag identified when a
  // training slice (the dated walk-forward half) has no missing ages.
  let coef = new Array<number>(d).fill(0);
  for (let iter = 0; iter < 40; iter++) {
    const resid = y.map((v, i) => v - X[i]!.reduce((s, x, j) => s + x * coef[j]!, 0));
    const centre = median(resid);
    const scale = Math.max(1.4826 * median(resid.map((r) => Math.abs(r - centre))), 1e-6);
    const k = 1.345 * scale;
    const A = Array.from({ length: d }, () => new Array<number>(d).fill(0));
    const rhs = new Array<number>(d).fill(0);
    for (let i = 0; i < train.length; i++) {
      const r = Math.abs(resid[i]!);
      const wgt = iter === 0 ? 1 : r <= k ? 1 : k / r;
      for (let j = 0; j < d; j++) {
        rhs[j]! += wgt * X[i]![j]! * y[i]!;
        for (let m = 0; m < d; m++) A[j]![m]! += wgt * X[i]![j]! * X[i]![m]!;
      }
    }
    for (let j = 1; j < d; j++) A[j]![j]! += VALUE_RIDGE;
    const next = solveLinear(A, rhs);
    if (next === null) break;
    const moved = Math.max(...next.map((v, j) => Math.abs(v - coef[j]!)));
    coef = next;
    if (moved < 1e-12) break;
  }
  const catOffset = new Map<string, number>();
  if (variant === 'tvl_age_chains_cat') {
    const agg = new Map<string, number[]>();
    train.forEach((p, i) => {
      const resid = y[i]! - X[i]!.reduce((s, x, j) => s + x * coef[j]!, 0);
      const list = agg.get(catOf(p)) ?? [];
      list.push(resid);
      agg.set(catOf(p), list);
    });
    for (const [cat, rs] of agg) {
      if (rs.length >= 3) {
        catOffset.set(cat, (rs.length / (rs.length + 8)) * (rs.reduce((s, r) => s + r, 0) / rs.length));
      }
    }
  }
  const finalResid = train
    .map((p, i) => y[i]! - predictLogValue({ variant, coef, catOffset, bandLo: 0, bandHi: 0, trainN: train.length }, p, asOfMs))
    .sort((a, b) => a - b);
  return {
    variant,
    coef,
    catOffset,
    bandLo: quantile(finalResid, 0.1),
    bandHi: quantile(finalResid, 0.9),
    trainN: train.length,
  };
}

function predictLogValue(fit: ValueFit, p: Protocol, asOfMs: number): number {
  const base = valueFeatures(p, fit.variant, asOfMs)
    .reduce((s, x, j) => s + x * fit.coef[j]!, 0);
  return base + (fit.catOffset.get(catOf(p)) ?? 0);
}

/** The TVL-only part of a prediction, for the detail-view decomposition. */
function sizeCurveLogValue(fit: ValueFit, p: Protocol): number {
  return fit.coef[0]! + fit.coef[1]! * (Math.log(Math.max(p.tvl_usd, 1)) - 18);
}

// -------------------------------------------------------------- validation
export interface ValueVariantScore {
  variant: ValueVariant;
  label: string;
  cv_x: number;
  walkforward_x: number;
  band_coverage: number;
}

export interface Metrics {
  odds_auc: number;
  odds_brier: number;
  odds_base_brier: number;
  odds_peer_auc: number;
  odds_peer_brier: number;
  odds_lambda: number;
  odds_lambda_grid: { lambda: number; brier: number }[];
  odds_auc_no_family: number;
  odds_brier_no_family: number;
  odds_calibration: { predicted: number; observed: number; n: number }[];
  value_variants: ValueVariantScore[];
  value_variant_used: ValueVariant;
  value_cv_x: number;
  value_walkforward_x: number;
  value_naive_cv_x: number;
  value_band_coverage: number;
  value_all_peer_cv_x: number;
  value_coef: number[];
  value_band_mult: [number, number];
}

function aucScore(labels: number[], scores: number[]): number {
  const order = scores.map((s, i) => [s, i] as const).sort((a, b) => a[0] - b[0]);
  const ranks = new Array<number>(scores.length).fill(0);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]![0] === order[i]![0]) j++;
    for (let k = i; k <= j; k++) ranks[order[k]![1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  const pos = labels.filter((y) => y === 1).length;
  const neg = labels.length - pos;
  if (pos === 0 || neg === 0) return 0.5;
  const rankSum = labels.reduce((s, y, idx) => s + (y === 1 ? ranks[idx]! : 0), 0);
  return (rankSum - (pos * (pos + 1)) / 2) / (pos * neg);
}

/** Out-of-fold odds predictions for every protocol, at one lambda. */
function oddsOutOfFold(snap: Snapshot, asOfMs: number, lambda: number, withFamily: boolean): number[] {
  const rows = snap.protocols;
  const folds = stratifiedFolds(rows, (p) => (recordsToken(p) ? 'token' : 'none'));
  const predicted = new Array<number>(rows.length).fill(0);
  for (let fold = 0; fold < 5; fold++) {
    const train = rows.filter((p) => folds.get(p.slug) !== fold);
    const fit = fitOdds(train, asOfMs, lambda, withFamily);
    rows.forEach((p, i) => {
      if (folds.get(p.slug) === fold) predicted[i] = predictOdds(fit, p, asOfMs);
    });
  }
  return predicted;
}

/** Market-cap quartile stratum, so value folds share the same cap mix. */
function mcapQuartiles(rows: Protocol[]): (p: Protocol) => string {
  const sorted = [...rows].sort((a, b) => Math.log(a.mcap_usd!) - Math.log(b.mcap_usd!));
  const quartile = new Map(sorted.map((p, i) => [p.slug, Math.min(3, Math.floor((4 * i) / sorted.length))]));
  return (p) => `q${quartile.get(p.slug) ?? 0}`;
}

function scoreValueVariant(
  train: Protocol[],
  variant: ValueVariant,
  asOfMs: number,
): { cvX: number; coverage: number } {
  const absErr: number[] = [];
  let inside = 0;
  let judged = 0;
  const folds = stratifiedFolds(train, mcapQuartiles(train));
  for (let fold = 0; fold < 5; fold++) {
    const tr = train.filter((p) => folds.get(p.slug) !== fold);
    const te = train.filter((p) => folds.get(p.slug) === fold);
    const fit = fitValue(tr, variant, asOfMs);
    for (const p of te) {
      const actual = Math.log(p.mcap_usd!);
      const pred = predictLogValue(fit, p, asOfMs);
      absErr.push(Math.abs(actual - pred));
      if (actual >= pred + fit.bandLo && actual <= pred + fit.bandHi) inside++;
      judged++;
    }
  }
  return { cvX: Math.exp(median(absErr)), coverage: judged > 0 ? inside / judged : 0 };
}

function walkForwardX(train: Protocol[], variant: ValueVariant, asOfMs: number): number {
  const dated = train
    .filter((p) => p.listed_at !== null)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const fit = fitValue(dated.slice(0, half), variant, asOfMs);
  const errs = dated.slice(half).map((p) =>
    Math.abs(Math.log(p.mcap_usd!) - predictLogValue(fit, p, asOfMs)));
  return Math.exp(median(errs));
}

function computeMetrics(snap: Snapshot, asOfMs: number): { metrics: Metrics; oddsFit: OddsFit; valueFit: ValueFit } {
  // Odds: lambda by out-of-fold Brier over a small grid.
  const labels = snap.protocols.map((p) => (recordsToken(p) ? 1 : 0));
  const baseRate = labels.reduce((s, y) => s + y, 0) / labels.length;
  const grid: { lambda: number; brier: number }[] = [];
  let bestLambda = 0.01;
  let bestBrier = Infinity;
  let bestPred: number[] = [];
  for (const lambda of [0.001, 0.003, 0.01, 0.03]) {
    const pred = oddsOutOfFold(snap, asOfMs, lambda, true);
    const brier = pred.reduce((s, p, i) => s + (p - labels[i]!) ** 2, 0) / pred.length;
    grid.push({ lambda, brier: round(brier, 4) });
    if (brier < bestBrier) { bestBrier = brier; bestLambda = lambda; bestPred = pred; }
  }
  const peerIdx = snap.protocols.map((p, i) => (isPeer(p) ? i : -1)).filter((i) => i >= 0);
  const noFamilyPred = oddsOutOfFold(snap, asOfMs, bestLambda, false);
  const calibration: Metrics['odds_calibration'] = [];
  for (let bin = 0; bin < 5; bin++) {
    const members = bestPred
      .map((p, i) => [p, labels[i]!] as const)
      .filter(([p]) => p >= bin / 5 && (bin === 4 ? p <= 1 : p < (bin + 1) / 5));
    if (members.length > 0) {
      calibration.push({
        predicted: round(members.reduce((s, [p]) => s + p, 0) / members.length, 3),
        observed: round(members.reduce((s, [, y]) => s + y, 0) / members.length, 3),
        n: members.length,
      });
    }
  }

  // Value: variant selection under the both-tests rule.
  const train = valueTrainingRows(snap);
  const variantLabels: Record<ValueVariant, string> = {
    tvl: 'log TVL only',
    tvl_age_chains: 'log TVL + age + chains',
    tvl_age_chains_cat: '+ category offsets',
  };
  const variants: ValueVariantScore[] = (Object.keys(variantLabels) as ValueVariant[]).map((variant) => {
    const { cvX, coverage } = scoreValueVariant(train, variant, asOfMs);
    return {
      variant,
      label: variantLabels[variant],
      cv_x: round(cvX, 3),
      walkforward_x: round(walkForwardX(train, variant, asOfMs), 3),
      band_coverage: round(coverage, 3),
    };
  });
  // Selection by geometric mean of the two held-out errors: a variant must
  // be good on both tests to win, but a hair's loss on one does not veto a
  // large win on the other.
  let used: ValueVariantScore = variants[0]!;
  for (const candidate of variants.slice(1)) {
    if (Math.sqrt(candidate.cv_x * candidate.walkforward_x) <
        Math.sqrt(used.cv_x * used.walkforward_x)) used = candidate;
  }
  const valueFit = fitValue(train, used.variant, asOfMs);

  // Naive baseline on the same folds: median mcap/TVL of the training fold.
  const naiveErr: number[] = [];
  const naiveFolds = stratifiedFolds(train, mcapQuartiles(train));
  for (let fold = 0; fold < 5; fold++) {
    const tr = train.filter((p) => naiveFolds.get(p.slug) !== fold);
    const ratio = median(tr.map((p) => p.mcap_usd! / Math.max(p.tvl_usd, 1)));
    for (const p of train.filter((q) => naiveFolds.get(q.slug) === fold)) {
      naiveErr.push(Math.abs(Math.log(p.mcap_usd!) - Math.log(ratio * p.tvl_usd)));
    }
  }
  // Sensitivity: the used spec refitted on every peer with a positive cap,
  // dead tokens included.
  const allPeers = snap.protocols.filter((p) => isPeer(p) && p.mcap_usd !== null && p.mcap_usd > 0);
  const allPeerCv = scoreValueVariant(allPeers, used.variant, asOfMs).cvX;

  const metrics: Metrics = {
    odds_auc: round(aucScore(labels, bestPred), 3),
    odds_brier: round(bestBrier, 4),
    odds_base_brier: round(labels.reduce((s, y) => s + (baseRate - y) ** 2, 0) / labels.length, 4),
    odds_peer_auc: round(aucScore(peerIdx.map((i) => labels[i]!), peerIdx.map((i) => bestPred[i]!)), 3),
    odds_peer_brier: round(
      peerIdx.reduce((s, i) => s + (bestPred[i]! - labels[i]!) ** 2, 0) / peerIdx.length, 4),
    odds_lambda: bestLambda,
    odds_lambda_grid: grid,
    odds_auc_no_family: round(aucScore(labels, noFamilyPred), 3),
    odds_brier_no_family: round(
      noFamilyPred.reduce((s, p, i) => s + (p - labels[i]!) ** 2, 0) / noFamilyPred.length, 4),
    odds_calibration: calibration,
    value_variants: variants,
    value_variant_used: used.variant,
    value_cv_x: used.cv_x,
    value_walkforward_x: used.walkforward_x,
    value_naive_cv_x: round(Math.exp(median(naiveErr)), 3),
    value_band_coverage: used.band_coverage,
    value_all_peer_cv_x: round(allPeerCv, 3),
    value_coef: valueFit.coef.map((c) => round(c, 4)),
    value_band_mult: [round(Math.exp(valueFit.bandLo), 3), round(Math.exp(valueFit.bandHi), 3)],
  };
  return { metrics, oddsFit: fitOdds(snap.protocols, asOfMs, bestLambda, true), valueFit };
}

// -------------------------------------------------------------- farm plans
// A plan is generated from the protocol's category, its cheapest usable
// chain, its size and its implied value — never from its name alone.
// Capital tiers scale with TVL; gas is a per-chain estimate per transaction;
// time is priced at $12/hour so a plan's cost is one comparable number.
// The verdict compares that cost with a deliberately plain expected share:
// if a token launched at the implied value and 5% of it reached farmers,
// and farmers' participating capital were 2% of TVL, a position of the
// plan's capital would expect implied x 5% x capital / (2% x TVL).
// FARM needs that expectation to clear 3x the plan cost, MARGINAL 1x.
const GAS_USD: Record<string, number> = {
  Ethereum: 4.5, Bitcoin: 3.0, Tron: 1.2, Avalanche: 0.4, Arbitrum: 0.35,
  Binance: 0.3, Optimism: 0.3, Base: 0.25, Linea: 0.2, Scroll: 0.2,
  'zkSync Era': 0.2, Mantle: 0.15, Plasma: 0.1, 'Hyperliquid L1': 0.1,
  Polygon: 0.05, Monad: 0.05, Berachain: 0.05, Sonic: 0.04, Sui: 0.03,
  Solana: 0.02, xDai: 0.02,
};
const TIME_USD_PER_HOUR = 12;

function cheapestChain(p: Protocol): { chain: string; gas: number } {
  const usable = p.chains.filter((c) => c !== 'Bitcoin' || p.chains.length === 1);
  const pool = usable.length > 0 ? usable : ['Ethereum'];
  let best = pool[0]!;
  for (const chain of pool) {
    if ((GAS_USD[chain] ?? 0.5) < (GAS_USD[best] ?? 0.5)) best = chain;
  }
  return { chain: best, gas: GAS_USD[best] ?? 0.5 };
}

interface Playbook {
  /** The core position, with {capital} and {chain} placeholders. */
  position: string;
  /** The recurring activity that keeps the position counted. */
  activity: string;
  /** Category-specific risk or hygiene step. */
  hygiene: string;
  txPerWeek: number;
  minutesPerWeek: number;
  weeks: number;
}

const PLAYBOOKS: Record<string, Playbook> = {
  Dexs: {
    position: 'Provide {capital} of liquidity in a blue-chip pair (stable/stable or ETH/stable) on {chain}; avoid long-tail pairs whose impermanent loss can exceed any future allocation.',
    activity: 'Route 2-3 genuine swaps a week through the pool on {chain} and keep the LP position untouched between rebalances.',
    hygiene: 'Check the pool fee tier weekly: if the position earns under 2% APR in fees, the carry is not paying for the lock-up risk.',
    txPerWeek: 3, minutesPerWeek: 25, weeks: 12,
  },
  Lending: {
    position: 'Supply {capital} of stablecoins (or ETH if that is the deep market) on {chain} and leave it supplied; a supplied balance is the record most lending launches reward.',
    activity: 'Borrow a small amount against the supply (under 25% LTV) and repay it the same week, so the account shows both sides of the market.',
    hygiene: 'Keep health factor above 2.0 at all times and set a price alert; a liquidation would erase both capital and history.',
    txPerWeek: 2, minutesPerWeek: 20, weeks: 12,
  },
  Yield: {
    position: 'Deposit {capital} into the flagship vault on {chain}, choosing the strategy with the longest track record rather than the highest headline APY.',
    activity: 'Compound or top up once a week and keep the deposit in place; vault points usually weight duration over churn.',
    hygiene: 'Read the strategy breakdown monthly: if the vault rotates into a protocol you would not hold directly, exit to the base asset.',
    txPerWeek: 1, minutesPerWeek: 15, weeks: 12,
  },
  'Yield Aggregator': {
    position: 'Deposit {capital} into the aggregator vault on {chain} whose underlying strategy you can name and verify, not the top-APY listing.',
    activity: 'Add a small weekly top-up (about 2% of the position) so the account shows continuing participation, not a one-off deposit.',
    hygiene: 'Track the vault share price weekly; a falling share price means the strategy is losing money regardless of points.',
    txPerWeek: 1, minutesPerWeek: 15, weeks: 12,
  },
  RWA: {
    position: 'Allocate {capital} to the tokenised treasury / credit product on {chain} only after confirming redemption terms and who the issuer of record is.',
    activity: 'Hold through at least one full yield distribution cycle and reinvest the distribution rather than withdrawing it.',
    hygiene: 'Verify the underlying collateral report each month; RWA risk is issuer and custody risk, not smart-contract risk alone.',
    txPerWeek: 1, minutesPerWeek: 20, weeks: 16,
  },
  'Risk Curators': {
    position: 'Deposit {capital} into a curated vault on {chain} and note the curator and the markets it allocates to; you are farming the curator layer, not the underlying market.',
    activity: 'Stay deposited through one curator reallocation and keep a record of allocation changes; duration is the signal here.',
    hygiene: 'If the curator allocates to a market with under $5M TVL or a single borrower, treat that as an exit trigger.',
    txPerWeek: 1, minutesPerWeek: 20, weeks: 12,
  },
  Derivatives: {
    position: 'Fund a margin account on {chain} with {capital} and trade small, hedged size: the goal is genuine volume history, not directional profit.',
    activity: 'Place 3-5 small trades a week (delta-neutral where possible) and keep total fees under 1% of capital per month.',
    hygiene: 'Never let one position risk more than 5% of the account; a blown account ends the farm and the history with it.',
    txPerWeek: 4, minutesPerWeek: 40, weeks: 10,
  },
  CDP: {
    position: 'Mint the stablecoin against {capital} of collateral on {chain} at a conservative ratio (at least 200% collateralised) and hold or LP the minted stable.',
    activity: 'Use the minted stable in one venue on {chain} (LP or lending) so the position shows productive use, and top up collateral if the ratio drifts.',
    hygiene: 'Watch the peg and the collateral ratio weekly; depeg or a falling ratio is an immediate unwind signal.',
    txPerWeek: 2, minutesPerWeek: 20, weeks: 12,
  },
  'Basis Trading': {
    position: 'Run the delta-neutral basis position with {capital} on {chain}: long spot or LP, short the perp, sized so funding, not price, is the return.',
    activity: 'Rebalance the hedge weekly and log funding received; negative funding for two straight weeks means pause, not push.',
    hygiene: 'Keep margin buffer above 30% on the short leg; a liquidation of one leg leaves naked directional exposure.',
    txPerWeek: 2, minutesPerWeek: 35, weeks: 10,
  },
  'Onchain Capital Allocator': {
    position: 'Deposit {capital} into the allocator strategy on {chain} after reading which venues it routes to; allocation history is the product being farmed.',
    activity: 'Leave the deposit through at least two rebalancing cycles and add one small top-up per month.',
    hygiene: 'Compare realised yield with the base asset monthly; if the allocator trails plain holding, the complexity is not being paid for.',
    txPerWeek: 1, minutesPerWeek: 15, weeks: 12,
  },
  'Liquidity Manager': {
    position: 'Place {capital} in a managed concentrated-liquidity vault on {chain} in a major pair; the manager rebalances ranges so you do not pay that gas yourself.',
    activity: 'Check weekly that the position is in range and fees are accruing; move vaults only if it sits out of range for two checks.',
    hygiene: 'Compare fees earned against holding the pair un-deployed; if LP trails holding by over 3%, withdraw.',
    txPerWeek: 1, minutesPerWeek: 15, weeks: 12,
  },
  'Leveraged Farming': {
    position: 'Open a leveraged farm position with {capital} on {chain} at no more than 2x, in a stable or ETH pair only.',
    activity: 'Harvest and compound weekly, and deleverage one notch if the borrow rate rises above the farm yield.',
    hygiene: 'Leverage cuts both ways: set a hard exit if the position value falls 15% from entry, whatever the points promise.',
    txPerWeek: 2, minutesPerWeek: 30, weeks: 8,
  },
  Restaking: {
    position: 'Restake {capital} of ETH (or its liquid staking token) through the protocol on {chain}, choosing operators with a public track record.',
    activity: 'Delegate, then leave it: restaking rewards weight duration, and frequent operator switching adds risk without signal.',
    hygiene: 'Read the slashing conditions for each AVS your stake secures; opt out of any whose penalty terms you cannot state.',
    txPerWeek: 1, minutesPerWeek: 15, weeks: 16,
  },
  'Staking Pool': {
    position: 'Stake {capital} in the pool on {chain} and keep the receipt token in the same wallet; splitting it across wallets dilutes the record.',
    activity: 'Claim and restake rewards monthly rather than weekly to keep gas under 1% of the position.',
    hygiene: 'Confirm the unstaking queue length before depositing; if exit takes over 14 days, halve the position size.',
    txPerWeek: 1, minutesPerWeek: 10, weeks: 16,
  },
  Chain: {
    position: 'Bridge {capital} onto the chain and use its flagship applications: one DEX position and one lending supply, split evenly.',
    activity: 'Make 3-5 genuine transactions a week across at least two applications; chain-level farms reward breadth of use.',
    hygiene: 'Keep bridge exposure in mind: hold only the farming amount on-chain and the rest on a chain you trust more.',
    txPerWeek: 4, minutesPerWeek: 30, weeks: 12,
  },
  'Cross Chain Bridge': {
    position: 'Bridge {capital} across the protocol between its two deepest routes, then put the arrived funds to work rather than bridging straight back.',
    activity: 'Make one genuine bridge transfer every two weeks in alternating directions, sized large enough that fees stay under 0.5%.',
    hygiene: 'Bridge contracts are a top exploit target: never leave funds sitting in the bridge, and verify contract addresses from official links only.',
    txPerWeek: 1, minutesPerWeek: 15, weeks: 12,
  },
};

const DEFAULT_PLAYBOOK: Playbook = {
  position: 'Deposit or supply {capital} into the core product on {chain}, in the deepest market available, and keep it there.',
  activity: 'Use the product genuinely once or twice a week (a deposit top-up, a trade, a claim) so the account history shows continuing use.',
  hygiene: 'Re-check the product monthly: if TVL falls by half or the team goes silent, withdraw first and ask questions after.',
  txPerWeek: 2, minutesPerWeek: 20, weeks: 12,
};

export interface FarmPlan {
  steps: string[];
  capitalUsd: number;
  gasUsd: number;
  hoursTotal: number;
  costUsd: number;
  expectedShareUsd: number;
  verdict: 'FARM' | 'MARGINAL' | 'WAIT';
  chain: string;
  weeks: number;
}

const money = (x: number): string =>
  x >= 1000 ? `$${Math.round(x).toLocaleString('en-US')}` : `$${x.toFixed(x < 10 ? 2 : 0)}`;

function farmPlan(p: Protocol, impliedUsd: number, odds: number): FarmPlan {
  const { chain, gas } = cheapestChain(p);
  const play = PLAYBOOKS[catOf(p)] ?? DEFAULT_PLAYBOOK;
  // Capital tier by size: bigger protocols need a bigger position to count,
  // but the tier is capped so the plan stays a retail-sized commitment.
  const capitalUsd = p.tvl_usd >= 1e9 ? 5000 : p.tvl_usd >= 2.5e8 ? 2500 : p.tvl_usd >= 5e7 ? 1000 : 500;
  const setupTx = 3;
  const totalTx = setupTx + play.txPerWeek * play.weeks;
  const gasUsd = totalTx * gas;
  const hoursTotal = 1 + (play.minutesPerWeek * play.weeks) / 60;
  // Cost = gas + time at $12/h + 4% annual opportunity cost on the capital
  // for the plan's duration. Capital itself is not spent, only parked.
  const opportunityUsd = capitalUsd * 0.04 * (play.weeks / 52);
  const costUsd = gasUsd + hoursTotal * TIME_USD_PER_HOUR + opportunityUsd;
  const expectedShareUsd = impliedUsd * 0.05 * (capitalUsd / (0.02 * Math.max(p.tvl_usd, 1)));
  const verdict: FarmPlan['verdict'] =
    expectedShareUsd >= 3 * costUsd ? 'FARM' : expectedShareUsd >= costUsd ? 'MARGINAL' : 'WAIT';
  const fill = (text: string): string =>
    text.replaceAll('{capital}', money(capitalUsd)).replaceAll('{chain}', chain);
  const growthNote = p.change_7d === null
    ? 'TVL change is unreported in the snapshot, so size the first deposit at half tier until two weekly readings exist.'
    : p.change_7d < -10
      ? `TVL fell ${Math.abs(p.change_7d).toFixed(1)}% in the snapshot week: stage the entry in two halves a week apart and stop if it falls another 10%.`
      : p.change_7d > 15
        ? `TVL jumped ${p.change_7d.toFixed(1)}% in the snapshot week: enter at full tier now, since late capital usually earns a smaller share.`
        : `TVL moved ${p.change_7d.toFixed(1)}% in the snapshot week, a calm reading: enter at full tier in one deposit.`;
  const steps = [
    `Set up on ${chain}, the cheapest of its ${p.chains.length} listed chain${p.chains.length === 1 ? '' : 's'} at an estimated ${money(gas)} gas per transaction; budget ${money(gasUsd)} of gas for about ${totalTx} transactions over ${play.weeks} weeks.`,
    fill(play.position),
    fill(play.activity),
    play.hygiene,
    growthNote,
    `Review at week ${play.weeks}: total plan cost is about ${money(costUsd)} (${money(gasUsd)} gas, ${hoursTotal.toFixed(1)} hours at $12/h, ${money(opportunityUsd)} opportunity cost on ${money(capitalUsd)} parked). At ${(odds * 100).toFixed(0)}% peer token odds the modelled expected share is ${money(expectedShareUsd)} — verdict ${verdict}; exit or renew only if TVL and odds still support it.`,
  ];
  return {
    steps, capitalUsd, gasUsd: round(gasUsd, 2), hoursTotal: round(hoursTotal, 1),
    costUsd: round(costUsd, 2), expectedShareUsd: round(expectedShareUsd, 2),
    verdict, chain, weeks: play.weeks,
  };
}

// ------------------------------------------------------------------- board
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_years: number | null;
  listed_at: string | null;
  watchlist: boolean;
  value_usd: number;
  size_curve_usd: number;
  adjust_mult: number;
  odds: number;
  implied_usd: number;
  band_usd: [number, number];
  rank_range: [number, number];
  verdict: 'FARM' | 'MARGINAL' | 'WAIT';
  farm_chain: string;
  farm_capital_usd: number;
  farm_gas_usd: number;
  farm_hours: number;
  farm_weeks: number;
  farm_cost_usd: number;
  farm_expected_usd: number;
  family_siblings: number;
  family_with_token: number;
  family_names: string[];
  cat_token_rate: number;
  steps: string[];
}

export interface RadarData {
  as_of: string;
  floor_usd: number;
  lanes: Lanes;
  metrics: Metrics;
  rows: RadarRow[];
  /** Live-token peers the value model learned from: the scatter cohort. */
  cohort: { name: string; category: string; tvl_usd: number; mcap_usd: number }[];
  /** Already-token lane, largest first, for the separated token view. */
  live: { name: string; category: string; chains: number; tvl_usd: number; mcap_usd: number | null; symbol: string | null }[];
  live_by_category: { category: string; n: number }[];
  categories: string[];
  chains: string[];
}

/**
 * Bootstrap rank ranges: refit the value model on resampled training rows
 * and jitter each protocol's odds on the logit scale (sigma 0.35, roughly
 * the out-of-fold Brier scale), then take the 10th-90th percentile rank.
 * Seeded, so the ranges are part of the deterministic board.
 */
function bootstrapRankRanges(
  ranked: Protocol[],
  train: Protocol[],
  variant: ValueVariant,
  oddsBySlug: Map<string, number>,
  asOfMs: number,
): Map<string, [number, number]> {
  const rand = mulberry32(20261114);
  const draws = 160;
  const rankSamples = new Map<string, number[]>(ranked.map((p) => [p.slug, []]));
  for (let draw = 0; draw < draws; draw++) {
    const resample = Array.from({ length: train.length }, () => train[Math.floor(rand() * train.length)]!);
    const fit = fitValue(resample, variant, asOfMs);
    const scored = ranked.map((p) => {
      const odds = oddsBySlug.get(p.slug)!;
      const jittered = sigmoid(Math.log(odds / (1 - odds)) + 0.35 * gaussian(rand));
      return { slug: p.slug, implied: Math.exp(predictLogValue(fit, p, asOfMs)) * jittered };
    });
    scored.sort((a, b) => b.implied - a.implied || (a.slug < b.slug ? -1 : 1));
    scored.forEach((s, i) => rankSamples.get(s.slug)!.push(i + 1));
  }
  const ranges = new Map<string, [number, number]>();
  for (const [slug, samples] of rankSamples) {
    const sorted = [...samples].sort((a, b) => a - b);
    ranges.set(slug, [Math.round(quantile(sorted, 0.1)), Math.round(quantile(sorted, 0.9))]);
  }
  return ranges;
}

export function buildRadar(snap: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const asOfMs = Date.parse(`${snap.as_of}T00:00:00Z`);
  const { metrics, oddsFit, valueFit } = computeMetrics(snap, asOfMs);
  const train = valueTrainingRows(snap);
  const lanes = accountLanes(snap, train.length, valueDeadRows(snap).length);
  const watch = new Set(snap.watchlist);
  const ranked = snap.protocols.filter(isRanked);
  const oddsBySlug = new Map(ranked.map((p) => [p.slug, predictOdds(oddsFit, p, asOfMs)]));
  const rankRanges = bootstrapRankRanges(ranked, train, valueFit.variant, oddsBySlug, asOfMs);

  const scored = ranked.map((p) => {
    const odds = oddsBySlug.get(p.slug)!;
    const logValue = predictLogValue(valueFit, p, asOfMs);
    const value = Math.exp(logValue);
    const implied = Math.max(1, Math.round(value * odds));
    const plan = farmPlan(p, implied, odds);
    const family = familyOf(p, oddsFit.ctx);
    const age = ageYears(p, asOfMs);
    return { p, odds, value, implied, plan, family, age };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));

  const rows: RadarRow[] = scored.map((s, i) => {
    const sizeCurve = Math.exp(sizeCurveLogValue(valueFit, s.p));
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: catOf(s.p),
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      age_years: s.age === null ? null : round(Math.max(s.age, 0), 2),
      listed_at: s.p.listed_at,
      watchlist: watch.has(s.p.slug),
      value_usd: Math.round(s.value),
      size_curve_usd: Math.round(sizeCurve),
      adjust_mult: round(s.value / sizeCurve, 3),
      odds: round(s.odds, 4),
      implied_usd: s.implied,
      band_usd: [
        Math.max(1, Math.round(s.implied * Math.exp(valueFit.bandLo))),
        Math.round(s.implied * Math.exp(valueFit.bandHi)),
      ],
      rank_range: rankRanges.get(s.p.slug)!,
      verdict: s.plan.verdict,
      farm_chain: s.plan.chain,
      farm_capital_usd: s.plan.capitalUsd,
      farm_gas_usd: s.plan.gasUsd,
      farm_hours: s.plan.hoursTotal,
      farm_weeks: s.plan.weeks,
      farm_cost_usd: s.plan.costUsd,
      farm_expected_usd: s.plan.expectedShareUsd,
      family_siblings: s.family.siblings,
      family_with_token: s.family.withToken,
      family_names: s.family.names,
      cat_token_rate: round(oddsFit.ctx.catRate.get(catOf(s.p)) ?? oddsFit.ctx.baseRate, 3),
      steps: s.plan.steps,
    };
  });

  const board: BoardRow[] = rows.map((r) => ({
    rank: r.rank,
    slug: r.slug,
    name: r.name,
    category: r.category,
    chains: r.chains,
    tvl_usd: r.tvl_usd,
    change_7d: r.change_7d,
    listed_at: r.listed_at,
    watchlist: r.watchlist,
    token_status: 'pre-token',
    value_if_launched_usd: r.value_usd,
    peer_token_odds: r.odds,
    implied_value_usd: r.implied_usd,
    implied_band_usd: r.band_usd,
    rank_range_10_90: r.rank_range,
    verdict: r.verdict,
    farm_cost_usd: r.farm_cost_usd,
    farm_steps: r.steps,
  }));

  const liveProtocols = snap.protocols.filter(recordsToken);
  const liveByCat = new Map<string, number>();
  for (const p of liveProtocols) liveByCat.set(catOf(p), (liveByCat.get(catOf(p)) ?? 0) + 1);
  const radar: RadarData = {
    as_of: snap.as_of,
    floor_usd: snap.floor_usd,
    lanes,
    metrics,
    rows,
    cohort: train
      .map((p) => ({ name: p.name, category: catOf(p), tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd! }))
      .sort((a, b) => b.mcap_usd - a.mcap_usd),
    live: liveProtocols
      .map((p) => ({
        name: p.name, category: catOf(p), chains: p.chains.length,
        tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, symbol: p.symbol,
      }))
      .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
      .slice(0, 48),
    live_by_category: [...liveByCat.entries()]
      .map(([category, n]) => ({ category, n }))
      .sort((a, b) => b.n - a.n || (a.category < b.category ? -1 : 1)),
    categories: [...new Set(rows.map((r) => r.category))].sort(),
    chains: topKeys(ranked, (p) => p.chains, 24).sort(),
  };
  return { board, radar };
}

/** Why the gate would refuse this board, or null. Checked before writing. */
export function boardIssue(board: BoardRow[], snap: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows`;
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snap.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (row.rank !== i + 1) return `rank ${i + 1} is ${row.rank}`;
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `${row.slug} has implied value ${row.implied_value_usd}`;
    }
    if (i > 0 && row.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `row ${i + 1} outranks row ${i} on implied value`;
    }
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `${row.slug} has ${row.farm_steps.length} farm steps`;
    }
    for (const step of row.farm_steps) {
      if (step.length < 20 || step.length > 600) return `${row.slug} has a farm step of ${step.length} characters`;
    }
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
