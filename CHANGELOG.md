# Changelog

All notable changes to this project are written down here. The format is [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the version numbers follow [Semantic Versioning](https://semver.org/). Before 1.0.0, a minor version may change behaviour.

## [Unreleased]

No status, measured number or file format changed.

### Added

* The limits now say that one outage in a large suite, or an outage that lasts over several runs, can mark many tests `flaky`.
* A second benchmark, for tests that fail together (`bench/groups/`), and the proposed rules that it will judge ([ADR 0018](docs/adr/0018-shared-failures-as-one-item.md)). The rules are not built.

### Fixed

* `gate -- <command>` no longer rejects the report that the command wrote when the system clock went back while it ran. With `--fail-on-new-flaky`, such a rejection let a run with a new flaky test pass.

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
