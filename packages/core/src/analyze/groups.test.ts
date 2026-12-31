import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import type { History } from '../history/format.js';
import { mergeHistories, recordOnly } from '../history/merge.js';
import type { Row, RunRecord, StoredAttempt } from '../history/record.js';
import { madeRecord } from '../history/testing.js';
import { keyOf } from '../ingest/normalize.js';
import { analyze } from './analyze.js';
import { events, groupsOf, searched } from './groups.js';
import { DEFAULT_SETTINGS, readSettings, type Settings } from './settings.js';
import { statuses } from './status.js';

const names = (count: number) =>
  Array.from({ length: count }, (_, i) =>
    keyOf({ suite: 's', classname: 'c', name: `t${String(i).padStart(4, '0')}` }),
  );
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);

/** The attempts of the tests that did not simply pass: `F`, `FP`, or `S` for a skip. */
type Failing = Record<number, string>;
const all = (tests: number[], attempts = 'F'): Failing =>
  Object.fromEntries(tests.map((t) => [t, attempts]));

interface Run {
  failing?: Failing;
  commit?: string;
  /** The re-run of this run number: the same run id and commit, attempt 2 or later. */
  rerunOf?: number;
  os?: string;
}

const stored = (letter: string): StoredAttempt => ({
  outcome: letter === 'P' ? 'passed' : 'failed',
  fingerprint: letter === 'P' ? null : 'f',
  durationMs: 1,
});

const rowOf = (test: number, attempts: string): Row =>
  attempts === 'S'
    ? { test, kind: 'skipped' }
    : {
        test,
        kind: 'attempts',
        attempts: [...attempts].map(stored),
        reported: attempts.includes('P') ? 'passed' : 'failed',
      };

function history(runs: readonly Run[], tests: number): History {
  const list = names(tests);
  const commits: string[] = [];
  const records = runs.map((run, n) => {
    const commit = run.commit ?? commits[run.rerunOf ?? -1] ?? `c${n}`;
    commits.push(commit);
    const rows = Object.entries(run.failing ?? {}).map(([t, a]) => rowOf(Number(t), a));
    const key = {
      ...madeRecord(0).record.key,
      runId: String(run.rerunOf ?? n),
      runAttempt: run.rerunOf === undefined ? 1 : 2,
    };
    const changes: Partial<RunRecord> = {
      key,
      commit: { sha: commit, from: 'checkout' },
      platform: { os: run.os ?? 'Linux', arch: 'X64' },
    };
    return recordOnly(madeRecord(n, changes, rows, list), 1);
  });
  return mergeHistories(records as [History, ...History[]]);
}

const groups = (runs: readonly Run[], tests: number, settings: Settings = DEFAULT_SETTINGS) =>
  groupsOf(statuses(history(runs, tests), { settings }), settings);
const sizes = (found: ReturnType<typeof groups>) => found.groups.map((g) => g.tests.length);

/** The runs in which test 0 has an event, by run number. */
function eventsOf(runs: readonly Run[]): string[] {
  const result = statuses(history(runs, 20), { settings: DEFAULT_SETTINGS });
  return [...(events(result, DEFAULT_SETTINGS).get(names(20)[0] as string)?.runs ?? [])];
}

const pass: Run = {};
const outage = all(range(0, 10));
const fail: Run = { failing: outage };
let cleared = 0;
/** `times` outages of these tests, each followed by a pass on the same commit. */
const outages = (times: number, failing: Failing = outage): Run[] =>
  range(0, times).flatMap(() => {
    const commit = `o${cleared++}`;
    return [{ failing, commit }, { commit }];
  });

describe('which failures are one event', () => {
  test('both runs of one commit in an outage', () => {
    const both = { failing: outage, commit: 'x' };
    expect(eventsOf([pass, both, both])).toEqual(['1']);
  });

  test('a pass on the newest failed commit or a later one ends the series', () => {
    const runs: Run[] = [pass, { failing: outage, commit: 'x' }, { commit: 'x' }, fail];
    expect(eventsOf(runs)).toEqual(['1', '3']);
  });

  test('a re-run of an older commit that passes does not', () => {
    const runs: Run[] = [{ commit: 'a' }, { failing: outage, commit: 'b' }, { commit: 'a' }, fail];
    expect(eventsOf(runs)).toEqual(['1']);
  });

  test('a pass on a retry in the same record ends it, whatever the commit', () => {
    const runs: Run[] = [
      { commit: 'a' },
      { failing: outage, commit: 'b' },
      { failing: all(range(0, 10), 'FP'), commit: 'a' },
      fail,
    ];
    expect(eventsOf(runs)).toEqual(['1', '3']);
  });

  test('a skip neither starts nor ends it', () => {
    expect(eventsOf([fail, { failing: { 0: 'S' } }, fail])).toEqual(['0']);
  });

  test('each system and architecture has its own series', () => {
    expect(eventsOf([fail, { os: 'Windows' }, fail])).toEqual(['0']);
  });

  test('it belongs to the run in which it first lies in a mass failure', () => {
    const alone: Run = { failing: { 0: 'F' } };
    expect(eventsOf([alone, fail, alone])).toEqual(['1']);
    expect(eventsOf([alone, alone])).toEqual([]);
  });

  test('a near-total failure gives none', () => {
    expect(eventsOf([{ failing: all(range(0, 16)) }])).toEqual([]);
    expect(eventsOf([{ failing: all(range(0, 15)) }])).toEqual(['0']);
  });
});

describe('a group', () => {
  test('tests that fail together in 3 runs', () => {
    expect(sizes(groups(outages(2), 40))).toEqual([]);
    expect(groups(outages(3), 40).groups).toEqual([
      {
        id: names(40)[0],
        tests: names(40).slice(0, 10),
        runs: 3,
        since: '2026-12-01T00:00:00.000Z',
        common: { suite: 's', classname: 'c', fingerprint: 'f' },
      },
    ]);
  });

  test('the worked example: an outage in the nightly run of a commit is one event', () => {
    const forty = all(range(0, 40));
    const nightly = { failing: forty, commit: 'c4' };
    const first: Run[] = [pass, pass, pass, nightly, nightly, pass];
    expect(sizes(groups(first, 200))).toEqual([]);
    const [found] = groups([...first, ...outages(2, forty)], 200).groups;
    expect(found).toMatchObject({ runs: 3, since: '2026-12-01T00:03:00.000Z' });
    expect(found?.tests).toHaveLength(40);
  });

  test('the worked example: a broken commit and small sets are no group', () => {
    const broken = range(0, 60);
    const quiet = range(0, 30).map(() => pass);
    // Commits 50 to 59, each with a run and a re-run. Tests 100 and 101 fail in the runs of 51,
    // 54 and 57, test 102 in those of 51, 54 and 58.
    const runs: Run[] = range(50, 60).flatMap((commit, i): Run[] => {
      const own = [
        ...([51, 54, 57].includes(commit) ? [100, 101] : []),
        ...([51, 54, 58].includes(commit) ? [102] : []),
      ];
      return [
        { failing: all([...broken, ...own]) },
        { failing: all(broken), rerunOf: quiet.length + 2 * i },
      ];
    });
    const result = statuses(history([...quiet, ...runs], 500), { settings: DEFAULT_SETTINGS });
    expect(result.massFailures).toHaveLength(20);
    expect(events(result, DEFAULT_SETTINGS).get(names(500)[100] as string)?.runs.size).toBe(3);
    expect(sizes(groupsOf(result, DEFAULT_SETTINGS))).toEqual([]);
  });

  test('needs as many tests as a mass failure', () => {
    const settings = readSettings({ massShare: 0.05, massMinFailures: 3 });
    expect(sizes(groups(outages(3, all(range(0, 4))), 40, settings))).toEqual([4]);
    // Five of the ten fail together a third time, which makes a group of five.
    const five = [...outages(2), ...outages(1, all([0, 1, 2, 3, 4, 10, 11, 12]))];
    expect(sizes(groups(five, 40))).toEqual([5]);
    // Four of them would be linked, and four are no group.
    const four = [...outages(2), ...outages(1, all([0, 1, 2, 3, 10, 11, 12, 13]))];
    expect(sizes(groups(four, 40))).toEqual([]);
  });

  test('the number of runs and the near-total share are settings', () => {
    expect(sizes(groups(outages(2), 40, readSettings({ recurringRuns: 2 })))).toEqual([10]);
    const most = outages(3, all(range(0, 32)));
    expect(sizes(groups(most, 40))).toEqual([]);
    expect(sizes(groups(most, 40, readSettings({ totalShare: 0.9 })))).toEqual([32]);
  });

  test('the most runs first, then the most tests, then the first test', () => {
    const a = all(range(0, 8));
    const b = all(range(10, 16));
    const c = all(range(20, 29));
    const found = groups([...outages(3, c), ...outages(4, b), ...outages(3, a)], 30);
    expect(found.groups.map((g) => [g.tests.length, g.runs])).toEqual([
      [6, 4],
      [9, 3],
      [8, 3],
    ]);
  });

  test('the order in which records arrive changes nothing', async () => {
    const run = fc
      .oneof(fc.constant<number[]>([]), fc.subarray(range(0, 12), { minLength: 5 }))
      .map((tests): Run => ({ failing: all(tests) }));
    const runs = fc.array(run, { minLength: 4, maxLength: 16, size: 'max' });
    await fc.assert(
      fc.property(runs, fc.nat(), (drawn, n) => {
        const whole = history(drawn, 30);
        const single = whole.records.map((record) =>
          recordOnly({ record, list: names(30) }, whole.generation),
        );
        const at = n % single.length;
        const turned = [...single.slice(at), ...single.slice(0, at)].reverse();
        const merged = mergeHistories(turned as [History, ...History[]]);
        const of = (h: History) =>
          groupsOf(statuses(h, { settings: DEFAULT_SETTINGS }), DEFAULT_SETTINGS);
        expect(of(merged)).toEqual(of(whole));
      }),
    );
  });
});

describe('the limit of the search', () => {
  /** Numbers from 0 to 1 that only look random. */
  function drawn(seed: number) {
    let state = seed;
    return () => {
      state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
      return state / 2 ** 32;
    };
  }

  test('keeps a large plain group among a fuzzy outage of thousands', () => {
    const next = drawn(1);
    const starts = new Map<string, Set<string>>();
    for (const i of range(0, 500)) starts.set(`p${i}`, new Set(['1', '5', '9', '13']));
    for (const i of range(0, 7000)) {
      starts.set(
        `z${i}`,
        new Set(
          range(0, 20)
            .filter(() => next() < 0.85)
            .map(String),
        ),
      );
    }
    const kept = searched(starts, DEFAULT_SETTINGS);
    expect(kept.size).toBeLessThan(starts.size);
    expect([...kept.keys()].filter((id) => id.startsWith('p'))).toHaveLength(500);
  });

  test('takes classes with the most tests, then runs, then the first test', () => {
    const runs = (...n: number[]) => new Set(n.map(String));
    const starts = new Map([
      ['a', runs(1, 2, 3)],
      ['b', runs(1, 2, 3, 4)],
      ['c', runs(1, 2, 3, 5)],
      ['d', runs(1, 2, 3, 6)],
      ['e', runs(1, 2, 3, 6)],
      ['f', runs(1, 2)],
    ]);
    const limit = (clusterPairs: number) =>
      [...searched(starts, { ...DEFAULT_SETTINGS, clusterPairs }).keys()].sort();
    // `d` and `e` are one class. A pair of classes counts once for each run that both have.
    expect(limit(1)).toEqual(['d', 'e']);
    expect(limit(3)).toEqual(['b', 'd', 'e']);
    expect(limit(9)).toEqual(['b', 'c', 'd', 'e']);
    // `f` has too few runs to be in a group, so it is not searched and costs nothing.
    expect(limit(1_000)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  test('is warned about, and accuses nothing', () => {
    const second = all(range(10, 16));
    const runs = [...outages(3, { ...all(range(0, 6)), ...second }), ...outages(1, second)];
    const settings = { ...DEFAULT_SETTINGS, clusterPairs: 1 };
    expect(groups(runs, 30, settings)).toMatchObject({ grouped: 6, candidates: 12 });
    const report = analyze(history(runs, 30), { settings });
    expect(report.warnings).toContain('grouped 6 of 12 tests');
    expect(report.counts.byStatus.flaky).toBe(0);
  });
});

describe('a group in the report', () => {
  test('its transient failures are recurring, and its tests are in no cluster', () => {
    // The tests are flaky on their own as well, so without the group they would be a cluster.
    const flaky = range(0, 3).flatMap((): Run[] => [{ failing: all(range(0, 4), 'FP') }, pass]);
    const runs = [...flaky, ...outages(3, all(range(0, 5)))];
    expect(analyze(history(flaky, 20)).clusters).toHaveLength(1);
    const report = analyze(history(runs, 20));
    expect(report.groups).toHaveLength(1);
    expect(report.clusters).toEqual([]);
    expect(report.massFailures.map((m) => m.states.recurring)).toEqual([5, 5, 5]);
    expect(report.tests.map((t) => t.status)).toEqual(['flaky', 'flaky', 'flaky', 'flaky']);
  });

  test('the same failure in a near-total mass failure stays transient', () => {
    const runs = [...outages(3), ...outages(1, all(range(0, 18)))];
    const report = analyze(history(runs, 20));
    expect(report.massFailures.map((m) => [m.states.recurring, m.states.transient])).toEqual([
      [10, 0],
      [10, 0],
      [10, 0],
      [0, 18],
    ]);
  });
});
