// Launch x Odds — token launch radar (Node 22, standard library only).
//
// Reads the sealed snapshot from /input/snapshot.json (or --input <file|dir>),
// fits the comps curve and the launch-odds model from the snapshot itself
// (lib/model.ts), validates both (lib/validate.ts), writes the ranked board to
// /output/board.json, the dashboard data to /output/data.js, copies
// dashboard/ and screenshots/ to /output, and writes /output/dossier.json
// with buildDossier from vendor/makefun-board.ts.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildBoard, compsRows, dataScript, fitComps, fitOdds, isLaunchEligible, isPreToken, liveRows, parseSnapshot, MODEL_VERSION, type RadarData } from './lib/model.ts';
import { validate } from './lib/validate.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const comps = fitComps(compsRows(snapshot));
const odds = fitOdds(snapshot.protocols, snapshot.as_of);
const board = buildBoard(snapshot, comps, odds);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}
const validation = validate(snapshot, comps, odds);
const setAside = snapshot.protocols.filter((p) => isPreToken(p) && !isLaunchEligible(p)).map((p) => p.slug).sort();

const radar: RadarData = {
  as_of: snapshot.as_of,
  source: snapshot.source,
  floor_usd: snapshot.floor_usd,
  model_version: MODEL_VERSION,
  model: 'implied = fittedPrice x launchOdds x growthAdj x staleness; fittedPrice = exp(fitComps log mcap on log TVL + category, ridge 10, 128 comps); launchOdds = fitOdds logistic on log TVL + log age + category, all 758 protocols',
  watchlist_size: snapshot.watchlist.length,
  board_size: board.length,
  set_aside_size: setAside.length,
  traded_size: snapshot.protocols.filter((p) => !isPreToken(p)).length,
  total_protocols: snapshot.protocols.length,
  validation,
  comps: { n: comps.n, categories: comps.categories, beta: comps.beta.map((b) => Math.round(b * 1e4) / 1e4) },
  odds: { n: odds.n, categories: odds.categories, base_rate: odds.baseRate },
  rows: board,
  live: liveRows(snapshot),
  set_aside: setAside,
};

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} images: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

// Every output readable by every user (the scorer collects them as another user).
// Determinism is by construction, not by luck: no clock, no randomness, no
// timestamps anywhere in the outputs — the same snapshot always writes the
// same bytes, and the parent run checks that with a second run and diff -r.
function chmodTree(dir: string): void {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) {
      chmodSync(path, 0o755);
      chmodTree(path);
    } else {
      chmodSync(path, 0o644);
    }
  }
}
chmodSync(out, 0o755);
chmodTree(out);

const dossierBytes = statSync(join(out, 'dossier.json')).size;
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows ranked, ${setAside.length} set aside, ${radar.traded_size} traded\n` +
    `token radar: comps R2 ${validation.comps_r2}, 10-fold RMSE ${validation.comps_cv_rmse}, walk-forward R2 ${validation.comps_walk_r2}, odds Brier ${validation.odds_brier_heldout} vs base ${validation.odds_brier_base}\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')}, ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')} (${dossierBytes} bytes)\n`,
);
