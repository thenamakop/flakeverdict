// What the detector said, against what each test is. This is the only reader of labels: nothing
// that makes a record or a status imports it.
import { wilson } from '../../packages/core/dist/analyze/confidence.js';
import { oneGroup } from '../lib/metrics.mjs';
import { failingAt, planOf } from './generate.mjs';
import { SEEDS } from './seeds.mjs';
import { SCENARIOS } from './table.mjs';

/** What each test of one history is. */
export function truthOf(scenario, seed, shape) {
  const plan = planOf(scenario, seed, shape);
  const hit = new Set(plan.outages.flatMap((outage) => outage.members));
  const labels = new Map(
    plan.roles.map((role, i) => [
      plan.names[i],
      {
        alone: role.rate !== undefined,
        shared: role.group === true,
        outage: hit.has(i),
        broken: role.broken === true,
      },
    ]),
  );
  const namesWhere = (is) => plan.roles.flatMap((role, i) => (is(role) ? [plan.names[i]] : []));
  const group = scenario.group ? namesWhere((role) => role.group) : null;
  const services = [...new Set(plan.outages.map((outage) => outage.service))].map((service) =>
    namesWhere((role) => role.service === service),
  );
  let groupRuns = 0;
  if (group) {
    // A run in which at least two tests of the group failed.
    const members = plan.roles.flatMap((role, i) => (role.group && !role.rate ? [i] : []));
    const runs = new Set();
    plan.records.forEach((record, at) => {
      const failing = failingAt(plan, at + 1);
      if (members.filter((i) => failing.has(i)).length >= 2) runs.add(record.runId);
    });
    groupRuns = runs.size;
  }
  const breakAt =
    plan.breakAt === null ? null : plan.records.findIndex((r) => r.commit === plan.breakAt) + 1;
  // Whether a commit of an outage also has a run outside it (design, `once-large`).
  const covered = plan.outages.some(({ start, length }) => {
    const inside = new Set(plan.records.slice(start - 1, start - 1 + length).map((r) => r.commit));
    return plan.records.some(
      (r, i) => inside.has(r.commit) && (i < start - 1 || i >= start - 1 + length),
    );
  });
  return { labels, group, services, groupRuns, breakAt, covered };
}

const outside = (item, of) => item.filter((name) => !of.includes(name)).length / item.length;

/** At most 20% of an item's tests are not in the group. */
export const matches = (item, group) => outside(item, group) <= 0.2 + 1e-9;

export function kindOfItem(item, group, services) {
  if (group && matches(item, group)) return 'group';
  return services.some((service) => matches(item, service)) ? 'outage' : 'unmatched';
}

const NEVER = { status: 'stable', failed: '', flaky: '', suspect: '', broken: '' };

const kindOf = (label) => {
  if (label.broken) return 'broken';
  if (label.outage) return 'outage';
  return label.alone || label.shared ? null : 'stable';
};

/** One history: what was called what, and what was named. */
export function scoreCell(cell, truth) {
  const tests = new Map(cell.tests.map((test) => [test.name, test]));
  const none = () => ({ tests: 0, flaky: 0, suspect: 0, everFlaky: 0, everSuspect: 0 });
  const accused = { outage: none(), stable: none(), broken: none() };
  const recall = { tests: 0, flaky: 0, either: 0 };
  // Those that fail on their own and are in the group too.
  const both = { tests: 0, flaky: 0, either: 0 };
  const shared = { tests: 0, nowhere: 0, called: 0 };
  const broken = [];
  const verdicts = [];
  const named = new Set(cell.items.flat());
  for (const [name, label] of truth.labels) {
    const found = tests.get(name) ?? NEVER;
    const kind = kindOf(label);
    if (kind) {
      const count = accused[kind];
      count.tests++;
      if (found.status === 'flaky') count.flaky++;
      if (found.status === 'suspect') count.suspect++;
      if (found.flaky !== '') count.everFlaky++;
      if (found.suspect !== '') count.everSuspect++;
    }
    const called = found.status === 'flaky' || found.status === 'suspect';
    if (label.alone) {
      for (const count of label.shared ? [recall, both] : [recall]) {
        count.tests++;
        if (found.status === 'flaky') count.flaky++;
        if (called) count.either++;
      }
    }
    if (label.shared) {
      shared.tests++;
      if (called) shared.called++;
      if (!named.has(name) && !called && found.status !== 'broken') shared.nowhere++;
    }
    if (label.broken) {
      broken.push(found.broken === '' ? null : found.broken - truth.breakAt + 1);
      verdicts.push(cell.verdicts[name] ?? 'none');
    }
  }
  const kinds = cell.items.map((item) => kindOfItem(item, truth.group, truth.services));
  return {
    accused,
    recall,
    both,
    shared,
    broken,
    verdicts,
    groupRuns: truth.groupRuns,
    found: truth.group
      ? cell.items.some(
          (item) =>
            matches(item, truth.group) &&
            item.filter((name) => truth.group.includes(name)).length >=
              0.8 * truth.group.length - 1e-9,
        )
      : null,
    items: {
      outage: kinds.filter((k) => k === 'outage').length,
      unmatched: kinds.filter((k) => k === 'unmatched').length,
    },
  };
}

/** The chance of `k` or fewer, and of `k` or more. Summed from logarithms, so large `n` is safe. */
export function binomialTails(k, n, p) {
  let log = n * Math.log1p(-p);
  const odds = Math.log(p) - Math.log1p(-p);
  let below = 0;
  let above = 0;
  for (let i = 0; i <= n; i++) {
    const chance = Math.exp(log);
    if (i <= k) below += chance;
    if (i >= k) above += chance;
    log += Math.log((n - i) / (i + 1)) + odds;
    // Past the mean and past `k`, what is left adds nothing.
    if (i > k && i > n * p && chance < 1e-300) break;
  }
  return { below: Math.min(1, below), above: Math.min(1, above) };
}

const percent = (share) => (100 * share).toFixed(1);
const sum = (rows, of) => rows.reduce((total, row) => total + of(row), 0);

/** `k` of `n` over all seeds, its 95% interval, and the lowest and highest seed. */
function share(rows, k, n, mark = '') {
  const total = sum(rows, n);
  if (total === 0) return 'none';
  const hits = sum(rows, k);
  const each = rows.filter((row) => n(row) > 0).map((row) => k(row) / n(row));
  const { low, high } = wilson(hits, total, 0.95);
  return `${hits} of ${total}, ${percent(hits / total)}% [${percent(low)} to ${percent(high)}]${mark}, seeds ${percent(Math.min(...each))} to ${percent(Math.max(...each))}`;
}

const table = (title, header, rows, note = '') =>
  [
    `# ${title}`,
    '',
    ...(note ? [note, ''] : []),
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.join(' | ')} |`),
    '',
  ].join('\n');

const SHAPES = ['b', 'a', 'c'];
const middle = (sorted) => sorted[Math.floor((sorted.length - 1) / 2)];

/** The Markdown tables of a set of cells, by file name. Cells of two seed groups are refused. */
export function tables(cells) {
  oneGroup(cells, SEEDS);
  const scored = cells.map((cell) => {
    const scenario = SCENARIOS.find((s) => s.name === cell.scenario);
    const truth = truthOf(scenario, cell.seed, cell.shape);
    return { ...cell, ...scoreCell(cell, truth), covered: truth.covered };
  });
  const groups = [];
  for (const scenario of SCENARIOS) {
    for (const shape of SHAPES) {
      const rows = scored.filter((c) => c.scenario === scenario.name && c.shape === shape);
      if (rows.length === 0) continue;
      const head = [`\`${scenario.name}\``, shape];
      groups.push({ scenario, shape, head, rows });
      // The design asks for this one apart: 0.1.1 accuses only where one commit has both.
      if (scenario.name === 'once-large') {
        for (const [covered, what] of [
          [true, 'commit with a run outside'],
          [false, 'no run outside'],
        ]) {
          const part = rows.filter((c) => c.covered === covered);
          if (part.length > 0) {
            groups.push({ scenario, shape, head: [`\`once-large\`, ${what}`, shape], rows: part });
          }
        }
      }
    }
  }
  const has = (rows, of) => sum(rows, of) > 0;

  const accusations = (kind, mark) =>
    table(
      `${kind} tests that are accused`,
      [
        'Scenario',
        'Shape',
        '`flaky` at record 200',
        '`suspect` at record 200',
        '`flaky` at any record',
        '`suspect` at any record',
        'Seeds with one or more at record 200',
        'at any record',
      ],
      groups
        .filter(({ rows }) => has(rows, (r) => r.accused[kind.toLowerCase()].tests))
        .map(({ head, rows }) => {
          const of = (field) =>
            share(
              rows,
              (r) => r.accused[kind.toLowerCase()][field],
              (r) => r.accused[kind.toLowerCase()].tests,
              mark,
            );
          const seeds = (...fields) => {
            const found = rows.filter((r) =>
              fields.some((field) => r.accused[kind.toLowerCase()][field] > 0),
            );
            return `${found.length} of ${rows.length}`;
          };
          return [
            ...head,
            of('flaky'),
            of('suspect'),
            of('everFlaky'),
            of('everSuspect'),
            seeds('flaky', 'suspect'),
            seeds('everFlaky', 'everSuspect'),
          ];
        }),
      mark ? '† These tests do the same in every seed, so the interval is too narrow.' : '',
    );

  const recall = table(
    'Recall of the tests that fail on their own',
    ['Scenario', 'Shape', '`flaky`', '`flaky` or `suspect`'],
    ['recall', 'both'].flatMap((field) =>
      groups
        .filter(({ rows }) => has(rows, (r) => r[field].tests))
        .map(({ head: [name, shape], rows }) => [
          field === 'both' ? `${name}, those of the group` : name,
          shape,
          share(
            rows,
            (r) => r[field].flaky,
            (r) => r[field].tests,
          ),
          share(
            rows,
            (r) => r[field].either,
            (r) => r[field].tests,
          ),
        ]),
    ),
  );

  const broken = table(
    'Broken tests',
    [
      'Scenario',
      'Shape',
      'Tests',
      'Never `broken`',
      'Records until `broken`: lowest, middle, highest',
      'Verdicts in the first record of the break',
    ],
    groups
      .filter(({ rows }) => has(rows, (r) => r.broken.length))
      .map(({ head, rows }) => {
        const all = rows.flatMap((r) => r.broken);
        const called = all.filter((n) => n !== null).sort((a, b) => a - b);
        const counts = Map.groupBy(
          rows.flatMap((r) => r.verdicts),
          (v) => v,
        );
        return [
          ...head,
          all.length,
          all.length - called.length,
          called.length > 0 ? `${called[0]}, ${middle(called)}, ${called.at(-1)}` : 'none',
          [...counts]
            .map(([code, of]) => `${code}: ${of.length}`)
            .sort()
            .join(', '),
        ];
      }),
  );

  const groupTable = table(
    'Groups of a shared cause',
    [
      'Scenario',
      'Shape',
      'Seeds in which the group was found',
      'Seeds in which it failed together in 3 or more runs',
      'Group tests named nowhere',
      'Group tests called `flaky` or `suspect`',
    ],
    groups
      .filter(({ scenario }) => scenario.group)
      .map(({ head, rows }) => [
        ...head,
        `${rows.filter((r) => r.found).length} of ${rows.length}`,
        `${rows.filter((r) => r.groupRuns >= 3).length} of ${rows.length}`,
        share(
          rows,
          (r) => r.shared.nowhere,
          (r) => r.shared.tests,
        ),
        share(
          rows,
          (r) => r.shared.called,
          (r) => r.shared.tests,
        ),
      ]),
  );

  const items = table(
    'Items that are no group of the scenario',
    ['Scenario', 'Shape', 'Outage items', 'Unmatched items', 'Seeds with an unmatched item'],
    groups.map(({ head, rows }) => [
      ...head,
      sum(rows, (r) => r.items.outage),
      sum(rows, (r) => r.items.unmatched),
      `${rows.filter((r) => r.items.unmatched > 0).length} of ${rows.length}`,
    ]),
  );

  return {
    'outage.md': accusations('Outage', ''),
    'stable.md': accusations('Stable', ' †'),
    'broken-accused.md': accusations('Broken', ' †'),
    'recall.md': recall,
    'broken.md': broken,
    'groups.md': groupTable,
    'items.md': items,
  };
}
