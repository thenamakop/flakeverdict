// The answer to "is this my change?" for each failure of the current run (design 4.7).
import type { History } from '../history/format.js';
import { type Alias, mergeHistories, recordOnly } from '../history/merge.js';
import { allIterations, isFailure, type NewRecord, type RunRecord } from '../history/record.js';
import { compare } from '../ingest/normalize.js';
import { type StoredFingerprint, sameFailure } from './fingerprint.js';
import type { TestGroup } from './groups.js';
import { isNearTotal, type MassFailure, massFailures } from './mass.js';
import { type Observed, observe, type Seen } from './observe.js';
import type { Settings } from './settings.js';
import { statuses, statusOf, type TestStatus } from './status.js';

export type VerdictCode =
  | 'transient-mass-failure'
  | 'flaky-on-this-commit'
  | 'already-failing'
  | 'unsettled-mass-failure'
  | 'flaky-history'
  | 'new';

export interface Verdict {
  id: string;
  verdict: VerdictCode;
  text: string;
  /** Counts from history. They never say what the cause is. */
  facts: string[];
}

/** A failure that gets no verdict (design 4.7). */
export interface Unjudged {
  id: string;
  reason: 'ambiguous' | 'colliding';
  /** The results of this run that share the id (design 1.5). */
  results: number;
}

export interface VerdictOptions {
  settings: Settings;
  aliases?: readonly Alias[];
  /** The name of the default branch. */
  branch?: string;
  pullRequest?: boolean;
}

const counted = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

/** `seen`: the latest failure on the branch is the same one. The verdict stays, not the words. */
function textOf(
  verdict: VerdictCode,
  { branch, pullRequest, seen }: { branch: string; pullRequest: boolean; seen: boolean },
): string {
  switch (verdict) {
    case 'transient-mass-failure':
      return 'failed together, passed on re-run: an outage or an intermittent fault; this change is not ruled out';
    case 'flaky-on-this-commit':
      return 'flaky on this commit';
    case 'already-failing':
      return `already failing on ${branch}`;
    case 'unsettled-mass-failure':
      return 'unsettled mass failure: a real break or an outage; re-run to tell';
    case 'flaky-history':
      return 'failing here, has a flaky history';
    case 'new':
      if (seen) return `failed on ${branch} before with the same failure`;
      return pullRequest ? 'new failure on this PR' : 'new failure';
  }
}

export interface Judged {
  verdicts: Verdict[];
  unjudged: Unjudged[];
  /** Of the history and the current run together, and what they were worked out from. */
  massFailures: MassFailure[];
  /** Not the results themselves: they are large, and `analyze` goes on to read its own. */
  observed: Pick<Observed, 'records' | 'ambiguous' | 'collisions'>;
  /**
   * The tests whose verdict a group may explain: they failed together, in a mass failure that is
   * not near-total, and passed again. Their first fact is the one a group replaces.
   */
  mayBeGrouped: Set<string>;
  /** What was counted: runs, or iterations of `rerun`. */
  unit: 'run' | 'iteration';
}

/**
 * Says of a verdict that its test is of a group (design 4.7). The groups are those of the report,
 * so that the fact and the group item show the same numbers.
 */
export function withGroups(
  { verdicts, mayBeGrouped, unit }: Judged,
  groups: readonly TestGroup[],
): Verdict[] {
  const groupOf = new Map(
    groups.flatMap((group) => group.tests.map((test) => [test, group] as const)),
  );
  return verdicts.map((one) => {
    const group = mayBeGrouped.has(one.id) ? groupOf.get(one.id) : undefined;
    if (!group) return one;
    const runs = counted(group.runs, unit);
    const fact = `in a group of ${group.tests.length} tests that failed together in ${runs}`;
    return { ...one, facts: [fact, ...one.facts.slice(1)] };
  });
}

/** `history` is the trusted history. `current` holds the records of this workflow run. */
export function verdicts(
  history: History,
  current: readonly NewRecord[],
  options: VerdictOptions,
): Judged {
  const { settings, aliases = [], branch = 'the default branch', pullRequest = false } = options;
  const runIds = new Set(current.map(({ record }) => record.key.runId));
  const own = (record: RunRecord) => runIds.has(record.key.runId);
  // The counts are of what is judged against, so the word for them is too.
  const unit = allIterations(history.records.filter((r) => !own(r))) ? 'iteration' : 'run';
  // A run that the history has already passed by (design 8.5) is still judged, so no cutoff.
  const all = mergeHistories([
    { ...history, cutoff: null },
    ...current.map((r) => recordOnly(r, history.generation)),
  ]);
  const observed = observe(all, aliases);
  const mass = massFailures(observed, settings, runIds);
  // The run being judged is not part of what it is judged against.
  const before = statuses(
    { ...history, records: history.records.filter((r) => !own(r)) },
    { settings, aliases },
  );
  const past = new Map(before.tests.map((t) => [t.id, t]));
  const together = new Map<number, MassFailure>(mass.list.map((m) => [m.at, m]));

  const result: Judged = {
    verdicts: [],
    unjudged: [],
    massFailures: mass.list,
    observed: {
      records: observed.records,
      ambiguous: observed.ambiguous,
      collisions: observed.collisions,
    },
    mayBeGrouped: new Set(),
    unit,
  };
  // An ambiguous row is in nobody's results, so its failures are counted from the records.
  const rows = new Map<string, { results: number; failed: boolean }>();
  for (const { record, list } of current) {
    if (record.tests.kind === 'none') continue;
    for (const row of record.tests.rows) {
      if (row.kind !== 'ambiguous') continue;
      const id = observed.current(list[row.test] as string);
      const before = rows.get(id) ?? { results: 0, failed: false };
      rows.set(id, {
        results: before.results + row.outcomes.length,
        failed: before.failed || row.outcomes.some(isFailure),
      });
    }
  }

  for (const [id, seen] of [...observed.tests].sort(([a], [b]) => compare(a, b))) {
    const mine = seen.filter((s) => own(observed.records[s.at] as RunRecord));
    const failed = mine.filter((s) => s.attempts.some(isFailure));
    if (failed.length === 0 && !rows.get(id)?.failed) continue;
    const results = mine.length + (rows.get(id)?.results ?? 0);
    if (observed.ambiguous.has(id)) {
      result.unjudged.push({ id, reason: 'ambiguous', results });
      continue;
    }
    if (observed.collisions.length > 0) {
      result.unjudged.push({ id, reason: 'colliding', results });
      continue;
    }

    const state = (at: number) => together.get(at)?.states.get(id);
    // Failures that an outage explains are not compared.
    const open = failed.filter((s) => state(s.at) !== 'transient');
    const printsOf = (s: Seen): StoredFingerprint[] => {
      const rules = (observed.records[s.at] as RunRecord).fingerprintRules;
      return s.attempts.filter(isFailure).map((a) => ({ fingerprint: a.fingerprint, rules }));
    };
    const failures = open.flatMap(printsOf);
    const known: TestStatus | undefined = past.get(id);
    // The latest failure on the branch. The second line of R2 weakens no verdict (design 4.7), so
    // a failure that only it leaves out of the sample is still that failure.
    const latest = seen.findLast(
      (s) => !own(observed.records[s.at] as RunRecord) && s.attempts.some(isFailure),
    );
    const leftOut = latest && together.get(latest.at)?.surge && state(latest.at) !== 'transient';
    const onBranch = leftOut ? printsOf(latest)[0] : known?.lastFailure;
    const allMatch = (candidates: readonly StoredFingerprint[]): boolean =>
      failures.length > 0 && failures.every((f) => candidates.some((c) => sameFailure(f, c)));
    const lastMatches = allMatch(onBranch ? [onBranch] : []);
    const flakyMatches = allMatch(known?.evidence?.fingerprints ?? []);
    /** Why these can't be told apart from the current failures, or null if they can (7.2). */
    const unknown = (candidates: readonly StoredFingerprint[]): string | null => {
      const textless = (f: StoredFingerprint) => f.fingerprint === null;
      if (failures.some(textless) || candidates.every(textless)) return 'a failure has no text';
      return failures.every((f) => candidates.some((c) => c.rules === f.rules))
        ? null
        : 'the fingerprints were made by different rules';
    };
    const flakyHere = () =>
      statusOf(id, mine, observed, settings, [], (at) => mass.stateAt(at, id)).evidence !== null;

    const verdict = ((): VerdictCode => {
      if (open.length === 0) return 'transient-mass-failure';
      if (flakyHere()) return 'flaky-on-this-commit';
      if (known?.status === 'broken' && lastMatches) return 'already-failing';
      // Only for the first line of R2 (design 4.7).
      if (open.some((s) => state(s.at) === 'unsettled' && !together.get(s.at)?.surge)) {
        return 'unsettled-mass-failure';
      }
      return flakyMatches ? 'flaky-history' : 'new';
    })();

    const facts: string[] = [];
    if (verdict === 'transient-mass-failure') {
      const outOfMany = failed.some((s) => {
        const m = together.get(s.at);
        return m !== undefined && !isNearTotal(m, settings);
      });
      if (outOfMany) result.mayBeGrouped.add(id);
      const most = Math.max(...failed.map((s) => together.get(s.at)?.togetherRuns ?? 1));
      facts.push(`these tests failed together in ${counted(most, unit)}`);
    }
    // A failure that only the second line of R2 puts in a mass failure, and that has not passed.
    const surges = open.flatMap((s) => {
      const m = together.get(s.at);
      return m?.surge && m.states.has(id) ? [m.states.size] : [];
    });
    if (surges.length > 0) {
      const most = Math.max(...surges);
      facts.push(`${most} tests failed together, far more than usual: a real break or an outage`);
    }
    if (known && verdict === 'new') {
      if (known.status === 'broken' && !lastMatches) {
        const why = unknown(onBranch ? [onBranch] : []);
        facts.push(
          why === null
            ? `already failing on ${branch} with a different failure`
            : `already failing on ${branch}; unknown whether with the same failure: ${why}`,
        );
      } else if (known.evidence && !flakyMatches) {
        const why = unknown(known.evidence.fingerprints);
        facts.push(
          why === null
            ? 'flaky before, but with a different failure'
            : `flaky before; unknown whether with the same failure: ${why}`,
        );
      } else if (known.status === 'suspect') {
        facts.push(`suspect on ${branch}: ${known.streaks} separate failure streaks`);
      }
    }
    if (known && known.failures > 0) {
      const same = lastMatches || flakyMatches ? ', same failure fingerprint' : '';
      const total = known.passes + known.failures;
      facts.push(`failed ${known.failures} of ${counted(total, unit)} on ${branch}${same}`);
    }
    result.verdicts.push({
      id,
      verdict,
      text: textOf(verdict, { branch, pullRequest, seen: lastMatches }),
      facts,
    });
  }
  return result;
}
