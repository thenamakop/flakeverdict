// `flakeverdict gate`: known flaky tests stop blocking a build, and a red build never turns green
// without proof (design 9.6 and 11.2, ADR 0011). The decision itself is in the core.
import { appendFileSync, statSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { gate, type ReportedFailure, type Span, shortId, testsFailed } from '@flakeverdict/core';
import {
  baseCommit,
  emptyHistory,
  failureLines,
  fallback,
  findReports,
  gather,
  headline,
  judgeGate,
  loadHistory,
  localJobKey,
  missingFiles,
  notYetMerged,
  projectRoot,
  readTrusted,
  summaryList,
  today,
  UsageError,
} from '@flakeverdict/node';
import { COMMON, DIALECTS, FORMATS, numberOf, oneOf } from './common.js';
import { isWritten, moment, wentBack } from './fresh.js';
import { afterCommand, asText, emit, emitJson, inMarkdown, inTerminal, note } from './output.js';
import { commandLine, couldNotStart, onStop, type Running, run } from './run.js';

const OPTIONS = {
  ...COMMON,
  'runner-exit': { type: 'string' },
  'started-at': { type: 'string' },
  base: { type: 'string' },
  'fail-on-new-flaky': { type: 'boolean', default: false },
  history: { type: 'string' },
  dialect: { type: 'string' },
  'max-tests': { type: 'string' },
  out: { type: 'string' },
} as const;

/** With a zone, because a time without one is read as another time on another machine. */
const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/i;

function timeOf(text: string): number {
  const time = ISO_TIME.test(text) ? Date.parse(text) : Number.NaN;
  if (Number.isNaN(time)) {
    throw new UsageError('--started-at must be an ISO time with a zone, as 2026-01-31T12:00:00Z');
  }
  return time;
}

interface Ran {
  /** Null when a signal ended it. */
  code: number | null;
  startedAt: number;
  /** Whether the command wrote this report. */
  written: (file: string) => boolean;
}

/** Runs the command of the user. Null when it never started; 130 when the user stopped it. */
async function runTests(
  command: string,
  reports: readonly string[],
): Promise<Ran | 'not-started' | 'stopped'> {
  // The reports as they are now, to tell a file that the command wrote from one that it left.
  const before = new Map(findReports(reports).map((file) => [file, statSync(file)]));
  const start = moment();
  let running: Running | null = null;
  const stopping = onStop(() => running?.kill());
  try {
    running = run(command, { output: 'inherit' });
    const finished = await running.done;
    const back = wentBack(start, moment());
    afterCommand();
    if (stopping.stopped()) return 'stopped';
    if (couldNotStart(command, finished)) {
      note(
        `could not start the command: ${finished.error ?? `${command} (exit ${finished.code})`}`,
      );
      return 'not-started';
    }
    const written = (file: string) => isWritten(statSync(file), before.get(file), start.file, back);
    return { code: finished.code, startedAt: start.file, written };
  } finally {
    stopping.off();
  }
}

export async function gateCommand(args: string[]): Promise<number> {
  const end = args.indexOf('--');
  const before = args.slice(0, end < 0 ? args.length : end);
  // parseArgs reads a value that starts with `-` as another option.
  const exit = before.indexOf('--runner-exit');
  if (exit >= 0 && /^-\d+$/.test(before[exit + 1] ?? '')) {
    before.splice(exit, 2, `--runner-exit=${before[exit + 1]}`);
  }
  const words = end < 0 ? null : args.slice(end + 1);
  const { values, positionals } = parseArgs({
    args: before,
    allowPositionals: true,
    options: OPTIONS,
  });

  const format = oneOf(values.format, FORMATS, '--format') ?? 'table';
  const dialect = oneOf(values.dialect, DIALECTS, '--dialect');
  const maxTests = numberOf(values['max-tests'], '--max-tests', { whole: true });
  const given = values['runner-exit'];
  // PowerShell shows the code of a crashed process as a negative number.
  if (given !== undefined && !/^-?\d+$/.test(given)) {
    throw new UsageError('--runner-exit must be the exit code of the test command, such as 1');
  }
  if (words?.every((word) => word.trim() === '')) {
    throw new UsageError('put the test command after --');
  }
  if (words && (given !== undefined || values['started-at'] !== undefined)) {
    throw new UsageError('--runner-exit and --started-at are for results that gate did not run');
  }
  if (positionals.length === 0) {
    throw new UsageError('give the report files before --, as gate reports/*.xml -- <command>');
  }
  const command = words && commandLine(words);
  let startedAt = values['started-at'] === undefined ? null : timeOf(values['started-at']);

  // The commit and its files are fixed before the tests run.
  const root = projectRoot();
  const base = baseCommit(values.base, note);
  const trusted = readTrusted(root, base);

  let exitCode = given === undefined ? null : Number(given);
  let written: Ran['written'] | undefined;
  if (command !== null) {
    const ran = await runTests(command, positionals);
    if (ran === 'stopped') return 130;
    if (ran === 'not-started') return 2;
    ({ code: exitCode, startedAt, written } = ran);
  }
  const known = command !== null || given !== undefined;
  // From here on, an error of flakeverdict ends with the runner's own code.
  fallback.code = gate({
    runner: !known ? 'unknown' : exitCode === 0 ? 'passed' : 'other',
    report: 'missing',
    failures: 'none',
    newFlaky: false,
    toolError: true,
    exitCode,
  }).code;
  process.exitCode = fallback.code;

  const { config } = trusted;
  const options = { dialect, maxTests, checkoutDir: root, rules: config.rules };
  const reports = await gather(positionals, startedAt, options, written);
  const { read } = reports;
  const day = today();
  const judged = judgeGate(reports, {
    trusted,
    today: day,
    failOnNewFlaky: values['fail-on-new-flaky'],
    checkoutDir: root,
    history: () => {
      const stored = values.history ? loadHistory(values.history, config.generation) : null;
      if (stored?.problem) note(`history not used: ${stored.problem}`);
      return stored?.history ?? emptyHistory(localJobKey(), config.generation);
    },
    runner: (dialects) =>
      !known
        ? 'unknown'
        : exitCode === 0
          ? 'passed'
          : exitCode !== null && testsFailed(exitCode, dialects)
            ? 'tests'
            : 'other',
    exitCode,
  });
  const { decision, matched, problems, verdicts, flaky } = judged;
  process.exitCode = decision.code;

  const lines: Span[][] = [...reports.lines];
  if (!known && missingFiles(positionals).length > 0) {
    lines.push(["no test command was run; in PowerShell write '--'"]);
  }
  const unmerged = read && base !== null ? notYetMerged(root, read, trusted, day) : null;
  lines.push(...failureLines(judged, read, unmerged));
  const red = matched.length + problems.length > 0;
  if (trusted.problem) {
    lines.push([
      'quarantine could not be read, so it was treated as empty: ',
      { name: trusted.problem },
    ]);
  } else if (base === null && (red || flaky.length > 0)) {
    lines.push(['quarantine was not applied; add --base <commit>']);
  }
  const main = headline(decision, {
    failures: matched.length + problems.length,
    files: read?.job.reports.length ?? 0,
    flaky,
  });
  lines.push(...main);

  if (decision.reason === 'quarantined') toSummary(main, matched);

  if (format === 'json') {
    emitJson(
      {
        result: decision.reason,
        exitCode: decision.code,
        base,
        messages: lines.map(asText),
        failures: matched.map(({ id, file, match }) => ({
          id: JSON.parse(id),
          short: shortId(id),
          file,
          quarantine: match.kind,
          verdict: verdicts.get(id)?.verdict ?? null,
        })),
        problems: problems.length,
      },
      values.out,
    );
    return decision.code;
  }
  const outcome = decision.code === 0 ? 'pass' : 'fail';
  const tail = `flakeverdict gate: ${outcome} (exit ${decision.code})`;
  const render = format === 'md' ? inMarkdown : inTerminal;
  const body = lines.map((spans) => `${render(spans)}${format === 'md' ? '  ' : ''}`);
  emit(`${[...body, tail].join('\n')}\n`, values.out);
  return decision.code;
}

/** A changed result is also written where the run is read (design 11.3). */
function toSummary(main: Span[][], matched: readonly ReportedFailure[]): void {
  const path = process.env.GITHUB_STEP_SUMMARY;
  if (!path) return;
  try {
    appendFileSync(
      path,
      `**flakeverdict gate:** ${main.map(inMarkdown).join(' ')}\n\n${summaryList(matched)}\n`,
    );
  } catch (error) {
    note(`the job summary was not written: ${(error as Error).message}`);
  }
}
