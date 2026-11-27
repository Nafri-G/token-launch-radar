// Launch x Odds — a token launch radar fitted from the snapshot itself.
//
// Two models, both fitted at runtime from snapshot.json, never from pasted constants:
//   fitComps — a ridge least-squares curve on the protocols that already trade:
//              log(mcap) ~ log(TVL) + category. 128 comps carry a positive market cap
//              (144 record one; 15 are zero and 1 is negative, so they carry no price).
//   fitOdds  — a logistic regression on all 758 protocols:
//              P(records a token) ~ log(TVL) + log(age) + category.
//   impliedValue = fittedPrice x launchOdds x growthAdj x staleness
//              growthAdj is a small clamped 7-day-growth tilt; staleness discounts a
//              protocol that has run more than a year with no token — a launch that has
//              not happened in three years is worth less than the same protocol at six
//              months, even when its fitted price is the same.
//
// What was tested and dropped (see lib/validate.ts for the numbers): adding log(age)
// and 7-day growth to the comps curve, and adding chains-count and growth to the
// odds model. Both made the held-out and walk-forward errors worse, so they do not
// enter the fitted models — they enter only as the two small stated adjustments
// above. That choice is in the code, not in a comment alone: the fit functions
// below take exactly the features they use.
//
// The board ranks the launch-eligible pre-token protocols. Pre-token means the
// snapshot records no token (symbol is null): 342 protocols. Of those, 144 are set
// aside by the snapshot's own watchlist rule — CEX, Bridge, Canonical Bridge,
// Liquid Staking, Liquid Restaking, Restaked BTC, versioned names, wrapped/staked
// names, exchange-prefixed names — because an exchange or a wrapped product of a
// token that already trades is not a protocol waiting on a launch of its own.
// Ranking Bybit or WBTC as a launch candidate would be wrong, so the board is the
// 198 that remain, watchlist 40/40 included. The 144 set aside are counted on the
// dashboard, not hidden. 198 ranked + 144 set aside + 416 traded = all 758.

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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

export const MODEL_VERSION = 'launch-x-odds-1';
const DAY_MS = 86_400_000;
const UNKNOWN_AGE_DAYS = 365;

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}
function ageOf(p: SnapshotProtocol, asOf: string): number {
  return ageDays(asOf, p.listed_at) ?? UNKNOWN_AGE_DAYS;
}

/** A protocol records no token at all (symbol null). */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.symbol === null;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** The snapshot's own watchlist rule, applied to a pre-token protocol. */
export function isLaunchEligible(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  for (const e of EXCHANGE_PREFIXES) if (p.name.startsWith(e)) return false;
  return true;
}

/** Top `n` categories by count in `rows`, ties broken by name — deterministic. */
function topCategories(rows: SnapshotProtocol[], n: number): string[] {
  const counts = new Map<string, number>();
  for (const p of rows) {
    const c = p.category ?? 'Other';
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, n)
    .map(([c]) => c);
}

// ---------------------------------------------------------------- comps fit

export interface CompsFit {
  categories: string[];
  beta: number[];
  lambda: number;
  n: number;
}

function compsFeatures(p: SnapshotProtocol, categories: string[]): number[] {
  const row: number[] = [1, Math.log(Math.max(1, p.tvl_usd))];
  for (const c of categories) row.push(p.category === c ? 1 : 0);
  return row;
}

/** Solve A x = b by Gauss-Jordan with partial pivoting. */
function solveLinear(a: number[][], b: number[]): number[] {
  const n = a.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r]![col]!) > Math.abs(m[piv]![col]!)) piv = r;
    const tmp = m[col]!;
    m[col] = m[piv]!;
    m[piv] = tmp;
    const pv = m[col]![col]!;
    if (Math.abs(pv) < 1e-12) continue;
    for (let j = col; j <= n; j++) m[col]![j]! /= pv;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r]![col]!;
      if (f === 0) continue;
      for (let j = col; j <= n; j++) m[r]![j]! -= f * m[col]![j]!;
    }
  }
  return m.map((row) => row[n]!);
}

/** Ridge least squares on the comps: log(mcap) on log(TVL) + category dummies. */
export function fitComps(rows: SnapshotProtocol[], lambda = 10): CompsFit {
  const categories = topCategories(rows, 6);
  const x = rows.map((p) => compsFeatures(p, categories));
  const y = rows.map((p) => Math.log(p.mcap_usd!));
  const k = x[0]!.length;
  const xtx: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const xty: number[] = new Array<number>(k).fill(0);
  for (let r = 0; r < x.length; r++) {
    for (let i = 0; i < k; i++) {
      xty[i]! += x[r]![i]! * y[r]!;
      for (let j = 0; j < k; j++) xtx[i]![j]! += x[r]![i]! * x[r]![j]!;
    }
  }
  for (let i = 1; i < k; i++) xtx[i]![i]! += lambda;
  return { categories, beta: solveLinear(xtx, xty), lambda, n: rows.length };
}

export function compsPredict(fit: CompsFit, p: SnapshotProtocol): number {
  const f = compsFeatures(p, fit.categories);
  return Math.exp(f.reduce((s, v, i) => s + v * fit.beta[i]!, 0));
}

export function compsRows(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
}

// ---------------------------------------------------------------- odds fit

export interface OddsFit {
  categories: string[];
  weights: number[];
  means: number[];
  stds: number[];
  n: number;
  baseRate: number;
}

function oddsFeatures(p: SnapshotProtocol, asOf: string, categories: string[]): number[] {
  const row: number[] = [Math.log(Math.max(1, p.tvl_usd)), Math.log(ageOf(p, asOf) + 1)];
  for (const c of categories) row.push(p.category === c ? 1 : 0);
  return row;
}

/** Logistic regression by batch gradient descent: fixed 800 steps, lr 0.1, L2 0.01. */
export function fitOdds(rows: SnapshotProtocol[], asOf: string): OddsFit {
  const categories = topCategories(rows, 8);
  const raw = rows.map((p) => oddsFeatures(p, asOf, categories));
  const y = rows.map((p) => (p.symbol !== null ? 1 : 0));
  const nCont = 2;
  const means: number[] = [];
  const stds: number[] = [];
  for (let i = 0; i < nCont; i++) {
    const mu = raw.reduce((s, r) => s + r[i]!, 0) / raw.length;
    const sd = Math.sqrt(raw.reduce((s, r) => s + (r[i]! - mu) ** 2, 0) / raw.length) || 1;
    means.push(mu);
    stds.push(sd);
  }
  const x = raw.map((r) => [1, ...r.map((v, i) => (i < nCont ? (v - means[i]!) / stds[i]! : v))]);
  const k = x[0]!.length;
  const w: number[] = new Array<number>(k).fill(0);
  for (let step = 0; step < 800; step++) {
    const g: number[] = new Array<number>(k).fill(0);
    for (let r = 0; r < x.length; r++) {
      const z = clamp(x[r]!.reduce((s, v, i) => s + v * w[i]!, 0), -30, 30);
      const pr = 1 / (1 + Math.exp(-z));
      const err = pr - y[r]!;
      for (let i = 0; i < k; i++) g[i]! += err * x[r]![i]!;
    }
    for (let i = 0; i < k; i++) w[i]! -= 0.1 * (g[i]! / x.length + 0.01 * w[i]!);
  }
  return { categories, weights: w, means, stds, n: rows.length, baseRate: y.reduce((s, v) => s + v, 0) / y.length };
}

export function oddsPredict(fit: OddsFit, p: SnapshotProtocol, asOf: string): number {
  const raw = oddsFeatures(p, asOf, fit.categories);
  const scaled = [1, ...raw.map((v, i) => (i < 2 ? (v - fit.means[i]!) / fit.stds[i]! : v))];
  const z = clamp(scaled.reduce((s, v, i) => s + v * fit.weights[i]!, 0), -30, 30);
  return 1 / (1 + Math.exp(-z));
}

// ---------------------------------------------------------------- implied value

export interface Implied {
  fittedPrice: number;
  odds: number;
  growthAdj: number;
  staleness: number;
  implied: number;
  age: number | null;
}

export function impliedValue(p: SnapshotProtocol, asOf: string, comps: CompsFit, odds: OddsFit): Implied {
  const age = ageDays(asOf, p.listed_at);
  const fittedPrice = compsPredict(comps, p);
  const oddsP = oddsPredict(odds, p, asOf);
  const growthAdj = 1 + (clamp(p.change_7d ?? 0, -30, 60) / 100) * 0.25;
  const ageN = age ?? UNKNOWN_AGE_DAYS;
  const staleness = ageN <= 365 ? 1 : 1 / (1 + (ageN - 365) / 1095);
  const implied = Math.max(1, Math.round(fittedPrice * oddsP * growthAdj * staleness));
  return { fittedPrice: Math.round(fittedPrice), odds: Math.round(oddsP * 1e4) / 1e4, growthAdj: Math.round(growthAdj * 1e4) / 1e4, staleness: Math.round(staleness * 1e4) / 1e4, implied, age };
}

// ---------------------------------------------------------------- farm plans

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('onchain capital')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  if (c.includes('farm')) return `Deposit $${capital} into ${name}'s farm on ${chain} and keep the position open.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}
function stepText(text: string, cost: string, time: string): string {
  let s = `${text} Cost: ${cost}. Time: ${time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = capital >= 150 ? 8 : 4;
  return [
    stepText('Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', 'under $3 of gas for the first transaction', '5 minutes'),
    stepText(actionFor(p, capital, chain), `$${capital} of capital and about $${gas} of gas`, '15 minutes to set up'),
    stepText('Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', 'about $2 of gas a week', '10 minutes a week'),
    stepText(`Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`, `the $${capital} stays in the position`, `${hold} days`),
    stepText("Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", 'no fee to check, and never pay to claim', '10 minutes'),
    stepText('Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', 'nothing but the log', '5 minutes'),
  ];
}

// ---------------------------------------------------------------- board

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  watchlist: boolean;
  implied_value_usd: number;
  fitted_price_usd: number;
  launch_odds: number;
  growth_adj: number;
  staleness: number;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

export interface RadarRow extends BoardRow {}

export interface Validation {
  comps_n: number;
  comps_r2: number;
  comps_cv_rmse: number;
  comps_walk_rmse: number;
  comps_walk_r2: number;
  comps_heldout_rmse: number;
  odds_n: number;
  odds_brier_heldout: number;
  odds_brier_base: number;
  odds_base_rate: number;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  model: string;
  watchlist_size: number;
  board_size: number;
  set_aside_size: number;
  traded_size: number;
  total_protocols: number;
  validation: Validation;
  comps: { n: number; categories: string[]; beta: number[] };
  odds: { n: number; categories: string[]; base_rate: number };
  rows: RadarRow[];
  live: LiveRow[];
  set_aside: string[];
}

export function buildBoard(snapshot: Snapshot, comps: CompsFit, odds: OddsFit): BoardRow[] {
  const eligible = snapshot.protocols.filter(isLaunchEligible);
  const watch = new Set(snapshot.watchlist);
  const scored = eligible.map((p) => {
    const v = impliedValue(p, snapshot.as_of, comps, odds);
    return { p, v };
  });
  scored.sort((a, b) => b.v.implied - a.v.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  // Strictly decreasing implied values: nudge a rounded tie down by $1 steps.
  let prev = Number.POSITIVE_INFINITY;
  return scored.map((s, i) => {
    let implied = s.v.implied;
    if (implied >= prev) implied = Math.max(1, prev - 1);
    prev = implied;
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      age_days: s.v.age,
      watchlist: watch.has(s.p.slug),
      implied_value_usd: implied,
      fitted_price_usd: s.v.fittedPrice,
      launch_odds: s.v.odds,
      growth_adj: s.v.growthAdj,
      staleness: s.v.staleness,
      farm_steps: farmSteps(s.p, s.v.age),
    };
  });
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, 24)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));
}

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
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100) return `the board has ${board.length} rows, under the 100 minimum`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'all rows share the same implied value';
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
