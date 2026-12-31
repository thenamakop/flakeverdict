# Shared failures: one cause, one item

Status: built for 0.2.0, not released ([ADR 0018](../adr/0018-shared-failures-as-one-item.md)). This page says what the new rules do ([part 1](#1-the-rules)) and how they will be judged ([part 2](#2-how-the-rules-are-judged)). Both parts are committed before anything is measured, so that nobody can fit the test to the rules afterwards. A later change of a definition gets a dated note under [Changes](#changes) that says what changed and why.

The words are those of the [glossary](../GLOSSARY.md). Section numbers such as 4.3 are those of the [detection model](detection-model.md). What this page says of 0.1.1 is about that release, not about the model as it reads now.

## The problem

In 0.1.1, healthy tests are accused only when tests fail together. An **outage** below is a fault outside the tests, such as a database that goes down, which makes many of them fail.

| Name | What happens | 0.1.1 |
| --- | --- | --- |
| H2 | The same outage comes back several times | The third time, the tests are a recurring group and each is called `flaky` ([4.3](detection-model.md#43-mass-failures)) |
| H12 | One outage fails many tests, but less than 20% of a large suite, and they pass again on the same commit | It is no mass failure, so each of them is `flaky` |
| H13 | An outage lasts from one run into the next | The first failure is "confirmed" by the second, and with an earlier pass on its commit the test is `flaky` |

## 1. The rules

| Rule | In one sentence |
| --- | --- |
| R1 | Tests that keep failing together are shown as one **group**, and not as `flaky` one by one |
| R2 | A record is also a mass failure when far more tests fail in it than usual |
| R3 | A failure in a mass failure is never evidence for `flaky` and starts no streak for `suspect` |

R1 and R3 use "mass failure" in the wider sense of R2.

### R1: a group is one item

**Which failures belong together.** The rule does not use the states transient, unsettled and confirmed. "Confirmed" only means that the test failed again without a pass in between. An outage that covers both runs of one commit therefore has nothing but confirmed failures, and counting by state would lose it. The rule counts events instead.

* A **series** is the failures of one test, on one operating system and architecture, that no pass separates. The records are read in the order of 4.1, with every run attempt, and a record holds a failure when the test's first attempt failed in it.
* A pass **ends** a series when it is on the same operating system and architecture, and on the newest commit that has failed in the series or a later one. This is how 4.4 reads passes for `broken`. Local changes do not matter here, so that several runs with different edits on one commit make no more than one event. Commits are ordered by their first record. A re-run of an older commit that passes therefore does not cut one break into two. A pass in the same record as the failure, on a runner retry, always ends the series there, whatever its commit. When a commit is not known, the record's own position takes its place.
* A skip, or a record without the test, neither starts nor ends a series.
* A series is **one event** when at least one of its failures lies in a mass failure that is not near-total (80% of the tests that ran). It stays one event whatever the states of its failures are and however long it lasts.
* The event belongs to the workflow run of the **first failure of the series that lies in such a mass failure**.
  * A series that starts outside a mass failure and goes on inside one belongs to the run in which it first lies in one. So it lines up with the other tests that failed there.
  * A series that starts inside and goes on outside, or leaves a mass failure and enters one again, is still one event, of that first run.

A commit that broke many tests is therefore one event for each of them, however long it lasts. It can't make a group by itself.

**Which tests are a group.** Events come from the same records as statuses and clusters do: the trusted records of the raw window (4.1). A record of the current run counts toward a group when it counts toward a status, and not otherwise. Each test has the set of workflow runs in which it has an event, from all of its series. Shards and re-runs of one workflow run are one run. Tests are linked and put together exactly as in a cluster ([7.4](detection-model.md#74-clusters-across-runs)), with these sets in the place of the failure starts:

* two tests are linked when they have events in at least `recurringRuns` (3) of the same runs, and the runs in which both have one are at least 60% (`clusterSimilarity`) of the runs in which either has one;
* a test joins a group only if it is linked to more than half of the tests in it, and two groups become one only if more than half of the pairs between them are linked;
* the links are taken from the strongest to the weakest, ties by test id, so the same history always gives the same groups.

A group needs at least `massMinFailures` (5) tests. Linked tests that are fewer are no group: they are not left out of the clusters and are shown as if R1 did not exist. This is checked after the links have been followed to the end. Without it, small false groups appear while a commit keeps many tests broken: every record is then a mass failure, and tests that are flaky on their own fail in several of those runs together. A group's **id** is the first of its test ids in sort order, so it stays the same while that test is a member. The tests of a group need not have failed in the same runs every time: a test that joins in 4 of 5 of them is still linked.

**The limit of the search.** A large outage can give events to thousands of tests, and comparing every pair of them does not end well. Tests whose events are in exactly the same runs are one **class**, which costs one, however many tests it holds. Only tests with events in at least `recurringRuns` runs are searched. Their classes are taken with the most tests first, then the most runs, then the first test id, for as long as the pairs of classes, counted once for each run that both have, stay within `clusterPairs` (12,500,000), the limit of clusters. The tests of the other classes are in no group, and the report warns "grouped N of M tests". They still get no `flaky` from their mass failures, because R3 needs no group.

**What a group means.** It says that these tests keep failing together. It does not name the cause, which may be a shared fixture that is flaky or a service that goes down again and again. flakeverdict can't tell these two apart, and asks a person to look once.

**How a group differs from a cluster.** A cluster holds `flaky` and `suspect` tests and counts the failure starts of all records. A group holds tests of any status and counts only events, which need a mass failure. A test of a group is left out of the clusters.

**No test is named in two items.** An item is a group or a cluster. A test of a group is named in the group. In the table of tests that a person reads, it keeps its row, with its evidence and cost, when it has a status from its own failures (`flaky`, `suspect` or `broken`), and the row says that it is also in a group; without such a status it has no row. A row is not an item. The group names first the tests that have a status from their own failures (`broken`, `flaky` or `suspect`), each with that status, and then the others by id. Counts by status are unchanged. A verdict is about one failure of one run and is not an item, so a failing test of a group still gets its own verdict. The same is true of "Grouped by error" (JSON `failureGroups`), which puts together the failures of the current run that have the same error: it is part of the verdicts, not an item, and is not the `groups` of this page.

**Worked example.** Shape (b) of the benchmark gives every fourth commit a second, nightly run. Record 4 is the push run of commit 4, record 5 its nightly run, and record 6 the push run of commit 5. An outage fails the same 40 tests in records 4 and 5, and they pass in record 6.

| Test `T` in | Record 4 | Record 5 | Record 6 |
| --- | --- | --- | --- |
| Commit | 4 | 4 | 5 |
| Result | fails | fails | passes |
| State (4.3) | confirmed | confirmed | |

Both failures are confirmed, because commit 4 failed twice without a pass. They are still **one event**: one series, which belongs to the run of record 4. The test is not `flaky`, because a failure in a mass failure is no evidence (R3). It is not yet in a group, because it has one event and a group needs three. When the same 40 tests fail together in two more runs, with passes in between, each has events in 3 runs, and the 40 are one group.

**Worked example: a broken commit and small sets.** In shape (c) each commit has a run and a re-run, which are one workflow run. 60 of 500 tests break at commit 50 and are fixed ten commits later, so all 20 records of commits 50 to 59 are mass failures. Three other tests are flaky on their own. In the runs below, each of their failures passes on the re-run; elsewhere in these ten runs they pass.

| Test | Commit 51 | Commit 54 | Commit 57 | Commit 58 |
| --- | --- | --- | --- | --- |
| `F1` | fails | fails | fails | passes |
| `F2` | fails | fails | fails | passes |
| `F3` | fails | fails | passes | fails |

Each of these failures lies in a mass failure and is ended by the pass, so each is an event. `F1` and `F2` have events in the same 3 runs and are linked. `F3` shares only 2 runs with either and is linked to neither. `F1` and `F2` are two tests, fewer than 5, so they are **no group**, and they stay free to show as a cluster. None of these failures is evidence (R3); what the three tests do in other commits counts as usual. Each of the 60 broken tests has one event, so they are no group either.

### R2: far more failures than usual

A record is a **mass failure** when either of these holds. `failed` counts the tests whose first attempt failed in the record, and `ran` the tests that passed or failed in it.

```text
failed >= max(massMinFailures 5, massShare 20% x ran)                 (as in 0.1.1)
failed >= surgeMinFailures 10  and  failed >= surgeFactor 3 x usual   (new)
```

**Usual** is the median of `failed` over the **reference records**. A record of the history window is a reference record for the record being judged when all of this is true:

1. it is trusted (4.1) and has results;
2. it is from run attempt 1;
3. it has the same operating system, architecture and source (`ci` or `local`) as the judged record;
4. it has the same shard as the judged record, or neither has one;
5. it is from another workflow run than the judged record;
6. it is not an iteration of `flakeverdict rerun`, which a record shows as a local record whose run id is not its record id (2.4);
7. it is not a record of the current run, the one whose verdicts are being worked out.

Reference records may be older or newer than the judged record. The median of an even number of values is the average of the two middle ones. Mass failures among the reference records count like any other record: a few of them do not move a median.

The second line applies only when the reference records come from at least `surgeKnownRuns` (5) different workflow runs. With fewer, only the first line applies. That is the case for a new history, and for a shard name that has not been seen before. A record of a young history can therefore become a mass failure later, when there are more runs. Evidence is worked out from the records each time, so an accusation made before then ends.

The current run is judged against the usual of the history, and does not count in it. A record of `flakeverdict rerun` is never a mass failure, and where records collide there are no mass failures at all (2.6), both as today.

**A compacted history.** Mass failures and groups are worked out over all records before any record is moved into the old counts (8.5). Afterwards the median is taken over the records that stay, so a record close to the limit can change from mass failure to ordinary record, or back, as the window moves. Evidence already stored in the old counts stays. Old counts play no part in the usual.

**A suite in which many tests fail on their own** has a high usual, so an ordinary record stays below three times it. Where the usual is small, the minimum of 10 guards.

| Setting | Default | Tried |
| --- | --- | --- |
| `surgeMinFailures` (new) | 10 | 5, 20 |
| `surgeFactor` (new) | 3 | 2, 5 |
| `surgeKnownRuns` (new) | 5 | 10, 20 |
| `recurringRuns` | 3 | 2, 4, 5 |
| `massMinFailures`, also the smallest group | 5 | 3, 10, 20, 150 |
| `massShare` | 20% | 5%, 10%, 30% |

The values are chosen on the settings seeds only, before the reported run. `clusterSimilarity` and `totalShare`, the 80% of near-total failures, are not varied.

**Chosen on 31 December 2026: the defaults.** On the settings seeds, all scenarios and all three shapes, they meet criteria 1, 3, 4 and 8, and on seeds 1 to 5 of the existing benchmark criterion 2. So no tried value replaces one. The tables are in `bench/tables/groups/settings-rules/`, with each tried value on its own in `tried.md`. No reported seed has run. Criterion 7 is met: in seven made histories of 10,000 tests and 200 runs, analysis and compaction took at most 7.5% more time and 4.8% more peak memory than 0.1.1, by the medians of 5 runs each.

**Limits of R2.** They are accepted and will be documented:

* A suite that fails a lot by itself hides a small mass failure: with a usual of 20, fewer than 60 failures are ordinary.
* Many tests that stay broken raise the usual in the same way.
* A group that fails in more than half of the runs *is* the usual.
* Both lines look at one record, and each shard writes its own. An outage of 60 tests spread over 8 shards is about 8 in each, under both lines, so in a sharded suite H12 can remain.
* A selection of tests that runs only part of the suite lowers the counts, and can stay below the minimum.
* A shard name holds the number of shards only when the matrix says it (2.3). Where it does not, the usual is off after the number changes, until enough runs of the new setup are in the window: with fewer shards, failures look more unusual than they are, and with more, less.

**Limits of R1 and R3.** Measured on the settings seeds 1 to 20 with the chosen settings, in shapes (a), (b) and (c), and accepted:

* **Flaky tests can form a group.** In runs in which many of them fail at once, tests that are flaky on their own can fail together often enough. In the scenarios without a group there were 48, 51 and 54 unmatched items, nearly all of them in `flaky-bursts`.
* **An irregular group can be named nowhere.** When its tests fail very irregularly, R3 counts none of those failures and R1 can't link the tests. The lines about mass failures still show the runs. Shared-cause tests named nowhere, 0.1.1 and then the new rules: in the `loose` scenarios 457 and 1,148, 267 and 1,019, 20 and 848 of 2,400; in the `fuzzy` scenarios 1,640 and 1,570, 1,007 and 1,558, 105 and 1,335 of 10,020.
* **`broken` usually comes one record later than in 0.1.1**, because a first failure in a mass failure is left out of the sample until it is confirmed: 6,660 of 7,200 broken tests.
* **Recall in bursts is below that of 0.1.1 in the same bursts**, by 7.08 points for `flaky` and 7.73 for `flaky` or `suspect` in shape (b), by 3.75 in shape (c), and by 9.90 for `flaky` or `suspect` in shape (a), where neither calls a test `flaky`. Criterion 3 compares with `flaky-large` and is met.

**R2 and the verdicts of the current run.** The second line decides about evidence, streaks and groups. It does not weaken the verdict of a failure in the current run:

* Order 1 of 4.7 ("failed together, passed on re-run") applies to a transient failure in a mass failure by either line.
* Order 4 of 4.7 ("unsettled mass failure") applies to the first line only.
* A failure that only the second line puts in a mass failure, and that has not passed, is judged by the other orders as if order 4 did not exist, with the evidence as the new rules leave it: "new failure", or "failing here, has a flaky history", or "already failing" on the default branch. It gets one more fact: "60 tests failed together, far more than usual: a real break or an outage".

### R3: a mass failure is no evidence

A failure that lies in a mass failure, whatever its state, in a group or not:

* is **never part of definitive evidence**. It pairs with no pass, neither in its own record nor in another, so it can't give the verdict "flaky on this commit";
* when **confirmed**, stays in the sample: it counts in the failure counts, can make the test `broken`, and ends a row of passes, so the test is not `stable`;
* when unsettled or transient, is left out of the sample, as today;
* **starts no streak**: a failure streak counts toward `suspect` only if at least one of its failures lies outside every mass failure;
* **does not restart the pass count** of evidence that the test already has. Otherwise one mass failure would keep old evidence alive.

The state "recurring" no longer makes a failure count. It marks a transient failure of a test of a group that lies in a mass failure which is not near-total, so the report keeps its four counts, and such a failure is left out of the sample like any transient one. Each mass failure still says in how many runs much the same tests failed (7.5). That is a fact to read and decides nothing. In the verdicts a recurring failure is "failed together, passed on re-run" (order 1 of 4.7), with the fact "in a group of 40 tests that failed together in 5 runs".

**A test that really is flaky and also fails in a mass failure** keeps what its own failures give: its evidence and streaks from outside mass failures count as before. What fails in a mass failure adds nothing and takes nothing away. A test whose failures all lie in mass failures gets no `flaky` and no `suspect`. If it keeps failing with at least 4 others in mass failures that are not near-total, a group names it. With fewer others it is in no group. A test that fails only in near-total failures, such as one of 6 tests that fail by 5, is in no group and is named only by the lines about those mass failures.

**Evidence that 0.1.x stored from outages** is in the old counts, which don't say where a failure lay. It can't be told apart from real evidence. It stays, and expires after 149 passes in a row. Records that are still in the raw window are analyzed again with the new rules, so their accusations end at once.

### What a user sees

A group is one item in every output. It says how many tests, in how many runs, since when, what they have in common, and the tests: the first 20, then the number of the rest. "Runs" are those in which at least two tests of the group have an event, and "since" is the earliest start of a record of the first of them. What they have in common is worked out as for a cluster (7.4), with only the failures of their events. Groups come in a section of their own above the single tests. They are ordered by their number of runs, most first, then by their number of tests, most first, then by id. Every output for people shows the first 10 of them and then "and N more groups"; JSON holds all. The section says once: "An outage, a shared fixture or an overloaded machine can cause this."

In text (the examples show fewer than 20 names):

```text
Tests that keep failing together and may share a cause
  An outage, a shared fixture or an overloaded machine can cause this.
  40 tests failed together in 5 runs since 2026-12-02, in suite api, same error 2e0d0188532dae50
    flaky: api > orders > creates an order
    api > orders > cancels an order
    and 38 more
```

In Markdown, and in the same way in the pull request comment:

```markdown
### Tests that keep failing together and may share a cause

An outage, a shared fixture or an overloaded machine can cause this.

<details><summary>40 tests failed together in 5 runs since 2026-12-02, in suite <code>api</code></summary>

* flaky: `api > orders > creates an order`
* `api > orders > cancels an order`
* and 38 more

</details>
```

In the HTML page, one section above the table of tests, with one entry for each group and its names behind a fold:

```html
<h2>Tests that keep failing together and may share a cause</h2>
<p>An outage, a shared fixture or an overloaded machine can cause this.</p>
<details>
  <summary>40 tests failed together in 5 runs since 2026-12-02, in suite api</summary>
  <ul>
    <li>flaky: api &gt; orders &gt; creates an order</li>
    <li>api &gt; orders &gt; cancels an order</li>
    <li>and 38 more</li>
  </ul>
</details>
```

In JSON, an added field `groups`. `tests` keeps every test that has a row today, with its status, so nothing that a script reads disappears:

```json
"groups": [
  {
    "id": "[\"api\",\"orders\",\"cancels an order\"]",
    "tests": [
      "[\"api\",\"orders\",\"cancels an order\"]",
      "[\"api\",\"orders\",\"creates an order\"]",
      "[\"api\",\"orders\",\"lists orders\"]",
      "[\"api\",\"orders\",\"refunds an order\"]",
      "[\"api\",\"orders\",\"updates an order\"]"
    ],
    "runs": 5,
    "since": "2026-12-02T03:17:00Z",
    "common": { "suite": "api", "fingerprint": "2e0d0188532dae50" }
  }
]
```

**`gate`.** Quarantine stays per test: a failing test of a group needs its own entry. A new group does not fail `--fail-on-new-flaky`. That option counts the verdict "flaky on this commit" only, and by R3 a failure in a mass failure can't get it.

**What changes on a pull request.** With a history that has records of the same source, a change that makes many tests fail at once, far above the usual, is now a mass failure, also below 20% of the suite. A test that stays failed keeps the verdict it had, such as "new failure", with one more fact, and with the same words, such as "failed on master before with the same failure" when the latest run of the default branch failed that way. `gate` fails as before. What does change is a test that passes on a retry: its verdict is "failed together, passed on re-run" where 0.1.1 said "flaky on this commit", and `--fail-on-new-flaky` passes. So a change that adds one race to that many tests is no longer caught by that option.

**Limit of `gate` without history.** The Action's `gate` reads no history, and the command reads one only with `--history`. Without one there is no usual, so only the first line of R2 applies: an outage of less than 20% of the suite that passed on a runner retry still fails `--fail-on-new-flaky`, as in 0.1.1. The other option was to treat 10 or more retried tests as a mass failure without any history. It was not taken, because it would hide that many new flaky tests in a large suite.

**Limit of `gate` and `analyze` with a history that CI made.** These commands build a `local` record for the run that they judge, and reference condition 3 compares a record only with records of its own source. So with a history of `ci` records the second line never applies to that run. The first line does. The Action's report builds a `ci` record and is not affected. The other option was to compare a `local` record with `ci` records. It was not taken: a local record and a CI record are never compared for evidence either ([detection model, 2.5](detection-model.md#25-when-two-results-may-be-compared)), and a developer's machine would be measured against what is usual in CI.

### Other ways that were looked at

| Way | Why not |
| --- | --- |
| Recognize an outage by a shared error message | A test that depends on the network fails with the same message in an outage and when it is flaky, and short messages such as `Timed out` come from unrelated bugs |
| A fixed number of failed tests instead of "usual" | 10 failures are far out of the ordinary in a healthy suite of 200, and an ordinary run in a suite of 2,000 with 200 flaky tests that fail 5% of the time |
| Only raise `recurringRuns` | It only postpones H2, does nothing for H12 and H13, and loses real groups |
| Settle a whole group at once | It hides a real regression inside an outage ([ADR 0008](../adr/0008-mass-failures.md)) |

**The history format does not change.** Records already hold what the rules read: first attempts, run ids and attempts, commits, platforms and shards. Files written by earlier versions are read and written back as before ([ADR 0017](../adr/0017-read-files-of-earlier-versions.md)).

## 2. How the rules are judged

A second benchmark, `bench/groups/`, stands beside the [existing one](../EVALUATION.md), which does not change. It writes JUnit files from a seed, without a test runner, and the project's own reader reads them.

### Histories

Each **scenario** is one history of 200 records, with its own suite size and its own random draws for each seed. It exists in the three shapes of the existing benchmark:

| Shape | What the 200 records are |
| --- | --- |
| (a) | commits 1 to 200, one run each |
| (b), the main one | commits 1 to 160, and a second, nightly run of every fourth commit |
| (c) | commits 1 to 100, each with a re-run |

The records are those that CI writes: one job on Linux without shards, a run id and a commit for each record, one hour apart. All tests are in one suite and class, every failure has the same message, and names such as `t0042` are given in an order drawn from the seed, so nothing but the outcomes says what a test is. A test that is not said to fail always passes.

**Draws.** Whether a test fails on its own, and whether a group fails, is drawn from the seed, the scenario, the commit and the draw (first or second run of the commit), so it is the same in all shapes. An outage is an event in time: it is drawn as record positions, from 1 to 200, and these are the same in all shapes. `across-runs` is the exception, because which records are second runs differs between the shapes: its first record is drawn for each shape, from the positions from 11 to 199 that hold the second run of a commit (in shape (a), from all of them).

`flaky-large-outage` and `flaky-bursts` take the draws of `flaky-large`: for one seed they have the same tests, names and draws. A test fails when its draw is below its rate, so in a burst, where the rate is higher, it fails wherever it fails without one.

**Background.** Real suites are not silent between outages. In every scenario, 4% of the suite fail on their own at 5% and 2% at 20%, unless the scenario lists its own failing tests (`flaky-large`, `flaky-large-outage`, `flaky-bursts`, `quiet` and `limit-noisy`). In 1,000 tests that is about 6 failures in a record.

**Bursts.** In `flaky-bursts`, a record is a burst with a chance of 5%, drawn like a failure, and in a burst every rate is 8 times as high.

**An outage** has a first record, a length L of 1, 2 or 3 records (each with the same chance), and a **service**: a fixed set of m tests that no other service and no flaky test belongs to. It fails k of them, k drawn evenly from the whole numbers from 70% to 100% of m, rounded up. The same k tests fail in every record of the outage, whatever their own draw says. The first record is drawn evenly from 11 to 201 - L, unless the scenario says otherwise. In `limit-tail`, the record after the outage has to exist as well, so it is drawn from 11 to 200 - L. Where a history has several outages, at least one record lies between two of them: a draw that does not fit is drawn again.

**A group** of N tests that shares one flaky cause fails in each record with probability R. In a fuzzy group only k of the N fail, k drawn for that record evenly from 70% to 100% of N, rounded up. A member that also fails on its own does so by its own draw.

**A break** is a commit B, drawn evenly from 40 to 80, from which the broken tests fail in every record. In `break-fixed` they fail in the commits B to B + 9 only. B stops at 80 because shape (c) has only 100 commits, and `broken` needs 3 results in the sample.

### Scenarios

"Pass after" is the share of outages that are followed by a pass on the same commit, worked out from the positions alone, for one outage, in shapes (a) / (b) / (c), in percent.

| Scenario | Tests | What it holds | Pass after | What it asks |
| --- | --- | --- | --- | --- |
| `repeat-small` | 200 | 4 outages of one service of 60 | 0 / 20.1 / 49.9 | H2 |
| `once-large` | 1,000 | 1 outage of a service of 72 to 150, m drawn evenly | 0 / 20.1 / 49.9 | H12 |
| `mixed-large` | 1,000 | 6 outages, each of one of the services of 40, 80, 150 and 300 tests, drawn | 0 / 20.1 / 49.9 | H2, H12 and H13 together |
| `across-runs` | 200 | 1 outage of a service of 60, of 2 records, the first of them the second run of a commit (in shape (a), any record) | 0 / 0 / 100 | H13 |
| `group-N-R`, 15 scenarios | 500 | one group, N = 4, 8, 15, 40 or 100, R = 2%, 5% or 20% | no outage | Is the group found? |
| `fuzzy-N-R`, 15 scenarios | 500 | the same, fuzzy | no outage | Is a group found when not all of it fails? |
| `loose-40-R`, 3 scenarios | 500 | a group of 40, 40% to 100% of it each time, R = 2%, 5% or 20% | no outage | And when much less of it fails? |
| `group-alone` | 500 | a group of 40 at 5%; 10 of its members also fail on their own at 5% | no outage | Are they still `flaky`? |
| `flaky-large` | 2,000 | 100 tests that fail on their own at 1% and 100 at 5% | no outage | Does R2 hide flakiness? |
| `flaky-large-outage` | 2,000 | the same tests and draws, and 1 outage of a service of 150 | 0 / 20.1 / 49.9 | The same, with an outage among them |
| `flaky-bursts` | 2,000 | the same tests and draws as `flaky-large`, with bursts | no outage | Does R2 take failures in bunches for outages? |
| `break-fixed` | 500 | 60 tests break at commit B and are fixed ten commits later | no outage | `broken`, and how soon |
| `break-never` | 500 | the same, never fixed | no outage | `broken`, and how soon |
| `quiet` | 500 | 5 tests each that fail on their own at 1%, 5% and 20% | no outage | Is anything accused or grouped for no reason? |
| `limit-noisy` | 1,000 | 100 tests that fail on their own at 20%; 1 outage of a service of 30 | 0 / 20.1 / 49.9 | What R2 can't see |
| `limit-young` | 1,000 | 1 outage of a service of 100, its first record drawn from 1 to 5 | 0 / 20.0 / 53.3 | What R2 can't see while the history is young |
| `limit-small` | 1,000 | 3 outages of one service of 20 | 0 / 20.1 / 49.9 | How much does R2 see of a small outage? |
| `limit-tail` | 1,000 | 1 outage of a service of 100, of 2 records, and one more record in which 8 of its k tests still fail | 0 / 20.2 / 50.0 | What stays outside a mass failure while a service recovers |

0.1.1 also accuses when the pass came **before** the failure ([4.3](detection-model.md#43-mass-failures)). Where the first record is drawn from 11 on, a commit of the outage has a run outside the outage, before or after it, in 0 / 39.9 / 83.2% of the cases, and in `across-runs` in 0 / 100 / 100%.

Why these numbers:

* **200, 500, 1,000 and 2,000 tests.** The holes depend on the size of the suite: 60 tests are 30% of 200 and 6% of 1,000.
* **A service of 60 in 200.** 70% of it is 42 tests, so every outage passes the 20% rule of 0.1.1, and H12 can't show there.
* **Services of 72 to 150 in 1,000.** Between 5.1% and 15% of the suite fail: always under the 20% of 0.1.1.
* **Services of 40, 80, 150 and 300.** From 2.8% to 30% of the suite, on both sides of 20%.
* **4 outages, and 6.** A recurring group needs 3; 4 is the number in the existing benchmark, and 6 gives four services the chance to repeat.
* **Outages of 1 to 3 records, from record 11.** Long enough to reach into the next run, and late enough for R2 to have its 5 known runs. `limit-young` shows what happens before that.
* **Groups of 4, 8, 15, 40 and 100.** 4 is below the 5 tests that a group needs, so the new rules can't report it as a group. 8 is above that, but below the 10 of R2, which it reaches only together with other failures, so it is not reliably found. The tests of both can still be `flaky` one by one and show as a cluster. 15 and 40 are below 20% of 500, and 100 is exactly 20%.
* **R of 2%, 5% and 20%.** About 4, 10 and 40 failures of the group in 200 records. At 2% some seeds have fewer than the 3 that a group needs, and nothing can find those.
* **100 at 1% and 100 at 5%.** A usual of about 6 failures for each record, so a mass failure by R2 needs about 18.
* **Bursts of 8 times, in 5% of records.** About 48 of the 2,000 fail in a burst, far above 18 and far below the 400 of the 20% rule. Both numbers are a guess at a loaded machine.
* **A service of 30 among 100 tests at 20%.** About 20 fail on their own, so R2 needs about 60, and an outage adds only 21 to 30.
* **A service of 20.** 14 to 20 tests fail, and with the background R2 needs about 18.
* **60 of 500.** 12%: a mass failure by R2 and not by the 20% rule, so it tests whether R3 delays `broken`.

The four `limit` scenarios are reported and are **not** part of the success criteria, because the rules are known not to cover them fully.

### Labels

Each test of a scenario and seed has a label, which only the scoring reads:

* **outage:** among the k tests of at least one outage of that history;
* **shared cause:** a member of the group;
* **flaky alone:** fails on its own at a rate;
* **broken:** breaks at commit B;
* **stable:** none of these. A test of a service that no outage picked is stable.

A test can be both shared cause and flaky alone.

### Scoring

* **False accusations.** An outage, stable or broken test that is called `flaky` or `suspect`. Counted at record 200 and at any record. For each, also the number of seeds with at least one, because the tests of one outage do not fail independently.
* **Recall** of the flaky-alone tests at record 200: called `flaky`, and called `flaky` or `suspect`.
* **Records until `broken`.** For each broken test, the number of the first record with the status `broken`, counted from the first record of commit B. Tests never called are counted.
* **Verdicts at a break.** For each broken test, the verdict it gets in the first record of commit B, judged with that record as the current run and the records before it as history, as `gate --history` judges it. Counted by verdict, for 0.1.1 and for the new rules, and compared test by test (criterion 8).
* **Items** at record 200. For 0.1.1 they are its clusters, and later its groups and clusters. Every item counts, whatever its size: an item of 2 tests is judged like any other. An item **matches** a group of the scenario when at most 20% of its tests are not in that group.
  * A group is **found** when an item that matches it holds at least 80% of its tests. Shown for each scenario as the seeds in which it was found, beside the seeds in which the group failed together in 3 or more runs.
  * An item that matches no group is an **outage item** when at most 20% of its tests are outside one service that had an outage, and otherwise an **unmatched item**. Outage items are shown and not judged: "these tests keep failing together" is true of them. Unmatched items are counted against the detector.
* **Named nowhere.** A shared-cause test that is in no item and is not `broken`, `flaky` or `suspect`. This keeps a detector from gaining by saying nothing.
* A shared-cause test called `flaky` or `suspect` on its own is counted and shown. It is not called wrong.

**Seeds and intervals.** Seeds 1 to 20 are for settings, seeds 301 to 320 give the reported numbers, and no table holds both. Counts are pooled over the seeds, one unit is one test in one seed, and each share has its Wilson interval at 95% and the lowest and highest seed. A † marks every interval that rests on tests which do the same in every seed (stable and broken tests), because the seeds are copies for them and the interval is too narrow.

For `once-large`, the counts are also shown apart for the seeds in which a commit of the outage has a run outside it, and the others.

### Success criteria

Criteria 1, 3, 4 and 8 hold in **each scenario and each of the three shapes**, not only in (b) and not only pooled.

1. No outage test is called `flaky`, at any record, in any seed, in the existing benchmark or in any scenario but the `limit` ones. `suspect` at record 200 is below 1% of the outage results, one result for each outage test and seed.
2. On the existing benchmark, no category other than outage changes in any seed.
3. The recall of the flaky-alone tests over all seeds, for `flaky` and for `flaky` or `suspect`, loses little:
   * in `flaky-large` and `flaky-large-outage` it is at most 1 percentage point below that of 0.1.1 in the same scenario;
   * in `flaky-bursts` it is at most 2 percentage points below that of 0.1.1 **in `flaky-large`**. The loss against 0.1.1 in `flaky-bursts` itself is always shown beside it.
4. In `break-fixed` and `break-never`, each broken test is `broken` at the same record as with 0.1.1, or one record later at most.
5. The share of groups found is reported as it is, with the misses. It has no limit to pass.
6. Files written by 0.1.0 and 0.1.1 are read, and written back with the same bytes.
7. Analysis of 10,000 tests and 200 runs takes at most 10% more time and memory than with 0.1.1.
8. In `break-fixed` and `break-never`, each broken test gets the same verdict in the first record of commit B as with 0.1.1.

**Why bursts have a limit of their own.** R2 leaves the burst records out by design, so it can't use what 0.1.1 takes from them. It may lose those records and nothing more. They are 5% of the records, which by calculation costs about 1 point of recall.

**Stop rule.** If no tried setting of R2 meets criteria 1 and 3 together, 0.2.0 ships R1 and R3 without R2, and lists H12 as a known limit. Criterion 1 then leaves out the outages below 20% of the suite, which only R2 could see.

### What was known before the definitions were fixed

On 31 December 2026 the maintainer tried prototypes of R1 to R3 on hand-made histories, not on the scenarios or seeds of this page. Two results shaped what is written above:

* In bursts, R2 lost about 7 points of recall in shape (b), and about 4 in shape (c), against 0.1.1. That is why bursts have a limit of their own in criterion 3.
* While a commit kept 60 of 500 tests broken for 10 commits, with the background of this page, in shape (c), tests that are flaky on their own formed 15 false groups in 10 histories, each of 2 or 3 tests. That is why a group needs 5 tests.

### What this benchmark can't show

* It is made up, by the same people who wrote the rules.
* The criteria don't require any group to be found (criterion 5), so a detector that applies R3 and shows no group would pass criteria 1 to 4. For that reason "named nowhere" and unmatched items are always shown beside the values of 0.1.1.
* Apart from `flaky-bursts`, its failures are independent from record to record at a fixed rate. Real ones come in bunches.
* An outage fails the same tests in all of its records, and hits one service at a time.
* One job, no shards, no runner retries and no runner that is lost.
* Each scenario has one kind of trouble, or two. A real suite has all of them at once.
* The tests of one outage or group move together, so an interval over tests is too narrow. The count of seeds is the safer number.

## Changes

* **31 December 2026, after the review of the code.** One limit was written down: with a history that CI made, `gate` and `analyze` apply only the first line of R2 to the run that they judge. The section on pull requests had said "with a history" without that condition. No rule changed.
  * **The latest failure on the default branch.** Where only the second line had made the latest run of the default branch a mass failure, a pull request that failed the same tests in the same way was told "new failure". Such a failure now counts for those words, as [4.7](detection-model.md#47-verdict) says of all facts from history. No status changes.

* **31 December 2026, after the review of the first measurements.** Two rules of [What a user sees](#what-a-user-sees) changed, and the limits of R1 and R3 were written down. No scenario, score or criterion changed.
  * **Rows.** A test of a group had no row of its own. It now keeps the row when it has a status from its own failures, because it would lose its evidence and cost. This is common where flaky tests fail in bursts.
  * **Many groups.** Outputs for people show the first 10 groups. A history of 10,000 tests in which every 20th run was an outage gave 59 groups.

* **31 December 2026, before the group search was built.** Three points of R1 were unclear or missing. No scenario, score or criterion changed.
  * **Order of the groups.** They were to be ordered by lost runs. A failure in a mass failure costs no run (6.2), so that number is about 0 for every group and orders nothing. Groups are now ordered by their runs, then their tests, then their id. It follows that failures of a group are not counted as lost time, which they could be in 0.1.1.
  * **A pass in the same record.** One sentence ended a series at a pass on a runner retry, and another only at a pass on the newest failed commit or a later one. A retry pass in the same record now always ends the series.
  * **The limit of the search.** There was none. It is the one under [R1](#r1-a-group-is-one-item). Classes with the most tests go first, so that a large group is not left out for the many small classes of a fuzzy outage.
* **31 December 2026, after the first run.** "An outage" now says that `limit-tail` draws its first record from 11 to 200 - L, one record earlier than the others, because the record after the outage belongs to it. This was missing from the text. The benchmark has drawn it this way from its first run, and the shares of that scenario in the table were computed with it. No scenario, score or criterion changed.
