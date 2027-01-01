import { spawnSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { CliError } from './arguments.mjs';
import { readJson } from './files.mjs';

/** Where `cf build` and the Cloudflare Vite plugin write the config `cf deploy` uploads. */
export const BUILD_OUTPUT = '.cloudflare/output';
/** An app's D1 migrations, the directory `cf d1 migrations` reads by default. */
const MIGRATIONS = 'migrations';

/** The commands that record a D1 restore point and then apply every pending migration. */
export function migrationArguments(database) {
  return [
    ['exec', 'cf', 'd1', 'time-travel', 'get-bookmark', database],
    ['exec', 'cf', 'd1', 'migrations', 'apply', database],
  ];
}

async function hasMigrations(directory) {
  const entries = await readdir(path.join(directory, MIGRATIONS)).catch(() => []);
  return entries.some((file) => file.endsWith('.sql'));
}

/** The IDs of the D1 databases in an app's Build Output, or undefined when it has not been built. */
async function builtDatabases(directory) {
  const output = path.join(directory, BUILD_OUTPUT);
  const entries = await readdir(output, { recursive: true }).catch(() => []);
  const configs = entries.filter((file) => path.basename(file) === 'worker.config.json');
  if (configs.length === 0) return undefined;
  const databases = [];
  for (const file of configs) {
    const { env = {} } = await readJson(path.join(output, file));
    databases.push(...Object.values(env).filter((binding) => binding.type === 'd1'));
  }
  return [...new Set(databases.map((database) => database.id))];
}

/** The one database an app's migrations belong to, read from the config the build resolved. */
async function migrationDatabase(cwd, target) {
  const directory = path.join(cwd, target);
  let databases = await builtDatabases(directory);
  if (!databases) {
    // A cached build restores the Build Output only when the app's turbo.json lists it.
    process.stdout.write(`${target}: pnpm exec cf build\n`);
    const build = spawnSync('pnpm', ['exec', 'cf', 'build'], { cwd: directory, stdio: 'inherit' });
    if (build.status !== 0)
      throw new CliError(`deploy: cf build failed in ${target}`, build.status ?? 1);
    databases = (await builtDatabases(directory)) ?? [];
  }
  if (databases.length === 0) {
    process.stdout.write(`${target}: no D1 binding, so its migrations are not applied here.\n`);
    return undefined;
  }
  if (databases.length > 1 || !databases[0])
    throw new CliError(
      `deploy: the migrations in ${target} need exactly one D1 binding, with an id, in cloudflare.config.ts.`,
      2,
    );
  return databases[0];
}

/** Every cf app with migrations, and the database they belong to. */
async function migrationTargets(cwd, targets) {
  const found = [];
  for (const { target, tool } of targets) {
    if (!(await hasMigrations(path.join(cwd, target)))) continue;
    if (tool !== 'cf') {
      process.stdout.write(
        `${target}: migrations are not applied for a Wrangler app. Apply them by hand.\n`,
      );
      continue;
    }
    const database = await migrationDatabase(cwd, target);
    if (database) found.push({ target, database });
  }
  return found;
}

function applyMigrations(cwd, { target, database }) {
  for (const args of migrationArguments(database)) {
    process.stdout.write(`${target}: pnpm ${args.join(' ')}\n`);
    const result = spawnSync('pnpm', args, {
      cwd: path.join(cwd, target),
      stdio: 'inherit',
      // cf asks before it applies a migration. In CI mode it goes ahead.
      env: { ...process.env, CI: '1' },
    });
    if (result.status !== 0)
      throw new CliError(
        `deploy: migrations failed in ${target}, so nothing was deployed. If Cloudflare refused access, give the deploy token the Account, D1, Edit permission.`,
        result.status ?? 1,
      );
  }
}

/**
 * Apply each app's pending migrations to its live database. Every database is found before the
 * first one changes, and a failure stops the deploy before any new code goes live.
 */
export async function migrate(cwd, targets, dryRun) {
  for (const found of await migrationTargets(cwd, targets)) {
    if (dryRun)
      process.stdout.write(
        `${found.target}: would apply pending migrations to D1 ${found.database}\n`,
      );
    else applyMigrations(cwd, found);
  }
}
