# Changelog

All notable changes to this project are written down here. The format is [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the version numbers follow [Semantic Versioning](https://semver.org/). Before 1.0.0, a minor version may change behaviour.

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
