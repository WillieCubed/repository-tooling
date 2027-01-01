# Adopt the standard in an existing repository

This guide brings a repository that predates the standard, or one that still carries the older
vendored plugin and pin file, onto the shared packages and commands. The result is the same as a
repository created from the example, reached by copying files from it.

## Before you start

- The working tree is clean, so the adoption is the only thing in the diff you review.
- Your machine can install from GitHub Packages: `pnpm preflight` in any repository on the standard
  passes its `GitHub Packages` check, or you have followed
  [Installation and updates](../reference/installation.md#authentication).
- You have a checkout of this repository, or the [examples/basic](../../examples/basic) directory
  open on GitHub, to copy from. For an Astro site or a Vite and React app, also keep
  [examples/with-astro](../../examples/with-astro) or
  [examples/with-vite-react](../../examples/with-vite-react) open: their `apps/*` directories show
  the app-level files (`wrangler.jsonc`, `playwright.config.ts`, the tsconfig target).

## 1. Add the shared packages

In the root `package.json`, add the dev dependencies and the standard scripts exactly as
`examples/basic/package.json` declares them (`bootstrap`, `preflight`, `check`, `check:fix`,
`format`, `format:check`, `lint`, `check-types`, `test`, `build`, `dev`, `prepare`). In each
workspace package, add `@williecubed/eslint-config`, `@williecubed/typescript-config`, and
`@williecubed/vitest-config` as `examples/basic/packages/example/package.json` does, and give it
`lint`, `check-types`, `test`, and `build` scripts. Every `@williecubed/*` dependency names the same
exact release the example pins.

Copy `.npmrc` from the example, which points the `@williecubed` scope at GitHub Packages. Copy the
`minimumReleaseAge`, `minimumReleaseAgeExclude`, and `catalog:` blocks of
`examples/basic/pnpm-workspace.yaml` into yours and switch tool versions to `catalog:`. Copy
`turbo.json` if the repository has none. Then run `pnpm install`.

## 2. Write the standard files

Run `pnpm exec cube update`. It writes the files the standard owns (the `.githooks/` stubs,
`.codex/hooks.json`, `.agents/plugins/marketplace.json`,
`.github/actions/setup-node-pnpm/action.yml`, and `.editorconfig`), overwriting your versions. It
adds `.github/workflows/standard-update.yml` and `.claude/settings.json` if the repository has none,
and adds the ignore rules the standard needs to your ignore files.

Copy these from the example, overwriting your versions:

- `.github/renovate.json`
- `.prettierignore` and `prettier.config.js`, deleting any `.prettierrc` file

Merge these by hand, keeping what the repository already has:

- `.claude/settings.json`, if the repository had one: the `cube` marketplace entry and
  `enabledPlugins`
- `.github/workflows/ci.yml`: a job named `Validate` that runs `pnpm check`, and a
  `workflow_dispatch` trigger so the update pull requests `Standard update` opens run `Validate`
- `AGENTS.md`: the standard paragraphs above your own

Point each package's `eslint.config.js`, `tsconfig.json`, and `vitest.config.ts` at the shared
packages as the example does. Move any repository-specific lint rules into the package config after
the shared one.

## 3. Remove the old mechanism

If the repository adopted the LasVegasForTransit standard before its v0.2.0, delete
`plugins/willie-contributions/`, `.williecubed/repository-tooling.json`,
`scripts/check-repository-tooling.ts`, and the `check:repository-tooling` script. Keep
`.williecubed/commit-scopes.txt`.

## 4. Apply the GitHub settings

Delete the repository's own issue forms and pull request template unless its text must differ. Then
run `pnpm exec cube github --apply`. For a public repository, name the checks its pull requests must
pass with `--required-check`.

## 5. Verify and commit

```bash
pnpm bootstrap
pnpm check
git restore --staged . && git add -A && git commit -m "chore(dx): adopt the repository standard"
```
