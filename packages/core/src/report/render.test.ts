import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { analyze } from '../analyze/analyze.js';
import type { Impact } from '../analyze/impact.js';
import type { History } from '../history/format.js';
import { mergeHistories, recordOnly } from '../history/merge.js';
import { madeRecord } from '../history/testing.js';
import { keyOf } from '../ingest/normalize.js';
import { type Shown, shortId } from './content.js';
import { codeSpan, cutText, forTerminal } from './escape.js';
import { renderMarkdown } from './markdown.js';
import type { Report } from './model.js';
import { renderTerminal } from './terminal.js';

// The 24 names of the design check (9.3).
const NAMES = [
  'plain name',
  '`starts with a backtick',
  'ends with a backtick`',
  '`parse` rejects <b>x</b> **bold**',
  '``` three first',
  'a ` b `` c ``` d',
  '`',
  ' space at both ends ',
  '@octocat please look',
  'see #1 and GH-1',
  '![x](https://example.com/x.png)',
  '[x](https://example.com)',
  'https://example.com',
  '<img src=x onerror=alert(1)>',
  '</code></td><h1>x</h1>',
  '# heading',
  'a | b',
  '| starts and ends |',
  'a\\|b',
  'a\\\\|b',
  'ends with a backslash\\',
  '&#95; &lt;b&gt;',
  'secret_with_underscores_1234',
  '~~~ *a* _b_',
];

const id = (name: string) => keyOf({ suite: 's', classname: 'c', name });

/** A report in which each of these tests failed in the current run. */
function failing(names: string[], message = 'boom'): Shown {
  const list = names.map(id).sort();
  const { record } = madeRecord(
    1,
    {},
    list.map((_, test) => ({
      test,
      kind: 'attempts' as const,
      // Each failure is its own, so that no group takes over the messages.
      attempts: [
        {
          outcome: 'failed' as const,
          fingerprint: test.toString(16).padStart(16, '0'),
          durationMs: 1,
        },
      ],
      reported: 'failed' as const,
    })),
    list,
  );
  const history = {
    kind: 'full' as const,
    generation: 1,
    jobKey: record.key.jobKey,
    cutoff: null,
    oldRuns: 0,
    old: new Map(),
    lists: new Map(),
    records: [],
  };
  return {
    report: analyze(history, { current: [{ record, list }] }),
    messages: new Map(list.map((test) => [test, message])),
  };
}

/** The Markdown outside code blocks and code spans: the only part that can be live. */
const live = (markdown: string) =>
  markdown.replace(/^(`{3,})text\n.*?\n\1$/gms, '').replace(/(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)/g, '');

describe('no name or message becomes active content', () => {
  const shown = failing(NAMES, '@octocat ```` ```` <img src=x> ::error::no\nsecret_value here');
  const text = renderMarkdown(shown);

  test('each of the 24 names is one code span that holds it whole', () => {
    for (const name of NAMES) {
      const full = `s > c > ${name}`;
      expect(text).toContain(codeSpan(full));
      expect(text).toContain(full);
    }
  });

  test('nothing from a report is left outside code', () => {
    expect(live(text)).not.toMatch(/@|<|#\d|!\[|\]\(|https?:/);
  });

  test('a message stays inside a block that it cannot close', () => {
    expect(text).toContain('`````text\n@octocat ```` ````');
  });

  test('no numeric character codes, so a secret stays findable', () => {
    const fences = renderMarkdown(failing(['secret_value'], 'x secret_value'));
    expect(fences.match(/secret_value/g)?.length).toBeGreaterThan(1);
    expect(fences).not.toMatch(/&#/);
  });

  test('a comment holds no message', () => {
    const comment = renderMarkdown(shown, 'comment');
    expect(comment).not.toContain('octocat ````');
    expect(comment).not.toContain('secret_value');
  });
});

describe('characters that hide or reorder text are visible', () => {
  const name = 'a\u202eb\u200bc\u001b[31m\nd\u2028';

  test('in a terminal', () => {
    expect(forTerminal(name)).toBe('a<U+202E>b<U+200B>c\\x1B[31m\\nd<U+2028>');
    const output = renderTerminal(failing([name]));
    for (const hidden of ['\u202e', '\u200b', '\u001b', '\u2028']) {
      expect(output).not.toContain(hidden);
    }
  });

  test('in Markdown', () => {
    expect(codeSpan(name)).toBe('` a<U+202E>b<U+200B>c<U+001B>[31m d<U+2028> `');
  });

  test('no line of a terminal report starts with text from the report', () => {
    const output = renderTerminal(failing(['x'], '::error::fake\n::add-mask::y'));
    expect(output.split('\n').filter((line) => line.trimStart().startsWith('::'))).toEqual([]);
  });
});

describe('the size limits of design 9.3', () => {
  test('text is cut only at a line break or a space', () => {
    expect(cutText('one two three', 9)).toEqual({ text: 'one two', cut: true });
    expect(cutText('one\ntwo three', 9)).toEqual({ text: 'one', cut: true });
    expect(cutText('secretsecret', 9)).toEqual({ text: '', cut: true });
    expect(cutText('one', 9)).toEqual({ text: 'one', cut: false });
  });

  test('one message: 2,000 characters, with a marker', () => {
    const text = renderMarkdown(failing(['x'], 'word '.repeat(1000)));
    expect(text).toContain('(truncated)');
    expect(text.length).toBeLessThan(3000);
    const solid = renderMarkdown(failing(['x'], 'y'.repeat(3000)));
    expect(solid).toContain('(message left out: too long to cut safely)');
    expect(solid).not.toContain('yyyy');
  });

  test('one name: 1,000 characters in a summary and 200 in a comment, with the short id', () => {
    const name = 'word '.repeat(150);
    const shown = failing([name]);
    expect(renderMarkdown(shown)).toContain(name.trim());
    const comment = renderMarkdown(shown, 'comment');
    expect(comment).not.toContain(name.trim());
    expect(comment).toContain(`(${shortId(id(name))})`);
  });

  const many = Array.from({ length: 2000 }, (_, i) => `test number ${i} ${'x '.repeat(200)}`);

  test('a job summary: 1,000,000 bytes, messages left out first', () => {
    const shown = failing(many.slice(0, 700), 'word '.repeat(300));
    const text = renderMarkdown(shown);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(1_000_000);
    expect(text).toContain('messages were left out');
    expect(text).not.toMatch(/and \d+ more/);
  });

  test('a comment: 60,000 characters, the rest counted', () => {
    const text = renderMarkdown(failing(many), 'comment');
    expect(text.length).toBeLessThanOrEqual(60_000);
    expect(text).toMatch(/and [\d,]+ more\n$/);
  });

  test('several reports share one heading, one limit and one count of what was left out', () => {
    const both = [failing(['first']), failing(['second'])];
    const text = renderMarkdown(both, 'summary', ['history: 1 of 15 MB, 2 runs']);
    expect(text.match(/^## flakeverdict$/gm)).toHaveLength(1);
    expect(text).toContain('## flakeverdict\n\nhistory: 1 of 15 MB, 2 runs  \n\n');
    expect(text.indexOf('first')).toBeLessThan(text.indexOf('second'));
    const long = renderMarkdown([failing(many.slice(0, 1000)), failing(many)], 'comment');
    expect(long.length).toBeLessThanOrEqual(60_000);
    expect(long.match(/and [\d,]+ more/g)).toHaveLength(1);
  });
});

test('any text stays inside its code span, and a cut text is a prefix that fits', async () => {
  const text = fc.string({
    unit: fc.constantFrom('a', ' ', '`', '|', '\n', '\r', '\u202e', '\u001b'),
  });
  await fc.assert(
    fc.property(text, fc.nat(40), (raw, max) => {
      const span = codeSpan(raw);
      const fence = /^`+/.exec(span)?.[0] ?? '';
      const inside = span.slice(fence.length, -fence.length);
      expect((inside.match(/`+/g) ?? []).every((run) => run.length < fence.length)).toBe(true);
      for (const gone of ['\n', '\r', '\u202e', '\u001b']) expect(span).not.toContain(gone);
      const cut = cutText(raw, max);
      expect(cut.text.length).toBeLessThanOrEqual(max);
      expect(raw.startsWith(cut.text)).toBe(true);
    }),
  );
});

test('a character that is not drawn is marked, so that two names can not look alike', () => {
  for (const [char, code] of [
    ['\ufe0f', 'FE0F'],
    ['\u{e0100}', 'E0100'],
    ['\u180b', '180B'],
    ['\u17b4', '17B4'],
    ['\u2800', '2800'],
    ['\u034f', '034F'],
  ] as const) {
    expect(forTerminal(`a${char}`)).toBe(`a<U+${code}>`);
    expect(codeSpan(`a${char}`)).toBe(`\` a<U+${code}> \``);
  }
});

/** A history in which `t` failed and then passed on one commit, and two other tests only passed. */
function flaky(): Report {
  const list = [id('a'), id('b'), id('t')].sort();
  const commit = { sha: 'a'.repeat(40), from: 'checkout' as const };
  const attempt = { outcome: 'failed' as const, fingerprint: 'f', durationMs: 1 };
  const failed = {
    test: list.indexOf(id('t')),
    kind: 'attempts' as const,
    attempts: [attempt],
    reported: 'failed' as const,
  };
  return analyze(
    mergeHistories([
      recordOnly(madeRecord(1, { commit }, [failed], list), 1),
      recordOnly(madeRecord(2, { commit }, [], list), 1),
    ]),
  );
}

/** That report, with what its test costs set by hand. */
function costing(impact: Partial<Impact>): Shown {
  const report = flaky();
  const full: Impact = {
    minutesPerWeek: 1,
    lostRuns: 1,
    absorbed: 0,
    notes: [],
    environments: [report.jobKey.environment],
    ...impact,
  };
  const tests = report.tests.map((t) => ({ ...t, impact: full }));
  return { report: { ...report, tests } };
}

describe('a cost that rounds to nothing', () => {
  test.each([0, 0.04])('%s minutes are under 0.1', (minutesPerWeek) => {
    const text = renderMarkdown(costing({ minutesPerWeek }));
    expect(text).toContain('under 0.1 min per week (1 lost run)');
    expect(text).not.toContain('about 0 min');
  });

  test('0.06 minutes are about 0.1', () => {
    const text = renderMarkdown(costing({ minutesPerWeek: 0.06 }));
    expect(text).toContain('about 0.1 min per week');
  });

  test('a cluster too', () => {
    const report = flaky();
    const cluster = { id: 'c', tests: [id('a'), id('b')], cohesion: 1, runs: 3 };
    const clusters = [{ ...cluster, minutesPerWeek: 0.01 }] as Report['clusters'];
    const text = renderMarkdown({ report: { ...report, clusters } });
    expect(text).toContain('3 runs, under 0.1 min per week');
  });
});

describe('lost runs that were added up over environments', () => {
  const added = ', added up over all environments';

  test('say so', () => {
    const report = flaky();
    const environments = [report.jobKey.environment, 'another'];
    const text = renderMarkdown(costing({ lostRuns: 2, environments }));
    expect(text).toContain(`about 1 min per week (2 lost runs)${added}`);
  });

  test('and where the only one is another environment', () => {
    expect(renderMarkdown(costing({ environments: ['another'] }))).toContain(added);
  });

  test('not where this environment is the only one', () => {
    expect(renderMarkdown(costing({}))).not.toContain(added);
  });
});

test('the tests without a failure can not be read as all the tests', () => {
  const report = flaky();
  expect(renderMarkdown({ report })).toContain(
    'in history: 2 tests with no failures seen; 0 of them with enough runs to call stable',
  );
  const counts = { ...report.counts, noFailureSeen: 9_900, noFailureSeenStable: 9_900 };
  expect(renderMarkdown({ report: { ...report, counts } })).toContain(
    '9,900 tests with no failures seen; 9,900 of them',
  );
});

test.each([
  [0, '### Failures from earlier attempts or retries of this run'],
  [1, '### Failures in this run'],
])('where these reports have %s failed, the failures are headed accordingly', (failed, title) => {
  const shown = { ...failing(['t']), run: { tests: 1, failed, skipped: 0 } };
  expect(renderMarkdown(shown)).toContain(title);
});

test('a noncharacter and the blank notehead are marked, because nothing draws them', () => {
  expect(forTerminal('a\u{1d159}b\ufdd0c\u{10ffff}')).toBe('a<U+1D159>b<U+FDD0>c<U+10FFFF>');
});

test('one entry that is not a test is named in the singular', () => {
  const report = flaky();
  const said = (notTests: number) =>
    renderTerminal({ report: { ...report, counts: { ...report.counts, notTests } } });
  expect(said(1)).toContain('1 entry that is not a test');
  expect(said(2)).toContain('2 entries that are not tests');
});

// A report job reads stored records. They hold how many problems there were, and not which.
describe('what a report job knows of the current run', () => {
  const problem = { runId: '1', runAttempt: 1, shard: null, count: 2, noResults: null };
  const run = { tests: 1, failed: 0, skipped: 0 };

  test('problems outside any test are counted where they can not be named', () => {
    const report = { ...flaky(), runProblems: [problem, { ...problem, runId: '2', count: 1 }] };
    expect(renderTerminal({ report, run })).toContain('3 problems outside any test');
    const named = renderTerminal({ report, run, problems: [] });
    expect(named).not.toContain('outside any test');
  });

  test('a result that shares an id is not said to be of an earlier run', () => {
    const report = { ...flaky(), ambiguous: [id('t')] };
    expect(renderTerminal({ report, run })).not.toContain('in an earlier run');
    expect(renderTerminal({ report })).toContain('in an earlier run');
    expect(renderTerminal({ report, run, ambiguous: new Map() })).toContain('in an earlier run');
  });
});

/**
 * 10 tests over 30 runs. `t0` to `t4` fail together and pass on a retry in three runs, so they are
 * a group. `t0` and `t5` also fail and pass on their own, `t1` fails once on its own and `t2`
 * three times.
 */
function withGroup(): Shown {
  const list = Array.from({ length: 10 }, (_, i) => id(`t${i}`)).sort();
  const attempt = (outcome: 'passed' | 'failed', fingerprint: string) => ({
    outcome,
    fingerprint: outcome === 'failed' ? fingerprint : null,
    durationMs: 1,
  });
  const retried = (test: number, fingerprint: string) => ({
    test,
    kind: 'attempts' as const,
    attempts: [attempt('failed', fingerprint), attempt('passed', fingerprint)],
    reported: 'passed' as const,
  });
  const rows = (n: number) => {
    if (n === 5 || n === 10 || n === 15) return [0, 1, 2, 3, 4].map((t) => retried(t, 'a'));
    if (n === 20) return [retried(0, 'b')];
    if (n === 22) return [retried(5, 'b')];
    const alone = (test: number) => ({
      test,
      kind: 'attempts' as const,
      attempts: [attempt('failed', 'b')],
      reported: 'failed' as const,
    });
    if (n === 24 || n === 27 || n === 29) return [alone(2)];
    return n === 25 ? [alone(1)] : [];
  };
  const records = Array.from({ length: 30 }, (_, n) => {
    const key = { ...madeRecord(0).record.key, runId: String(n) };
    const changes = { key, commit: { sha: `c${n}`, from: 'checkout' as const } };
    return recordOnly(madeRecord(n, changes, rows(n), list), 1);
  });
  return { report: analyze(mergeHistories(records as [History, ...History[]])) };
}

/** The lines of one section of a terminal report. */
function sectionOf(lines: string[], title: string): string[] {
  const from = lines.indexOf(`${title}:`);
  if (from < 0) return [];
  const end = lines.indexOf('', from);
  return lines.slice(from, end < 0 ? undefined : end);
}

const TITLE = 'Tests that keep failing together and may share a cause';
const CAUSE = 'An outage, a shared fixture or an overloaded machine can cause this.';

describe('a group of tests', () => {
  const shown = withGroup();
  const lines = renderTerminal(shown).split('\n');

  test('is one section above the tests, those with a status of their own first', () => {
    expect(sectionOf(lines, TITLE).filter((line) => line !== '')).toEqual([
      `${TITLE}:`,
      `  ${CAUSE}`,
      '  5 tests failed together in 3 runs since 2026-12-01, in suite s, class c, same error a',
      '      flaky: s > c > t0',
      '      suspect: s > c > t2',
      ...[1, 3, 4].map((i) => `      s > c > t${i}`),
    ]);
    expect(lines.indexOf(`${TITLE}:`)).toBeLessThan(lines.indexOf('Tests:'));
  });

  test('keeps the row of a test with a status of its own, and the row says so', () => {
    const table = sectionOf(lines, 'Tests');
    const detail = (name: string) => table[table.indexOf(`  flaky  s > c > ${name}`) + 1];
    expect(detail('t0')).toContain('; also in a group of 5 tests that failed together in 3 runs');
    expect(detail('t5')).toContain('failed 1 of');
    expect(detail('t5')).not.toContain('group');
  });

  test('has no row for a test without one, which the JSON keeps', () => {
    expect(sectionOf(lines, 'Tests').join('\n')).not.toContain('t1');
    // The JSON keeps every row. `rerun` takes its suspects from there, in a group or not.
    const kept = shown.report.tests.map((t) => [t.id, t.status]);
    expect(kept).toContainEqual([id('t1'), 'insufficient data']);
    expect(kept).toContainEqual([id('t2'), 'suspect']);
    expect(sectionOf(lines, 'Tests')).toContain('  suspect  s > c > t2');
  });

  test('is a fold in Markdown', () => {
    const text = renderMarkdown(shown, 'comment');
    expect(text).toContain(`### ${TITLE}\n\n${CAUSE}\n\n<details><summary>5 tests failed`);
    expect(text).toContain(
      'since 2026-12-01, in suite <code>s</code>, class <code>c</code>, same error <code>a</code></summary>\n\n',
    );
    expect(text).toContain(
      '- flaky: ` s > c > t0 `\n- suspect: ` s > c > t2 `\n- ` s > c > t1 `\n',
    );
    expect(text).toContain('- ` s > c > t4 `\n\n</details>\n');
  });

  /** The same report with made-up groups in the place of its own. */
  const grouped = (groups: number, names: string[], common = {}): Shown => {
    const tests = names.map(id).sort();
    const one = { id: tests[0] as string, tests, runs: 5, since: '2026-12-02T03:17:00Z', common };
    return { report: { ...shown.report, groups: Array.from({ length: groups }, () => one) } };
  };
  const numbered = (n: number, about = '') =>
    Array.from({ length: n }, (_, i) => `m${String(i).padStart(4, '0')}${about}`);

  test('names 20 tests and counts the rest', () => {
    const section = sectionOf(renderTerminal(grouped(1, numbered(22))).split('\n'), TITLE);
    expect(section.filter((line) => line.startsWith('      s > c > '))).toHaveLength(20);
    expect(section).toContain('      and 2 more');
  });

  test('is one of the first 10, and the rest are counted', () => {
    const headed = (text: string) => text.match(/5 tests failed together in 5 runs/g);
    for (const [groups, more] of [
      [10, null],
      [11, 'and 1 more group'],
      [59, 'and 49 more groups'],
    ] as const) {
      const text = renderTerminal(grouped(groups, numbered(5)));
      expect(headed(text)).toHaveLength(10);
      if (more) expect(text).toContain(`  ${more}\n`);
      else expect(text).not.toContain('more group');
    }
    expect(grouped(59, numbered(5)).report.groups).toHaveLength(59);
  });

  test('writes a nested suite as the names of the tests do', () => {
    const report = grouped(1, ['a', 'b', 'c', 'd', 'e'], { suite: 'a.spec.ts\u001fchromium' });
    expect(renderTerminal(report)).toContain('in suite a.spec.ts > chromium');
    expect(renderMarkdown(report)).toContain('in suite <code>a.spec.ts &gt; chromium</code>');
  });

  test('keeps hostile names inside code, and marks what hides', () => {
    const common = { suite: '</code></summary><img src=x>', fingerprint: '@octocat #1' };
    for (const names of [NAMES.slice(0, 12), NAMES.slice(12)]) {
      const text = renderMarkdown(grouped(1, names, common));
      for (const name of names) expect(text).toContain(codeSpan(`s > c > ${name}`));
      expect(text).toContain(
        'in suite <code>&lt;/code&gt;&lt;/summary&gt;&lt;img src=x&gt;</code>',
      );
      const rest = live(text)
        .replace(/<code>[^<]*<\/code>/g, '')
        .replace(/<\/?(details|summary)>/g, '');
      expect(rest).not.toMatch(/@|<|#\d|!\[|\]\(|https?:/);
    }
    const hidden = grouped(1, ['right\u202eto left', 'b\nc', 'd', 'e', 'f']);
    expect(renderTerminal(hidden)).toContain('s > c > right<U+202E>to left');
    expect(renderTerminal(hidden)).toContain('s > c > b\\nc');
    expect(renderMarkdown(hidden)).not.toContain('\u202e');
  });

  test('stays inside the size limits with 60 groups of 5,000 long names', () => {
    const shown = grouped(60, numbered(5000, ` ${'long '.repeat(300)}`), {
      suite: 'suite '.repeat(300),
    });
    const comment = renderMarkdown(shown, 'comment');
    expect(comment.length).toBeLessThanOrEqual(60_000);
    expect(comment).toMatch(/and [\d,]+ more\n/);
    const summary = renderMarkdown(shown);
    expect(Buffer.byteLength(summary)).toBeLessThanOrEqual(1_000_000);
    expect(summary).toContain('- and 50 more groups\n');
    expect(summary).toContain('- and 4,980 more\n');
    for (const text of [comment, summary]) {
      expect(text.match(/<details>/g)?.length).toBe(text.match(/<\/details>/g)?.length);
    }
  });
});
