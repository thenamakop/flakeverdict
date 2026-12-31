// Which report `gate -- <command>` may count: one that the command wrote, also when the system
// clock went back while it ran (design 11.2).
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** File times are coarse, so a difference up to this says nothing about the clock. */
export const SLACK_MS = 50;

/** What a report file looks like. A write changes at least one of these. */
export interface Stamp {
  mtimeMs: number;
  ctimeMs: number;
  size: number;
  ino: number;
}

export interface Moment {
  /** As the file system writes it. Its clock can lag behind the clock of the process. */
  file: number;
  /** Of the monotonic clock, which no one can set. */
  steady: number;
}

export function moment(): Moment {
  const folder = mkdtempSync(join(tmpdir(), 'flakeverdict-gate-'));
  try {
    const mark = join(folder, 'mark');
    writeFileSync(mark, '');
    const steady = performance.now();
    return { file: statSync(mark).mtimeMs, steady };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** How far the file system's clock went back between two moments, in ms. */
export const wentBack = (start: Moment, end: Moment): number =>
  end.steady - start.steady - (end.file - start.file);

/** `before` is the report as it was when the command started, if it was there. */
export function isWritten(
  report: Stamp,
  before: Stamp | undefined,
  startedAt: number,
  back: number,
): boolean {
  const same =
    before !== undefined &&
    (['mtimeMs', 'ctimeMs', 'size', 'ino'] as const).every((key) => before[key] === report[key]);
  if (same) return false;
  if (report.mtimeMs >= startedAt) return true;
  return back > SLACK_MS && report.mtimeMs >= startedAt - back - SLACK_MS;
}
