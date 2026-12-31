// Each tried value of the design, one at a time with the others at their defaults, on the settings
// seeds in shape (b), as one tracked table:
//   node bench/groups/sensitivity.mjs --base <results of 0.1.1> [--seeds 1,2] [--concurrency n]
// --concurrency goes to run.mjs: each process needs memory.
// The raw results of a value are deleted once it is scored.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { judge } from './criteria.mjs';
import { scoreCell, truthOf } from './score.mjs';
import { SEEDS, seedsOf } from './seeds.mjs';
import { SCENARIOS } from './table.mjs';

/** The values of the design's table of settings. */
export const TRIED = {
  surgeMinFailures: [5, 20],
  surgeFactor: [2, 5],
  surgeKnownRuns: [10, 20],
  recurringRuns: [2, 4, 5],
  massMinFailures: [3, 10, 20, 150],
  massShare: [0.05, 0.1, 0.3],
};

export const SCENARIOS_TRIED = [
  'repeat-small',
  'once-large',
  'mixed-large',
  'across-runs',
  'flaky-large',
  'flaky-large-outage',
  'flaky-bursts',
  'break-fixed',
  'quiet',
  'group-15-5',
  'group-40-5',
  'fuzzy-40-5',
];

/** The defaults first, then each tried value alone. */
export const variants = () => [
  { name: 'defaults', set: [] },
  ...Object.entries(TRIED).flatMap(([key, values]) =>
    values.map((value) => ({ name: `\`${key}\` ${value}`, set: ['--set', `${key}=${value}`] })),
  ),
];

const sum = (rows, of) => rows.reduce((total, row) => total + of(row), 0);
const percent = (k, n) => (n === 0 ? 0 : (100 * k) / n);

/** One line of the table: what the criteria and the group scores say of one value. */
export function lineOf(name, pairs) {
  const { checks } = judge(pairs);
  const passed = (criterion) => {
    const own = checks.filter((check) => check.criterion === criterion);
    const good = own.filter((check) => check.pass).length;
    return `${good === own.length ? 'pass' : 'FAIL'} ${good}/${own.length}`;
  };
  const rows = pairs.map((one) => ({
    scenario: one.scenario,
    base: scoreCell(one.base, one.truth),
    next: scoreCell(one.next, one.truth),
  }));
  const outage = (field) => sum(rows, (r) => r.next.accused.outage[field]);
  const recall = (scenario) => {
    const of = rows.filter((r) => r.scenario === scenario);
    const share = percent(
      sum(of, (r) => r.next.recall.flaky),
      sum(of, (r) => r.next.recall.tests),
    );
    return `${share.toFixed(2)}%`;
  };
  const grouped = rows.filter((r) => r.next.found !== null);
  return [
    name,
    passed(1),
    `${outage('everFlaky')}, ${percent(outage('suspect'), outage('tests')).toFixed(2)}%`,
    passed(3),
    recall('flaky-large'),
    recall('flaky-large-outage'),
    recall('flaky-bursts'),
    passed(4),
    passed(8),
    `${grouped.filter((r) => r.next.found).length}/${grouped.length}`,
    sum(grouped, (r) => r.next.shared.nowhere),
    sum(rows, (r) => r.next.items.unmatched),
  ];
}

const HEADER = [
  'Value',
  'Criterion 1',
  'Outage tests `flaky` at any record, `suspect` at record 200',
  'Criterion 3',
  'Recall `flaky`, `flaky-large`',
  '`flaky-large-outage`',
  '`flaky-bursts`',
  'Criterion 4',
  'Criterion 8',
  'Groups found',
  'Group tests named nowhere',
  'Unmatched items',
];

function main() {
  const { values } = parseArgs({
    options: {
      base: { type: 'string' },
      seeds: { type: 'string' },
      concurrency: { type: 'string' },
    },
  });
  if (!values.base) {
    console.error('usage: sensitivity.mjs --base <results of 0.1.1> [--seeds 1,2]');
    process.exit(2);
  }
  const seeds = seedsOf({ group: 'settings', seeds: values.seeds?.split(',').map(Number) });
  const here = dirname(fileURLToPath(import.meta.url));
  const work = join(here, '..', 'results', 'groups', 'tried');
  const cell = (folder, scenario, seed) =>
    JSON.parse(readFileSync(join(folder, 'cells', `${scenario}-b-${seed}.json`), 'utf8'));
  const lines = variants().map(({ name, set }, i) => {
    const began = performance.now();
    const out = join(work, String(i));
    const args = ['--group', 'settings', '--shape', 'b', '--seeds', seeds.join(',')];
    args.push('--scenario', SCENARIOS_TRIED.join(','), '--out', out, ...set);
    if (values.concurrency) args.push('--concurrency', values.concurrency);
    // A share of failures far from its rate fails the run, and it would do so for the defaults too.
    execFileSync(process.execPath, [join(here, 'run.mjs'), ...args], { stdio: 'inherit' });
    const pairs = SCENARIOS_TRIED.flatMap((scenario) =>
      seeds.map((seed) => ({
        scenario,
        shape: 'b',
        seed,
        truth: truthOf(
          SCENARIOS.find((s) => s.name === scenario),
          seed,
          'b',
        ),
        base: cell(resolve(values.base), scenario, seed),
        next: cell(out, scenario, seed),
      })),
    );
    const line = lineOf(name, pairs);
    rmSync(out, { recursive: true, force: true });
    console.log(`${name}: scored after ${Math.round((performance.now() - began) / 1000)} s`);
    return line;
  });
  const to = join(here, '..', 'tables', 'groups', 'settings-rules');
  mkdirSync(to, { recursive: true });
  const row = (cells) => `| ${cells.join(' | ')} |`;
  const range = seeds.length === SEEDS.settings.length ? '1 to 20' : seeds.join(', ');
  const text = [
    '# Each tried value, one at a time',
    '',
    `Shape (b), seeds ${range}, the scenarios ${SCENARIOS_TRIED.map((s) => `\`${s}\``).join(', ')}. All other settings are at their defaults. The criteria are counted over these scenarios only, so a pass here is not a pass of the whole benchmark; recall is that of the new rules, and criterion 3 holds it against 0.1.1.`,
    '',
    row(HEADER),
    row(HEADER.map(() => '---')),
    ...lines.map(row),
    '',
  ].join('\n');
  writeFileSync(join(to, 'tried.md'), text);
  console.log(`table in ${join(to, 'tried.md')}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
