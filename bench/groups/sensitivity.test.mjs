// The values that are tried are those of the design's table of settings.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readSettings } from '../../packages/core/dist/analyze/settings.js';
import { SCENARIOS_TRIED, TRIED, variants } from './sensitivity.mjs';
import { SCENARIOS } from './table.mjs';

const design = readFileSync(
  new URL('../../docs/designs/shared-failures.md', import.meta.url),
  'utf8',
);

/** The "Tried" cell of a setting's row, as numbers. `20%` is 0.2. */
function ofDesign(key) {
  const row = design.split('\n').find((line) => line.startsWith(`| \`${key}\``));
  return row
    .split('|')[3]
    .split(',')
    .map((text) => (text.includes('%') ? Number.parseFloat(text) / 100 : Number(text)));
}

describe('sensitivity', () => {
  it('tries the values of the design, each a value the setting can have', () => {
    for (const [key, values] of Object.entries(TRIED)) {
      expect(values, key).toEqual(ofDesign(key));
      for (const value of values) expect(() => readSettings({ [key]: value })).not.toThrow();
    }
    expect(variants()).toHaveLength(17);
    const names = SCENARIOS.map((s) => s.name);
    expect(SCENARIOS_TRIED.every((name) => names.includes(name))).toBe(true);
  });
});
