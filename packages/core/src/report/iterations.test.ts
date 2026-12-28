// The repeats of `flakeverdict rerun` are iterations, not runs (glossary). A record of `analyze`
// is a run of its own, though it is local too.
import { describe, expect, test } from 'vitest';
import { analyze } from '../analyze/analyze.js';
import type { History } from '../history/format.js';
import { mergeHistories, recordOnly } from '../history/merge.js';
import type { NewRecord, Row } from '../history/record.js';
import { madeRecord, runInfo } from '../history/testing.js';
import { renderHtml } from './html.js';
import { renderTerminal } from './terminal.js';

const failed: Row = {
  test: 0,
  kind: 'attempts',
  reported: 'failed',
  attempts: [{ outcome: 'failed', fingerprint: 'f'.repeat(64), durationMs: 1 }],
};

/** Iteration `n` of the `rerun` call `call`. The first test fails in every 4th one. */
const iteration = (call: string, n: number): NewRecord => {
  const { key } = runInfo();
  return madeRecord(
    n + (call === 'a' ? 0 : 100),
    {
      recordId: `rerun-${call}-${n}`,
      key: { ...key, runId: `rerun-${call}`, runAttempt: n },
      source: 'local',
    },
    n % 4 === 0 ? [failed] : [],
  );
};

/** A report file that `analyze` added to a history on this machine. */
const analyzed = (n: number): NewRecord => {
  const { key } = runInfo();
  const id = `analyzed-${n}`;
  return madeRecord(200 + n, {
    recordId: id,
    key: { ...key, runId: id, runAttempt: 1 },
    source: 'local',
  });
};

const calls = (call: string) => Array.from({ length: 20 }, (_, i) => iteration(call, i + 1));

const reported = (records: NewRecord[]) => {
  const [first, ...rest] = records.map((record) => recordOnly(record, 1));
  const report = analyze(mergeHistories([first as History, ...rest]));
  return { report, text: renderTerminal({ report }), page: renderHtml({ report }) };
};

const unitOfPage = (page: string): unknown =>
  JSON.parse(
    page.split('<script type="application/json" id="data">')[1]?.split('</script>')[0] ?? '',
  ).parts[0].unit;

describe('a history of one rerun call', () => {
  test('counts its 20 repeats as iterations', () => {
    const { report, text, page } = reported(calls('a'));
    expect(report.window.iterations).toBe(20);
    expect(text).toContain('history: 20 iterations');
    expect(text).toContain('failed 5 of 20 iterations');
    expect(text).not.toMatch(/\bruns?\b/);
    expect(page).toContain('20 iterations');
    expect(unitOfPage(page)).toBe('iteration');
  });
});

test('two rerun calls are 40 iterations', () => {
  const { report, text } = reported([...calls('a'), ...calls('b')]);
  expect(report.window.iterations).toBe(40);
  expect(text).toContain('history: 40 iterations');
});

test('records of analyze are runs', () => {
  const { report, text, page } = reported([analyzed(1), analyzed(2), analyzed(3)]);
  expect(report.window).not.toHaveProperty('iterations');
  expect(text).toContain('history: 3 runs');
  expect(unitOfPage(page)).toBe('run');
});

test('a mix of both reads as runs', () => {
  const { report, text } = reported([...calls('a'), analyzed(1)]);
  expect(report.window).not.toHaveProperty('iterations');
  expect(text).toContain('history: 2 runs');
  expect(text).not.toContain('iteration');
});

// Compaction keeps totals per call of `rerun`, so what is older than the window is counted in calls.
test('what was compacted away is counted in calls', () => {
  const { report } = reported(calls('a'));
  expect(
    renderTerminal({ report: { ...report, window: { ...report.window, oldRuns: 3 } } }),
  ).toContain('history: 20 iterations and 3 older rerun calls');
});

test('a report file judged against a history of rerun counts its iterations', () => {
  const history = mergeHistories(
    calls('a').map((record) => recordOnly(record, 1)) as [History, ...History[]],
  );
  const record = analyzed(1);
  record.record.tests = { ...record.record.tests, rows: [failed] } as typeof record.record.tests;
  const report = analyze(history, { current: [record] });
  expect(report.failures[0]?.facts.join('; ')).toContain('failed 5 of 20 iterations');
});
