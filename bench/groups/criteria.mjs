// Criteria 1, 3, 4 and 8 of docs/designs/shared-failures.md: new cells against those of 0.1.1,
// scenario by scenario and shape by shape.
//   node bench/groups/criteria.mjs --new <results folder> --base <results folder> [--partial]
// Both folders hold the raw cells of run.mjs. Without --partial, every cell of the base must have
// a new one. The exit code is 1 when a check fails.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { scoreCell, truthOf } from './score.mjs';
import { SCENARIOS } from './table.mjs';

const BREAKS = ['break-fixed', 'break-never'];
const sum = (rows, of) => rows.reduce((total, row) => total + of(row), 0);
const percent = (k, n) => (n === 0 ? 0 : (100 * k) / n);

/** Criterion 1: no outage test `flaky` at any record, and under 1% `suspect` at record 200. */
function accused(rows) {
  const count = (side, field) => sum(rows, (r) => r[side].accused.outage[field]);
  const tests = count('next', 'tests');
  if (tests === 0) return null;
  const ever = count('next', 'everFlaky');
  const suspect = count('next', 'suspect');
  return {
    pass: ever === 0 && suspect * 100 < tests,
    text: `flaky at any record ${ever} of ${tests} (0.1.1: ${count('base', 'everFlaky')}); suspect at record 200 ${suspect}, ${percent(suspect, tests).toFixed(2)}% (0.1.1: ${count('base', 'suspect')})`,
  };
}

/** Criterion 3: recall of the tests that fail on their own, against these rows of 0.1.1. */
function recall(rows, against, points, whose) {
  const of = (list, side, field) =>
    percent(
      sum(list, (r) => r[side].recall[field]),
      sum(list, (r) => r[side].recall.tests),
    );
  const parts = ['flaky', 'either'].map((field) => {
    const now = of(rows, 'next', field);
    const before = of(against, 'base', field);
    const what = field === 'either' ? 'flaky or suspect' : 'flaky';
    const moved = (now - before).toFixed(2);
    return {
      pass: now >= before - points - 1e-9,
      text: `${what} ${now.toFixed(2)}% against ${before.toFixed(2)}% of 0.1.1 in ${whose} (${moved} points)`,
    };
  });
  return { pass: parts.every((p) => p.pass), text: parts.map((p) => p.text).join('; ') };
}

/** Criteria 4 and 8 go test by test and seed by seed, and name the broken tests that differ. */
function byTest(rows, field, judged) {
  const wrong = [];
  const counts = new Map();
  let total = 0;
  for (const row of rows) {
    const broken = [...row.truth.labels].filter(([, label]) => label.broken).map(([name]) => name);
    broken.forEach((name, i) => {
      total++;
      const [before, now] = [row.base[field][i], row.next[field][i]];
      const found = judged(before, now);
      counts.set(found.name, (counts.get(found.name) ?? 0) + 1);
      if (!found.pass) wrong.push(`seed ${row.seed} ${name}: ${before} then ${now}`);
    });
  }
  const found = [...counts].sort().map(([name, n]) => `${name}: ${n}`);
  const some =
    wrong.length > 0 ? `; wrong ${wrong.length}, such as ${wrong.slice(0, 3).join(', ')}` : '';
  return { pass: wrong.length === 0, text: `of ${total}: ${found.join(', ')}${some}` };
}

/** `before` and `now`: the record of the break at which the test was `broken`, or null. */
function atRecord(before, now) {
  if (before === now) return { name: 'same record', pass: true };
  if (before === null || now === null) {
    return { name: now === null ? 'no longer broken' : 'broken only now', pass: false };
  }
  if (now === before + 1) return { name: 'one later', pass: true };
  return { name: now > before ? 'more than one later' : 'sooner', pass: false };
}

const sameVerdict = (before, now) =>
  before === now ? { name: 'same verdict', pass: true } : { name: 'other verdict', pass: false };

/** `pairs`: for each history its truth, the cell of 0.1.1 as `base` and the new one as `next`. */
export function judge(pairs) {
  const rows = pairs.map((one) => ({
    ...one,
    base: scoreCell(one.base, one.truth),
    next: scoreCell(one.next, one.truth),
  }));
  const of = (scenario, shape) => rows.filter((r) => r.scenario === scenario && r.shape === shape);
  const checks = [];
  const add = (criterion, scenario, shape, found) => {
    if (found) checks.push({ criterion, scenario, shape, ...found });
  };
  const histories = new Map(rows.map((r) => [`${r.scenario} ${r.shape}`, r]));
  for (const { scenario, shape } of histories.values()) {
    const found = of(scenario, shape);
    if (!scenario.startsWith('limit-')) add(1, scenario, shape, accused(found));
    if (scenario === 'flaky-large' || scenario === 'flaky-large-outage') {
      add(3, scenario, shape, recall(found, found, 1, scenario));
    }
    if (scenario === 'flaky-bursts') {
      const large = of('flaky-large', shape);
      if (large.length === 0) {
        add(3, scenario, shape, { pass: false, text: 'no cell of flaky-large to hold it against' });
      } else {
        const held = recall(found, large, 2, 'flaky-large');
        const own = recall(found, found, Number.POSITIVE_INFINITY, scenario);
        add(3, scenario, shape, { pass: held.pass, text: `${held.text}; beside it: ${own.text}` });
      }
    }
    if (BREAKS.includes(scenario)) {
      add(4, scenario, shape, byTest(found, 'broken', atRecord));
      add(8, scenario, shape, byTest(found, 'verdicts', sameVerdict));
    }
  }
  checks.sort((a, b) => a.criterion - b.criterion);
  return { checks, pass: checks.every((check) => check.pass) };
}

function cellsOf(folder) {
  const cells = join(resolve(folder), 'cells');
  return new Map(
    readdirSync(cells)
      .sort()
      .map((name) => [name, JSON.parse(readFileSync(join(cells, name), 'utf8'))]),
  );
}

function main() {
  const { values } = parseArgs({
    options: {
      new: { type: 'string' },
      base: { type: 'string' },
      partial: { type: 'boolean', default: false },
    },
  });
  if (!values.new || !values.base) {
    console.error('usage: criteria.mjs --new <results folder> --base <results folder> [--partial]');
    process.exit(2);
  }
  const next = cellsOf(values.new);
  const base = cellsOf(values.base);
  const alone = [...next.keys()].filter((name) => !base.has(name));
  const left = [...base.keys()].filter((name) => !next.has(name));
  if (alone.length > 0 || (left.length > 0 && !values.partial)) {
    console.error(`cells without a partner: ${alone.length} new, ${left.length} of the base`);
    process.exit(2);
  }
  const pairs = [...next].map(([name, cell]) => ({
    scenario: cell.scenario,
    shape: cell.shape,
    seed: cell.seed,
    truth: truthOf(
      SCENARIOS.find((s) => s.name === cell.scenario),
      cell.seed,
      cell.shape,
    ),
    base: base.get(name),
    next: cell,
  }));
  pairs.sort((a, b) => a.seed - b.seed);
  const { checks, pass } = judge(pairs);
  console.log(`${pairs.length} histories`);
  for (const check of checks) {
    const { criterion, scenario, shape, text } = check;
    console.log(`${criterion} ${check.pass ? 'PASS' : 'FAIL'} ${scenario} (${shape}): ${text}`);
  }
  for (const criterion of [1, 3, 4, 8]) {
    const own = checks.filter((check) => check.criterion === criterion);
    const good = own.filter((check) => check.pass).length;
    const word = own.length === 0 ? 'NOT RUN' : good === own.length ? 'PASS' : 'FAIL';
    console.log(`criterion ${criterion}: ${word}, ${good} of ${own.length} checks pass`);
  }
  process.exit(pass ? 0 : 1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
