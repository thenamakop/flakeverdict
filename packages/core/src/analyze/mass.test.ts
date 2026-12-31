import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { compactHistory } from '../history/compact.js';
import type { History } from '../history/format.js';
import { mergeHistories, recordOnly } from '../history/merge.js';
import type { Row, RunRecord, StoredAttempt } from '../history/record.js';
import { madeRecord } from '../history/testing.js';
import { keyOf } from '../ingest/normalize.js';
import { massFailures } from './mass.js';
import { observe } from './observe.js';
import { DEFAULT_SETTINGS, readSettings, type Settings, SettingsError } from './settings.js';
import { statuses } from './status.js';

const names = (count: number) =>
  Array.from({ length: count }, (_, i) =>
    keyOf({ suite: 's', classname: 'c', name: `t${String(i).padStart(3, '0')}` }),
  );

const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);

/** The attempts of the tests that did not simply pass: `F`, `FFF`, `FP`. */
type Failing = Record<number, string>;
const all = (tests: number[], attempts = 'F'): Failing =>
  Object.fromEntries(tests.map((t) => [t, attempts]));

interface Run {
  failing?: Failing;
  commit?: string;
  /** The re-run of this run number: the same run id and commit, attempt 2 or later. */
  rerunOf?: number;
  attempt?: number;
  shard?: string;
  changes?: Partial<RunRecord>;
}

const stored = (letter: string): StoredAttempt => ({
  outcome: letter === 'P' ? 'passed' : 'failed',
  fingerprint: letter === 'P' ? null : 'f',
  durationMs: 1,
});

const rowOf = (test: number, attempts: string): Row => ({
  test,
  kind: 'attempts',
  attempts: [...attempts].map(stored),
  reported: attempts.includes('P') ? 'passed' : 'failed',
});

function history(runs: Run[], tests = 40): History {
  const list = names(tests);
  const commits: string[] = [];
  const records = runs.map((run, n) => {
    const commit = run.commit ?? commits[run.rerunOf ?? -1] ?? `c${n}`;
    commits.push(commit);
    const rows = Object.entries(run.failing ?? {}).map(([t, a]) => rowOf(Number(t), a));
    const key = {
      ...madeRecord(0).record.key,
      runId: String(run.rerunOf ?? n),
      runAttempt: run.attempt ?? (run.rerunOf === undefined ? 1 : 2),
      shard: run.shard ?? null,
    };
    const changes: Partial<RunRecord> = {
      key,
      commit: { sha: commit, from: 'checkout' },
      ...run.changes,
    };
    return recordOnly(madeRecord(n, changes, rows, list), 1);
  });
  return mergeHistories(records as [History, ...History[]]);
}

const analyzed = (runs: Run[], tests?: number, settings = DEFAULT_SETTINGS) =>
  statuses(history(runs, tests), { settings });

/** What became of one test: its status, evidence, sample and state in each mass failure. */
function of(result: ReturnType<typeof analyzed>, test: number, tests = 40) {
  const id = names(tests)[test] as string;
  const found = result.tests.find((t) => t.id === id);
  if (!found) throw new Error('no test');
  return {
    status: found.status,
    evidence: found.evidence !== null,
    sample: `${found.passes} passed, ${found.failures} failed`,
    states: result.massFailures.flatMap((m) => m.states.get(id) ?? []),
  };
}

const passes = (n: number): Run[] => Array.from({ length: n }, () => ({}));
const outage = all(range(0, 10));

describe('which record is a mass failure', () => {
  const mass = (failing: number, tests: number) =>
    analyzed([{ failing: all(range(0, failing)) }], tests).massFailures.length;

  test('at least 5 tests and at least 20% of those that ran', () => {
    expect(mass(4, 10)).toBe(0);
    expect(mass(5, 10)).toBe(1);
    expect(mass(7, 35)).toBe(1);
    expect(mass(19, 100)).toBe(0);
    expect(mass(20, 100)).toBe(1);
  });

  test('skips do not count as tests that ran', () => {
    const rows: Row[] = [
      ...range(0, 5).map((i) => rowOf(i, 'F')),
      ...range(10, 40).map((i): Row => ({ test: i, kind: 'skipped' })),
    ];
    const one = recordOnly(madeRecord(0, {}, rows, names(40)), 1);
    const [found] = statuses(one, { settings: DEFAULT_SETTINGS }).massFailures;
    expect(found?.ran).toBe(10);
    expect(found?.states.size).toBe(5);
  });

  test('each shard is checked on its own', () => {
    const two: Run[] = [
      { failing: all(range(0, 3)), shard: '1' },
      { failing: all(range(3, 6)), shard: '2', rerunOf: 0, attempt: 1 },
    ];
    expect(analyzed(two, 10).massFailures).toEqual([]);
  });

  test('a rerun call is never a mass failure', () => {
    const local: Run = { failing: outage, changes: { source: 'local' } };
    expect(analyzed([local]).massFailures).toEqual([]);
  });

  test('the limits are settings', () => {
    const settings = readSettings({ massMinFailures: 3, massShare: 0.05 });
    const one = [{ failing: all(range(0, 3)) }];
    expect(analyzed(one, 40, settings).massFailures).toHaveLength(1);
    for (const wrong of [
      { massShare: 0 },
      { recurringRuns: 1.5 },
      { totalShare: 1 },
      { massMinFailures: 0 },
    ]) {
      expect(() => readSettings(wrong)).toThrow(SettingsError);
    }
  });
});

describe('each failed test is settled on its own', () => {
  test('runner retries fail in the outage, and the re-run passes: transient', () => {
    const result = analyzed([{ failing: all(range(0, 10), 'FFF') }, { rerunOf: 0 }]);
    expect(of(result, 0)).toEqual({
      status: 'insufficient data',
      evidence: false,
      sample: '0 passed, 0 failed',
      states: ['transient'],
    });
  });

  test('a runner retry that passes in the same record is transient too', () => {
    const result = analyzed([{ failing: all(range(0, 10), 'FP') }]);
    expect(of(result, 0)).toMatchObject({ evidence: false, states: ['transient'] });
  });

  test('the re-run fails too and a third attempt passes: still transient', () => {
    const result = analyzed([
      { failing: all(range(0, 10), 'FFF') },
      { failing: all(range(0, 10), 'FFF'), rerunOf: 0 },
      { rerunOf: 0, attempt: 3 },
    ]);
    expect(of(result, 0)).toMatchObject({ evidence: false, states: ['transient', 'transient'] });
  });

  test('a real break inside an outage fails again, and only it counts', () => {
    // Design 4.8: 100 tests, 40 fail, 39 pass on the re-run.
    const result = analyzed(
      [{ failing: all(range(0, 40), 'FFF') }, { failing: { 0: 'F' }, rerunOf: 0 }],
      100,
    );
    expect(of(result, 0, 100)).toMatchObject({
      sample: '0 passed, 1 failed',
      states: ['confirmed'],
    });
    expect(of(result, 1, 100)).toMatchObject({
      sample: '0 passed, 0 failed',
      states: ['transient'],
    });
    expect(result.massFailures).toHaveLength(1);
  });

  test('no later result yet: unsettled, which counts as neither pass nor fail', () => {
    const result = analyzed([...passes(1), { failing: outage }]);
    expect(of(result, 0)).toEqual({
      status: 'insufficient data',
      evidence: false,
      sample: '1 passed, 0 failed',
      states: ['unsettled'],
    });
  });

  test('a certificate expires: a pass, then 4 runs of the same commit fail: broken', () => {
    const broken: Run = { failing: outage, commit: 'c' };
    const result = analyzed([{ commit: 'c' }, broken, broken, broken, broken]);
    expect(of(result, 0)).toMatchObject({
      status: 'broken',
      states: ['confirmed', 'confirmed', 'confirmed', 'confirmed'],
    });
  });

  test('a commit breaks 40 tests and the next 3 commits fail too: broken', () => {
    const result = analyzed([{}, ...Array.from({ length: 4 }, () => ({ failing: outage }))]);
    expect(of(result, 0)).toMatchObject({
      status: 'broken',
      states: ['confirmed', 'confirmed', 'confirmed', 'unsettled'],
    });
  });

  test('a later failure does not confirm when the test passed in between', () => {
    const result = analyzed([{ failing: outage }, ...passes(100), { failing: { 0: 'F' } }]);
    expect(of(result, 0)).toMatchObject({
      status: 'insufficient data',
      sample: '100 passed, 1 failed',
      states: ['unsettled'],
    });
  });

  test('a re-run of an older commit does not confirm', () => {
    const result = analyzed([{}, { failing: outage }, { failing: { 0: 'F' }, rerunOf: 0 }]);
    expect(of(result, 0).states).toEqual(['unsettled']);
  });

  test('three outages with 60 passes after each leave the test stable', () => {
    const one = [{ failing: outage }, ...passes(60)];
    expect(of(analyzed([...one, ...one, ...one]), 0)).toMatchObject({ status: 'stable' });
  });

  test('only the same operating system, architecture and local changes settle a failure', () => {
    for (const changes of [
      { platform: { os: 'Windows', arch: 'X64' } },
      { platform: { os: 'Linux', arch: 'ARM64' } },
      { localChanges: { diffHash: 'd' } },
    ]) {
      const result = analyzed([{ failing: outage }, { rerunOf: 0, changes }]);
      expect(of(result, 0).states).toEqual(['unsettled']);
    }
  });

  test('a failure elsewhere does not confirm', () => {
    const changes = { platform: { os: 'Windows', arch: 'X64' } };
    const result = analyzed([{ failing: outage }, { failing: { 0: 'F' }, rerunOf: 0, changes }]);
    expect(of(result, 0).states).toEqual(['unsettled']);
  });

  test('a pass in a mass failure record can be evidence with an ordinary failure', () => {
    const result = analyzed([
      { failing: { 0: 'F' }, commit: 'c' },
      { failing: all(range(0, 10), 'FP'), rerunOf: 0 },
    ]);
    expect(of(result, 0)).toMatchObject({ status: 'flaky', states: ['transient'] });
  });
});

describe('how many runs much the same tests failed in', () => {
  /** A run that fails the group, and its re-run that passes. */
  const together = (groups: number[][]): Run[] =>
    groups.flatMap((tests, i) => [{ failing: all(tests) }, { rerunOf: 2 * i }]);

  test('groups with a similarity of 0.6 are the same', () => {
    const result = analyzed(together([range(0, 10), range(0, 8), range(2, 10)]));
    expect(result.massFailures.map((m) => m.togetherRuns)).toEqual([3, 3, 3]);
  });

  test('thousands of mass failures are compared without running out of room', () => {
    const many = Array.from({ length: 4200 }, () => ({ failing: all(range(0, 5)) }));
    const { list } = massFailures(observe(history(many, 5)), DEFAULT_SETTINGS);
    expect(list).toHaveLength(4200);
    expect(list.every((mass) => mass.togetherRuns === 4200)).toBe(true);
  }, 60_000);

  test('re-runs of one workflow run count once', () => {
    const fails = (attempt: number): Run => ({ failing: outage, rerunOf: 0, attempt });
    const result = analyzed([{ failing: outage }, fails(2), fails(3), { rerunOf: 0, attempt: 4 }]);
    expect(result.massFailures[0]?.togetherRuns).toBe(1);
  });
});

/** A suite of 100, with `failing` of them failing in one run after 5 quiet ones. */
const after = (quiet: Run[], failing: number, settings = DEFAULT_SETTINGS, judged: Run = {}) =>
  analyzed([...quiet, { ...judged, failing: all(range(0, failing)) }], 100, settings);
const found = (result: ReturnType<typeof analyzed>) =>
  result.massFailures.map((m) => ({ failed: m.states.size, surge: m.surge }));

describe('R2: far more failures than usual', () => {
  test('at least 10 tests, when nothing usually fails', () => {
    expect(found(after(passes(5), 9))).toEqual([]);
    expect(found(after(passes(5), 10))).toEqual([{ failed: 10, surge: true }]);
  });

  test('at least 3 times the usual', () => {
    const noisy = Array.from({ length: 5 }, () => ({ failing: all(range(90, 94)) }));
    expect(found(after(noisy, 11))).toEqual([]);
    expect(found(after(noisy, 12))).toEqual([{ failed: 12, surge: true }]);
  });

  test('the usual of an even number of records is the average of the two middle ones', () => {
    const quiet = [4, 4, 4, 8, 8, 8].map((n) => ({ failing: all(range(100 - n, 100)) }));
    expect(found(after(quiet, 17))).toEqual([]);
    expect(found(after(quiet, 18))).toEqual([{ failed: 18, surge: true }]);
  });

  test('the first line needs no other run, and is not a surge', () => {
    expect(found(after([], 20))).toEqual([{ failed: 20, surge: false }]);
    expect(found(after(passes(5), 20))).toEqual([{ failed: 20, surge: false }]);
  });

  test('only with 5 known workflow runs, older or newer', () => {
    expect(found(after(passes(4), 10))).toEqual([]);
    const first = analyzed([{ failing: all(range(0, 10)) }, ...passes(5)], 100);
    expect(found(first)).toEqual([{ failed: 10, surge: true }]);
  });

  test('its limits are settings, and whole numbers', () => {
    expect(found(after(passes(5), 5, readSettings({ surgeMinFailures: 5 })))).toHaveLength(1);
    const noisy = Array.from({ length: 5 }, () => ({ failing: all(range(90, 94)) }));
    expect(found(after(noisy, 10, readSettings({ surgeFactor: 2 })))).toHaveLength(1);
    expect(found(after(passes(5), 10, readSettings({ surgeKnownRuns: 6 })))).toEqual([]);
    for (const key of ['surgeMinFailures', 'surgeFactor', 'surgeKnownRuns'] as const) {
      expect(() => readSettings({ [key]: 1.5 })).toThrow(SettingsError);
    }
  });

  // Each reference record below is the fifth one, so without it only 4 are known.
  const fifth = (one: Run) => found(after([...passes(4), one], 10));

  test('a reference record has results', () => {
    expect(fifth({ changes: { tests: { kind: 'none', reason: 'no-report' } } })).toEqual([]);
    expect(fifth({})).toHaveLength(1);
  });

  test('a reference record is from run attempt 1', () => {
    expect(fifth({ attempt: 2 })).toEqual([]);
  });

  test('a reference record has the same system, architecture and source', () => {
    expect(fifth({ changes: { platform: { os: 'Windows', arch: 'X64' } } })).toEqual([]);
    expect(fifth({ changes: { platform: { os: 'Linux', arch: 'ARM64' } } })).toEqual([]);
    const key = { ...madeRecord(4).record.key, runId: madeRecord(4).record.recordId };
    expect(fifth({ changes: { source: 'local', key } })).toEqual([]);
  });

  test('a reference record has the same shard, or neither has one', () => {
    expect(fifth({ shard: '1' })).toEqual([]);
  });

  test('a reference record is from another workflow run', () => {
    const judged = (one: Run) => found(analyzed([...passes(5), one], 100));
    const failing = all(range(0, 10));
    expect(judged({ failing, rerunOf: 4 })).toEqual([]);
    expect(judged({ failing })).toHaveLength(1);
  });

  /** A record of `analyze` on a local report set: its run id is its record id. */
  const local = (n: number): Run => {
    const { key, recordId } = madeRecord(n).record;
    return { changes: { source: 'local', key: { ...key, runId: recordId } } };
  };

  test('a reference record is not an iteration of rerun', () => {
    const judged = (fifthRecord: Run) =>
      found(after([local(0), local(1), local(2), local(3), fifthRecord], 10, undefined, local(5)));
    expect(judged({ changes: { source: 'local' } })).toEqual([]);
    expect(judged(local(4))).toHaveLength(1);
  });

  test('a reference record is not one of the current run', () => {
    const observed = observe(history([...passes(5), { failing: all(range(0, 10)) }], 100));
    expect(massFailures(observed, DEFAULT_SETTINGS).list).toHaveLength(1);
    expect(massFailures(observed, DEFAULT_SETTINGS, new Set(['0'])).list).toEqual([]);
  });

  test('a rerun call is never a mass failure, by either line', () => {
    const quiet = [local(0), local(1), local(2), local(3), local(4)];
    expect(found(after(quiet, 10, undefined, { changes: { source: 'local' } }))).toEqual([]);
  });
});

describe('R3: a mass failure is no evidence', () => {
  /** Both runs of one commit fail the group, so both failures are confirmed. */
  const twice = (commit: string): Run[] => [
    { failing: outage, commit },
    { failing: outage, commit },
  ];

  test('a confirmed failure pairs with no earlier pass on its commit', () => {
    const result = analyzed([{ commit: 'c' }, ...twice('c')]);
    expect(of(result, 0)).toEqual({
      status: 'insufficient data',
      evidence: false,
      sample: '1 passed, 2 failed',
      states: ['confirmed', 'confirmed'],
    });
  });

  test('a group that keeps failing together is no evidence', () => {
    const runs = range(0, 3).flatMap((i): Run[] => [{ failing: outage }, { rerunOf: 2 * i }]);
    expect(of(analyzed(runs), 0)).toEqual({
      status: 'insufficient data',
      evidence: false,
      sample: '0 passed, 0 failed',
      states: ['transient', 'transient', 'transient'],
    });
  });

  test('an outage below 20% of the suite, found only by the second line, accuses nothing', () => {
    const runs: Run[] = [...passes(5), { failing: all(range(0, 10), 'FP') }];
    expect(of(analyzed(runs, 100), 0, 100)).toMatchObject({
      evidence: false,
      sample: '5 passed, 0 failed',
      states: ['transient'],
    });
  });

  const streaks = (runs: Run[]) => {
    const [first] = analyzed(runs).tests;
    return { status: first?.status, streaks: first?.streaks };
  };

  test('confirmed failures in mass failures start no streak', () => {
    const runs = ['a', 'b', 'c'].flatMap((commit) => [...twice(commit), ...passes(1)]);
    expect(streaks(runs)).toEqual({ status: 'insufficient data', streaks: 0 });
  });

  test('a streak counts when one of its failures lies outside every mass failure', () => {
    const own = (commit: string): Run => ({ failing: { 0: 'F' }, commit });
    const after = ['a', 'b', 'c'].flatMap((c) => [...twice(c), own(c), ...passes(1)]);
    expect(streaks(after)).toEqual({ status: 'suspect', streaks: 3 });
    const before = ['a', 'b', 'c'].flatMap((c) => [own(c), ...twice(c), ...passes(1)]);
    expect(streaks(before)).toEqual({ status: 'suspect', streaks: 3 });
  });

  test('a confirmed failure ends a row of passes', () => {
    const result = analyzed([...passes(150), ...twice('c')]);
    expect(of(result, 0).status).toBe('insufficient data');
    expect(of(analyzed(passes(150)), 0).status).toBe('stable');
  });

  test('a mass failure does not restart the pass count of older evidence', () => {
    const flaky: Run = { failing: { 0: 'FP' } };
    const runs = [flaky, ...passes(100), ...twice('c'), ...passes(49)];
    expect(of(analyzed(runs), 0)).toMatchObject({ status: 'insufficient data', evidence: false });
    const still = [flaky, ...passes(100), ...twice('c'), ...passes(48)];
    expect(of(analyzed(still), 0)).toMatchObject({ status: 'flaky' });
  });
});

describe('properties of the rules', () => {
  const SUITE = 60;
  /** Windows of a few runs, where 5 passes end evidence. */
  const small: Settings = { ...DEFAULT_SETTINGS, failureRate: 0.5, historyMinRuns: 1 };

  /** A quiet run, in which up to two tests fail on their own. */
  const quiet = fc.record({
    failing: fc
      .uniqueArray(fc.integer({ min: 0, max: SUITE - 1 }), { maxLength: 2 })
      .chain((tests) =>
        fc.constantFrom('F', 'FP').map((attempts) => all(tests, attempts) as Failing),
      ),
    commit: fc.constantFrom('a', 'b', 'c', 'd'),
  });
  const outageOf = (least: number) =>
    fc.record({
      failing: fc
        .record({
          size: fc.integer({ min: least, max: SUITE - 1 }),
          attempts: fc.constantFrom('F', 'FP'),
        })
        .map(({ size, attempts }) => all(range(0, size), attempts)),
      commit: fc.constantFrom('a', 'b', 'c', 'd'),
    });
  /** Outages in the minority, so that the usual stays low, in any order. */
  const histories = (least: number, some: fc.Arbitrary<Run>) =>
    fc
      .tuple(
        fc.array(some, { minLength: 12, maxLength: 20 }),
        fc.array(outageOf(least), { minLength: 1, maxLength: 5 }),
      )
      .chain(([background, outages]) => {
        const runs = [...background, ...outages];
        return fc.shuffledSubarray(runs, { minLength: runs.length, maxLength: runs.length });
      });

  const seen = (result: ReturnType<typeof statuses>) =>
    JSON.stringify([
      result.tests,
      result.massFailures.map((m) => [m.at, m.surge, m.togetherRuns, [...m.states]]),
    ]);

  test('the order in which records arrive changes nothing', async () => {
    await fc.assert(
      fc.property(histories(10, quiet), fc.nat(), (runs, turn) => {
        const whole = history(runs, SUITE);
        const single = whole.records.map((r) =>
          recordOnly({ record: r, list: names(SUITE) }, whole.generation),
        );
        const at = turn % single.length;
        const turned = [...single.slice(at), ...single.slice(0, at)].reverse();
        const merged = mergeHistories(turned as [History, ...History[]]);
        expect(seen(statuses(merged, { settings: small }))).toBe(
          seen(statuses(whole, { settings: small })),
        );
      }),
    );
  });

  test('outages alone accuse nothing, and reach no old counts', async () => {
    const passing = fc.constant<Run>({});
    await fc.assert(
      fc.property(histories(10, passing), (runs) => {
        const whole = history(runs, SUITE);
        for (const one of statuses(whole, { settings: small }).tests) {
          expect(one.evidence).toBeNull();
          expect(one.status).not.toBe('suspect');
        }
        const { history: compacted } = compactHistory(whole, {
          settings: { ...small, windowRuns: 6 },
        });
        for (const [, counts] of compacted.old) expect(counts.evidence).toBeNull();
      }),
    );
  });

  // With outages of 20% or more and no more than 2 other failures in a record, no window changes
  // what is a mass failure. Each record has its own commit, because design 8.5 promises nothing
  // for a pair that the cutoff splits.
  test('compaction keeps the evidence that the whole history gives', async () => {
    const flaky = (h: History) =>
      statuses(h, { settings: small })
        .tests.filter((t) => t.evidence !== null)
        .map((t) => t.id);
    await fc.assert(
      fc.property(histories(12, quiet), (drawn) => {
        const whole = history(
          drawn.map((run) => ({ failing: run.failing ?? {} })),
          SUITE,
        );
        const { history: compacted } = compactHistory(whole, {
          settings: { ...small, windowRuns: 6 },
        });
        expect(flaky(compacted)).toEqual(flaky(whole));
      }),
    );
  });
});

test('a mass failure that was cleared does not confirm the next one on the same commit', () => {
  const failing = all(range(0, 8));
  const result = analyzed([{ failing, commit: 'x' }, { commit: 'x' }, { failing, commit: 'x' }]);
  expect(of(result, 0).states).toEqual(['transient', 'unsettled']);
  expect(result.tests.filter((t) => t.status === 'flaky')).toEqual([]);
});

test('an earlier failure that passed on a retry does not confirm a later one', () => {
  const failing = range(0, 8);
  const result = analyzed([
    { failing: all(failing, 'FP'), commit: 'x' },
    { failing: all(failing), commit: 'x' },
  ]);
  expect(new Set(result.massFailures[1]?.states.values())).toEqual(new Set(['unsettled']));
  expect(result.tests.filter((t) => t.status === 'flaky')).toEqual([]);
});

test('a local report set, unlike a rerun iteration, can be a mass failure', () => {
  const { record } = madeRecord(0);
  const key = { ...record.key, runId: record.recordId };
  const one: Run[] = [{ failing: all(range(0, 6)), changes: { source: 'local', key } }];
  expect(analyzed(one, 10).massFailures).toHaveLength(1);
});
