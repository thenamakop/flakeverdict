// Many tests failing together in one record, or far more than usual (design 4.3 and 7.5).
import { isFailure, isIteration, type RunRecord } from '../history/record.js';
import { compare } from '../ingest/normalize.js';
import type { Observed, Seen } from './observe.js';
import type { Settings } from './settings.js';

/** `recurring` is a failure that would be transient, of a group that keeps failing together. */
export type MassState = 'transient' | 'confirmed' | 'unsettled' | 'recurring';

export interface MassFailure {
  /** The position of the record in the window. */
  at: number;
  /** Tests that passed or failed in it. */
  ran: number;
  /** By test id, in id order: the tests whose first attempt failed. */
  states: Map<string, MassState>;
  /** Workflow runs in which the same group failed together, this one included. */
  togetherRuns: number;
  /** Only the second line makes it a mass failure: far more failures than usual. */
  surge: boolean;
}

export interface MassFailures {
  /** In record order. */
  list: MassFailure[];
  /** What became of this test's failure in the record, if the record is a mass failure. */
  stateAt: (at: number, id: string) => MassState | undefined;
  /** Whether this failure counts as no result (design 4.1). No failure with a state is evidence. */
  leftOut: (at: number, id: string) => boolean;
}

/** The same group when the sets of failed tests are this similar (design 7.5). */
const SAME_GROUP = 0.6;

const passed = (s: Seen) => s.attempts.some((a) => a.outcome === 'passed');
const firstFailed = (s: Seen) => s.attempts[0] !== undefined && isFailure(s.attempts[0]);

/** What a pass can clear: the same operating system, architecture and local changes. */
const platformKey = ({ platform, localChanges }: RunRecord): string =>
  JSON.stringify([platform.os, platform.arch, localChanges?.diffHash ?? null]);

export const isNearTotal = (mass: MassFailure, settings: Settings): boolean =>
  mass.states.size / mass.ran >= settings.totalShare;

/** One record that can say how many tests usually fail. */
interface Known {
  runId: string;
  failed: number;
}

/** Records are compared only within one system, architecture, source and shard. */
const likeKey = ({ platform, source, key }: RunRecord): string =>
  JSON.stringify([platform.os, platform.arch, source, key.shard]);

/**
 * The reference records of design 4.3, by what they can be compared with, fewest failures first.
 * The records of the current run are not among them.
 */
function references(
  records: readonly RunRecord[],
  ran: readonly number[],
  failed: readonly (readonly string[])[],
  current: ReadonlySet<string>,
): Map<string, Known[]> {
  const pools = new Map<string, Known[]>();
  records.forEach((record, at) => {
    const { runId, runAttempt } = record.key;
    if (!ran[at] || runAttempt !== 1 || isIteration(record) || current.has(runId)) return;
    const key = likeKey(record);
    const pool = pools.get(key) ?? [];
    pools.set(key, pool);
    pool.push({ runId, failed: (failed[at] as readonly string[]).length });
  });
  for (const pool of pools.values()) pool.sort((a, b) => a.failed - b.failed);
  return pools;
}

/** The median of the failures in the records of other runs, or null if too few runs are known. */
function usualOf(pool: readonly Known[], runId: string, settings: Settings): number | null {
  const others = pool.filter((one) => one.runId !== runId);
  if (new Set(others.map((one) => one.runId)).size < settings.surgeKnownRuns) return null;
  const at = (i: number) => (others[i] as Known).failed;
  const half = others.length >> 1;
  return others.length % 2 ? at(half) : (at(half - 1) + at(half)) / 2;
}

/** By record position, made once: `settle` reads them for every result of every failed test. */
interface Keys {
  platforms: readonly string[];
  /** Null without a commit. */
  commits: readonly (string | null)[];
}

function keysOf(records: readonly RunRecord[]): Keys {
  const platforms = records.map(platformKey);
  const commits = records.map(({ commit }, at) =>
    commit === null || commit === undefined ? null : `${platforms[at]} ${commit.sha}`,
  );
  return { platforms, commits };
}

/** Settles each mass failure of one test by all its results. */
function settle(
  seen: readonly Seen[],
  massAt: ReadonlySet<number>,
  observed: Observed,
  { platforms, commits }: Keys,
): Map<number, 'transient' | 'confirmed' | 'unsettled'> {
  const order = (at: number) => {
    const sha = (observed.records[at] as RunRecord).commit?.sha;
    return sha === undefined ? at : (observed.firstOf.get(sha) as number);
  };
  const keyOf = (at: number) => commits[at] as string | null;
  // By environment and commit: the last pass, and how many records have failed since it. Only
  // the commits of these mass failures are asked about.
  const asked = new Set([...massAt].map(keyOf));
  const lastPass = new Map<string, number>();
  const failing = new Map<string, number>();
  for (const one of seen) {
    const key = keyOf(one.at);
    if (key === null || !asked.has(key)) continue;
    // A pass clears the earlier failures, so they confirm nothing after it. That includes a
    // failure that passed on a retry in its own record.
    if (passed(one)) {
      lastPass.set(key, one.at);
      failing.delete(key);
    } else if (one.attempts.some(isFailure)) {
      failing.set(key, (failing.get(key) ?? 0) + 1);
    }
  }

  const states = new Map<number, 'transient' | 'confirmed' | 'unsettled'>();
  seen.forEach((one, i) => {
    if (!massAt.has(one.at) || !firstFailed(one)) return;
    const key = keyOf(one.at);
    if (passed(one) || (key !== null && (lastPass.get(key) ?? -1) > one.at)) {
      states.set(one.at, 'transient');
      return;
    }
    // Another record of the same commit failed too, or a later commit did before any pass.
    let confirmed = key !== null && (failing.get(key) ?? 0) > 1;
    for (let j = i + 1; !confirmed && j < seen.length; j++) {
      const next = seen[j] as Seen;
      if (platforms[next.at] !== platforms[one.at]) continue;
      if (order(next.at) < order(one.at)) continue; // a re-run of an older commit
      if (passed(next)) break;
      confirmed = next.attempts.some(isFailure);
    }
    states.set(one.at, confirmed ? 'confirmed' : 'unsettled');
  });
  return states;
}

/** `current`: the runs whose verdicts are being worked out. They don't count in the usual. */
export function massFailures(
  observed: Observed,
  settings: Settings,
  current: ReadonlySet<string> = new Set(),
): MassFailures {
  const none: MassFailures = { list: [], stateAt: () => undefined, leftOut: () => false };
  // Colliding records add to nothing (design 2.6).
  if (observed.collisions.length > 0) return none;

  const ran = observed.records.map(() => 0);
  const failed = observed.records.map((): string[] => []);
  for (const [id, seen] of observed.tests) {
    if (observed.ambiguous.has(id)) continue;
    for (const one of seen) {
      ran[one.at] = (ran[one.at] as number) + 1;
      if (firstFailed(one)) (failed[one.at] as string[]).push(id);
    }
  }
  const pools = references(observed.records, ran, failed, current);
  const farMore = (record: RunRecord, count: number): boolean => {
    if (count < settings.surgeMinFailures) return false;
    const usual = usualOf(pools.get(likeKey(record)) ?? [], record.key.runId, settings);
    return usual !== null && count >= settings.surgeFactor * usual;
  };
  const list = observed.records.flatMap((record, at): MassFailure[] => {
    const ids = failed[at] as string[];
    const total = ran[at] as number;
    // Inside one `rerun` call the runs are planned repeats on one machine.
    // A record of `analyze` is its own run, and its run id is its record id (design 2.4).
    const planned = isIteration(record);
    if (planned) return [];
    const many = ids.length >= settings.massMinFailures && ids.length / total >= settings.massShare;
    if (!many && !farMore(record, ids.length)) return [];
    const states = new Map(ids.sort(compare).map((id): [string, MassState] => [id, 'unsettled']));
    return [{ at, ran: total, states, togetherRuns: 1, surge: !many }];
  });
  if (list.length === 0) return none;

  const massesOf = new Map<string, number[]>();
  list.forEach((mass, m) => {
    for (const id of mass.states.keys()) {
      const found = massesOf.get(id);
      if (found) found.push(m);
      else massesOf.set(id, [m]);
    }
  });
  const keys = keysOf(observed.records);
  for (const [id, masses] of massesOf) {
    const at = new Set(masses.map((m) => (list[m] as MassFailure).at));
    const states = settle(observed.tests.get(id) as Seen[], at, observed, keys);
    for (const m of masses) {
      const mass = list[m] as MassFailure;
      mass.states.set(id, states.get(mass.at) as MassState);
    }
  }

  const runOf = (m: number) =>
    (observed.records[(list[m] as MassFailure).at] as RunRecord).key.runId;
  const known = new Map<number, boolean>();
  const similar = (a: number, b: number): boolean => {
    const key = a * list.length + b;
    let same = known.get(key);
    if (same === undefined) {
      const [few, many] = [list[a], list[b]]
        .map((m) => (m as MassFailure).states)
        .sort((x, y) => x.size - y.size) as [Map<string, MassState>, Map<string, MassState>];
      let both = 0;
      for (const id of few.keys()) if (many.has(id)) both++;
      same = both / (few.size + many.size - both) >= SAME_GROUP;
      known.set(key, same);
    }
    return same;
  };
  // TODO: index the mass failures by test. Every pair is compared, which is too slow once a
  // history holds hundreds of them.
  list.forEach((mass, a) => {
    const runs = new Set(list.flatMap((_, b) => (a === b || similar(a, b) ? [runOf(b)] : [])));
    mass.togetherRuns = runs.size;
  });

  const byPosition = new Map(list.map((m) => [m.at, m.states]));
  const stateAt = (at: number, id: string) => byPosition.get(at)?.get(id);
  return {
    list,
    stateAt,
    leftOut: (at, id) => (stateAt(at, id) ?? 'confirmed') !== 'confirmed',
  };
}
