import { spawnSync } from 'node:child_process';
import { readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { CliError } from './arguments.mjs';
import { BUILD_OUTPUT, migrate } from './d1-migrations.mjs';
import { exists, readJson } from './files.mjs';
import { findManifests } from './platform/manifest.mjs';
import { platformBootstrap, platformPreflight } from './platform/index.mjs';
import { commitScopes, standard } from './standard.mjs';

function output(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : undefined;
}

/** `>=x.y.z` and `^x.y.z` against a version; anything else passes on the major. */
function satisfies(version, range) {
  const wanted = /^(?:>=|\^)?\s*(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(range);
  if (!wanted) return true;
  const have = version.split('.').map(Number);
  const need = [Number(wanted[1]), Number(wanted[2] ?? 0), Number(wanted[3] ?? 0)];
  if (range.startsWith('^') && have[0] !== need[0]) return false;
  for (let index = 0; index < 3; index += 1) {
    if (have[index] > need[index]) return true;
    if (have[index] < need[index]) return false;
  }
  return true;
}

/** A cf project's configuration. An app with this deploys with the cf CLI. */
const CF_CONFIG = 'cloudflare.config.ts';
/** Legacy Wrangler configurations, still deployed with Wrangler. */
const WRANGLER_FILES = ['wrangler.jsonc', 'wrangler.json', 'wrangler.toml'];
const CONFIG_NAMES = `${CF_CONFIG}, wrangler.jsonc, wrangler.json, or wrangler.toml`;

function provenance(commit) {
  if (!/^[a-f0-9]{40}$/.test(commit))
    throw new CliError('deploy: provenance requires a full Git commit.', 2);
  return `Commit ${commit}`;
}

/** `cf deploy` for a cf project, recording the commit on the Worker Version. */
export function cfDeployArguments(commit, dryRun) {
  return [
    'exec',
    'cf',
    'deploy',
    '--message',
    provenance(commit),
    ...(dryRun ? ['--dry-run'] : []),
  ];
}

/** `wrangler deploy` for a legacy Wrangler app. */
export function wranglerDeployArguments(commit, dryRun) {
  return [
    'exec',
    'wrangler',
    'deploy',
    '--strict',
    '--message',
    provenance(commit),
    ...(dryRun ? ['--dry-run'] : []),
  ];
}

/** The pnpm arguments that deploy one deployable, by the tool its config belongs to. */
export function deployArguments(tool, commit, dryRun) {
  return tool === 'cf'
    ? cfDeployArguments(commit, dryRun)
    : wranglerDeployArguments(commit, dryRun);
}

function deploymentCommit(cwd) {
  const commit = output('git', ['rev-parse', 'HEAD'], cwd);
  if (commit === undefined || !/^[a-f0-9]{40}$/.test(commit))
    throw new CliError('deploy: repository HEAD is unavailable.', 2);
  const expected = process.env.GITHUB_SHA?.trim();
  if (expected !== undefined && expected !== commit)
    throw new CliError('deploy: checkout does not match the triggering GitHub commit.', 2);
  const changed = output('git', ['status', '--porcelain', '--untracked-files=normal'], cwd);
  if (changed === undefined || changed !== '')
    throw new CliError('deploy: commit or move local changes before deploying.', 2);
  return commit;
}

/**
 * How a directory deploys: with cf when it has `cloudflare.config.ts`, even
 * beside a wrangler config, otherwise with Wrangler when it has one of those.
 */
async function deployConfig(directory) {
  if (await exists(path.join(directory, CF_CONFIG))) return { tool: 'cf', config: CF_CONFIG };
  for (const file of WRANGLER_FILES) {
    if (await exists(path.join(directory, file))) return { tool: 'wrangler', config: file };
  }
  return undefined;
}

/**
 * Every deployable directory, the root first and then each apps/*, with the
 * tool that deploys it and the config that decided.
 */
export async function deployables(cwd) {
  const found = [];
  const root = await deployConfig(cwd);
  if (root) found.push({ target: '.', ...root });
  const apps = await readdir(path.join(cwd, 'apps'), { withFileTypes: true }).catch(() => []);
  for (const entry of apps.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    const config = await deployConfig(path.join(cwd, 'apps', entry.name));
    if (config) found.push({ target: `apps/${entry.name}`, ...config });
  }
  return found;
}

async function toolchainFindings(cwd, packageJson, report) {
  const nodeRange = packageJson.engines?.node ?? '>=24';
  if (satisfies(process.versions.node, nodeRange))
    report.pass('Node.js', `${process.versions.node} satisfies ${nodeRange}`);
  else
    report.fail(
      'Node.js',
      `${process.versions.node} does not satisfy ${nodeRange}`,
      'install the Node.js version engines.node names, for example with fnm or nvm',
    );

  const wantedPnpm = /^pnpm@(\S+)/.exec(packageJson.packageManager ?? '')?.[1];
  const pnpm = output('pnpm', ['--version'], cwd);
  if (!wantedPnpm)
    report.fail(
      'pnpm',
      'package.json has no packageManager field',
      'add "packageManager": "pnpm@<version>" to package.json',
    );
  else if (!pnpm)
    report.fail(
      'pnpm',
      'pnpm is not installed',
      `corepack enable && corepack prepare ${packageJson.packageManager} --activate`,
    );
  else if (pnpm !== wantedPnpm)
    report.fail(
      'pnpm',
      `${pnpm} is installed, ${wantedPnpm} is pinned`,
      `corepack prepare pnpm@${wantedPnpm} --activate`,
    );
  else report.pass('pnpm', `${pnpm} matches packageManager`);

  if (await exists(path.join(cwd, 'node_modules')))
    report.pass('dependencies', 'node_modules is present');
  else report.fail('dependencies', 'node_modules is missing', 'pnpm install');
}

async function repositoryFindings(cwd, report) {
  const hooksPath = output('git', ['config', '--local', 'core.hooksPath'], cwd);
  if (hooksPath === '.githooks') report.pass('git hooks', 'core.hooksPath is .githooks');
  else
    report.fail(
      'git hooks',
      `core.hooksPath is ${hooksPath ?? 'unset'}`,
      'pnpm install   # the prepare script sets it',
    );

  const scopes = await readFile(path.join(cwd, commitScopes), 'utf8').catch(() => undefined);
  if (scopes) report.pass('commit scopes', `${commitScopes} is present`);
  else
    report.fail(
      'commit scopes',
      `${commitScopes} is missing`,
      `copy ${commitScopes} from the standard example and list this repository's scopes`,
    );

  // Issues and pull requests are created by people, so a runner does not need gh.
  if (process.env.CI) {
    report.pass('GitHub CLI', 'not needed in CI');
    return;
  }
  const gh = output('gh', ['auth', 'status'], cwd);
  if (gh !== undefined) report.pass('GitHub CLI', 'gh is installed and signed in');
  else
    report.fail(
      'GitHub CLI',
      'gh is missing or not signed in',
      'brew install gh && gh auth login   # issues and pull requests are created through it',
    );
}

const REGISTRY = 'npm.pkg.github.com';

/** Whether the repository installs one of the standard's packages from GitHub Packages. */
function installsStandardPackages(packageJson) {
  return Object.entries({ ...packageJson.dependencies, ...packageJson.devDependencies }).some(
    ([name, range]) => name.startsWith(`${standard.npmScope}/`) && /^\d+\.\d+\.\d+$/.test(range),
  );
}

/**
 * The standard's packages install from GitHub Packages, which needs a token. pnpm ignores a token
 * a repository's own .npmrc reads from the environment, so the one that counts is the one pnpm
 * resolves from the user's configuration. Its value is never printed.
 */
function registryFindings(cwd, packageJson, report) {
  const label = 'GitHub Packages';
  if (!installsStandardPackages(packageJson))
    report.pass(label, `no ${standard.npmScope}/* package installs from ${REGISTRY}`);
  else if (process.env.CI) report.pass(label, 'the setup action authenticates installs in CI');
  else {
    const token = output('pnpm', ['config', 'get', `//${REGISTRY}/:_authToken`], cwd);
    const tokenHelper = output('pnpm', ['config', 'get', `//${REGISTRY}/:tokenHelper`], cwd);
    if ((token && token !== 'undefined') || (tokenHelper && tokenHelper !== 'undefined'))
      report.pass(label, `pnpm has a token for ${REGISTRY}`);
    else
      report.fail(
        label,
        `pnpm has no token for ${REGISTRY}, so ${standard.npmScope}/* cannot install`,
        'gh auth refresh --scopes read:packages, then add `//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}` to ~/.npmrc and `export NODE_AUTH_TOKEN=$(gh auth token)` to your shell profile',
      );
  }
}

/**
 * Read `cf auth whoami`. It prints JSON and exits 0 whether or not anyone is
 * signed in, so the JSON decides. A `CLOUDFLARE_API_TOKEN` counts only when
 * Cloudflare accepts it, which cf checks itself.
 */
export function cfAuthFinding(stdout) {
  let whoami;
  try {
    whoami = JSON.parse(stdout ?? '');
  } catch {
    whoami = undefined;
  }
  const fromToken = /CLOUDFLARE_API_TOKEN/.test(String(whoami?.authSource ?? ''));
  if (whoami?.authenticated === true && whoami.tokenValid !== false)
    return { ok: true, detail: fromToken ? 'cf uses CLOUDFLARE_API_TOKEN' : 'cf is signed in' };
  if (whoami?.authenticated === true && fromToken)
    return {
      ok: false,
      detail: 'Cloudflare rejects the CLOUDFLARE_API_TOKEN cf found',
      fix: 'replace CLOUDFLARE_API_TOKEN, or unset it and run pnpm exec cf auth login',
    };
  if (whoami?.authenticated === true)
    return {
      ok: false,
      detail: 'Cloudflare rejects the stored cf sign-in',
      fix: 'pnpm exec cf auth login --force',
    };
  return {
    ok: false,
    detail: 'cf is not signed in',
    fix: 'pnpm exec cf auth login, or set CLOUDFLARE_API_TOKEN',
  };
}

/** The sign-in each deploy tool in use needs: cf for cf projects, Wrangler for legacy apps. */
async function cloudflareFindings(cwd, report) {
  const targets = await deployables(cwd);
  if (targets.length === 0) {
    report.pass('Cloudflare', `no ${CF_CONFIG} or wrangler config; nothing to deploy from here`);
    return;
  }
  const using = (tool) =>
    targets
      .filter((target) => target.tool === tool)
      .map((target) => target.target)
      .join(', ');

  const cfTargets = using('cf');
  if (cfTargets) {
    const finding = cfAuthFinding(output('pnpm', ['exec', 'cf', 'auth', 'whoami'], cwd));
    if (finding.ok) report.pass('Cloudflare', `${finding.detail}; deployables: ${cfTargets}`);
    else report.fail('Cloudflare', finding.detail, finding.fix);
  }

  const wranglerTargets = using('wrangler');
  if (wranglerTargets) {
    const whoami = output('pnpm', ['exec', 'wrangler', 'whoami'], cwd);
    if (whoami && !/not authenticated/i.test(whoami))
      report.pass('Cloudflare', `wrangler is signed in; deployables: ${wranglerTargets}`);
    else report.fail('Cloudflare', 'wrangler is not signed in', 'pnpm exec wrangler login');
  }
}

/**
 * Confirm the machine can work on this repository. Every finding names the
 * command that fixes it. Returns the failures instead of throwing, so
 * `--production` can still report on production.
 */
async function machineFindings(cwd) {
  const packageJson = await readJson(path.join(cwd, 'package.json'));
  const findings = [];
  const report = {
    pass: (label, detail) => findings.push({ ok: true, label, detail }),
    fail: (label, detail, fix) => findings.push({ ok: false, label, detail, fix }),
  };

  await toolchainFindings(cwd, packageJson, report);
  registryFindings(cwd, packageJson, report);
  await repositoryFindings(cwd, report);
  await cloudflareFindings(cwd, report);

  for (const finding of findings) {
    process.stdout.write(
      `  ${finding.ok ? 'ok  ' : 'FAIL'}  ${finding.label.padEnd(15)} ${finding.detail}\n`,
    );
    if (!finding.ok) process.stdout.write(`        fix: ${finding.fix}\n`);
  }
  const failed = findings.filter((finding) => !finding.ok);
  if (failed.length === 0)
    process.stdout.write(`preflight: all ${findings.length} checks passed\n`);
  return failed.length > 0
    ? `preflight: ${failed.length} of ${findings.length} checks failed`
    : undefined;
}

/**
 * `cube preflight`: the machine checks. With `--production`, also the
 * read-only readiness report for every platform manifest.
 */
export async function preflight({ cwd, options = {} }) {
  if (options.rotate !== undefined)
    throw new CliError(
      'preflight never changes anything; use --rotate with pnpm bootstrap --production.',
      2,
    );
  const machine = await machineFindings(cwd);
  if (options.production) {
    try {
      await platformPreflight({ cwd, options });
    } catch (error) {
      if (machine && error instanceof CliError)
        throw new CliError(`${machine}\n${error.message}`, 1);
      throw error;
    }
  }
  if (machine) throw new CliError(machine, 1);
}

/**
 * Install, wire hooks, and confirm the machine is ready. With `--production`,
 * then set up everything the platform manifests declare.
 */
export async function bootstrap({ cwd, options = {} }) {
  if (options.rotate !== undefined && !options.production)
    throw new CliError('--rotate replaces production secrets, so it needs --production.', 2);
  process.stdout.write('pnpm install\n');
  const install = spawnSync('pnpm', ['install'], { cwd, stdio: 'inherit' });
  if (install.status !== 0)
    throw new CliError('bootstrap: pnpm install failed', install.status ?? 1);
  const machine = await machineFindings(cwd);
  if (machine) throw new CliError(machine, 1);
  if (options.production) {
    await platformBootstrap({ cwd, options });
    return;
  }
  const manifests = findManifests(cwd);
  if (manifests.length > 0)
    process.stdout.write(
      `\nThis repository declares its production platform in ${manifests.join(', ')}.\n` +
        'Maintainers: `pnpm preflight --production` checks it without changing anything, and\n' +
        '`pnpm bootstrap --production` sets up whatever is missing.\n',
    );
}

/**
 * Build, migrate, then deploy: the same steps every deployable repository runs.
 * Pending D1 migrations go in before any new code. An app
 * with `cloudflare.config.ts` deploys with `cf deploy`; an app with only a
 * wrangler config deploys with `wrangler deploy`, the legacy path. Every
 * deployable deploys, or just the one `--filter` names.
 */
export async function deploy({ cwd, options }) {
  let targets = await deployables(cwd);
  if (options.filter)
    targets = targets.filter(
      ({ target }) => target === options.filter || target === `apps/${options.filter}`,
    );
  if (targets.length === 0) {
    throw new CliError(
      options.filter
        ? `deploy: ${options.filter} has no ${CONFIG_NAMES}.`
        : `deploy: no ${CONFIG_NAMES} at the root or under apps/.`,
      2,
    );
  }

  const commit = deploymentCommit(cwd);

  // An old Build Output could name a database the config no longer uses.
  for (const { target } of targets)
    await rm(path.join(cwd, target, BUILD_OUTPUT), { recursive: true, force: true });

  process.stdout.write('pnpm build\n');
  const build = spawnSync('pnpm', ['build'], { cwd, stdio: 'inherit' });
  if (build.status !== 0) throw new CliError('deploy: build failed', build.status ?? 1);

  if (deploymentCommit(cwd) !== commit)
    throw new CliError('deploy: repository changed after the production build.', 2);
  await migrate(cwd, targets, options.dryRun);

  for (const { target, tool } of targets) {
    if (deploymentCommit(cwd) !== commit)
      throw new CliError('deploy: repository changed after the production build.', 2);
    const args = deployArguments(tool, commit, options.dryRun);
    process.stdout.write(`${target}: pnpm ${args.join(' ')}\n`);
    const result = spawnSync('pnpm', args, { cwd: path.join(cwd, target), stdio: 'inherit' });
    if (result.status !== 0)
      throw new CliError(`deploy: ${tool} deploy failed in ${target}`, result.status ?? 1);
  }
}
