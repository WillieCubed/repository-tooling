# Working in repository-tooling

Run `pnpm check` after every change. Comments in the human-facing templates only guide the person
writing; keep machine-readable markers and agent instructions out of them. `CLAUDE.md` is a symlink
to this file; edit this one.

This repository is a pnpm workspace that follows Turborepo conventions. `packages/` holds the shared
packages JavaScript consumers install: `eslint-config`, `typescript-config`, `prettier-config`,
`vitest-config`, `playwright-config`, `web-platform`, and `cli` (the `cube` command, the git hooks
under `hooks/`, the contribution plugin under `plugins/`, the version catalog in `catalog.json`, and
the files every repository keeps identical under `repository/`). Repositories install these packages
from GitHub Packages at exact versions; none of them carries a copy of this repository. `examples/`
holds the repositories the templates are published from; each is a complete, runnable Turborepo
workspace, and a test proves it passes its own checks. The catalog in every `pnpm-workspace.yaml`
here must match `packages/cli/catalog.json`, and every example's copy of a file under
`packages/cli/repository/` must match it; tests fail when they differ.

The security contracts in `docs/` are application requirements. The proposed `access`,
`edge-security`, `audit` and `data` packages are not implemented here; do not claim they provide
runtime protection. Durable recovery preserves required keys, retained data and deletion/revocation
state under the project's tested operations procedure. Empty infrastructure setup is not recovery.

Every value that names an owner, such as the GitHub owner, npm scope, command name, state directory,
Cloudflare account, or Access team, comes from `standard.config.ts`. Never write one out in code,
templates, or documentation examples that code generates.

Documentation comes first. A change to a rule updates its document under `docs/` in the same change,
and a new rule gets a document before it gets code. Decisions that were expensive to make go in
`docs/explanation/decisions/`, each naming what was rejected and when to revisit.

A change to anything a consumer installs (`packages/*`) or copies (`examples/*`) is a release: bump
the version in every package manifest and the root `package.json` together, update the tag the
examples pin, and describe what changes for consumers in `docs/reference/release-X-Y-Z.md`. Never
edit a file in a consumer repository to change a shared rule; change the package here so every
repository gets it.

Changes to the contribution workflow must update its tests, both plugin manifests, and the published
community-health files in `WillieCubed/.github` in the same rollout.

Use the `github-contribution` skill and its helper for issue or pull request creation. Do not call
`gh issue create`, `gh pr create`, or equivalent API or connector methods directly.

Commit scopes are optional. The repository's `.williecubed/commit-scopes.txt` file is the complete
list of durable boundaries for this repository. Do not invent a scope for a feature, file, or task;
omit it when the change crosses boundaries. Stage and commit in one command that first resets the
index: `git restore --staged . && git add <paths> && git commit -F <file>`.

Nothing is published or tagged from this repository without the maintainer's explicit approval.
`Publish packages` runs only by hand. Every repository's daily `Standard update` workflow picks up a
new release published to GitHub Packages and opens an update pull request in that repository, using
only that workflow's own token. From 0.1.0, a patch release's pull request merges itself and a minor
release's waits for a maintainer; while the standard is on 0.0.x, every release's waits. A new rule
warns for at least one release before it fails: the next release on 0.0.x, a later minor release
from 0.1.0.
