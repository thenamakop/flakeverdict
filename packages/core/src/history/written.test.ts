// ADR 0017: what a released version wrote is read by every later one.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { analyze } from '../analyze/analyze.js';
import { readSettings } from '../analyze/settings.js';
import { formatQuarantine, parseQuarantine } from '../quarantine/file.js';
import type { Report } from '../report/model.js';
import { readHistory, writeHistory } from './format.js';

const read = (name: string): string =>
  readFileSync(new URL(`../../test/fixtures/written-by-0.1.0/${name}`, import.meta.url), 'utf8');

/** What may only change together with a deliberate change of the detection rules. */
const said = ({ window, counts, tests, failures, unjudged, ambiguous }: Report) => ({
  runs: [window.records, window.runs, window.oldRuns],
  counts,
  tests: tests.map(({ id, status, passes, failures }) => ({ id, status, passes, failures })),
  failures,
  unjudged,
  ambiguous,
});

describe.each(['full', 'rerun', 'record-only'])('%s.ndjson of 0.1.0', (name) => {
  const content = read(`${name}.ndjson`);
  const history = () => {
    const result = readHistory(content);
    if (!('history' in result)) throw new Error(result.skipped);
    return result.history;
  };

  test('is read, and written again with the same bytes', () => {
    expect(writeHistory(history())).toBe(content);
  });

  test('gives the statuses, counts and verdicts of 0.1.0', () => {
    const then = JSON.parse(read(`${name}.result.json`)) as Report;
    expect(then.tests.length).toBeGreaterThan(0);
    const now = analyze(history(), { current: [], settings: readSettings() });
    expect(said(now)).toEqual(said(then));
  });
});

test('quarantine.json of 0.1.0 gives the same entries', () => {
  const content = read('quarantine.json');
  const entries = parseQuarantine(content);
  expect(entries.map((e) => [e.id[2], e.owner, e.expiresAt])).toEqual([
    ['pays', 'sam', '2999-01-01'],
    ['totals in €', 'kim', '2999-06-30'],
  ]);
  expect(formatQuarantine(entries)).toBe(content);
});
