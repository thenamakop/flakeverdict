import { describe, expect, it } from 'vitest';
import { binomialTails, kindOfItem, matches, scoreCell, tables, truthOf } from './score.mjs';
import { SCENARIOS } from './table.mjs';

const named = (name) => SCENARIOS.find((s) => s.name === name);
const names = (prefix, count) => Array.from({ length: count }, (_, i) => `${prefix}${i}`);

describe('items', () => {
  const group = names('g', 10);

  it('matches at exactly 20% others, and not above', () => {
    expect(matches([...names('g', 8), 'x', 'y'], group)).toBe(true);
    expect(matches([...names('g', 7), 'x', 'y'], group)).toBe(false);
  });

  it('is found with exactly 80% of the group, and not below', () => {
    const truth = { labels: new Map(), group, services: [], groupRuns: 5 };
    const cell = { tests: [], items: [names('g', 8)], verdicts: {} };
    expect(scoreCell(cell, truth).found).toBe(true);
    expect(scoreCell({ ...cell, items: [names('g', 7)] }, truth).found).toBe(false);
  });

  it('counts a small item like any other', () => {
    expect(kindOfItem(['x', 'y'], group, [])).toBe('unmatched');
    expect(kindOfItem(['g0', 'g1'], group, [])).toBe('group');
  });

  it('calls an item of one service an outage item, and a mixed one unmatched', () => {
    const service = names('s', 10);
    expect(kindOfItem([...names('s', 4), 'x'], null, [service])).toBe('outage');
    expect(kindOfItem([...names('s', 3), 'x'], null, [service])).toBe('unmatched');
  });
});

describe('one cell', () => {
  const label = (more) => ({ alone: false, shared: false, outage: false, broken: false, ...more });
  const truth = {
    labels: new Map([
      ['o1', label({ outage: true })],
      ['o2', label({ outage: true })],
      ['s1', label()],
      ['a1', label({ alone: true })],
      ['a2', label({ alone: true })],
      ['b1', label({ broken: true })],
      ['b2', label({ broken: true })],
      ['g1', label({ shared: true })],
      ['g2', label({ shared: true })],
      ['g3', label({ shared: true, alone: true })],
    ]),
    group: ['g1', 'g2', 'g3'],
    services: [],
    groupRuns: 2,
    breakAt: 50,
  };
  const test = (name, status, more = {}) => ({
    name,
    status,
    failed: 1,
    flaky: '',
    suspect: '',
    broken: '',
    ...more,
  });
  const cell = {
    tests: [
      // Called flaky at record 30 and no longer at the end.
      test('o1', 'insufficient data', { flaky: 30 }),
      test('o2', 'suspect', { suspect: 40 }),
      test('a1', 'flaky', { flaky: 12 }),
      test('a2', 'suspect', { suspect: 90 }),
      test('b1', 'broken', { broken: 53 }),
      test('b2', 'stable'),
      test('g1', 'flaky', { flaky: 20 }),
    ],
    items: [['g2', 'g1']],
    verdicts: { b1: 'new', b2: 'unsettled-mass-failure' },
  };
  const found = scoreCell(cell, truth);

  it('counts accusations at the end and at any record', () => {
    expect(found.accused.outage).toEqual({
      tests: 2,
      flaky: 0,
      suspect: 1,
      everFlaky: 1,
      everSuspect: 1,
    });
    expect(found.accused.stable).toEqual({
      tests: 1,
      flaky: 0,
      suspect: 0,
      everFlaky: 0,
      everSuspect: 0,
    });
  });

  it('counts recall of every test that fails on its own, also one of the group', () => {
    expect(found.recall).toEqual({ tests: 3, flaky: 1, either: 2 });
    expect(found.both).toEqual({ tests: 1, flaky: 0, either: 0 });
  });

  it('counts the records until broken from the first record of the break', () => {
    expect(found.broken).toEqual([4, null]);
    expect(found.verdicts).toEqual(['new', 'unsettled-mass-failure']);
  });

  it('counts the group tests named nowhere, and those called on their own', () => {
    expect(found.shared).toEqual({ tests: 3, nowhere: 1, called: 1 });
  });
});

describe('truth', () => {
  it('knows the group, its runs and the labels of a scenario', () => {
    const truth = truthOf(named('group-alone'), 1, 'b');
    expect(truth.group).toHaveLength(40);
    const both = [...truth.labels.values()].filter((l) => l.shared && l.alone);
    expect(both).toHaveLength(10);
  });

  it('knows the services that had an outage', () => {
    const truth = truthOf(named('repeat-small'), 1, 'b');
    expect(truth.services).toHaveLength(1);
    expect(truth.services[0]).toHaveLength(60);
    const hit = [...truth.labels.values()].filter((l) => l.outage);
    expect(hit.length).toBeGreaterThanOrEqual(42);
  });
});

describe('shares', () => {
  it('gives the two tails of a binomial, also for large counts', () => {
    // P(X <= 0) for n = 10, p = 0.5 is 1 / 1024.
    expect(binomialTails(0, 10, 0.5).below).toBeCloseTo(1 / 1024, 12);
    expect(binomialTails(10, 10, 0.5).above).toBeCloseTo(1 / 1024, 12);
    const large = binomialTails(10_000, 1_000_000, 0.01);
    expect(large.below).toBeGreaterThan(0.45);
    expect(large.above).toBeGreaterThan(0.45);
    expect(binomialTails(9_000, 1_000_000, 0.01).below).toBeLessThan(1e-9);
  });
});

describe('tables', () => {
  it('counts the seeds with an accused test at record 200 and at any record', () => {
    const [name] = [...truthOf(named('repeat-small'), 1, 'b').labels].find(([, l]) => l.outage);
    const once = { name, status: 'stable', failed: 1, flaky: 30, suspect: '', broken: '' };
    const cell = {
      scenario: 'repeat-small',
      shape: 'b',
      seed: 1,
      tests: [once],
      items: [],
      verdicts: {},
    };
    const made = tables([cell])['outage.md'];
    expect(made).toContain('| Seeds with one or more at record 200 | at any record |');
    expect(made).toMatch(/\| 0 of 1 \| 1 of 1 \|$/m);
  });

  it('refuses cells whose seeds are not of one group', () => {
    const cell = (seed) => ({ scenario: 'quiet', shape: 'b', seed, tests: [], items: [] });
    expect(() => tables([cell(1), cell(301)])).toThrow(/one group/);
  });
});
