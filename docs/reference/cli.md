# Command reference

`cube` is the binary of `@williecubed/cli`. A repository's standard scripts call it, so you normally
run `pnpm bootstrap`, `pnpm preflight`, `pnpm check`, and `pnpm run deploy` rather than the binary.
It needs Node.js 24.20 or newer on the 24 line, and git.

## Commands

| Command                       | Purpose                                                                                                                               | Exit code                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `cube bootstrap`              | `pnpm install`, then the preflight checks                                                                                             | as preflight                 |
| `cube bootstrap --production` | The same, then set up everything the repository's `platform.json` declares, asking as it goes                                         | 0 ready, 1 open, 2 no tty    |
| `cube preflight`              | Check Node, pnpm, dependencies, git hooks, scopes, GitHub CLI, Cloudflare                                                             | 0 pass, 1 fail               |
| `cube preflight --production` | The same, then report whether production has everything `platform.json` declares; changes nothing                                     | 0 ready, 1 not ready         |
| `cube check [name ...]`       | The shared repository-shape rules: `filenames`, `brand-tokens`, `mcp-oauth`, `contract`, `debt`, `owned`, `platform` (all by default) | 0 pass, 1 fail, 2 bad usage  |
| `cube deploy [--filter x]`    | `pnpm build`, apply pending D1 migrations, then `cf deploy`, or `wrangler deploy` for a legacy app                                    | 0 done, 2 nothing to deploy  |
| `cube update`                 | Write the files the standard owns from the installed release and migrate the repository to it                                         | 0 done, 1 unreadable file    |
| `cube self-update`            | Move the repository to the newest published release through one pull request                                                          | 0 done, 1 failed             |
| `cube github`                 | Compare this repository's GitHub settings with the standard; `--apply` corrects them                                                  | 0 match, 1 differs           |
| `cube github --all`           | The same for the merge methods only, on every repository the owner has                                                                | 0 match, 1 differs or unread |
| `cube help`                   | Print usage                                                                                                                           | 0                            |

`cube check filenames --staged` checks the staged tree, which the pre-commit hook uses.
`cube deploy` deploys the repository root and each `apps/*` directory that has a config. A directory
with `cloudflare.config.ts` is a cf project: it runs `pnpm exec cf deploy --message "Commit <sha>"`
there, even when a wrangler config sits beside it, as one does after `cf migrate`. A directory with
only `wrangler.jsonc`, `wrangler.json`, or `wrangler.toml` is a legacy Wrangler app, which runs
`pnpm exec wrangler deploy --strict --message "Commit <sha>"`; the Wrangler path is legacy and stays
until every repository has moved, as [Move an app to cf](../how-to/move-an-app-to-cf.md) describes.
Either way the message is the full commit the build came from, and the deploy stops when the working
tree has changes or differs from `GITHUB_SHA`.

Between the build and the first deploy, `cube deploy` applies the pending D1 migrations of every cf
project that has `.sql` files in `migrations/`. It reads the database ID from the app's build, so
`cloudflare.config.ts` stays the only place it is written, and it needs exactly one D1 binding. It
first prints the database's current Time Travel bookmark. If a migration fails, nothing deploys. To
undo one, run `pnpm exec cf d1 time-travel restore <database id> --bookmark <bookmark>`, which also
drops everything written since. Migrations of a legacy Wrangler app are still applied by hand.

The old version of the app keeps running for a moment against the new tables, and stays if the
deploy itself fails. Add tables and columns in one release, and remove what the old code reads in a
later one.

`cube deploy --dry-run` names the databases it would migrate without touching them. It builds and
adds `--dry-run` to each deploy, which builds and validates the Worker without uploading it;
`--filter apps/worker` limits it to one app. With `--production`, `--filter apps/site` (or `site`)
limits bootstrap and preflight to that app's `platform.json`; `--filter .` picks the one at the
root.

`cube update --dry-run` lists what the update would write without writing it. `cube self-update` is
what the `Standard update` workflow runs; `--dry-run` commits the update on its branch without
pushing it or opening a pull request. [Installation and updates](installation.md) describes both.

`cube bootstrap --production --rotate SIGNING_SECRET` replaces the stored value of a secret the
manifest declares; `--rotate` takes one name or several separated by commas, and only
`bootstrap --production` accepts it.

Through pnpm, the flags pass straight to the script: `pnpm bootstrap --production` and
`pnpm preflight --production`.

## GitHub settings

`cube github` works on the repository in the current directory; `--repo OWNER/NAME` picks another
one, and needs no checkout. It uses the machine's `gh` sign-in and refuses repositories of any other
owner. [GitHub personal accounts](github-personal-accounts.md#repository-settings) lists the
settings.

| Option                           | Effect                                                                        |
| -------------------------------- | ----------------------------------------------------------------------------- |
| `--apply`                        | Correct what differs and read it back                                         |
| `--required-check <name>,<name>` | Checks a pull request must pass; needed once per public repository, or `none` |
| `--direct-push`                  | Do not require a pull request on the main branch                              |
| `--all`                          | Merge methods only, on every repository except forks and archived ones        |

## Preflight checks

Each failing check prints the command that fixes it.

| Check           | Passes when                                                                                                              | Fix it prints                                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Node.js         | the running version satisfies `engines.node`                                                                             | install the version `engines.node` names                                                                             |
| pnpm            | `pnpm --version` equals `packageManager`                                                                                 | `corepack prepare pnpm@<version> --activate`                                                                         |
| dependencies    | `node_modules` exists                                                                                                    | `pnpm install`                                                                                                       |
| GitHub Packages | no `@williecubed/*` package installs from the registry, CI is running, or pnpm resolves a token for `npm.pkg.github.com` | `gh auth refresh --scopes read:packages`, the auth line in `~/.npmrc`, and `export NODE_AUTH_TOKEN=$(gh auth token)` |
| git hooks       | `core.hooksPath` is `.githooks`                                                                                          | `pnpm install` (the prepare script sets it)                                                                          |
| commit scopes   | `.williecubed/commit-scopes.txt` exists                                                                                  | copy it from the example and list your scopes                                                                        |
| GitHub CLI      | `gh auth status` succeeds                                                                                                | `brew install gh && gh auth login`                                                                                   |
| Cloudflare      | nothing deploys, or `cf auth whoami` reports a cf sign-in or a `CLOUDFLARE_API_TOKEN` that Cloudflare accepts            | `pnpm exec cf auth login`, or set `CLOUDFLARE_API_TOKEN`                                                             |
| Cloudflare      | for legacy Wrangler apps, `wrangler whoami` succeeds                                                                     | `pnpm exec wrangler login`                                                                                           |

The first Cloudflare check runs when any deployable is a cf project, and the second when any is a
legacy Wrangler app, so a repository with both kinds gets both. `cf` keeps its own credentials, so a
Wrangler sign-in never passes the cf check. `cf auth whoami` prints JSON and exits 0 even when
nobody is signed in, so the check reads the JSON, and a `CLOUDFLARE_API_TOKEN` that Cloudflare
rejects fails it.

## Production checks

`cube preflight --production` and `cube bootstrap --production` read every `platform.json` at the
repository root and under `apps/*`. The [platform manifest reference](platform-manifest.md) lists
its fields. For each item, the report prints one line under its section:

| Mark   | Meaning                                                                                                       |
| ------ | ------------------------------------------------------------------------------------------------------------- |
| `ok`   | Production has it.                                                                                            |
| `FAIL` | Production needs it now and lacks it, has the wrong value, has a forbidden value, or it could not be checked. |
| `WARN` | It is missing, but only a feature that is not built yet needs it, or it is only recommended.                  |

Every line that is not `ok` is followed by `next:`, the action that fixes it. The summary line says
whether production is ready and counts what is needed now and what can wait. Preflight exits 1 when
any `FAIL` remains, so CI or a person can use it to verify production.

The command reads with the credentials already on the machine. Production setup and checks still use
Wrangler in every app, including a cf project, and read its wrangler config, so a cf project keeps
the `wrangler.jsonc` that `cf migrate` leaves beside `cloudflare.config.ts` until a later release
moves production setup to cf. Workers, D1, R2, and secret names come through the Cloudflare API with
the token `wrangler login` created. Email records come from public DNS over HTTPS. GitHub
environments and secret names come from `gh`. Turnstile and Access need a Cloudflare API token with
more permissions than Wrangler's sign-in has; interactive runs ask for one, and non-interactive runs
read it from `CUBE_CLOUDFLARE_SETUP_TOKEN`. Without it, those items are reported as `FAIL` with
"could not check".

`cube bootstrap --production` needs a terminal. It prints the same report, lists what it will do,
and asks once before starting. Then it:

- creates missing D1 databases and R2 buckets with Wrangler, and applies unapplied D1 migrations
  with `wrangler d1 migrations apply --remote`, which shows the migrations and asks to confirm.
  Migrations wait while the wrangler config names another `database_id`, because Wrangler applies
  them to the database the config names;
- creates or fixes Turnstile widgets and Access applications and their allow policies through the
  Cloudflare API, and stores the values a new resource produces (the widget's secret and the
  application's audience tag) on the Worker straight away, since any older copy is stale;
- stores each missing secret with `wrangler secret put` or `gh secret set --env`, sending the value
  on standard input: it generates values marked `generate`, copies values a resource or the manifest
  already has, and otherwise shows the secret's purpose, link, and numbered steps, offers to open
  the link, and asks for the value without echoing it;
- creates missing GitHub environments;
- offers to delete forbidden secrets it finds;
- shows numbered dashboard steps, and offers to open the page, for the things no API does: turning
  on Zero Trust, connecting Google Workspace, creating a Google Group an Access application admits,
  verifying an email domain in Resend, and editing `vars` in the wrangler config. For a Google
  Group, which it cannot read, it asks whether the group exists and remembers a yes in
  `~/.config/cube/confirmations.json` (or under `XDG_CONFIG_HOME`), a file that holds no secret.

Items that only a feature not built yet needs are offered after asking. Pressing Enter at any value
skips it. The run ends with a fresh report and exits 1 while anything required is still open;
running it again picks up exactly those items, because every run starts from what exists.

Every step checks before it acts, so running the command again on a finished setup changes nothing:
it says "Nothing was changed" and exits 0. It finds existing resources by name across every page of
Cloudflare's lists, so it never creates a second database, bucket, widget, application, or policy.
It never asks for, generates, or copies a secret that is already set, and it never edits the
wrangler config. A generated secret that is set on one target but missing from another is reported
rather than generated again, because a second random value would leave the targets disagreeing.
Replacing a stored value happens only with `--rotate`: a generated secret gets a new random value, a
typed one is asked for again, and one a Turnstile widget or Access application feeds is copied from
it again. The command asks before it replaces anything, and stores the new value on every target the
secret lists.

Secret values are held in memory only for the run and never written to disk, printed, or passed as
command-line arguments. The same goes for the Turnstile and Access token.

## Shape checks

| Check       | Enforces                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `filenames` | Under `apps/*` and `packages/*`: `src/` files are `<name>.<ext>` (plus `.module.*` and `*.config.*`); tests are `<name>.test.ts(x)`; `.spec.ts(x)` only under `tests/e2e/`; helpers and snapshots under `support/` or `snapshots/`. A `.gitkeep` or `.keep` placeholder anywhere warns, and fails from v0.0.5                                                                                                                                                                |
| `contract`  | Every package that ships code declares `lint`, `check-types`, `test`; every dependency is `catalog:`, `workspace:`, `link:`, or, for a `@williecubed/*` package, a release's exact version; test material lives under `tests/`; every Astro project (a package with `astro` and its own `astro.config.*`) declares `sync`, and `turbo.json` runs it before `lint`. A shared catalog entry pinned to another version than the standard's catalog warns, and fails from v0.0.5 |
| `owned`     | The files the standard owns match the installed `@williecubed/cli` copies and the hooks are executable, no `.prettierrc` file replaces `prettier.config.js`, and `.claude/settings.json` loads the contribution plugin from the installed release. `cube update` fixes everything but a `.prettierrc` file                                                                                                                                                                   |
| `platform`  | Every `platform.json` at the root or under `apps/*` matches the schema `@williecubed/cli` ships and names only secrets and vars it declares; a repository without one passes                                                                                                                                                                                                                                                                                                 |
| `debt`      | `eslint-suppressions.json` ledgers never grow against `main`, and a changed file that carries suppressions shrinks (fewer findings or lines)                                                                                                                                                                                                                                                                                                                                 |

## Standard scripts

Every repository's root `package.json` carries these, as `examples/basic/package.json` shows.
Workspace packages carry `lint`, `check-types`, `test`, and `build` where they build, which is what
`turbo run` fans out to.

| Script                    | Command                                                                                            |
| ------------------------- | -------------------------------------------------------------------------------------------------- |
| `bootstrap`               | `cube bootstrap`                                                                                   |
| `preflight`               | `cube preflight`                                                                                   |
| `build` / `dev`           | `turbo run build` / `turbo run dev`                                                                |
| `lint`                    | `turbo run lint`                                                                                   |
| `check-types`             | `turbo run check-types`                                                                            |
| `test` / `test:e2e`       | `turbo run test` / `turbo run test:e2e --concurrency=1` (suites bind ports, so one at a time)      |
| `format` / `format:check` | `prettier --write .` / `prettier --check .`                                                        |
| `check`                   | `pnpm format:check && markdownlint-cli2 && cube check && turbo run lint check-types test validate` |
| `check:fix`               | `pnpm format && markdownlint-cli2 --fix && turbo run lint -- --fix`                                |
| `prepare`                 | `git config --local core.hooksPath .githooks`                                                      |
| `deploy` (deployable)     | `cube deploy`                                                                                      |

Each workspace package script runs one command. When a task needs more than one step, give each step
its own script and let Turbo order them, so it can cache and run each step separately. An Astro
site's `lint` depends on its `sync` task in the root `turbo.json`. A package with a second type
program, such as a Worker, declares `check-types:worker` beside `check-types`. Its own `turbo.json`
wires the two together, so `turbo run check-types` runs both:

```json
{
  "$schema": "https://turborepo.dev/schema.json",
  "extends": ["//"],
  "tasks": {
    "check-types": { "dependsOn": ["^check-types", "check-types:worker"] },
    "check-types:worker": {}
  }
}
```

The root `check` and `check:fix` scripts are the exception. They run the repository-wide tools that
are not workspace tasks (Prettier, markdownlint, and `cube check`) and then hand over to Turbo, and
their commands stay exactly as the table shows.

## Repository-owned checks

The `validate` task is the extension point: a package (or the root, as `//#validate`) that declares
a `validate` script has it run as part of `pnpm check`, after lint, types, and tests. Repository
specific checks such as dead-code, duplication, or dependency-boundary scans live there, so the
`check` script itself stays identical in every repository.

## Git hooks

The hooks under `.githooks/` are stubs that run the shared scripts in
`node_modules/@williecubed/cli/hooks/`. The standard owns the stubs, so `cube check owned` fails
when one changes. A repository's own checks go in its `validate` task, which `pnpm check` runs and
so does `pre-push`.

| Hook                 | Shared behavior                                                                                                                                                                                 |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pre-commit`         | Prettier on the staged files through lint-staged; gitleaks on the staged changes when it is installed (CI scans regardless)                                                                     |
| `prepare-commit-msg` | Adds a `Co-Authored-By` footer when a coding agent drives the commit                                                                                                                            |
| `commit-msg`         | Conventional subject ≤ 72 characters with a scope from `.williecubed/commit-scopes.txt`; a body for `feat` and `fix`, wrapped at 72; attribution required and well-placed when an agent commits |
| `pre-push`           | `pnpm check`                                                                                                                                                                                    |
