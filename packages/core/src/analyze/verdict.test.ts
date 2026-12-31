import { describe, expect, test } from 'vitest';
import type { History } from '../history/format.js';
import { mergeHistories, recordOnly } from '../history/merge.js';
import type { NewRecord, Row, RunRecord, StoredAttempt } from '../history/record.js';
import { madeRecord } from '../history/testing.js';
import { keyOf } from '../ingest/normalize.js';
import { analyze } from './analyze.js';
import { DEFAULT_SETTINGS } from './settings.js';
import { verdicts } from './verdict.js';

const LIST = Array.from({ length: 10 }, (_, i) =>
  keyOf({ suite: 's', classname: 'c', name: `t${i}` }),
);
const ID = LIST[0] as string;

/** `P`, or the fingerprint letter of a failure: `aP` fails with `a` and then passes. */
const stored = (letter: string): StoredAttempt => ({
  outcome: letter === 'P' ? 'passed' : 'failed',
  fingerprint: letter === 'P' || letter === '?' ? null : letter,
  durationMs: 1,
});

interface Run {
  /** The attempts of each test that did not simply pass, by position. */
  t?: Record<number, string>;
  commit?: string;
  runId?: string;
  attempt?: number;
  changes?: Partial<RunRecord>;
}

function record(n: number, run: Run, list: readonly string[] = LIST): NewRecord {
  const rows: Row[] = Object.entries(run.t ?? {}).map(([test, attempts]) => ({
    test: Number(test),
    kind: 'attempts',
    attempts: [...attempts].map(stored),
    reported: attempts.includes('P') ? 'passed' : 'failed',
  }));
  const key = {
    ...madeRecord(0).record.key,
    runId: run.runId ?? String(n),
    runAttempt: run.attempt ?? 1,
  };
  const changes: Partial<RunRecord> = {
    key,
    commit: { sha: run.commit ?? `c${n}`, from: 'checkout' },
    ...run.changes,
  };
  return madeRecord(n, changes, rows, list);
}

/** The history of the default branch. */
const past = (runs: Run[]): History => {
  const records = runs.map((run, n) => recordOnly(record(n, run), 1));
  return mergeHistories(records as [History, ...History[]]);
};

/** The runs of the pull request: one workflow run, its attempts in order. */
const current = (...runs: Run[]): NewRecord[] =>
  runs.map((run, i) => record(500 + i, { commit: 'pr', runId: '500', attempt: i + 1, ...run }));

const OPTIONS = { settings: DEFAULT_SETTINGS, branch: 'master', pullRequest: true };

function judged(history: Run[], now: NewRecord[], options = OPTIONS) {
  const result = verdicts(past(history.length ? history : [{}]), now, options);
  const found = result.verdicts.find((v) => v.id === ID);
  if (!found) throw new Error('no verdict');
  return found;
}

const passes = (n: number): Run[] => Array.from({ length: n }, () => ({}));
const flakyBefore: Run[] = [{ t: { 0: 'aP' } }, ...passes(3)];
const brokenBefore: Run[] = [{}, ...Array.from({ length: 3 }, () => ({ t: { 0: 'a' } }))];

describe('the worked examples of design 4.8', () => {
  test('fails, then passes on a runner retry: flaky on this commit', () => {
    expect(judged(passes(3), current({ t: { 0: 'aP' } }))).toMatchObject({
      verdict: 'flaky-on-this-commit',
      text: 'flaky on this commit',
    });
  });

  test('flaky evidence with the same fingerprint: failing here, has a flaky history', () => {
    expect(judged(flakyBefore, current({ t: { 0: 'a' } }))).toMatchObject({
      verdict: 'flaky-history',
      facts: ['failed 1 of 4 runs on master, same failure fingerprint'],
    });
  });

  test('a new fingerprint: a new failure, with the flaky history as a fact', () => {
    expect(judged(flakyBefore, current({ t: { 0: 'b' } }))).toMatchObject({
      verdict: 'new',
      text: 'new failure on this PR',
      facts: ['flaky before, but with a different failure', 'failed 1 of 4 runs on master'],
    });
  });

  test('the same, then passes on a re-run: flaky on this commit', () => {
    expect(judged(flakyBefore, current({ t: { 0: 'b' } }, {})).verdict).toBe(
      'flaky-on-this-commit',
    );
  });

  test('broken on master with the same fingerprint: already failing on master', () => {
    expect(judged(brokenBefore, current({ t: { 0: 'a' } }))).toMatchObject({
      verdict: 'already-failing',
      text: 'already failing on master',
    });
  });

  test('broken on master for another reason: new, and the fact is listed', () => {
    expect(judged(brokenBefore, current({ t: { 0: 'b' } }))).toMatchObject({
      verdict: 'new',
      facts: ['already failing on master with a different failure', 'failed 3 of 4 runs on master'],
    });
  });

  test('an outage with one real regression in it', () => {
    const outage = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i, 'xxx']));
    const [first, second] = current({ t: outage }, { t: { 0: 'a' } });
    const before = verdicts(past(passes(3)), [first as NewRecord], OPTIONS).verdicts;
    expect(before.map((v) => v.verdict)).toEqual(Array(8).fill('unsettled-mass-failure'));
    expect(before[0]?.text).toBe(
      'unsettled mass failure: a real break or an outage; re-run to tell',
    );

    const after = verdicts(past(passes(3)), [first, second] as NewRecord[], OPTIONS).verdicts;
    expect(after.map((v) => v.verdict)).toEqual([
      'new',
      ...Array(7).fill('transient-mass-failure'),
    ]);
    expect(after[1]).toMatchObject({
      text: 'failed together, passed on re-run: an outage or an intermittent fault; this change is not ruled out',
      facts: ['these tests failed together in 1 run'],
    });
  });
});

describe('the order of design 4.7 and its conditions', () => {
  test('every failed attempt must have a known, matching fingerprint', () => {
    for (const attempts of ['ab', '?', 'a?']) {
      expect(judged(brokenBefore, current({ t: { 0: attempts } })).verdict).toBe('new');
    }
    expect(judged(flakyBefore, current({ t: { 0: 'ab' } })).verdict).toBe('new');
  });

  test('unknown fingerprints never count as the same', () => {
    const unknown = [{}, ...Array.from({ length: 3 }, () => ({ t: { 0: '?' } }))];
    expect(judged(unknown, current({ t: { 0: '?' } })).verdict).toBe('new');
  });

  test('other rules made the fingerprint: not the same', () => {
    const changes = { fingerprintRules: 2 };
    expect(judged(brokenBefore, current({ t: { 0: 'a' }, changes })).verdict).toBe('new');
  });

  test('a suspect test stays a new failure, with the fact', () => {
    const streaks = [{ t: { 0: 'a' } }, {}, { t: { 0: 'a' } }, {}, { t: { 0: 'a' } }, {}];
    expect(judged(streaks, current({ t: { 0: 'a' } }))).toMatchObject({
      verdict: 'new',
      text: 'failed on master before with the same failure',
      facts: [
        'suspect on master: 3 separate failure streaks',
        'failed 3 of 6 runs on master, same failure fingerprint',
      ],
    });
  });

  test('one that failed only in the latest run with the same failure is not called new', () => {
    const found = judged([{}, { t: { 0: 'a' } }], current({ t: { 0: 'a' } }));
    expect(found).toMatchObject({
      verdict: 'new',
      text: 'failed on master before with the same failure',
    });
  });

  test('outside a pull request it is a new failure', () => {
    const options = { ...OPTIONS, pullRequest: false };
    expect(judged(passes(1), current({ t: { 0: 'a' } }), options).text).toBe('new failure');
  });

  test('the run itself is not part of the history it is judged by', () => {
    const now = current({ t: { 0: 'a' } });
    const written = recordOnly(now[0] as NewRecord, 1);
    const history = mergeHistories([past([{}, { t: { 0: 'a' } }, { t: { 0: 'a' } }]), written]);
    expect(verdicts(history, now, OPTIONS).verdicts[0]?.verdict).toBe('new');
  });

  test('ambiguous ids and colliding records get no verdict', () => {
    const [one] = current({});
    const rows: Row[] = [{ test: 0, kind: 'ambiguous', outcomes: [stored('P'), stored('a')] }];
    const ambiguous = madeRecord(500, { key: (one as NewRecord).record.key }, rows, LIST);
    const first = verdicts(past(passes(1)), [ambiguous], OPTIONS);
    expect(first).toMatchObject({ verdicts: [], unjudged: [{ id: ID, reason: 'ambiguous' }] });

    // Two records of one run attempt that nothing tells apart.
    const twice = [{ t: { 0: 'a' } }, {}].map((run, i) =>
      record(500 + i, { ...run, commit: 'pr', runId: '500' }),
    );
    const second = verdicts(past(passes(1)), twice, OPTIONS);
    expect(second).toMatchObject({ verdicts: [], unjudged: [{ id: ID, reason: 'colliding' }] });
  });

  test('tests are judged in id order, and only those that failed in this run', () => {
    const result = verdicts(past(passes(1)), current({ t: { 3: 'a', 1: 'a' } }), OPTIONS);
    expect(result.verdicts.map((v) => v.id)).toEqual([LIST[1], LIST[3]]);
  });
});

test('a run that finishes after the history has passed it by is still judged', () => {
  const later = past([{}, {}, {}]);
  const history = {
    ...later,
    kind: 'full',
    cutoff: {
      ...later.records[0]!,
      startedAt: '2027-01-01T00:00:00Z',
      runId: '9',
      runAttempt: 1,
      shard: null,
    },
  } as History;
  const result = verdicts(history, current({ t: { 0: 'a' } }), OPTIONS);
  expect(result.verdicts.map((v) => v.id)).toEqual([ID]);
});

test('an ambiguous id is listed only when it failed, with the results that share it', () => {
  const rows = (outcomes: string): Row[] => [
    { test: 0, kind: 'ambiguous', outcomes: [...outcomes].map(stored) },
  ];
  const key = (current({})[0] as NewRecord).record.key;
  const failing = madeRecord(500, { key }, rows('Pa'), LIST);
  expect(verdicts(past([{}]), [failing], OPTIONS).unjudged).toEqual([
    { id: ID, reason: 'ambiguous', results: 2 },
  ]);
  const clean = madeRecord(500, { key }, rows('PP'), LIST);
  expect(verdicts(past([{}]), [clean], OPTIONS).unjudged).toEqual([]);
});

test('fingerprints that cannot be compared are not called different, and the reason is shown', () => {
  const broken = [{}, ...Array.from({ length: 3 }, () => ({ t: { 0: 'a' } }))];
  const facts = (run: Run) =>
    verdicts(past(broken), current(run), OPTIONS).verdicts[0]?.facts.join('; ');
  expect(facts({ t: { 0: '?' } })).toContain(
    'already failing on master; unknown whether with the same failure: a failure has no text',
  );
  expect(facts({ t: { 0: 'a' }, changes: { fingerprintRules: 2 } })).toContain(
    'unknown whether with the same failure: the fingerprints were made by different rules',
  );
  expect(facts({ t: { 0: 'b' } })).toContain('already failing on master with a different failure');
});

test('attempts of one run that fail in an outage are not flaky on this commit', () => {
  const outage = { 0: 'a', 1: 'a', 2: 'a', 3: 'a', 4: 'a', 5: 'a' };
  const found = judged([], current({}, { t: outage }, { t: outage }));
  expect(found.verdict).toBe('new');
});

describe('a mass failure that only the second line finds', () => {
  /** A suite of 60, so that 10 failed tests are below 20% of it. */
  const WIDE = Array.from({ length: 60 }, (_, i) =>
    keyOf({ suite: 's', classname: 'c', name: `w${String(i).padStart(2, '0')}` }),
  );
  const failing = (count: number, attempts: string) =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [i, attempts]));

  /** The verdict of the first test when this one job fails, after `quiet` runs. */
  function retried(quiet: number, tests: number, attempts: string) {
    const past = Array.from({ length: quiet }, (_, n) => recordOnly(record(n, {}, WIDE), 1));
    const history = mergeHistories(past as [History, ...History[]]);
    const run = { commit: 'pr', runId: '500', t: failing(tests, attempts) };
    const result = verdicts(history, [record(500, run, WIDE)], OPTIONS);
    const found = result.verdicts.find((v) => v.id === WIDE[0]);
    if (!found) throw new Error('no verdict');
    return found;
  }
  const FACT = '10 tests failed together, far more than usual: a real break or an outage';

  /** The default branch: 5 quiet runs, then its latest, in which 10 tests fail with `a`. */
  function afterMain(attempts: string, onMain = 10, here = 10) {
    const main = Array.from({ length: 6 }, (_, n) =>
      recordOnly(record(n, n < 5 ? {} : { t: failing(onMain, 'a') }, WIDE), 1),
    );
    const run = { commit: 'pr', runId: '500', t: failing(here, attempts) };
    const history = mergeHistories(main as [History, ...History[]]);
    const result = verdicts(history, [record(500, run, WIDE)], OPTIONS);
    return result.verdicts.find((v) => v.id === WIDE[0]);
  }

  test('failed on the branch with the same failure in its latest run: not called new', () => {
    expect(afterMain('a')).toMatchObject({
      verdict: 'new',
      text: 'failed on master before with the same failure',
      facts: [FACT],
    });
    expect(afterMain('b')?.text).toBe('new failure on this PR');
  });

  test('a mass failure by the share of the suite stays left out, as before', () => {
    expect(afterMain('a', 12, 1)?.text).toBe('new failure on this PR');
  });

  test('every retry fails: the verdict stays, with one more fact', () => {
    expect(retried(5, 10, 'aaa')).toMatchObject({ verdict: 'new', facts: [FACT] });
  });

  test('a retry passes: failed together, so --fail-on-new-flaky passes', () => {
    expect(retried(5, 10, 'aaP')).toMatchObject({
      verdict: 'transient-mass-failure',
      facts: ['these tests failed together in 1 run'],
    });
  });

  test('without enough history there is no usual, and no second line', () => {
    expect(retried(4, 10, 'aaa')).toMatchObject({ verdict: 'new', facts: [] });
    expect(retried(4, 10, 'aaP').verdict).toBe('flaky-on-this-commit');
  });

  test('20% of the suite is an unsettled mass failure, as before', () => {
    expect(retried(5, 12, 'aaa')).toMatchObject({
      verdict: 'unsettled-mass-failure',
      facts: [],
    });
  });
});

describe('a failure of a test of a group', () => {
  const together = (attempts: string, count = 5) =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [i, attempts]));
  const outages: Run[] = Array.from({ length: 3 }, () => ({ t: together('aP') }));

  /** The report of this run: `analyze` works out the groups, and adds the fact about them. */
  function reported(history: History, now: NewRecord[]) {
    const { failures, groups } = analyze(history, { ...OPTIONS, current: now });
    const found = failures.find((v) => v.id === ID);
    if (!found) throw new Error('no verdict');
    return { ...found, groups: groups.map((g) => [g.tests.length, g.runs]) };
  }

  test('failed together, passed on re-run, and says which group', () => {
    expect(reported(past(outages), current({ t: together('aP') }))).toMatchObject({
      verdict: 'transient-mass-failure',
      facts: ['in a group of 5 tests that failed together in 3 runs'],
      groups: [[5, 3]],
    });
  });

  test('a near-total failure is no failure of the group', () => {
    expect(reported(past(outages), current({ t: together('aP', 9) })).facts).toEqual([
      'these tests failed together in 1 run',
    ]);
  });

  test('a run that the history does not hold does not count toward the group', () => {
    const found = reported(past(outages.slice(1)), current({ t: together('aP') }));
    expect(found.facts).toEqual(['these tests failed together in 3 runs']);
    expect(found.groups).toEqual([]);
  });

  test('the fact shows the numbers of the group item, also when the history holds this run', () => {
    const now = current({ t: together('aP') });
    const held = mergeHistories([past(outages.slice(1)), recordOnly(now[0] as NewRecord, 1)]);
    const found = reported(held, now);
    expect(found.groups).toEqual([[5, 3]]);
    expect(found.facts[0]).toBe('in a group of 5 tests that failed together in 3 runs');
  });
});
