# The command line

Start with the [README](../README.md#quickstart), which shows how to install the command and run it once. This page holds the details.

You need Node 24 or later. `gate`, `quarantine` and the history also need git, 2.38 or later.

## Everyday commands

The examples come from a project with two packages, `a` and `b`, that each write `junit.xml`:

```sh
npm test --workspaces

# classify what the reports show
flakeverdict analyze packages/a/junit.xml packages/b/junit.xml
flakeverdict analyze "packages/*/junit.xml" --format md --out summary.md

# run the tests again until each one is decided, or a limit is reached
flakeverdict rerun --cmd "npx vitest run --reporter=junit --outputFile=junit.xml" --junit junit.xml --max-runs 200

flakeverdict doctor packages/a/junit.xml
```

`rerun` counts a report only when the run wrote it, so a fixed path is enough. For a command that needs a new folder each time, `{runDir}` names one. It is put into the command as plain text, so put quotes around it if the path of your temp folder has a space. The quotes must reach the command that runs your tests, and how you write them depends on your shell:

```text
bash, zsh and other Unix shells, and PowerShell 7.3 or later:
flakeverdict rerun --cmd 'node --test --test-reporter=junit --test-reporter-destination="{runDir}/junit.xml"' --junit "{runDir}/junit.xml"

Windows PowerShell 5.1:
flakeverdict rerun --cmd 'node --test --test-reporter=junit --test-reporter-destination=\"{runDir}/junit.xml\"' --junit "{runDir}/junit.xml"

cmd:
flakeverdict rerun --cmd "node --test --test-reporter=junit --test-reporter-destination=\"{runDir}/junit.xml\"" --junit "{runDir}/junit.xml"
```

`FLAKEVERDICT_RUN_DIR` holds the same path and needs the same quotes where you write it in `--cmd`. It needs none where your test runner's own configuration reads it.

## Known flaky tests

`gate` runs your tests and turns the result green only if every failure is quarantined:

```sh
flakeverdict gate packages/a/junit.xml packages/b/junit.xml --base "$(git rev-parse origin/main)" -- npm test --workspaces
```

`gate` shows a short id for each failure that is not quarantined. Pass that id, and a report that holds the test, to `quarantine add`:

```sh
flakeverdict quarantine add faa04274d57a packages/a/junit.xml --reason "fails every third run" --owner sam --expires 2027-03-31
flakeverdict quarantine list
flakeverdict quarantine remove faa04274d57a
```

In PowerShell, write `'--'` with the quotes, because PowerShell removes a bare `--` before the script that npm installs can see it:

```powershell
flakeverdict gate packages/a/junit.xml packages/b/junit.xml --base $(git rev-parse origin/main) '--' npm test --workspaces
```

* **Name each report file.** If a named file is missing, `gate` does not apply quarantine. A pattern such as `packages/*/junit.xml` can't show that a package crashed before it wrote its report.
* **Keep coverage, lint and other limits in their own steps.** `gate` sees one exit code, so it can't see a second reason for a failure.
* **An entry counts once it is on the base branch.** `gate` takes `.flakeverdict/quarantine.json` from the base commit: the one you give with `--base`, or in GitHub Actions the one that the event names. An entry in your working tree excuses nothing, so a change can't quarantine its own failures. Merge the entry first, in its own pull request.
* **Quarantine is per test.** A report can show tests that keep failing together as one group. An entry is still for one test: each failing test of a group needs its own. A new group does not fail `--fail-on-new-flaky`, which counts only the verdict "flaky on this commit", and no failure in a mass failure gets that verdict.
* **"Far more failures than usual" needs runs of the same kind.** `gate` and `analyze` take the run that they judge as a local one. With `--history` they find what is usual in the local runs of that file. With a history that CI made there are none, so only the first rule for a mass failure applies: at least 5 failed tests that are at least 20% of those that ran. The Action's report is not affected.

## Leaving quarantined tests out of the run

`gate` runs every test and excuses the quarantined failures. cargo-nextest and pytest can also skip them:

```sh
# cargo-nextest: the file is one filterset expression
flakeverdict quarantine export --format nextest --out quarantine.filter --base "$(git rev-parse origin/main)"
cargo nextest run -E "$(cat quarantine.filter)"

# pytest: the file is a small plugin. Keep it in the project root and run from there
flakeverdict quarantine export --format pytest --out quarantine_deselect.py --base "$(git rev-parse origin/main)"
python -m pytest -p quarantine_deselect
```

Say you have two tests and `tests::checkout` is quarantined. The cargo-nextest file holds the first line below, and the run leaves that test out:

```text
not ((binary_id(=shop) & test(=tests::checkout)))

    Starting 1 test across 1 binary (1 test skipped)
        PASS [   0.018s] (1/1) shop tests::search
     Summary [   0.018s] 1 test run: 1 passed, 1 skipped
```

The same for `test_checkout` with pytest:

```text
test_shop.py .                                                           [100%]

======================= 1 passed, 1 deselected in 0.04s =======================
```

* **On a pull request, the list must come from the base commit.** In GitHub Actions the event names that commit, `--base` is not used, and the checkout must hold it (`fetch-depth: 0`). Elsewhere give `--base`: without it the list is read from the working tree, so a change could leave out the very test that it breaks. A skipped test tells nothing: prefer `gate` where you can.
* **Exact names only.** An entry that the runner's syntax can't name exactly is reported and its test still runs. pytest needs the file of each test, which its reports hold with `junit_family=xunit1`.
* **A removed test binary stops cargo-nextest** ("operator didn't match any binary IDs"). `flakeverdict quarantine remove <id>` fixes it. An entry for a removed test in a binary that is still there does nothing.
* **Only active entries.** Run the export before each test run, so that an expired entry stops counting.
* **Only entries.** The export lists quarantined tests and nothing else: a group in a report adds none.

## Commands, options and exit codes

`flakeverdict --help`:

```text
flakeverdict: find flaky tests in JUnit reports

Usage: flakeverdict <command> [options]

Commands:
  analyze <files or patterns...>   Classify the tests in report files, a history file or both
  rerun --cmd <command> --junit <file>
                                   Run the tests again until each one is decided
  gate <reports...> -- <command>   Run the tests, and let only quarantined failures pass
  quarantine add <id> <reports...> Record a known flaky test (also: remove <id>, list, export)
  doctor [reports...]              Say why there is no answer yet, or why a name or setting fails
  report [files...] --html <file>  Write the result as one HTML page

analyze:
  --history <file>      Read this history file, and add these reports to it
  --sha <commit>        The commit that was tested (default: git HEAD)
  --dialect <runner>    generic, vitest, jest, pytest, nextest, gotestsum, surefire, playwright
  --max-tests <n>       Reject a report with more tests (default: 1000000)
  --out <file>          Write the result to a file

rerun:
  --cmd <command>       The test command. {runDir} and {runIndex} are replaced, and
                        are also in FLAKEVERDICT_RUN_DIR and FLAKEVERDICT_RUN_INDEX
  --junit <pattern>     The report it writes, with the same placeholders. Can repeat
  --test <id>           A test by its short id. Can repeat (default: the suspects
                        in the history, or else every test)
  --max-runs <n>        Stop after this many runs (default: the largest budget)
  --max-time <time>     Stop the whole call, such as 90s, 5m or 1h (default: 30m)
  --timeout <time>      Stop one run (default: none)
  --confidence <share>  Above 0 and below 1 (default: 0.95)
  --assumed-rate <share>  The failure rate that the budget looks for (default: 0.02)
  --shell <shell>       The shell for the command (default: cmd on Windows, else /bin/sh)
  --history <file>      The local history (default: .flakeverdict/rerun-history.jsonl)
  --sha <commit>        The commit that is tested (default: git HEAD)
  --dialect <runner>    As for analyze
  --out <file>          Write the result to a file

gate:
  -- <command>          Run this command and judge its reports. Quote the whole command
                        if it needs a shell, and in PowerShell write '--'
  --runner-exit <code>  Instead of a command: the exit code of tests that have already run
  --started-at <time>   When those tests began, such as 2026-01-31T12:00:00Z. Without it,
                        quarantine is advice only
  --base <commit>       Read quarantine and config from this commit (a full commit id).
                        On GitHub the event names it. Without one, nothing is quarantined
  --fail-on-new-flaky   Fail when this run shows a flaky test that is not quarantined
  --history <file>      Read it, to say whether a failure is new
  --dialect, --max-tests, --out  As for analyze
  Name each report file, as a/junit.xml b/junit.xml. A named file that is missing keeps
  quarantine out. A pattern, such as packages/*/junit.xml, can't show that one is missing.
  gate exits with the codes below. 0: the build may pass. 1: it must stay or become red.
  If flakeverdict itself fails, gate exits with the exit code of the test command.

quarantine:
  add <id> <reports...>  <id> is the short id that a report shows, and the reports hold the test
    --reason <text>      Why
    --owner <name>       Who looks after it
    --expires <date>     The first day on which the entry no longer counts, as YYYY-MM-DD
  remove <id>
  list
  export                 Write the active entries as a list that a runner leaves out
    --format <runner>    nextest or pytest
    --out <file>         For pytest a module name such as quarantine_deselect.py
    --base <commit>      Read the list from this commit, as gate does. Use it on pull requests
    Run pytest from the folder that holds the file: python -m pytest -p quarantine_deselect
    Run nextest with: cargo nextest run -E "$(cat <file>)"
  gate reads .flakeverdict/quarantine.json from the base commit, so an entry counts once merged.
  Quarantine is per test: each failing test of a group needs its own entry.

doctor:
  --history <file>      Look at this history. Can repeat
  --dialect, --max-tests, --out  As for analyze
  doctor changes nothing. It exits with 3 if a report, the config or a history is damaged.

report:
  --html <file>         The page to write. It needs no network to open
  --history <file>      Read this history file. It is not changed
  --no-messages         Leave out failure messages, for a page that others can read
  --sha, --dialect, --max-tests  As for analyze

analyze, rerun, gate, doctor and quarantine list:
  --format <format>     table (default), json or md

Every command:
  --no-color            No colors in the table
  --quiet               No notes about progress
  --help                This text

flakeverdict --version prints the version.

Exit codes:
  0  success
  1  a policy failed (gate: the build must be red)
  2  wrong use of the command line
  3  an input file is missing, damaged or over a limit
  4  rerun stopped with at least one test undecided
  5  flakeverdict itself failed
  130  stopped with Ctrl+C
```

## Runner notes

**pytest-rerunfailures:** its reports don't say why a test was rerun, so flakeverdict treats rerun tests as ambiguous and can't classify them. Turn reruns off for the runs flakeverdict reads, and get evidence from CI job re-runs ("Re-run failed jobs" on GitHub) or `flakeverdict rerun` instead.
