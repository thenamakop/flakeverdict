# Tables of the shared-failure benchmark

**These are the settings seeds (1 to 20). They are not results to quote.** Settings are chosen on them, so numbers from them look better than numbers on seeds that nothing was chosen on. The reported seeds (301 to 320) have not run.

The tables say what flakeverdict 0.1.1, with its default settings, calls the tests of the scenarios in [the design](../../../docs/designs/shared-failures.md). That is the baseline which the proposed rules will be judged against. The reports are generated, not produced by a test runner: a seeded draw decides which test fails in which run, the reports are written as JUnit XML, and the project's own reader reads them.

| File in `settings/` | What it counts |
| --- | --- |
| `outage.md` | Tests of an outage that are called `flaky` or `suspect` |
| `stable.md`, `broken-accused.md` | The same for tests that never fail, and for tests that a commit broke |
| `recall.md` | Tests that fail on their own and are found |
| `broken.md` | How soon a broken test is `broken`, and its verdict in the first run after the break |
| `groups.md` | Whether the tests of a shared cause are named as one item |
| `items.md` | Items that are no group of the scenario |

To make them again, which takes well under an hour on 16 processes:

```
pnpm build
node bench/groups/run.mjs --group settings
```

The same seed gives the same reports and records, byte for byte. The raw results go to `bench/results/groups/`, which is not tracked.
