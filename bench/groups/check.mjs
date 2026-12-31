// Does every report hold exactly what the seed says? It has its own copy of the hash, the order
// of names and the draws, and reads the XML without the project's reader, which is measured.
// Neither the records nor the detector use this file.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { shapes } from '../lib/schedule.mjs';
import { RECORDS, rolesOf } from './table.mjs';

export class CheckError extends Error {
  name = 'CheckError';
}

function fnv(text) {
  let h = 0x811c9dc5;
  for (const byte of Buffer.from(text)) h = Math.imul(h ^ byte, 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

const fraction = (text) => fnv(text) / 4294967296;
const pick = (low, high, text) => low + Math.floor(fraction(text) * (high - low + 1));
const earlier = (text) => (a, b) => fnv(`${text}:${a}`) - fnv(`${text}:${b}`) || a - b;
/** The first `k` of `items` in the order drawn from `text`. */
const chosen = (items, k, text) => [...items].sort(earlier(text)).slice(0, k);

function outagesOf(spec, key, roles, sizes, records) {
  const found = [];
  const secondRuns = [];
  for (let at = spec.from[0]; at < records.length; at++) {
    if (records[at - 1].draw === 2) secondRuns.push(at);
  }
  while (found.length < spec.count) {
    const j = found.length;
    let attempt = 0;
    for (;;) {
      const draw = (what) => `${key}:outage:${j}:${attempt}:${what}`;
      const service = pick(0, sizes.length - 1, draw('service'));
      const length = pick(spec.length[0], spec.length[1], draw('length'));
      const room = records.length + 1 - length - (spec.tail ? 1 : 0);
      const start =
        spec.secondRun && secondRuns.length
          ? secondRuns[pick(0, secondRuns.length - 1, draw('start'))]
          : pick(spec.from[0], spec.from[1] ?? room, draw('start'));
      const apart = found.every((o) => start - o.start > o.length || o.start - start > length);
      if (apart) {
        const members = roles.flatMap((r, i) => (r.service === service ? [i] : []));
        const k = pick(Math.ceil(members.length * spec.share - 1e-9), members.length, draw('k'));
        found.push({ start, length, failing: chosen(members, k, draw('pick')) });
        break;
      }
      attempt++;
      if (attempt > 999) throw new CheckError(`outage ${j} does not fit`);
    }
  }
  return found;
}

/** A function from a record's position to the names that must fail in it. */
function expectation(scenario, seed, shape, length) {
  const key = `${seed}:${scenario.drawsAs || scenario.name}`;
  const records = shapes(length)[shape];
  const spec = scenario.outages;
  let sizes = spec?.services ?? [];
  if (spec?.sizeRange) sizes = [pick(spec.sizeRange[0], spec.sizeRange[1], `${key}:size`)];
  const roles = rolesOf(scenario, sizes);
  const places = [...roles.keys()].sort(earlier(`${key}:name`));
  const names = new Map(places.map((index, i) => [index, `t${String(i + 1).padStart(4, '0')}`]));
  const outages = spec ? outagesOf(spec, key, roles, sizes, records) : [];
  const { breaks, bursts, group } = scenario;
  const breakAt = breaks ? pick(breaks.at[0], breaks.at[1], `${key}:break`) : Infinity;
  const fixedAt = breakAt + (breaks?.fixedAfter ?? Infinity);
  const members = roles.flatMap((r, i) => (r.group ? [i] : []));

  return (position) => {
    const { commit, draw } = records[position - 1];
    const here = `${key}:${commit}:${draw}`;
    const times = bursts && fraction(`${here}:burst`) < bursts.chance ? bursts.factor : 1;
    let together = [];
    if (group && fraction(`${here}:group`) < group.rate) {
      together = members;
      if (group.share < 1) {
        const k = pick(Math.ceil(group.size * group.share - 1e-9), group.size, `${here}:share`);
        together = chosen(members, k, `${here}:pick`);
      }
    }
    const failing = new Set(together);
    roles.forEach((role, i) => {
      const alone = role.rate && fraction(`${here}:test:${i}`) < role.rate * times;
      if (alone || (role.broken && commit >= breakAt && commit < fixedAt)) failing.add(i);
    });
    for (const outage of outages) {
      const after = position - outage.start;
      if (after >= 0 && after < outage.length) for (const i of outage.failing) failing.add(i);
      if (after === outage.length) {
        for (const i of outage.failing.slice(0, spec.tail || 0)) failing.add(i);
      }
    }
    return { failing: new Set([...failing].map((i) => names.get(i))), all: [...names.values()] };
  };
}

const CASE = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;

/** Throws at the first test of a record whose report differs from what the seed says. */
export function checkReports(folder, scenario, seed, shape, length = scenario.records ?? RECORDS) {
  const expected = expectation(scenario, seed, shape, length);
  const where = (position) => `${scenario.name}, seed ${seed}, shape ${shape}, record ${position}`;
  for (let position = 1; position <= length; position++) {
    const file = join(folder, `rec-${String(position).padStart(3, '0')}.xml`);
    const found = new Map();
    for (const [, attributes, body = ''] of readFileSync(file, 'utf8').matchAll(CASE)) {
      const name = /\bname="([^"]*)"/.exec(attributes)?.[1];
      if (found.has(name)) throw new CheckError(`${name}: reported twice (${where(position)})`);
      found.set(name, /<(failure|error|skipped)\b/.test(body) ? 'failed' : 'passed');
    }
    const { failing, all } = expected(position);
    for (const name of all) {
      const wanted = failing.has(name) ? 'failed' : 'passed';
      const got = found.get(name) ?? 'missing';
      found.delete(name);
      if (got !== wanted) {
        throw new CheckError(
          `${name}: ${wanted} expected, the report says ${got} (${where(position)})`,
        );
      }
    }
    const [extra] = found.keys();
    if (extra !== undefined) {
      throw new CheckError(`${extra}: not a test of this suite (${where(position)})`);
    }
  }
}
