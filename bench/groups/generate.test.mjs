import { describe, expect, it } from 'vitest';
import { failingAt, planOf, xmlOf } from './generate.mjs';
import { RECORDS, SCENARIOS } from './table.mjs';

const named = (name) => SCENARIOS.find((s) => s.name === name);
const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);
const positions = Array.from({ length: RECORDS }, (_, i) => i + 1);
const inService = (plan, service) =>
  plan.roles.flatMap((role, i) => (role.service === service ? [i] : []));

describe('scenario table', () => {
  it('holds the 48 scenarios of the design', () => {
    expect(SCENARIOS).toHaveLength(48);
    expect(new Set(SCENARIOS.map((s) => s.name)).size).toBe(48);
  });
});

describe('generator', () => {
  const small = {
    name: 'test-small',
    tests: 40,
    outages: { count: 1, length: [1, 3], from: [11, null], share: 0.7, services: [20] },
  };

  it('gives the same names and failures for one seed', () => {
    const a = planOf(small, 3, 'b');
    const b = planOf(small, 3, 'b');
    expect(xmlOf(a, failingAt(a, 12))).toBe(xmlOf(b, failingAt(b, 12)));
    expect(planOf(small, 4, 'b').names).not.toEqual(a.names);
  });

  it('puts only names and outcomes in a report', () => {
    const plan = planOf(small, 1, 'a');
    const xml = xmlOf(plan, new Set([0]));
    const cases = [...xml.matchAll(/<testcase classname="suite" name="(t\d{4})"/g)];
    expect(cases.map((c) => c[1])).toEqual([...plan.names].sort());
    expect(xml.match(/<failure /g)).toHaveLength(1);
    expect(xml).not.toMatch(/outage|flaky|stable|broken|group|service/i);
  });

  it('keeps every outage in its bounds, apart from the others', () => {
    for (const name of ['repeat-small', 'mixed-large', 'limit-small']) {
      for (const seed of SEEDS) {
        const plan = planOf(named(name), seed, 'b');
        const taken = [];
        for (const outage of plan.outages) {
          const size = inService(plan, outage.service).length;
          expect(outage.members.length).toBeGreaterThanOrEqual(Math.ceil(0.7 * size));
          expect(outage.members.length).toBeLessThanOrEqual(size);
          expect(outage.length).toBeGreaterThanOrEqual(1);
          expect(outage.length).toBeLessThanOrEqual(3);
          expect(outage.start).toBeGreaterThanOrEqual(11);
          expect(outage.start + outage.length - 1).toBeLessThanOrEqual(RECORDS);
          for (const other of taken) {
            const apart =
              outage.start > other.start + other.length ||
              other.start > outage.start + outage.length;
            expect(apart).toBe(true);
          }
          taken.push(outage);
          // The same tests fail in every record of the outage.
          for (let p = outage.start; p < outage.start + outage.length; p++) {
            const failing = failingAt(plan, p);
            expect(outage.members.every((i) => failing.has(i))).toBe(true);
          }
        }
        expect(plan.outages).toHaveLength(named(name).outages.count);
      }
    }
  });

  it('starts across-runs on the second run of a commit', () => {
    for (const seed of SEEDS) {
      for (const shape of ['b', 'c']) {
        const plan = planOf(named('across-runs'), seed, shape);
        const [outage] = plan.outages;
        expect(plan.records[outage.start - 1].draw).toBe(2);
        expect(outage.length).toBe(2);
        expect(outage.start).toBeLessThanOrEqual(199);
      }
    }
  });

  it('leaves 8 of the tests of limit-tail failing for one more record', () => {
    const plan = planOf(named('limit-tail'), 1, 'b');
    const [{ start, members, tail }] = plan.outages;
    expect(tail).toHaveLength(8);
    expect(tail.every((i) => members.includes(i))).toBe(true);
    const after = failingAt(plan, start + 2);
    const still = members.filter((i) => after.has(i));
    expect(still.sort((a, b) => a - b)).toEqual([...tail].sort((a, b) => a - b));
  });

  it('breaks at a commit from 40 to 80 and fixes ten commits later', () => {
    for (const seed of SEEDS) {
      const plan = planOf(named('break-fixed'), seed, 'a');
      expect(plan.breakAt).toBeGreaterThanOrEqual(40);
      expect(plan.breakAt).toBeLessThanOrEqual(80);
      const broken = plan.roles.findIndex((role) => role.broken);
      const failed = positions.filter((p) => failingAt(plan, p).has(broken));
      expect(failed).toEqual(Array.from({ length: 10 }, (_, i) => plan.breakAt + i));
    }
  });

  it('fails in flaky-bursts wherever flaky-large fails, with the same names', () => {
    for (const seed of SEEDS) {
      const calm = planOf(named('flaky-large'), seed, 'b');
      const bursts = planOf(named('flaky-bursts'), seed, 'b');
      expect(bursts.names).toEqual(calm.names);
      let more = 0;
      for (const p of positions) {
        const [without, within] = [failingAt(calm, p), failingAt(bursts, p)];
        expect([...without].filter((i) => !within.has(i))).toEqual([]);
        more += within.size - without.size;
      }
      expect(more).toBeGreaterThan(0);
    }
  });

  it('gives flaky-large-outage the draws of flaky-large outside its service', () => {
    const calm = planOf(named('flaky-large'), 2, 'b');
    const plan = planOf(named('flaky-large-outage'), 2, 'b');
    expect(plan.names).toEqual(calm.names);
    const service = new Set(inService(plan, 0));
    for (const p of positions) {
      const outside = [...failingAt(plan, p)].filter((i) => !service.has(i));
      expect(outside.sort()).toEqual([...failingAt(calm, p)].sort());
    }
  });
});
