// Which seeds there are, and which a run may use. The reported seeds give the numbers that are
// quoted, so they run only once the settings are fixed and committed.
import { readSettings } from '../../packages/core/dist/analyze/settings.js';
import { Refusal } from '../lib/schedule.mjs';

const range = (from, count) => Array.from({ length: count }, (_, i) => from + i);

export const SEEDS = { settings: range(1, 20), reported: range(301, 20) };

/** The seeds of a run. `frozen` is the committed text of frozen-settings.json, or null. */
export function seedsOf({ group, seeds, frozen }) {
  if (!Object.hasOwn(SEEDS, group ?? '')) {
    throw new Refusal('a run needs --group settings or --group reported');
  }
  if (group === 'reported' && frozen === null) {
    throw new Refusal('--group reported needs bench/groups/frozen-settings.json, committed');
  }
  const asked = seeds ?? SEEDS[group];
  if (!asked.every((seed) => SEEDS[group].includes(seed))) {
    throw new Refusal(`--seeds holds one that is not of the ${group} group`);
  }
  once('--seeds', asked);
  return asked;
}

/** A history that is counted twice narrows every interval for nothing. */
export function once(option, asked) {
  if (new Set(asked).size !== asked.length) throw new Refusal(`${option} names one twice`);
}

/** The committed settings of the reported run: every one of them, so that none is a default by accident. */
export function frozenSettings(text) {
  const frozen = JSON.parse(text);
  const known = Object.keys(readSettings()).sort();
  if (Object.keys(frozen).sort().join() !== known.join()) {
    throw new Refusal(
      `frozen-settings.json must hold every setting and no other: ${known.join(', ')}`,
    );
  }
  return readSettings(frozen);
}
