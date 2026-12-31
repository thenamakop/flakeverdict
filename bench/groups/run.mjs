// The benchmark of tests that fail together:
//   node bench/groups/run.mjs --group settings|reported [--seeds 1,2] [--scenario a,b]
//     [--shape b] [--records-only] [--out folder] [--concurrency n] [--set key=value]...
// --set tries another value of a setting, on the settings seeds and into a folder of --out only.
// The rules, the scenarios and the scores are in docs/designs/shared-failures.md.
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { DEFAULT_SETTINGS, readSettings } from '../../packages/core/dist/analyze/settings.js';
import { Refusal } from '../lib/schedule.mjs';
import { inParallel } from '../lib/store.mjs';
import { binomialTails, tables } from './score.mjs';
import { frozenSettings, once, seedsOf } from './seeds.mjs';
import { SCENARIOS } from './table.mjs';

const FREE = 10e9;
const RESULTS = 2e9;

/** The values that `--set` names, each a setting that exists with a value it can have. */
function tried(given, group, out) {
  if (given.length === 0) return {};
  if (group !== 'settings') throw new Refusal('--set is for the settings group only');
  if (out === undefined) throw new Refusal('--set needs --out, so that no tracked table takes it');
  const settings = {};
  for (const one of given) {
    const [key, value, ...rest] = one.split('=');
    if (!Object.hasOwn(DEFAULT_SETTINGS, key) || !value || rest.length > 0) {
      throw new Refusal(`--set needs a setting and a number, not ${one}`);
    }
    settings[key] = Number(value);
  }
  once(
    '--set',
    given.map((one) => one.split('=')[0]),
  );
  try {
    readSettings(settings);
  } catch (error) {
    throw new Refusal(error.message);
  }
  return settings;
}

/** The line that says which settings a table was made with. */
export function settingsLine(settings) {
  const set = Object.entries(settings).map(([key, value]) => `\`${key}\` ${value}`);
  return set.length === 0
    ? 'Settings: the defaults.'
    : `Settings: ${set.join(', ')}; all others at their defaults.`;
}

/** Why the run has to stop, or null. */
export function diskProblem({ free, used }) {
  const gb = (bytes) => (bytes / 1e9).toFixed(1);
  if (free < FREE) return `stopped: ${gb(free)} GB free, and ${gb(FREE)} GB must stay free`;
  if (used > RESULTS) {
    return `stopped: the results hold ${gb(used)} GB, more than ${gb(RESULTS)} GB`;
  }
  return null;
}

/** The bytes of every file under `folder`. Files that are deleted meanwhile are left out. */
function sizeOf(folder) {
  let total = 0;
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    try {
      total += entry.isDirectory() ? sizeOf(path) : statSync(path).size;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return total;
}

const here = dirname(fileURLToPath(import.meta.url));

/** The file as it is committed: an uncommitted one freezes nothing. */
function committed(name) {
  try {
    const options = { cwd: here, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };
    return execFileSync('git', ['show', `HEAD:bench/groups/${name}`], options);
  } catch {
    return null;
  }
}

/** Everything that can refuse a run comes before anything that runs. */
function asked() {
  const { values } = parseArgs({
    options: {
      group: { type: 'string' },
      seeds: { type: 'string' },
      scenario: { type: 'string' },
      shape: { type: 'string' },
      'records-only': { type: 'boolean', default: false },
      out: { type: 'string' },
      concurrency: { type: 'string' },
      set: { type: 'string', multiple: true, default: [] },
    },
  });
  const { group } = values;
  const frozen = group === 'reported' ? committed('frozen-settings.json') : null;
  const seeds = seedsOf({ group, seeds: values.seeds?.split(',').map(Number), frozen });
  const list = (text, all, what) => {
    const found = text?.split(',') ?? all;
    const wrong = found.find((one) => !all.includes(one));
    if (wrong !== undefined) throw new Refusal(`no ${what} is called ${wrong}`);
    once(`--${what}`, found);
    return found;
  };
  const half = Math.max(1, Math.floor(availableParallelism() / 2));
  const concurrency = Number(values.concurrency ?? half);
  if (!(Number.isInteger(concurrency) && concurrency >= 1)) {
    throw new Refusal('--concurrency needs a whole number of 1 or more');
  }
  const names = SCENARIOS.map((s) => s.name);
  const set = tried(values.set, group, values.out);
  // The tables of phase A, of 0.1.1, stay in `settings/`.
  const folder = group === 'settings' ? 'settings-rules' : group;
  return {
    group,
    folder,
    seeds,
    settings: frozen === null ? set : frozenSettings(frozen),
    scenarios: list(values.scenario, names, 'scenario'),
    shapes: list(values.shape, ['a', 'b', 'c'], 'shape'),
    recordsOnly: values['records-only'],
    // The tables of a whole group are tracked. Anything else stays with its raw output.
    whole: !(values.seeds || values.scenario || values.shape || values.out),
    out: resolve(values.out ?? join(here, '..', 'results', 'groups', folder)),
    concurrency,
  };
}

/** Each rate against its draws, over all cells. */
export function shareTable(cells) {
  const counts = new Map();
  for (const { shares } of cells) {
    for (const [key, [failed, trials]] of Object.entries(shares)) {
      const found = counts.get(key) ?? [0, 0];
      counts.set(key, [found[0] + failed, found[1] + trials]);
    }
  }
  const outside = [];
  const rows = [...counts].sort().map(([key, [failed, trials]]) => {
    const rate = Number(key.split(' ').at(-1));
    const { below, above } = binomialTails(failed, trials, rate);
    if (Math.min(below, above) < 1e-4) outside.push(key);
    const tails = `${below.toPrecision(3)} | ${above.toPrecision(3)}`;
    return `| ${key} | ${failed} | ${trials} | ${(failed / trials).toFixed(5)} | ${tails} |`;
  });
  const text = [
    '| Draws | Failed | Drawn | Share | Chance of so few | Chance of so many |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
  return { text, outside };
}

async function main() {
  let run;
  try {
    run = asked();
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
  const { out, folder, seeds, shapes, scenarios, recordsOnly, settings } = run;
  const began = performance.now();
  const seconds = () => Math.round((performance.now() - began) / 1000);
  const cells = scenarios.flatMap((scenario) =>
    seeds.flatMap((seed) => shapes.map((shape) => ({ scenario, shape, seed }))),
  );
  mkdirSync(out, { recursive: true });

  let peak = 0;
  let lowest = Number.POSITIVE_INFINITY;
  let used = 0;
  const look = () => {
    used = sizeOf(out);
    peak = Math.max(peak, used);
  };
  const timer = setInterval(look, 5000);
  let done = 0;
  await inParallel(cells, run.concurrency, async (cell) => {
    const { bavail, bsize } = statfsSync(out);
    lowest = Math.min(lowest, bavail * bsize);
    const problem = diskProblem({ free: bavail * bsize, used });
    if (problem) throw new Error(problem);
    const given = JSON.stringify({ ...cell, out, recordsOnly, settings });
    await promisify(execFile)(process.execPath, [join(here, 'cell.mjs'), given]);
    done++;
    if (done % 60 === 0 || done === cells.length) {
      console.log(`${done} of ${cells.length} histories (${seconds()} s)`);
    }
  });
  clearInterval(timer);
  look();

  const read = cells.map(({ scenario, shape, seed }) =>
    JSON.parse(readFileSync(join(out, 'cells', `${scenario}-${shape}-${seed}.json`), 'utf8')),
  );
  const hashes = read.map((c) => `${c.scenario} ${c.shape} ${c.seed} ${c.xml} ${c.records}`);
  writeFileSync(join(out, 'hashes.txt'), `${hashes.sort().join('\n')}\n`);
  const shares = shareTable(read);
  writeFileSync(join(out, 'shares.md'), shares.text);
  const checked = read.some((c) => Object.keys(c.shares).length > 0);
  const near = checked ? 'every share of failures is near its rate' : 'no share was checked';
  console.log(
    shares.outside.length === 0 ? near : `shares far from their rate: ${shares.outside.join(', ')}`,
  );
  if (!recordsOnly) {
    const to = run.whole ? join(here, '..', 'tables', 'groups', folder) : join(out, 'tables');
    mkdirSync(to, { recursive: true });
    for (const [name, text] of Object.entries(tables(read))) {
      // Under the title of the table.
      writeFileSync(join(to, name), text.replace('\n\n', `\n\n${settingsLine(settings)}\n\n`));
    }
    console.log(`tables in ${to}`);
  }
  console.log(
    `done in ${seconds()} s; at most ${run.concurrency} at once; results ${(peak / 1e6).toFixed(0)} MB at most; ${(lowest / 1e9).toFixed(1)} GB free at least`,
  );
  if (shares.outside.length > 0) process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
