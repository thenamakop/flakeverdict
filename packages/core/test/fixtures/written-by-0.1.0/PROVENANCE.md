# Files written by flakeverdict 0.1.0

Made on 2026-12-31 with the released version, never with the code of this repository. **Never edit a file here** ([ADR 0017](../../../../../docs/adr/0017-read-files-of-earlier-versions.md)). The test names are made up.

`report.mjs` is the input: it writes the JUnit report of a run, and the run number decides what fails.

## The command

`@thenamakop/flakeverdict@0.1.0` from npm, on Node 24.21.0 and Windows, in an empty folder that is not a git repository, with `report.mjs` in it. `A` is 40 times `a`, `B` is 40 times `b`.

```sh
npm install @thenamakop/flakeverdict@0.1.0

# full.ndjson: for n from 1 to 205, with the commit A up to 150 and B after it
node report.mjs r.xml n
flakeverdict analyze r.xml --history full.ndjson --sha A --dialect surefire

# rerun.ndjson (exit code 0 or 4)
flakeverdict rerun --cmd "node report.mjs {runDir}/r.xml {runIndex}" --junit "{runDir}/r.xml" --history rerun.ndjson --sha B --dialect surefire --max-runs 21 --format json

# quarantine.json: the short ids come from the output of rerun
node report.mjs q.xml 1
flakeverdict quarantine add <id of "pays"> q.xml --reason "the payment service is slow" --owner sam --expires 2999-01-01
flakeverdict quarantine add <id of "totals in €"> q.xml --reason "rounding, see \"tax\" ticket" --owner kim --expires 2999-06-30

# for each of the three histories
flakeverdict analyze --history <name>.ndjson --format json > <name>.result.json
```

## The Action

`record-only.ndjson` is what `mode: collect` uploaded. The bundle is `action/dist` of the tag `v0.1.0` (`git archive v0.1.0 action/dist action.yml`), run with the report of run 7 against a local stand-in for the artifact service and the jobs API, with `GITHUB_SHA` set to `A`, `GITHUB_RUN_ID` 1001, `RUNNER_OS` Linux, and the inputs `reports: report.xml`, `dialect: surefire`, `environment: {"node":"24"}`.

## What they hold

| File | Holds |
| --- | --- |
| `full.ndjson` | 200 runs on two commits and the old totals of 5 more, one of them with evidence; passed, failed, skipped and ambiguous results. Its retry is in a run that became totals, and is kept as evidence there |
| `rerun.ndjson` | 21 iterations of one `rerun` call, one of them with a retry and its attempts |
| `record-only.ndjson` | One run of a CI job |
| `quarantine.json` | Two entries |

No run holds a mass failure, because the rule for those is planned to change. The results of `analyze` from a history alone hold no verdicts, so the lists `failures` and `unjudged` are empty.
