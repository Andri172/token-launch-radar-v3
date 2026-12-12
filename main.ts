// Token Radar v3 — entry point (Node 22+, standard library only).
//
// Reads the sealed snapshot (/input/snapshot.json in the grader, or
// --input <file|dir> locally), builds the ranked board with lib/model.ts,
// writes /output/board.json and the dashboard's /output/data.js, copies
// dashboard/ and screenshots/ into the output, and writes the dossier
// last with the vendored make.fun library, as the gate requires.
//
// Local run:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

function argValue(name: string, fallback: string): string {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === `--${name}` && i + 1 < argv.length) return argv[i + 1]!;
    if (argv[i]!.startsWith(`--${name}=`)) return argv[i]!.slice(name.length + 3);
  }
  return fallback;
}

const inputArg = argValue('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile} (pass --input <snapshot.json|directory>)\n`);
  process.exit(2);
}
const outDir = argValue('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: board refused by its own gate check: ${issue}\n`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outDir, 'data.js'), dataScript(radar));

function copyPlainFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dashboardFiles = copyPlainFiles(join(here, 'dashboard'), join(outDir, 'dashboard'));
const shots = copyPlainFiles(join(here, 'screenshots'), join(outDir, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} images, the board needs 3 views\n`);
  process.exit(1);
}

// Dossier last: the scorer rebuilds it from this output and compares bytes.
writeFileSync(
  join(outDir, 'dossier.json'),
  buildDossier(outDir, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

const m = radar.metrics;
process.stdout.write(
  `token radar: ${radar.lanes.total} protocols = ${radar.lanes.ranked} ranked + ${radar.lanes.already_token} already-token + ${radar.lanes.aside_copy + radar.lanes.aside_versioned} set aside; watchlist ${radar.lanes.watchlist}/${radar.lanes.watchlist} on board\n` +
  `token radar: odds AUC ${m.odds_auc} Brier ${m.odds_brier} (base ${m.odds_base_brier}); value CV x${m.value_cv_x} walk-forward x${m.value_walkforward_x}\n` +
  `token radar: wrote board.json (${board.length} rows), data.js, dashboard (${dashboardFiles.length} files), screenshots (${shots.length}), dossier.json to ${outDir}\n`,
);
