// One history: a scenario, a shape and a seed. Reports to disk, checked, read with the project's
// reader into records, deleted, and then the detector's answer. Run as a program, it takes one
// JSON argument.
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from '../../packages/core/dist/analyze/analyze.js';
import { readSettings } from '../../packages/core/dist/analyze/settings.js';
import { readReports } from '../../packages/node/dist/index.js';
import { measure } from '../lib/measure.mjs';
import { historyOf, recordOf } from '../lib/records.mjs';
import { checkReports } from './check.mjs';
import { burstAt, failingAt, planOf, xmlOf } from './generate.mjs';
import { SCENARIOS } from './table.mjs';

const nameOf = (id) => JSON.parse(id)[2];

/**
 * For each rate, how many draws failed and how many there were, to hold them against the rate.
 * Each draw counts once over the shapes: the first run of each commit in (a), and the second run
 * in (c). Shape (b) has no draw of its own. A scenario with the draws of another one counts only
 * what differs.
 */
export function sharesOf(plan) {
  const counts = {};
  if (plan.shape === 'b') return counts;
  const { drawsAs, group, bursts } = plan.scenario;
  const add = (key, failed) => {
    counts[key] ??= [0, 0];
    counts[key][0] += failed ? 1 : 0;
    counts[key][1]++;
  };
  const members = plan.roles.flatMap((role, i) => (role.group && !role.rate ? [i] : []));
  plan.records.forEach((record, at) => {
    if (plan.shape === 'c' && record.draw === 1) return;
    const factor = burstAt(plan, at + 1);
    if (bursts) add(`burst ${bursts.chance}`, factor > 1);
    if (drawsAs && factor === 1) return;
    const failing = failingAt(plan, at + 1);
    plan.roles.forEach((role, i) => {
      if (role.rate !== undefined && !role.group) {
        add(`alone ${Math.min(1, role.rate * factor)}`, failing.has(i));
      }
    });
    if (group)
      add(
        `group ${group.rate}`,
        members.some((i) => failing.has(i)),
      );
  });
  return counts;
}

export async function runCell({ scenario, shape, seed, out, recordsOnly, settings }) {
  const name = `${scenario.name}-${shape}-${seed}`;
  const plan = planOf(scenario, seed, shape);
  const length = plan.records.length;
  const folder = join(resolve(out), 'xml', name);
  mkdirSync(folder, { recursive: true });
  const xml = createHash('sha256');
  const files = plan.records.map((_, at) => {
    const file = join(folder, `rec-${String(at + 1).padStart(3, '0')}.xml`);
    const text = xmlOf(plan, failingAt(plan, at + 1));
    xml.update(text);
    writeFileSync(file, text);
    return file;
  });
  checkReports(folder, scenario, seed, shape, length);

  const made = [];
  const records = createHash('sha256');
  for (const [index, file] of files.entries()) {
    const { job } = await readReports([file], { checkoutDir: folder, rules: [] });
    if (job.rejected.length > 0) throw new Error(job.rejected[0].message);
    const one = recordOf(job, { ...plan.records[index], seed, index }, folder);
    records.update(`${JSON.stringify(one)}\n`);
    made.push(one);
  }
  rmSync(folder, { recursive: true, force: true });

  const result = {
    scenario: scenario.name,
    shape,
    seed,
    xml: xml.digest('hex'),
    records: records.digest('hex'),
    shares: sharesOf(plan),
  };
  if (!recordsOnly) Object.assign(result, detected(plan, made, readSettings(settings)));
  mkdirSync(join(resolve(out), 'cells'), { recursive: true });
  writeFileSync(join(resolve(out), 'cells', `${name}.json`), `${JSON.stringify(result)}\n`);
  return result;
}

/** What the detector says of one history. It sees records only. */
function detected(plan, made, settings) {
  const history = historyOf(made);
  const { rows, first } = measure(history, [made.length], settings);
  const status = new Map(rows.map((row) => [row.test, row.status]));
  // A test that never failed is stable or has too few results, and nothing else is kept of it.
  const tests = first
    .filter((found) => found.failed !== '')
    .map(({ test, ...when }) => ({ name: test, status: status.get(test), ...when }));
  // An item is a group or a cluster, and no test is in two of them (design).
  const { groups, clusters } = analyze(history, { settings });
  const items = [...groups, ...clusters].map((item) => item.tests.map(nameOf));
  let verdicts = {};
  if (plan.breakAt !== null) {
    const at = plan.records.findIndex((record) => record.commit === plan.breakAt);
    const report = analyze(historyOf(made.slice(0, at)), { current: [made[at]], settings });
    verdicts = Object.fromEntries(report.failures.map((f) => [nameOf(f.id), f.verdict]));
  }
  return { tests, items, verdicts };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { scenario, ...cell } = JSON.parse(process.argv[2]);
  await runCell({ ...cell, scenario: SCENARIOS.find((s) => s.name === scenario) });
}
