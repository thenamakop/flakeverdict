import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCell } from './cell.mjs';
import { diskProblem } from './run.mjs';
import { SEEDS, seedsOf } from './seeds.mjs';

const RUN = fileURLToPath(new URL('./run.mjs', import.meta.url));

let folder;
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'groups-run-'));
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const run = (...args) => spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8' });

describe('which seeds may run', () => {
  it('has 20 settings seeds and 20 others, with none in both', () => {
    expect(SEEDS.settings).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(SEEDS.reported).toEqual(Array.from({ length: 20 }, (_, i) => i + 301));
  });

  it('refuses the reported group without committed settings, and writes nothing', () => {
    const out = join(folder, 'refused');
    const { status, stderr } = run('--group', 'reported', '--out', out);
    expect(status).toBe(2);
    expect(stderr).toMatch(/frozen-settings\.json/);
    expect(existsSync(out)).toBe(false);
  });

  it('refuses a seed of the other group', () => {
    for (const seeds of ['301', '21', '1,301']) {
      const { status, stderr } = run('--group', 'settings', '--seeds', seeds);
      expect(status).toBe(2);
      expect(stderr).toMatch(/not of the settings group/);
    }
  });

  it('refuses a run without a group, and a scenario that does not exist', () => {
    expect(run().status).toBe(2);
    expect(run('--group', 'settings', '--scenario', 'nothing').status).toBe(2);
    expect(() => seedsOf({ group: 'other', frozen: null })).toThrow(/--group/);
  });
});

describe('disk', () => {
  it('stops below 10 GB free, or past 2 GB of results', () => {
    expect(diskProblem({ free: 10e9, used: 2e9 })).toBeNull();
    expect(diskProblem({ free: 9.9e9, used: 0 })).toMatch(/free/);
    expect(diskProblem({ free: 20e9, used: 2.1e9 })).toMatch(/results/);
  });
});

describe('one cell', () => {
  // Four broken tests are too few for a mass failure.
  const scenario = {
    name: 'test-cell',
    tests: 30,
    records: 40,
    own: [[6, 0.1]],
    breaks: { count: 4, at: [20, 25], fixedAfter: null },
  };
  const cell = (more) => runCell({ scenario, shape: 'b', seed: 2, out: folder, ...more });

  it('gives the same bytes twice, and leaves no report behind', async () => {
    const first = await cell({ recordsOnly: true });
    const second = await cell({ recordsOnly: true });
    expect(second.xml).toBe(first.xml);
    expect(second.records).toBe(first.records);
    expect(readdirSync(join(folder, 'xml'))).toEqual([]);
  });

  it('measures statuses, items and the verdicts at the break', async () => {
    const found = await cell({});
    const broken = found.tests.filter((t) => t.status === 'broken');
    expect(broken).toHaveLength(4);
    expect(Object.values(found.verdicts).filter((v) => v === 'new').length).toBeGreaterThanOrEqual(
      4,
    );
    expect(Array.isArray(found.items)).toBe(true);
    expect(found.shares).toEqual({});
    expect(existsSync(join(folder, 'cells', 'test-cell-b-2.json'))).toBe(true);
  });
});
