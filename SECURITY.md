# Security

## Reporting a problem

Please report it privately: open [a security advisory](https://github.com/thenamakop/flakeverdict/security/advisories/new) ("Report a vulnerability" on the Security tab). Don't open a public issue.

Say which version or commit you used, what you did and what happened. A small report file that shows the problem helps most. Remove secrets from it first.

## What counts

flakeverdict reads files that a pull request can write, and it runs with a workflow token. These are problems of security:

* a report file, test name or failure message that gets flakeverdict to run code, send a request, or write outside the files it names;
* text from a report that becomes markup, a link or a workflow command in a log, a summary, a comment or the HTML page;
* a change that is not yet merged which can write the shared history, or add to the quarantine that `gate` reads;
* a failed run that `gate` turns green without the proof that its rules ask for.

The [design](docs/designs/detection-model.md#9-escaping-and-other-security-rules) says what is protected and what is not. For example, `gate` prevents mistakes and is not a security barrier.

## Supported versions

Fixes go into the newest release.
