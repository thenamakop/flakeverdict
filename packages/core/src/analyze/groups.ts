// Tests that keep failing together are one group, named once (design 7.5). A group claims no cause
// and changes no status.
import { isFailure, type RunRecord } from '../history/record.js';
import { compare } from '../ingest/normalize.js';
import { type Cluster, clusterStarts, commonOf, within } from './clusters.js';
import { isNearTotal, type MassFailure, type MassState } from './mass.js';
import type { Settings } from './settings.js';
import type { Statuses } from './status.js';

export interface TestGroup {
  /** The first of its tests in id order. */
  id: string;
  /** Sorted by id. */
  tests: string[];
  /** Workflow runs in which at least two of them have an event. */
  runs: number;
  /** When the first of those runs started. */
  since: string;
  common: Cluster['common'];
}

export interface Groups {
  /** The most runs first, then the most tests, then the id. */
  groups: TestGroup[];
  /** The tests with enough events to be in a group, and how many of them were searched. */
  candidates: number;
  grouped: number;
}

/** What the failures of one test amount to. */
export interface Events {
  /** The workflow runs in which it has an event. */
  runs: Set<string>;
  /** Of the failures that are part of its events. */
  prints: Set<string>;
}

/** Failures that no pass has separated yet, on one system and architecture. */
interface Series {
  /** The order of the newest commit that has failed in it. */
  newest: number;
  /** The run of its first failure in a mass failure. Without one it is no event. */
  run: string | null;
  prints: string[];
}

/** One event is a series of failures with at least one in a mass failure that is not near-total. */
export function events(
  { observed, massFailures }: Pick<Statuses, 'observed' | 'massFailures'>,
  settings: Settings,
): Map<string, Events> {
  const masses = new Map<number, MassFailure>(
    massFailures.filter((m) => !isNearTotal(m, settings)).map((m) => [m.at, m]),
  );
  const found = new Map<string, Events>();
  // With no mass failure there is no event, and nothing to read.
  if (masses.size === 0) return found;
  const record = (at: number) => observed.records[at] as RunRecord;
  const order = (at: number) => {
    const sha = record(at).commit?.sha;
    return sha === undefined ? at : (observed.firstOf.get(sha) as number);
  };
  const close = (id: string, series: Series) => {
    if (series.run === null) return;
    const own = found.get(id) ?? { runs: new Set<string>(), prints: new Set<string>() };
    found.set(id, own);
    own.runs.add(series.run);
    for (const print of series.prints) own.prints.add(print);
  };

  // Only a test that failed in one of them can have an event.
  const failedInOne = new Set([...masses.values()].flatMap((mass) => [...mass.states.keys()]));
  // By record position: the system and architecture.
  const wheres = observed.records.map(({ platform }) =>
    JSON.stringify([platform.os, platform.arch]),
  );
  for (const [id, seen] of observed.tests) {
    if (observed.ambiguous.has(id) || !failedInOne.has(id)) continue;
    const open = new Map<string, Series>(); // by system and architecture
    for (const one of seen) {
      const { key } = record(one.at);
      const where = wheres[one.at] as string;
      let series = open.get(where);
      const passed = one.attempts.some((a) => a.outcome === 'passed');
      const [first] = one.attempts;
      if (first && isFailure(first)) {
        series ??= { newest: order(one.at), run: null, prints: [] };
        open.set(where, series);
        series.newest = Math.max(series.newest, order(one.at));
        if (masses.get(one.at)?.states.has(id)) series.run ??= key.runId;
        for (const a of one.attempts) {
          if (isFailure(a) && a.fingerprint !== null) series.prints.push(a.fingerprint);
        }
        // A pass on a retry ends it, whatever the commit.
        if (!passed) continue;
      } else if (!passed || !series || order(one.at) < series.newest) continue;
      close(id, series);
      open.delete(where);
    }
    for (const series of open.values()) close(id, series);
  }
  return found;
}

/**
 * The tests that the search looks at (design 7.5). Those with exactly the same runs are one class,
 * which costs one. Classes with the most tests come first, then the most runs, then the first test,
 * until their pairs pass the limit of clustering.
 */
export function searched(
  starts: ReadonlyMap<string, ReadonlySet<string>>,
  { recurringRuns, clusterPairs }: Settings,
): Map<string, ReadonlySet<string>> {
  const classes = new Map<string, { runs: ReadonlySet<string>; tests: string[] }>();
  for (const id of [...starts.keys()].sort(compare)) {
    const runs = starts.get(id) as ReadonlySet<string>;
    // Fewer runs than a link needs: it can be in no group.
    if (runs.size < recurringRuns) continue;
    const key = JSON.stringify([...runs].sort());
    const found = classes.get(key);
    if (found) found.tests.push(id);
    else classes.set(key, { runs, tests: [id] });
  }
  // Each class stands as its first test.
  const byFirst = new Map([...classes.values()].map((c) => [c.tests[0] as string, c]));
  const of = (id: string) => byFirst.get(id) as { runs: ReadonlySet<string>; tests: string[] };
  const kept = within(
    new Map([...byFirst].map(([id, { runs }]) => [id, runs])),
    (a, b) =>
      of(b).tests.length - of(a).tests.length || of(b).runs.size - of(a).runs.size || compare(a, b),
    clusterPairs,
  );
  return new Map(
    [...kept].flatMap(([first, runs]) => of(first).tests.map((id) => [id, runs] as const)),
  );
}

/** The groups of one history. */
export function groupsOf(
  result: Pick<Statuses, 'observed' | 'massFailures'>,
  settings: Settings,
): Groups {
  const found = events(result, settings);
  const candidates = [...found.values()].filter(
    (e) => e.runs.size >= settings.recurringRuns,
  ).length;
  const kept = searched(new Map([...found].map(([id, { runs }]) => [id, runs])), settings);
  // Linked like a cluster, on the runs with an event. A group shows no partners and no cohesion.
  const linking = { ...settings, clusterRuns: settings.recurringRuns };
  const linked = clusterStarts(kept, linking, true, false);

  // When each run started.
  const startOf = new Map<string, string>();
  for (const { key, startedAt } of result.observed.records) {
    const known = startOf.get(key.runId);
    if (known === undefined || Date.parse(startedAt) < Date.parse(known)) {
      startOf.set(key.runId, startedAt);
    }
  }
  const prints = new Map([...found].map(([id, own]) => [id, own.prints]));
  const groups = linked.clusters
    .filter(({ tests }) => tests.length >= settings.massMinFailures)
    .map(({ id, tests }): TestGroup => {
      const members = new Map<string, number>(); // by run, the tests of the group with an event
      for (const test of tests) {
        for (const run of kept.get(test) as ReadonlySet<string>) {
          members.set(run, (members.get(run) ?? 0) + 1);
        }
      }
      const shared = [...members].filter(([, count]) => count > 1).map(([run]) => run);
      const [since = ''] = shared
        .map((run) => startOf.get(run) as string)
        .sort((a, b) => Date.parse(a) - Date.parse(b) || compare(a, b));
      return { id, tests, runs: shared.length, since, common: commonOf(tests, prints) };
    })
    .sort((a, b) => b.runs - a.runs || b.tests.length - a.tests.length || compare(a.id, b.id));
  return { groups, candidates, grouped: kept.size };
}

/**
 * The mass failures, where a transient failure of a test of a group is `recurring`. Near-total
 * mass failures stay as they are.
 */
export function markRecurring(
  list: readonly MassFailure[],
  groups: readonly TestGroup[],
  settings: Settings,
): MassFailure[] {
  const members = new Set(groups.flatMap((g) => g.tests));
  return list.map((mass) => {
    if (members.size === 0 || isNearTotal(mass, settings)) return mass;
    const states = new Map(
      [...mass.states].map(([id, state]): [string, MassState] => [
        id,
        state === 'transient' && members.has(id) ? 'recurring' : state,
      ]),
    );
    return { ...mass, states };
  });
}
