import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readSettings } from '../../packages/core/dist/analyze/settings.js';
import { runCell } from './cell.mjs';
import { diskProblem, settingsLine } from './run.mjs';
import { frozenSettings, SEEDS, seedsOf } from './seeds.mjs';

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

describe('what a run refuses', () => {
  // Into a folder of its own, so that a run which goes ahead anyway touches no tracked table.
  const small = (...args) =>
    run('--group', 'settings', '--out', join(folder, 'small'), '--records-only', ...args);

  it('refuses a seed, scenario or shape named twice, which would count a history twice', () => {
    for (const args of [
      ['--seeds', '1,1', '--scenario', 'quiet', '--shape', 'b'],
      ['--seeds', '1', '--scenario', 'quiet,quiet', '--shape', 'b'],
      ['--seeds', '1', '--scenario', 'quiet', '--shape', 'b,b'],
    ]) {
      const { status, stderr } = small(...args);
      expect(status).toBe(2);
      expect(stderr).toMatch(/twice/);
    }
  });

  it('refuses a tried value that is no setting, or has no folder of its own', () => {
    for (const set of ['surgeFactor', 'nothing=1', 'surgeFactor=1.5', 'massShare=2', 'a=1=2']) {
      const { status, stderr } = small('--set', set);
      expect(status, set).toBe(2);
      expect(stderr, set).not.toBe('');
    }
    const twice = small('--set', 'surgeFactor=2', '--set', 'surgeFactor=5');
    expect(twice.stderr).toMatch(/twice/);
    expect(run('--group', 'settings', '--set', 'surgeFactor=2').stderr).toMatch(/--out/);
    expect(settingsLine({})).toBe('Settings: the defaults.');
    expect(settingsLine({ surgeFactor: 2 })).toBe(
      'Settings: `surgeFactor` 2; all others at their defaults.',
    );
  });

  it('refuses a number of processes that would run nothing', () => {
    for (const concurrency of ['0', 'many', '1.5']) {
      const { status, stderr } = small('--concurrency', concurrency);
      expect(status).toBe(2);
      expect(stderr).toMatch(/--concurrency/);
    }
  });

  it('takes frozen settings only when they hold every setting and no other', () => {
    const all = frozenSettings(JSON.stringify(readSettings()));
    expect(all).toEqual(readSettings());
    const { massShare, ...missing } = readSettings();
    for (const wrong of [{}, missing, { ...missing, massShar: massShare }]) {
      expect(() => frozenSettings(JSON.stringify(wrong))).toThrow(/every setting/);
    }
    const bad = { ...readSettings(), massShare: 2 };
    expect(() => frozenSettings(JSON.stringify(bad))).toThrow(/massShare/);
  });

  it('says so when it checked no share', () => {
    const { status, stdout } = small('--seeds', '1', '--scenario', 'quiet', '--shape', 'b');
    expect(status).toBe(0);
    expect(stdout).toMatch(/no share was checked/);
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

  it('counts each draw for the share check once: first runs in (a), second runs in (c)', async () => {
    const drawn = async (shape) =>
      (await cell({ shape, recordsOnly: true })).shares['alone 0.1']?.[1];
    // Six tests that fail alone: 40 commits run once in (a), 20 run a second time in (c).
    expect(await drawn('a')).toBe(240);
    expect(await drawn('c')).toBe(120);
    expect(await drawn('b')).toBeUndefined();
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
