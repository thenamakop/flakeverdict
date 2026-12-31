# Roadmap

What is not in v0.1.1. Nothing here is promised or dated. The limits of the current version are in [design section 11.7](designs/detection-model.md#117-known-limits) and in the [Action guide](github-action.md#more-limits).

## Features

| Idea | Why it is not in v0.1.1 | Where it is discussed |
| --- | --- | --- |
| `--git` mode: check whether a test or its imports changed between two results | It was meant to keep real regressions from looking like flakiness. Counting failure streaks already does most of that, because a bug and its fix make only one streak | [ADR 0013](adr/0013-leave-out-git-mode.md) |
| A hint for order-dependent tests, which fail only when the full suite runs | It needs runs of single tests, and `rerun` can't do that for every runner | [Plan 6.7](PLAN.md#67-order-dependence-hint) |
| History on other CI systems, such as GitLab or Jenkins | flakeverdict can't check there which runs to trust. Single reports, `rerun` and `gate --base` work anywhere | [ADR 0010](adr/0010-trusted-runs-only.md) |
| Settings for the environment: an `environment-key` that replaces the default, and more matrix keys to ignore | The `environment` input already names the environment, and nobody has needed more | [Design 12.1](designs/detection-model.md#121-not-in-v010) |

## Ideas that need a decision first

**Keep the results of attempt 1 in the Actions cache.** "Re-run all jobs" removes what the first attempt uploaded, so a test that failed and then passed on one commit is not found. A cache entry would survive the re-run. Before anything is built: can a cache entry be trusted like an artifact? History is only taken from runs that GitHub says are trusted ([design 8.3](designs/detection-model.md#83-which-histories-are-read)). A cache entry names no run, and a pull request can write entries of its own branch. It would have to be read only as evidence of the same run, never as history, or not at all.

**Report repeated outages as one item.** When the same large group of tests fails together and passes again, for the third time, each of them is accused. That finds a flaky fixture that they share, and it is wrong for an outage. One item that says "these tests keep failing together", without a status for each test, would cover both. The same release can also mark many tests `flaky` after one outage in a large suite, or after an outage that lasts over several runs: look at the tests that failed together before you quarantine them. The rules that would change this are proposed in [shared failures](designs/shared-failures.md), and a second benchmark, `bench/groups/`, was written before them to judge them.

## Smaller things

| Idea | Why it is not in v0.1.1 |
| --- | --- |
| A warning when a test name looks like a secret, such as a connection string or a known token format | Names are stored as they are, and masking them would change the test ids. A warning would not |
| Node 22 | It is left out on purpose: it reaches end of life on 30 April 2027 |

## Shortcuts in the code

Each has a `TODO:` comment at its place, which says what would replace it.

| Where | The limit today |
| --- | --- |
| `packages/core/src/analyze/fingerprint.ts` | Source files are known by a list of extensions. Others keep their line numbers in the fingerprint |
| `packages/core/src/analyze/mass.ts` | Every pair of mass failures is compared |
| `packages/core/src/analyze/settings.ts` | The limit on pairs for clusters can take over 5 s in an extreme suite |
| `packages/core/src/ingest/xml.ts` (3) | The size limits reach into private parts of the pinned XML parser |
| `packages/core/src/quarantine/export.ts` | A test of a custom harness with runs of spaces in its name is not left out by the nextest export |
| `packages/node/src/reports.ts` | The message text of the first 1,000 different failures is kept |
| `tsconfig.base.json` | Type checks skip library types, because of one dependency |

## The benchmark

* A group of truly flaky tests that fail together, and outages that differ from each other. Both are in the second benchmark (`bench/groups/`). Judging the three settings of mass failures with it is still to do.
