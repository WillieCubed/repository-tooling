# Repository tooling 0.0.8

`cube github` checks and corrects a repository's GitHub settings, and the shared issue forms and
pull request template now come with a contributing guide, security policy, code of conduct and
support page.

- `cube github --apply` allows only rebase merges. Squash merges and merge commits are turned off.
  Public repositories also get branch rules, private vulnerability reporting and secret scanning.
- `cube github --all --apply` corrects the merge methods on every repository the owner has, except
  forks and archived ones.
- `pnpm run deploy` applies an app's pending D1 migrations before it deploys, so merging to `main`
  applies them too. It prints a restore point first, and a failed migration stops the deploy.
- The pull request template explains what each section needs.
- The bug form asks for a version. The proposal form replaces the feature form, so the contribution
  helper takes `--type proposal` instead of `--type feature`.

Before a repository with a `migrations/` directory updates, its deploy token needs the "Account",
"D1", "Edit" permission. Without it, every deploy stops at the migration step.

Repositories do not need to change anything else to update. Delete a repository's own copy of a
shared file to use the shared one.
