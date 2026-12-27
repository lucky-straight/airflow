# Maintaining

For whoever sorts issues, reviews and publishes.

## Issues

A new issue arrives with its kind (`bug`, `enhancement` or `harness`) and with `needs triage`. Read it, remove that label, and choose one way out:

| Situation | What to do |
|---|---|
| Something is missing | `needs info` and a precise question. Close it after 14 days without an answer |
| Already reported | `duplicate`, link the other one, close |
| Clear and agreed | `ready`, with what "done" means. Add `good first issue` if it needs no knowledge of the project |
| Not for Airflow | `wontfix`, one line with the reason, close |
| A vulnerability | Ask for a private report, then remove the details from the public text |

Add `app`, `relay` or `protocol` for the part it touches, and `breaking` if older versions would notice.

A person who writes in a `ready` issue that they are taking it gets it for seven days, longer if a draft pull request is moving.

## Reviews

Read in this order, and stop at the first problem:

1. Does it do what the issue agreed, and only that?
2. Does it respect the [rules that do not bend](../AGENTS.md#rules-that-do-not-bend)? Look twice at `events.ts`, `reducer.ts`, `crypto.ts`, `vault.ts`, `harness-host.ts`, `tools.ts`, `policy.ts`, `connect.ts`, `update.ts`, `relay` and `.github`.
3. Is there a test that would fail without the change? Was any test removed or made weaker?
4. New dependencies, install scripts and workflow changes: who publishes them, and what can they reach?

Read a change to `.github` or `package.json` from a new contributor before you approve its workflow run.

## Protections

| Where | What applies |
|---|---|
| `main` | Pull requests only, squash only, one approval from a code owner after the last push, all conversations resolved, checks green on an up to date branch. No force-push, no deletion |
| Other branches | No force-push. Merged branches are deleted automatically |
| Tags `v*` | Only an administrator creates, moves or deletes them |
| Releases | Files and tag cannot change once published |
| Actions | Only those made by GitHub, pinned to a full commit SHA, with a read-only token unless a job asks for more |
| Code | CodeQL, secret scanning with push protection, Dependabot, and a check on the dependencies each pull request adds |

Signed commits are not required: an unsigned commit in a branch would block the whole pull request, and the commit that reaches `main` is signed by GitHub anyway.

## Releases

1. Set the version in `package.json` and `package-lock.json`, and merge it.
2. Put the tag `v` plus the version on that commit of `main`. The Release workflow builds, tests and attests the packages, and leaves a draft.
3. Download the packages from the draft and try them, including an update from the previous version with its data.
4. Write the notes. They say what was not tried and that the packages are not signed. Then publish the draft as latest. The app offers it within four hours.

The version always goes up. An installed app ignores a number lower than its own.

If a published version is broken, publish a fixed one. Do not replace its files.
