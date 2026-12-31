# Changelog

All notable changes to this project are written down here. The format is [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the version numbers follow [Semantic Versioning](https://semver.org/). Before 1.0.0, a minor version may change behaviour.

## [Unreleased]

Statuses change where tests fail together. The history format does not change. The published numbers are still those of 0.1.1.

### Added

* Tests that keep failing together are one **group** in every output, and a `groups` field in the JSON report. A test of a group has its own row only when it is `broken`, `flaky` or `suspect`. Outputs for people show the first 10 groups.
* A second mass failure line: far more tests fail than usual, at least 10 and three times the median. The settings are `surgeMinFailures`, `surgeFactor` and `surgeKnownRuns`.
* A second benchmark, for tests that fail together (`bench/groups/`), with [the rules it judges](docs/designs/shared-failures.md) ([ADR 0018](docs/adr/0018-shared-failures-as-one-item.md)).

### Changed

* A failure in a mass failure is never evidence for `flaky` and starts no streak for `suspect`. An outage no longer accuses its tests, also when it comes back.
* Tests that failed together in 3 or more runs are no longer called `flaky` for it. Their failures are no longer counted as lost time.
* A change that adds one race to many tests at once no longer fails `gate --fail-on-new-flaky`: they are a mass failure.
* Evidence that 0.1.x stored from outages can't be told from real evidence. It fades after 149 passes in a row.

### Fixed

* `gate -- <command>` no longer rejects the report that the command wrote when the system clock went back while it ran. With `--fail-on-new-flaky`, such a rejection let a run with a new flaky test pass.
* A history with more than about 4,000 mass failures, which a long history of many shards can hold, is analyzed and compacted. It stopped with `RangeError: Map maximum size exceeded`, also in 0.1.1.

### Known limits

* In runs in which many flaky tests fail at once, they can form a group.
* A group whose tests fail very irregularly can be named nowhere. The lines about mass failures still show those runs.
* `broken` usually comes one run later than in 0.1.1.
* In suites with such bursts, fewer flaky tests are found than by 0.1.1.
* `gate --history` and `analyze --history` compare the run they judge only with local runs. With a history that CI made, far more failures than usual is not a mass failure for that run.

## [0.1.1] - 2026-12-31

No status, measured number or file format changed.

### Added

* The first Action run of a job says to turn test retries off, when the report is from Vitest, Jest or pytest (`mode: full`).
* The command page shows how to quote `{runDir}` in Unix shells, PowerShell and cmd.
* Files written by 0.1.0 are kept as tests, so that later versions keep reading them ([ADR 0017](docs/adr/0017-read-files-of-earlier-versions.md)).
* An icon and a colour for the Marketplace.
* CI also runs on macOS.

### Changed

* `rerun` prints one entry for the undecided tests that never failed, when there are more than 20. The text and Markdown output change; JSON, exit codes and the history file do not.
* The example workflows turn Vitest retries off.
* The documents name more limits: hidden retries, tests with new random seeds, and projects that rest for weeks.

### Fixed

* When a run wrote no report and the path of the temp folder has a space, `rerun` says that `{runDir}` needs quotes.

## [0.1.0] - 2026-12-28

The first version.

### Added

* Reading of JUnit XML from Vitest, Jest, pytest, cargo-nextest, Go (gotestsum), Maven Surefire and Playwright, and of plain JUnit files, including retry markers. Reports are treated as untrusted and have size limits.
* A status for each test (flaky, suspect, broken, stable or insufficient data), a verdict for each failure, and confidence intervals on failure rates. Results that can't be told apart get neither status nor verdict.
* The `flakeverdict` command: `analyze`, `rerun`, `gate`, `quarantine`, `doctor` and `report`.
* A GitHub Action that keeps history in workflow artifacts, writes a job summary and one pull request comment, and can gate a run on a quarantine file.
* One self-contained HTML report, from the command or from the Action.
* Quarantine export for cargo-nextest and pytest.
* An [evaluation](docs/EVALUATION.md) on a benchmark of tests with seeded flakiness.

The limits of this version are in [design section 11.7](docs/designs/detection-model.md#117-known-limits), and what is left for later is in the [roadmap](docs/ROADMAP.md).
