// The success criteria on small made-up cells: each one can pass, and each one can fail.
import { describe, expect, it } from 'vitest';
import { judge } from './criteria.mjs';

const names = (prefix, count) => Array.from({ length: count }, (_, i) => `${prefix}${i}`);
const BREAK_AT = 50;

/** 200 outage tests, 100 that fail on their own and 60 that a commit breaks. */
const truth = {
  labels: new Map(
    [
      ...names('o', 200).map((name) => [name, { outage: true }]),
      ...names('f', 100).map((name) => [name, { alone: true }]),
      ...names('b', 60).map((name) => [name, { broken: true }]),
    ].map(([name, label]) => [
      name,
      { alone: false, shared: false, outage: false, broken: false, ...label },
    ]),
  ),
  group: null,
  services: [],
  groupRuns: 0,
  breakAt: BREAK_AT,
};

const NOTHING = { status: 'insufficient data', failed: 1, flaky: '', suspect: '', broken: '' };

/**
 * A cell in which 80 of the 100 are `flaky`, and every broken test is `broken` at the third record
 * of the break with the verdict `new`. `changes` holds what is different for single tests.
 */
function cell({ changes = {}, verdicts = {}, flaky = 80 } = {}) {
  const tests = [
    ...names('f', flaky).map((name) => ({ ...NOTHING, name, status: 'flaky', flaky: 1 })),
    ...names('b', 60).map((name) => ({
      ...NOTHING,
      name,
      status: 'broken',
      broken: BREAK_AT + 2,
    })),
  ];
  for (const [name, change] of Object.entries(changes)) {
    const found = tests.find((one) => one.name === name);
    if (found) Object.assign(found, change);
    else tests.push({ ...NOTHING, name, ...change });
  }
  return {
    tests,
    items: [],
    verdicts: { ...Object.fromEntries(names('b', 60).map((name) => [name, 'new'])), ...verdicts },
  };
}

const pair = (scenario, next, base = cell()) => ({
  scenario,
  shape: 'b',
  seed: 1,
  truth,
  base,
  next,
});

/** Which criteria fail, as `4 break-fixed b`. */
const failed = (...pairs) =>
  judge(pairs)
    .checks.filter((check) => !check.pass)
    .map(({ criterion, scenario, shape }) => `${criterion} ${scenario} ${shape}`);

describe('criterion 1: outage tests are not accused', () => {
  it('passes, and leaves the limit scenarios out', () => {
    expect(failed(pair('repeat-small', cell()))).toEqual([]);
    const accused = cell({ changes: { o1: { status: 'flaky', flaky: 9 } } });
    expect(failed(pair('limit-small', accused))).toEqual([]);
  });

  it('fails on one outage test that was flaky at any record', () => {
    const next = cell({ changes: { o7: { flaky: 9 } } });
    expect(failed(pair('repeat-small', next))).toEqual(['1 repeat-small b']);
  });

  it('fails from 1% of the outage results suspect at record 200', () => {
    const one = cell({ changes: { o1: { status: 'suspect' } } });
    expect(failed(pair('repeat-small', one))).toEqual([]);
    const two = cell({ changes: { o1: { status: 'suspect' }, o2: { status: 'suspect' } } });
    expect(failed(pair('repeat-small', two))).toEqual(['1 repeat-small b']);
  });
});

describe('criterion 3: little recall is lost', () => {
  it('allows 1 point in flaky-large and no more', () => {
    expect(failed(pair('flaky-large', cell({ flaky: 79 })))).toEqual([]);
    expect(failed(pair('flaky-large', cell({ flaky: 78 })))).toEqual(['3 flaky-large b']);
  });

  it('holds flaky-bursts against 0.1.1 in flaky-large, with 2 points', () => {
    const large = pair('flaky-large', cell());
    // 0.1.1 found fewer in bursts, which does not count.
    const bursts = (flaky) => pair('flaky-bursts', cell({ flaky }), cell({ flaky: 60 }));
    expect(failed(large, bursts(78))).toEqual([]);
    expect(failed(large, bursts(77))).toEqual(['3 flaky-bursts b']);
  });
});

describe('criterion 4: broken at the same record or one later, test by test', () => {
  const at = (record) => cell({ changes: { b33: { broken: BREAK_AT + record - 1 } } });

  it('passes one record later', () => {
    expect(failed(pair('break-fixed', at(4)))).toEqual([]);
  });

  it('fails on one single test among 59 right ones that is two records late', () => {
    expect(failed(pair('break-fixed', at(5)))).toEqual(['4 break-fixed b']);
  });

  it('fails on a test that is never broken any more, or sooner than before', () => {
    const never = cell({ changes: { b33: { broken: '' } } });
    expect(failed(pair('break-never', never))).toEqual(['4 break-never b']);
    expect(failed(pair('break-never', at(2)))).toEqual(['4 break-never b']);
  });
});

describe('criterion 8: the same verdict, test by test', () => {
  it('fails on one single test with another verdict', () => {
    const next = cell({ verdicts: { b12: 'flaky-history' } });
    expect(failed(pair('break-fixed', next))).toEqual(['8 break-fixed b']);
  });

  it('does not take the same counts for the same verdicts', () => {
    const base = cell({ verdicts: { b1: 'flaky-history' } });
    const next = cell({ verdicts: { b2: 'flaky-history' } });
    expect(failed(pair('break-never', next, base))).toEqual(['8 break-never b']);
  });
});
