# flakeverdict

**Find the tests that lie.** flakeverdict reads the JUnit XML your test runner already writes, tells a *flaky* test (it passes and fails on the same code) from a *broken* one, says how sure it is, and reruns a test until it is decided or a limit is reached.

> Status: **early.** 0.1.1 is the current release, and behaviour may still change before 1.0.

It is open source, needs no server or database, and works with any test runner that can write JUnit XML:

* **On your machine**, `flakeverdict rerun` runs your test command again and again, and stops as soon as each test is decided.
* **On pull requests**, a GitHub Action keeps a history in workflow artifacts, writes a job summary and keeps one comment.

![A terminal: flakeverdict rerun runs a small test file 149 times and finds that one of its two tests is flaky](https://raw.githubusercontent.com/thenamakop/flakeverdict/master/docs/images/rerun.gif)

*Real output of a real run of the [quickstart](#quickstart), drawn as a terminal. Waiting is cut.*

## Why

A flaky test passes and fails on the same code, because of a race, a timeout, shared state or the order the tests ran in. Teams learn to click "re-run" and stop trusting red builds, which defeats the point of CI. Google has reported that flaky tests cause 4.56% of its test failures, and Microsoft about 5% for Windows and Dynamics ([both cited by Alshammari et al.](https://par.nsf.gov/servlets/purl/10273428)). They often fail together: in a study of 810 flaky tests in 24 Java projects, 75% belonged to a cluster of tests whose failures co-occur ([Parry et al., 2025](https://eprints.whiterose.ac.uk/id/eprint/236252/1/3756681.3756945.pdf)).

## Quickstart

You need Node 24 or later.

```sh
npm install -g @thenamakop/flakeverdict
```

In an empty folder, save this as `cart.test.mjs`. Its second test fails about one time in four:

```js
import assert from 'node:assert';
import { test } from 'node:test';

test('adds up the cart', () => assert.strictEqual(1 + 1, 2));

test('loads the prices in time', () => {
  // Fails about one time in four, like a slow network.
  assert.ok(Math.random() > 0.25, 'the price service took too long');
});
```

Then rerun it with Node's own test runner, which writes the JUnit report:

```sh
flakeverdict rerun --cmd "node --test --test-reporter=junit --test-reporter-destination=junit.xml" --junit junit.xml
```

The call takes about a minute, and ends like this. The iteration on which the test first fails differs each time:

```text
2 tests decided, 0 undecided after 149 runs in 48 s
  flaky: test > loads the prices in time (6d3b24febd2c)
    passed and failed: failed on run 8
  not reproduced here: test > adds up the cart (c6822f1124b5)
    no failure in 149 runs: fails less than 2.0% of the time here, at 95% confidence
```

With your own tests, change `--cmd` to the command that writes a JUnit report, and `--junit` to that file. `flakeverdict analyze <report files>` classifies reports without running anything, and `flakeverdict gate` keeps a known flaky test from turning the build red. All commands: [the command line](https://github.com/thenamakop/flakeverdict/blob/master/docs/cli.md).

## GitHub Action

The Action runs after your tests. Use it by the full SHA of the release's commit: a branch or a tag can be moved to other code later, and the Action is given your workflow token. A full SHA always names the same code.

For one test job ([docs/examples/single-job.yml](https://github.com/thenamakop/flakeverdict/blob/master/docs/examples/single-job.yml)):

```yaml
# One job runs the tests, so one step does everything.
# Replace <full commit SHA> with the commit of the release that you use.
name: Tests
on:
  push:
    branches: [main]
  pull_request:
  # A nightly run of the same code is what shows that a test is flaky.
  schedule:
    - cron: "17 3 * * *"

permissions:
  contents: read # the code, and the commit of a history on a private repository
  actions: read # earlier histories, and the start of the job
  pull-requests: write # the comment

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7
        with:
          persist-credentials: false # the tests need no token in the checkout
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7
        with:
          node-version: 24
      - run: npm ci
      # No retries, so that each failure is in the report. A retry set on one test still applies.
      - run: npx vitest run --retry=0 --reporter=default --reporter=junit --outputFile=junit.xml
      # Also after failed tests: those are the runs that say the most.
      - uses: thenamakop/flakeverdict@<full commit SHA>
        if: ${{ !cancelled() }}
        with:
          reports: junit.xml
```

Change `main` to your default branch, because the Action reads history only from runs of that branch, and change the test steps to yours. The nightly run matters: a test that passes one night and fails the next on the same commit is flaky.

Other setups: a [matrix with one report job](https://github.com/thenamakop/flakeverdict/blob/master/docs/examples/matrix.yml), and [quarantine with `gate`](https://github.com/thenamakop/flakeverdict/blob/master/docs/examples/gate.yml). Inputs, outputs, permissions and how history is kept: [docs/github-action.md](https://github.com/thenamakop/flakeverdict/blob/master/docs/github-action.md).

## What you see

The job summary and the comment give a verdict for each failure, or say why there is none, and list the flaky tests. These lines are cut from a real pull request comment:

- ` tests/shop.test.js > shop > pays `: ` flaky on this commit `
  - ` failed 2 of 6 runs on master, same failure fingerprint `

| Status | Test | Detail |
| --- | --- | --- |
| flaky | ` tests/shop.test.js > shop > pays ` | failed 3 of 7 runs (15.8% to 75.0%); passed and failed on ` 00b6182 `; about 0.2 min per week (3 lost runs) |
| flaky | ` tests/database.test.js > database > opens a connection ` | failed 2 of 7 runs (8.2% to 64.1%); passed and failed on ` 00b6182 `; about 0.1 min per week (2 lost runs) |

Each test gets one status. Results that share one name and can't be told apart get none.

| Status | Meaning |
| --- | --- |
| flaky | Its outcome changed on the same code |
| suspect | It keeps failing now and then, without proof on one commit |
| broken | It fails consistently and needs a fix |
| stable | It has enough passes in a row to support the claim. It does not mean "not flaky" |
| insufficient data | It has too few results for any other status |

### The HTML report

One page with what failed, what is flaky and how often, and a pass and fail timeline for each listed test. It needs no server and no network.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/thenamakop/flakeverdict/master/docs/images/report-dark.png">
  <img src="https://raw.githubusercontent.com/thenamakop/flakeverdict/master/docs/images/report-light.png" alt="The HTML report: 1 broken and 11 flaky tests of 640, a filter by name and status, and a table with each listed test's failure count and a timeline of its runs">
</picture>

```sh
flakeverdict report --html report.html --history history.ndjson
```

The page holds failure messages unless you pass `--no-messages`, and it says so at the top. **Don't publish a page with messages**: they can hold secrets, and nothing masks them there.

In the Action, `html-report: true` uploads the page with each run. It then holds test names and no failure messages: [details](https://github.com/thenamakop/flakeverdict/blob/master/docs/github-action.md#the-html-report).

## How well it works

The core rule: if the same test both passed and failed on the same commit, it is flaky. Everything statistical (suspects, confidence, rerun budgets) builds on that, and the [evaluation](https://github.com/thenamakop/flakeverdict/blob/master/docs/EVALUATION.md) measures precision and recall on a benchmark of tests with known, seeded flakiness. On that benchmark, after 200 CI runs that include a nightly run, flakeverdict calls 86.5% of the flaky results `flaky` (476 of 550). Most of the misses are tests that fail only 1% of the time. It accuses no stable, broken, fixed or regression test, but it does call all 80 tests that failed together in four outages `flaky`: precision is 54.3% with those tests and 100.0% without them.

## Limits

* **An outage can mark healthy tests `flaky`.** In a large suite, one outage that fails less than 20% of the tests can mark each of them once they pass again on the same commit, and so can an outage that lasts from one run into the next. Look at the tests that failed together before you quarantine them.
* **Use "Re-run failed jobs".** It keeps the first attempt. "Re-run all jobs" makes GitHub delete it, so a test that failed and then passed is not seen.
* **A secret in a test name is stored unmasked** in the history artifact.
* **The `gate` example also runs when a pull request's description is edited.** That runs the tests again and can turn a flaky failure green. Skipping the job is no fix, because GitHub counts a skipped job as passed.
* **A pull request from a fork gets no comment,** only the job summary.
* **In a matrix, use one report job.** A test job that never ran its `collect` step may go unnoticed.
* **Merge queues and pull requests from forks were not tried** on real GitHub.
* **Turn retries off in the runs that flakeverdict reads,** in Vitest, Jest and pytest: their reports leave out the failed attempts. With Vitest and Jest, a test that failed and then passed on a retry looks like a plain pass. With pytest-rerunfailures, a rerun test shows up more than once and nothing says why, so flakeverdict treats it as ambiguous and can't classify it. For evidence, use CI job re-runs ("Re-run failed jobs" on GitHub) or `flakeverdict rerun`.
* **Tests that use new random seeds on each run** (property tests, fuzzers, simulation sweeps) can fail on one run and pass on the next because of a real bug, and flakeverdict calls that `flaky`. Fix the seed in the runs that flakeverdict reads, or leave those tests out.
* **`gate`, `quarantine` and the history need git,** 2.38 or later.

More limits: [the Action](https://github.com/thenamakop/flakeverdict/blob/master/docs/github-action.md#more-limits), [the command line](https://github.com/thenamakop/flakeverdict/blob/master/docs/cli.md) and [design section 11.7](https://github.com/thenamakop/flakeverdict/blob/master/docs/designs/detection-model.md#117-known-limits).

## More

* [The command line](https://github.com/thenamakop/flakeverdict/blob/master/docs/cli.md) and [the GitHub Action](https://github.com/thenamakop/flakeverdict/blob/master/docs/github-action.md)
* [Roadmap](https://github.com/thenamakop/flakeverdict/blob/master/docs/ROADMAP.md) and [changelog](https://github.com/thenamakop/flakeverdict/blob/master/CHANGELOG.md)
* [The plan](https://github.com/thenamakop/flakeverdict/blob/master/docs/PLAN.md) and [the decisions](https://github.com/thenamakop/flakeverdict/blob/master/docs/adr/)
* [Contributing](https://github.com/thenamakop/flakeverdict/blob/master/CONTRIBUTING.md) and [reporting a security problem](https://github.com/thenamakop/flakeverdict/blob/master/SECURITY.md)

## License

[MIT](https://github.com/thenamakop/flakeverdict/blob/master/LICENSE) © 2026 Maulik Gupta
