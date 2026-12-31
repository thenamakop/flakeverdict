# ADR 0018: Show tests that keep failing together as one item

- Status: Proposed
- Date: 2026-12-31
- Deciders: Maulik Gupta

## Context

[ADR 0008](0008-mass-failures.md) settles each test of a mass failure by its own later results, and says that tests which fail together in 3 or more workflow runs may share a cause. In 0.1.1 such tests are called `flaky` one by one. So the same outage, seen three times, accuses every test it failed. Two related faults were found later: an outage that fails less than 20% of a large suite is no mass failure at all, and an outage that lasts into the next run "confirms" its own first failure.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| Keep the rules and document the faults | No change | Healthy tests stay accused, and a person may quarantine them |
| Raise the number of runs before a group recurs | One number | Only postpones the fault, and loses real groups |
| Recognize outages by their error messages | Clear for known messages | Rejected in ADR 0008 for the same reason as now |
| Show the group as one item, and make no failure of a mass failure evidence | No test is accused for failing with many others | A test that is flaky only together with others is never `flaky` by itself |

## Decision

Built for 0.2.0 and not yet released; it stays proposed until the reported run. The rules are written in full in [shared failures](../designs/shared-failures.md):

1. Five or more tests that keep failing together in mass failures are one **group**, one item for a person to look at. No test of it is `flaky` because of those failures.
2. A record is also a mass failure when far more tests fail in it than usual, with a minimum number. This decides about evidence and groups; it does not weaken the verdict of a failure in the current run.
3. A failure in a mass failure is never evidence for `flaky` and starts no streak for `suspect`.

When built, this **replaces** the decision of ADR 0008 about tests that fail together in 3 or more runs, and **widens** its definition of a mass failure. The per-test states unsettled, transient and confirmed stay as ADR 0008 defines them. Sections [4.3](../designs/detection-model.md#43-mass-failures) and [7.5](../designs/detection-model.md#75-groups-of-tests-that-keep-failing-together) of the detection model describe the new behaviour.

It is accepted only when it meets the success criteria written in the design, on a benchmark that was built before the rules.

## Consequences

- A really flaky test that fails only in mass failures gets no `flaky`. If it keeps failing with at least four others, a group names it, except when those failures are near-total.
- Failures in a burst, a run in which many flaky tests fail at once, are no evidence either, so a suite with bursts finds its flaky tests a little later or not at all. Prototypes showed this before the rules were built, and the benchmark has a limit for it.
- Evidence that 0.1.x stored from outages can't be told from real evidence, and expires with time.
- A suite that fails a lot by itself can hide an outage from the second rule, and so can a suite split into many shards.
- A change that adds one race to many tests at once no longer fails `gate --fail-on-new-flaky`: they are a mass failure.
- The report gets one new kind of item and one new field. The history format does not change.
