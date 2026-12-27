# Contributing

Thanks for taking a look. Bug reports, fixes and new harness presets are all welcome, from people and from the agents they work with.

## Choose something to work on

- **A small fix**, such as a typo or a bug with a clear cause: open a pull request directly.
- **An issue labelled `ready`**: it is agreed and free. Write in it that you are taking it, then open a draft pull request early, so that nobody does the same work twice. After seven days without news it is free again.
- **A new feature, or a change to the protocol, the permissions or the cryptography**: open an issue first and wait for `ready`.
- **A vulnerability**: follow [SECURITY.md](SECURITY.md). Do not open a public issue.
- **A question**: see [SUPPORT.md](SUPPORT.md).

## Set up

You need Node 24.

```sh
npm install
npm run relay                      # a local relay on ws://127.0.0.1:47810
AIRFLOW_PROFILE=dev npm run dev    # the app, with a data folder of its own
```

On the sign-up screen choose **I already have an account** to see the relay field, and enter the address of your local relay. A second profile, for example `AIRFLOW_PROFILE=dev2`, gives you a second person to talk to.

[AGENTS.md](AGENTS.md) has the other commands, a map of the code, the rules that every change respects and the checks to do before a pull request. It is written for people too.

## Pull requests

- Fork the repository and work on a branch with a name that says what it is for, such as `fix/reserved-ports`.
- Keep one topic per pull request, and link its issue. It is merged as a single commit, so its title should describe the change.
- Keep it small enough to be read in one sitting. Split a large change into steps that work on their own.
- Have at most three open at the same time, so that reviews keep up.
- Answer the review with new commits instead of rewriting the old ones, so that only the difference has to be read again.
- Resolve a conversation when it is settled, and update the branch when `main` has moved on.

## Work done with an agent

It is welcome, under the same conditions as any other work. Whoever opens the pull request answers for it: read the whole change, run it, and be able to explain it. Pull requests and issues that nobody has read are closed without a review.

## License of your work

Airflow is under the [PolyForm Noncommercial License](LICENSE). By opening a pull request you confirm that the work is yours to give, you license it under the same terms, and you allow the maintainer of this repository to also use it and distribute it under other terms. You keep the copyright of what you wrote.

## How it reaches a release

`main` is protected. Every change needs passing checks on Linux, macOS and Windows, and a review by a maintainer, who also publishes the releases. [Maintaining](docs/maintaining.md) describes how issues are sorted and how a release is made.
