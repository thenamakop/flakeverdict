# ADR 0017: Every version reads the files of every earlier one

- Status: Accepted
- Date: 2026-12-31
- Deciders: Maulik Gupta

## Context

0.1.0 is released, so people have histories and quarantine files that it wrote. A history is not a cache: it holds the runs that the statuses are made from, and people write reasons and owners into a quarantine file. Only format 1 exists today. Without a rule, the first change of a format would call those files damaged, and a project would lose its history on upgrade.

## Options considered

| Option | Pros | Cons |
| --- | --- | --- |
| Read every released format | An upgrade loses nothing | Each format change needs a reader for the old one |
| Start fresh on a new format | No old code | A project loses its history, and `stable` needs 149 runs again |
| Decide at the first format change | Nothing to do now | No file written by a release would be at hand to test against |

## Decision

Every released version can read the files of every earlier one.

## Consequences

Two things are kept apart.

* **The files.** What a released version wrote (histories, record-only files, `quarantine.json`) is kept in `packages/core/test/fixtures/written-by-<version>/`. It is never edited, and every later version must read it. A change of a format adds a reader for the old one and a fixture of its own.
* **The analysis results.** The results stored beside those files may change, but only together with a deliberate change of the detection rules that the changelog names.

The fixtures hold no mass failures, because the rule for those is planned to change.
