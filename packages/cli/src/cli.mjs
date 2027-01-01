#!/usr/bin/env node
/**
 * The commands every personal repository runs the same way.
 *
 *   cube bootstrap  install, wire git hooks, run preflight; with --production,
 *                   also set up everything the platform manifest declares
 *   cube preflight  confirm this machine can build and deploy the repository;
 *                   with --production, also report production's readiness
 *   cube check      the shared repository-shape rules (filenames, contract, debt,
 *                   owned, platform)
 *   cube deploy     build, apply D1 migrations, then `cf deploy` for every app with
 *                   cloudflare.config.ts (`wrangler deploy` for a legacy app
 *                   with only a wrangler config)
 *   cube update     write the files the standard owns from this release and
 *                   migrate the repository's own files to it
 *   cube self-update  move the repository to the newest published release
 *                   through one pull request (the Standard update workflow)
 *   cube github     compare the repository's GitHub settings with the standard;
 *                   with --apply, correct them
 *
 * A repository's package.json maps its standard scripts to these, so
 * `pnpm bootstrap`, `pnpm preflight`, `pnpm check`, and `pnpm run deploy` behave
 * identically in every repository. Everything else a repository needs is
 * an ordinary dependency or an ordinary file it owns.
 */
import { CliError, parseArguments } from './lib/arguments.mjs';
import { check } from './lib/check/index.mjs';
import { github } from './lib/github/index.mjs';
import { bootstrap, deploy, preflight } from './lib/operate.mjs';
import { selfUpdate } from './lib/self-update/index.mjs';
import { standard } from './lib/standard.mjs';
import { update } from './lib/update/index.mjs';

const cli = standard.cliName;
const usage = `Usage:
  ${cli} bootstrap [--production [--filter <app>] [--rotate <SECRET>[,<SECRET>...]]]
  ${cli} preflight [--production [--filter <app>]]
  ${cli} check [filenames|contract|debt|owned|platform ...] [--staged]
  ${cli} deploy [--filter <app>] [--dry-run]
  ${cli} update [--dry-run]
  ${cli} self-update [--dry-run]
  ${cli} github [--repo <owner/name>] [--apply [--required-check <name>[,<name>...]] [--direct-push]]
  ${cli} github --all [--apply]

Options:
  --production  For bootstrap: set up what platform.json declares. For preflight:
                report whether production has it, without changing anything
  --staged      For check filenames: check the staged tree instead of the working tree
  --filter      For deploy and --production: only the app directory named (apps/site)
  --rotate      For bootstrap --production: replace the named secrets' stored values
                on every target. Without it, a value that is already set is kept
  --dry-run     For deploy: build, then run cf deploy --dry-run (wrangler deploy
                --dry-run for a legacy app). For update: list what would change
                without writing. For self-update: commit the update on its branch
                without pushing or opening a pull request
  --apply       For github: correct what differs. Without it, nothing is changed
  --all         For github: only the merge methods, on every repository the owner has
  --required-check  For github --apply: the checks a pull request must pass, or none
  --direct-push     For github --apply: do not require a pull request on the main branch
`;

const commands = {
  bootstrap,
  preflight,
  check,
  deploy,
  update,
  'self-update': selfUpdate,
  github,
};

try {
  const { command, options } = parseArguments(process.argv.slice(2));
  if (command === undefined || command === 'help') {
    process.stdout.write(usage);
  } else if (command in commands) {
    await commands[command]({ cwd: process.cwd(), options });
  } else {
    throw new CliError(`Unknown command "${command}".\n${usage}`, 2);
  }
} catch (error) {
  if (error instanceof CliError) {
    if (error.message) process.stderr.write(`${error.message}\n`);
    process.exitCode = error.exitCode;
  } else {
    throw error;
  }
}
