// The draws and the reports of one history. Everything comes from the seed. A report holds names
// and outcomes only, so nothing that reads it learns what a test is.
import { shapes } from '../lib/schedule.mjs';
import { RECORDS, rolesOf } from './table.mjs';

// FNV-1a with a final mix, as in the other benchmark.
export function hash(text) {
  let h = 0x811c9dc5;
  for (const byte of Buffer.from(text)) h = Math.imul(h ^ byte, 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

const unit = (text) => hash(text) / 2 ** 32;
/** A whole number from `low` to `high`, both included. */
const between = (low, high, text) => low + Math.floor(unit(text) * (high - low + 1));
/** `items` in an order drawn from `text`. */
const shuffled = (items, text) =>
  items
    .map((item) => [hash(`${text}:${item}`), item])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .map(([, item]) => item);

function outagesOf(scenario, key, roles, sizes, records) {
  const spec = scenario.outages;
  const last = records.length;
  const found = [];
  // The second runs of commits that leave room for the next record.
  const seconds = records.flatMap((r, i) =>
    r.draw === 2 && i + 1 >= spec.from[0] && i + 1 < last ? [i + 1] : [],
  );
  for (let j = 0; j < spec.count; j++) {
    for (let attempt = 0; ; attempt++) {
      if (attempt === 1000) throw new Error(`${scenario.name}: outage ${j} does not fit`);
      const at = `${key}:outage:${j}:${attempt}`;
      const service = between(0, sizes.length - 1, `${at}:service`);
      const length = between(spec.length[0], spec.length[1], `${at}:length`);
      const space = length + (spec.tail ? 1 : 0);
      const latest = spec.from[1] ?? last + 1 - space;
      // A shape without second runs has any record to start on.
      const start =
        spec.secondRun && seconds.length > 0
          ? seconds[between(0, seconds.length - 1, `${at}:start`)]
          : between(spec.from[0], latest, `${at}:start`);
      const clear = found.every(
        (other) => start > other.start + other.length || other.start > start + length,
      );
      if (!clear) continue;
      const own = roles.flatMap((role, i) => (role.service === service ? [i] : []));
      const k = between(Math.ceil(spec.share * own.length - 1e-9), own.length, `${at}:k`);
      const members = shuffled(own, `${at}:pick`).slice(0, k);
      found.push({ start, length, service, members, tail: members.slice(0, spec.tail ?? 0) });
      break;
    }
  }
  return found;
}

/** What one seed gives a scenario in a shape: names, roles, outages and the break. */
export function planOf(scenario, seed, shape, length = scenario.records ?? RECORDS) {
  const key = `${seed}:${scenario.drawsAs ?? scenario.name}`;
  const records = shapes(length)[shape];
  const spec = scenario.outages;
  const sizes = !spec
    ? []
    : spec.sizeRange
      ? [between(spec.sizeRange[0], spec.sizeRange[1], `${key}:size`)]
      : spec.services;
  const roles = rolesOf(scenario, sizes);
  const order = shuffled([...roles.keys()], `${key}:name`);
  const names = Array(roles.length);
  order.forEach((index, place) => {
    names[index] = `t${String(place + 1).padStart(4, '0')}`;
  });
  const outages = spec ? outagesOf(scenario, key, roles, sizes, records) : [];
  const at = scenario.breaks?.at;
  const breakAt = at ? between(at[0], at[1], `${key}:break`) : null;
  return { scenario, key, seed, shape, records, roles, order, names, outages, breakAt };
}

/** The group tests that fail when the group does: all, or for a fuzzy group a share drawn anew. */
function ofGroup(plan, commit, draw) {
  const { size, share } = plan.scenario.group;
  const members = plan.roles.flatMap((role, i) => (role.group ? [i] : []));
  if (share === 1) return members;
  const at = `${plan.key}:${commit}:${draw}`;
  const k = between(Math.ceil(share * size - 1e-9), size, `${at}:share`);
  return shuffled(members, `${at}:pick`).slice(0, k);
}

/** How many times as high every rate is in the record at `position`: 1 outside a burst. */
export function burstAt({ scenario: { bursts }, key, records }, position) {
  const { commit, draw } = records[position - 1];
  return bursts && unit(`${key}:${commit}:${draw}:burst`) < bursts.chance ? bursts.factor : 1;
}

/** The places of the tests that fail in the record at `position`, counted from 1. */
export function failingAt(plan, position) {
  const { scenario, key, roles, breakAt } = plan;
  const { commit, draw } = plan.records[position - 1];
  const at = `${key}:${commit}:${draw}`;
  const { group, breaks } = scenario;
  const burst = burstAt(plan, position);
  const failing = new Set();
  const broken =
    breakAt !== null &&
    commit >= breakAt &&
    (breaks.fixedAfter === null || commit < breakAt + breaks.fixedAfter);
  roles.forEach((role, i) => {
    if (role.rate !== undefined && unit(`${at}:test:${i}`) < role.rate * burst) failing.add(i);
    if (role.broken && broken) failing.add(i);
  });
  if (group && unit(`${at}:group`) < group.rate) {
    for (const i of ofGroup(plan, commit, draw)) failing.add(i);
  }
  for (const { start, length, members, tail } of plan.outages) {
    if (position >= start && position < start + length) {
      for (const i of members) failing.add(i);
    }
    if (position === start + length) for (const i of tail) failing.add(i);
  }
  return failing;
}

/** The report of one record: one suite, every test, one failure text, in the order of names. */
export function xmlOf(plan, failing) {
  const cases = plan.order.map((index) => {
    const open = `    <testcase classname="suite" name="${plan.names[index]}"`;
    return failing.has(index)
      ? `${open}><failure message="failed">failed</failure></testcase>`
      : `${open}/>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<testsuites>',
    '  <testsuite name="suite">',
    ...cases,
    '  </testsuite>',
    '</testsuites>',
    '',
  ].join('\n');
}
