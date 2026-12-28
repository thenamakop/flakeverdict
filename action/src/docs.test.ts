// The tables of docs/github-action.md against action.yml: the same inputs, defaults and outputs.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const metadata = read('action.yml');
const doc = read('docs/github-action.md');

/** The names of one section of action.yml, with their defaults. */
const declared = (section: 'inputs' | 'outputs') =>
  (metadata.split(`\n${section}:\n`)[1]?.split(/\n(?=\S)/)[0] ?? '')
    .split(/\n(?= {2}\S)/)
    .map((block) => ({
      name: /^ {2}([\w-]+):/.exec(block)?.[1] ?? '',
      fallback: /\n {4}default: "?(.*?)"?(?:\n|$)/.exec(block)?.[1],
    }));

/** The rows of the table under one heading: the name, then the next cell. */
const documented = (title: 'Inputs' | 'Outputs') =>
  (doc.split(`\n## ${title}\n`)[1]?.split('\n## ')[0] ?? '')
    .split('\n')
    .filter((line) => line.startsWith('| `'))
    .map((line) => line.split('|').map((cell) => cell.trim()))
    .map(([, name = '', second = '']) => ({ name: name.replaceAll('`', ''), second }));

const names = (rows: { name: string }[]) => rows.map((row) => row.name).sort();

describe('docs/github-action.md', () => {
  test('lists the inputs of action.yml, and no other', () => {
    expect(names(documented('Inputs'))).toEqual(names(declared('inputs')));
  });

  test('lists the outputs of action.yml, and no other', () => {
    expect(names(documented('Outputs'))).toEqual(names(declared('outputs')));
  });

  // `job-context` is filled by its default and nobody sets it, so the table says that instead.
  test('names each default that action.yml sets', () => {
    const set = declared('inputs').filter((i) => i.fallback && i.name !== 'job-context');
    expect(set.length).toBeGreaterThan(5);
    const shown = new Map(documented('Inputs').map((row) => [row.name, row.second]));
    expect(set.map(({ name }) => [name, shown.get(name)])).toEqual(
      set.map(({ name, fallback }) => [name, `\`${fallback}\``]),
    );
  });
});
