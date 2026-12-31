import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CheckError, checkReports } from './check.mjs';
import { failingAt, planOf, xmlOf } from './generate.mjs';
import { SCENARIOS } from './table.mjs';

const named = (name) => SCENARIOS.find((s) => s.name === name);
const fileOf = (folder, position) => join(folder, `rec-${String(position).padStart(3, '0')}.xml`);
const write = (folder, plan) => {
  plan.records.forEach((_, i) => {
    writeFileSync(fileOf(folder, i + 1), xmlOf(plan, failingAt(plan, i + 1)));
  });
};

let folder;
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'groups-check-'));
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

// Every kind of behaviour, at 40 records and in every shape.
const KINDS = [
  {
    name: 'test-outage',
    tests: 30,
    outages: { count: 2, length: [1, 3], from: [11, null], share: 0.7, services: [10] },
  },
  {
    name: 'test-group',
    tests: 30,
    group: { size: 8, rate: 0.3, share: 0.7, alone: { count: 2, rate: 0.3 } },
  },
  { name: 'test-break', tests: 30, breaks: { count: 5, at: [8, 12], fixedAfter: 3 } },
  { name: 'test-burst', tests: 30, own: [[10, 0.1]], bursts: { chance: 0.3, factor: 8 } },
  {
    name: 'test-tail',
    tests: 30,
    outages: { count: 1, length: [2, 2], from: [11, null], share: 0.7, services: [20], tail: 4 },
  },
  {
    name: 'test-across',
    tests: 30,
    outages: {
      count: 1,
      length: [2, 2],
      from: [11, null],
      share: 0.7,
      services: [10],
      secondRun: true,
    },
  },
  {
    name: 'test-ranged',
    tests: 40,
    outages: { count: 1, length: [1, 3], from: [1, 5], share: 0.7, sizeRange: [10, 20] },
  },
];

describe('the check', () => {
  it('passes what the generator wrote, for every kind of behaviour', () => {
    for (const scenario of KINDS) {
      for (const shape of ['a', 'b', 'c']) {
        const plan = planOf(scenario, 5, shape, 40);
        write(folder, plan);
        expect(() => checkReports(folder, scenario, 5, shape, 40)).not.toThrow();
      }
    }
  });

  it('passes a real scenario', () => {
    const plan = planOf(named('limit-tail'), 1, 'b');
    write(folder, plan);
    expect(() => checkReports(folder, named('limit-tail'), 1, 'b')).not.toThrow();
  });

  const small = KINDS[1];
  const spoil = (change) => {
    const plan = planOf(small, 5, 'b', 40);
    write(folder, plan);
    const file = fileOf(folder, 7);
    writeFileSync(file, change(readFileSync(file, 'utf8')));
    return () => checkReports(folder, small, 5, 'b', 40);
  };

  it('finds a changed outcome', () => {
    const run = spoil((xml) =>
      xml
        .replace(
          '<testcase classname="suite" name="t0001"/>',
          '<testcase classname="suite" name="t0001"><failure message="failed">failed</failure></testcase>',
        )
        .replace(/(name="t0002")><failure message="failed">failed<\/failure><\/testcase>/, '$1/>'),
    );
    expect(run).toThrow(CheckError);
    expect(run).toThrow(/record 7/);
  });

  it('finds a missing test', () => {
    expect(spoil((xml) => xml.replace(/^.*name="t0003".*\n/m, ''))).toThrow(/t0003.*missing/);
  });

  it('finds an extra test', () => {
    const extra = '    <testcase classname="suite" name="t9999"/>\n  </testsuite>';
    expect(spoil((xml) => xml.replace('  </testsuite>', extra))).toThrow(/t9999/);
  });
});
