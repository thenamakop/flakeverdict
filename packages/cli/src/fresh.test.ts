import { describe, expect, test } from 'vitest';
import { isWritten, SLACK_MS, type Stamp, wentBack } from './fresh.js';

const stamp = (changes: Partial<Stamp> = {}): Stamp => ({
  mtimeMs: 100_000,
  ctimeMs: 100_000,
  size: 10,
  ino: 1,
  ...changes,
});
const START = 100_000;

describe('how far the clock went back', () => {
  test('is the monotonic time that the file time does not show', () => {
    const start = { file: START, steady: 5 };
    expect(wentBack(start, { file: START + 1_000, steady: 1_005 })).toBe(0);
    expect(wentBack(start, { file: START - 2_000, steady: 1_005 })).toBe(3_000);
  });
});

describe('which report the command wrote', () => {
  const before = stamp({ mtimeMs: 1, ctimeMs: 1 });

  test('a new or a changed report with a time since the start', () => {
    expect(isWritten(stamp(), undefined, START, 0)).toBe(true);
    for (const changes of [{ mtimeMs: 2 }, { ctimeMs: 2 }, { size: 9 }, { ino: 2 }]) {
      expect(isWritten(stamp(), stamp(changes), START, 0), JSON.stringify(changes)).toBe(true);
    }
  });

  test('never a report that did not change, even with a time since the start', () => {
    expect(isWritten(stamp(), stamp(), START, 0)).toBe(false);
    expect(isWritten(stamp(), stamp(), START, 10_000)).toBe(false);
  });

  test('not an old time, unpacked or copied, while the clock did not go back', () => {
    expect(isWritten(stamp({ mtimeMs: START - 1 }), undefined, START, 0)).toBe(false);
    expect(isWritten(stamp({ mtimeMs: START - 1 }), before, START, -5)).toBe(false);
  });

  test(`the clock went back only past ${SLACK_MS} ms`, () => {
    const report = stamp({ mtimeMs: START - 1 });
    expect(isWritten(report, undefined, START, SLACK_MS)).toBe(false);
    expect(isWritten(report, undefined, START, SLACK_MS + 1)).toBe(true);
  });

  test('then as far back as the clock went, and no further than the slack', () => {
    const back = 3_000;
    const border = START - back - SLACK_MS;
    expect(isWritten(stamp({ mtimeMs: border }), undefined, START, back)).toBe(true);
    expect(isWritten(stamp({ mtimeMs: border - 1 }), undefined, START, back)).toBe(false);
  });
});
