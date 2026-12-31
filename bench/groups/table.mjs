// The scenarios of docs/designs/shared-failures.md: the one place that says how a test behaves.
// The generator and the check read it. The detector and the record code never do.

export const RECORDS = 200;

/** Without failing tests of its own, a suite has this share of them, at each rate. */
const BACKGROUND = [
  [0.04, 0.05],
  [0.02, 0.2],
];

// `services` are sizes, `sizeRange` draws the one size. An outage fails 70% to 100% of a service,
// for `length` records, from a first record in `from` (null: as late as it still fits).
const outages = (spec) => ({ count: 1, length: [1, 3], from: [11, null], share: 0.7, ...spec });

const RATES = [2, 5, 20];
const SIZES = [4, 8, 15, 40, 100];

const groups = (prefix, sizes, share) =>
  sizes.flatMap((size) =>
    RATES.map((percent) => ({
      name: `${prefix}-${size}-${percent}`,
      tests: 500,
      group: { size, rate: percent / 100, share },
    })),
  );

const LARGE = [
  [100, 0.01],
  [100, 0.05],
];
const BREAKS = { count: 60, at: [40, 80] };

export const SCENARIOS = [
  { name: 'repeat-small', tests: 200, outages: outages({ count: 4, services: [60] }) },
  { name: 'once-large', tests: 1000, outages: outages({ sizeRange: [72, 150] }) },
  {
    name: 'mixed-large',
    tests: 1000,
    outages: outages({ count: 6, services: [40, 80, 150, 300] }),
  },
  {
    name: 'across-runs',
    tests: 200,
    outages: outages({ services: [60], length: [2, 2], secondRun: true }),
  },
  ...groups('group', SIZES, 1),
  ...groups('fuzzy', SIZES, 0.7),
  ...groups('loose', [40], 0.4),
  {
    name: 'group-alone',
    tests: 500,
    group: { size: 40, rate: 0.05, share: 1, alone: { count: 10, rate: 0.05 } },
  },
  { name: 'flaky-large', tests: 2000, own: LARGE },
  {
    name: 'flaky-large-outage',
    tests: 2000,
    own: LARGE,
    drawsAs: 'flaky-large',
    outages: outages({ services: [150] }),
  },
  {
    name: 'flaky-bursts',
    tests: 2000,
    own: LARGE,
    drawsAs: 'flaky-large',
    bursts: { chance: 0.05, factor: 8 },
  },
  { name: 'break-fixed', tests: 500, breaks: { ...BREAKS, fixedAfter: 10 } },
  { name: 'break-never', tests: 500, breaks: { ...BREAKS, fixedAfter: null } },
  {
    name: 'quiet',
    tests: 500,
    own: [
      [5, 0.01],
      [5, 0.05],
      [5, 0.2],
    ],
  },
  {
    name: 'limit-noisy',
    tests: 1000,
    limit: true,
    own: [[100, 0.2]],
    outages: outages({ services: [30] }),
  },
  {
    name: 'limit-young',
    tests: 1000,
    limit: true,
    outages: outages({ services: [100], from: [1, 5] }),
  },
  {
    name: 'limit-small',
    tests: 1000,
    limit: true,
    outages: outages({ count: 3, services: [20] }),
  },
  {
    name: 'limit-tail',
    tests: 1000,
    limit: true,
    outages: outages({ services: [100], length: [2, 2], tail: 8 }),
  },
];

/**
 * What each test of a suite is, by its place before names are given: the group, then the tests
 * that fail on their own, the ones that break, the services, and the rest, which never fails.
 */
export function rolesOf(scenario, serviceSizes) {
  const roles = [];
  const add = (count, role) => {
    for (let i = 0; i < count; i++) roles.push({ ...role });
  };
  const { group, own, breaks, tests } = scenario;
  if (group) {
    add(group.size, { group: true });
    for (let i = 0; i < (group.alone?.count ?? 0); i++) roles[i].rate = group.alone.rate;
  }
  const flaky = own ?? BACKGROUND.map(([share, rate]) => [Math.round(share * tests), rate]);
  for (const [count, rate] of flaky) add(count, { rate });
  if (breaks) add(breaks.count, { broken: true });
  serviceSizes.forEach((size, service) => {
    add(size, { service });
  });
  if (roles.length > tests) throw new Error(`${scenario.name}: ${roles.length} roles`);
  add(tests - roles.length, {});
  return roles;
}
