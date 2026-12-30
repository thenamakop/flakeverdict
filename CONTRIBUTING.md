# Contributing

Bug reports and pull requests are welcome. For a change in how tests are classified, open an issue first: the rules are written down in the [design](docs/designs/detection-model.md) and were measured in the [evaluation](docs/EVALUATION.md), so such a change means measuring again.

Report a security problem as [the security policy](SECURITY.md) says, not in an issue.

## Set up

You need Node 24, pnpm (the version in `package.json`) and git 2.38 or later.

```sh
pnpm install
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

CI runs these on Linux, Windows and macOS. One test needs pytest and is skipped without it, and a few run on one operating system only.

## Layout

| Folder | What |
| --- | --- |
| `packages/core` | Reading reports, history, analysis, reports. No file system, network, clock or randomness in the analysis |
| `packages/node` | What the command and the Action share that needs Node: files and git |
| `packages/cli` | The `flakeverdict` command, published as `@thenamakop/flakeverdict` |
| `action`, `action.yml` | The GitHub Action |
| `bench` | The benchmark behind the evaluation |
| `docs` | The plan, the designs, the decisions (`adr/`) and the [glossary](docs/GLOSSARY.md), whose words the code uses |

## Before a pull request

* **`action/dist` is committed.** After a change to code that the Action uses, run `pnpm build` and commit the result. CI fails when the two differ.
* After a change to `packages/core/src/report/page.ts`, run `pnpm generate:page`.
* A change in behaviour comes with a test that fails without it.
* **Files of released versions must stay readable.** Never edit a file under `packages/core/test/fixtures/written-by-*/` ([ADR 0017](docs/adr/0017-read-files-of-earlier-versions.md)).
* The results stored beside them change only with a deliberate change of the detection rules that the changelog names.
* Text from a report is hostile until escaped: names and messages can hold anything.
* The `--help` text is also in [docs/cli.md](docs/cli.md), and a test compares the two.
