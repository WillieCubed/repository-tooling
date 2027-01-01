# Contributing

This guide applies to every WillieCubed repository that does not have its own `CONTRIBUTING.md`. One
person maintains these projects, so small, focused changes get reviewed soonest.

## Ways to help

- **Report a bug or propose a change.** Open an issue with the bug report or proposal form. Open a
  proposal before you start a large change, so you know it is wanted.
- **Open a pull request.** Follow the repository's README to build and test the project. Keep each
  pull request to one change, and fill in every section of the template.
- **Report a vulnerability.** Follow the
  [security policy](https://github.com/WillieCubed/.github/blob/main/SECURITY.md). Never put
  security details in a public issue.

## Commit messages

Write each commit message as `type: summary` or `type(scope): summary`, for example
`fix(sync): Retry an interrupted upload`.

- `feat` adds something a person can now do.
- `fix` corrects something a person would notice.
- `chore` is everything else.

Use a scope only if it already appears in the repository's history. If an AI tool wrote part of the
change, credit it with a `Co-Authored-By:` line.

## How changes are merged

Pull requests are merged by rebase. Squash merges and merge commits are turned off, so every commit
in your pull request lands on `main` as you wrote it. Combine fixup commits before you ask for a
review.

The repository's checks must pass before a merge. GitHub may hold the checks on a first contribution
until the maintainer approves them.

Only the maintainer merges, releases and deploys.

## License and conduct

Your contribution is offered under the repository's license. Do not submit code you have no right to
license that way. Everyone taking part follows the
[code of conduct](https://github.com/WillieCubed/.github/blob/main/CODE_OF_CONDUCT.md).
