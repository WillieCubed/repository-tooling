import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { isAstroProject, packageDirectories } from '../check/contract.mjs';
import { formatJson } from './astro-sync.mjs';

const REMOTE_CACHE_API_URL = 'https://turbo-cache.willie.page';
const LEGACY_BUILD_INPUTS = ['$TURBO_DEFAULT$', '.env*'];
const MODERN_BUILD_INPUTS = ['$TURBO_DEFAULT$', '.env*', '!tests/**', '!**/*.md'];
const LINT_INPUTS = ['$TURBO_DEFAULT$', '!**/*.md', '$TURBO_ROOT$/eslint.config.*'];
const CHECK_INPUTS = ['$TURBO_DEFAULT$', '!**/*.md'];
const CLOUDFLARE_BUILD_OUTPUTS = ['dist/**', '.cloudflare/output/**'];
const NAMESPACE_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const ORIGIN_REPO_PATTERN = /WillieCubed\/([^/\s]+?)(?:\.git)?$/;

/** Insert `key` right after the first matching anchor key, or at the end. */
function insertAfter(object, key, value, anchors) {
  if (Object.hasOwn(object, key)) return object;
  const entries = Object.entries(object);
  const index = anchors.reduce(
    (found, anchor) => (found !== -1 ? found : entries.findIndex(([name]) => name === anchor)),
    -1,
  );
  entries.splice(index === -1 ? entries.length : index + 1, 0, [key, value]);
  return Object.fromEntries(entries);
}

/** Insert `key` right before the first matching anchor key, or at the end. */
function insertBefore(object, key, value, anchors) {
  if (Object.hasOwn(object, key)) return object;
  const entries = Object.entries(object);
  const index = anchors.reduce(
    (found, anchor) => (found !== -1 ? found : entries.findIndex(([name]) => name === anchor)),
    -1,
  );
  entries.splice(index === -1 ? entries.length : index, 0, [key, value]);
  return Object.fromEntries(entries);
}

function inferTeamSlug(root) {
  try {
    const url = execFileSync('git', ['-C', root, 'remote', 'get-url', 'origin'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const slug = ORIGIN_REPO_PATTERN.exec(url)?.[1]?.toLowerCase();
    return slug && NAMESPACE_PATTERN.test(slug) ? slug : undefined;
  } catch {
    return undefined;
  }
}

function replaceDep(dependsOn, from, to) {
  if (!Array.isArray(dependsOn) || !dependsOn.includes(from)) return dependsOn;
  return [...new Set(dependsOn.map((dep) => (dep === from ? to : dep)))];
}

function sameArray(a, b) {
  return Array.isArray(a) && a.length === b.length && a.every((item, index) => item === b[index]);
}

function upgradeLintLikeTask(task, legacyDep, defaultInputs) {
  const next = { ...task };
  if (next.dependsOn) next.dependsOn = replaceDep(next.dependsOn, legacyDep, 'transit');
  if (!Object.hasOwn(next, 'outputs')) next.outputs = [];
  if (!Object.hasOwn(next, 'inputs')) next.inputs = defaultInputs;
  return next;
}

function upgradeTask(name, task) {
  if (!task || typeof task !== 'object') return task;
  if (name === 'build') {
    return sameArray(task.inputs, LEGACY_BUILD_INPUTS)
      ? { ...task, inputs: MODERN_BUILD_INPUTS }
      : task;
  }
  if (name === 'lint') return upgradeLintLikeTask(task, '^lint', LINT_INPUTS);
  if (name === 'check-types') return upgradeLintLikeTask(task, '^check-types', CHECK_INPUTS);
  if (name === 'test') return upgradeLintLikeTask(task, '', CHECK_INPUTS);
  if (name === 'dev' && !Object.hasOwn(task, 'dependsOn')) {
    return { dependsOn: ['^build'], ...task };
  }
  return task;
}

function upgradeRemoteCache(current, teamSlug) {
  if (current === undefined) {
    return {
      apiUrl: REMOTE_CACHE_API_URL,
      ...(teamSlug ? { teamSlug } : {}),
      signature: true,
    };
  }
  if (!current || typeof current !== 'object') return current;
  const next = { ...current };
  if (!Object.hasOwn(next, 'apiUrl')) next.apiUrl = REMOTE_CACHE_API_URL;
  if (!Object.hasOwn(next, 'teamSlug') && teamSlug) next.teamSlug = teamSlug;
  if (!Object.hasOwn(next, 'signature')) next.signature = true;
  return next;
}

function upgradeRootTurbo(turbo, teamSlug) {
  let next = insertAfter(turbo, 'envMode', 'strict', ['ui', '$schema']);
  const remoteCache = upgradeRemoteCache(next.remoteCache, teamSlug);
  if (Object.hasOwn(next, 'remoteCache')) {
    next = { ...next, remoteCache };
  } else {
    next = insertAfter(next, 'remoteCache', remoteCache, [
      'globalPassThroughEnv',
      'globalEnv',
      'envMode',
    ]);
  }
  if (!next.tasks || typeof next.tasks !== 'object') return next;
  let tasks = insertBefore(next.tasks, 'transit', { dependsOn: ['^transit'] }, ['sync', 'lint']);
  tasks = Object.fromEntries(
    Object.entries(tasks).map(([name, task]) => [name, upgradeTask(name, task)]),
  );
  return { ...next, tasks };
}

function hasCloudflareBuild(manifest) {
  const deps = { ...manifest.dependencies, ...manifest.devDependencies };
  return Object.hasOwn(deps, '@cloudflare/vite-plugin') || Object.hasOwn(deps, 'cf');
}

function upgradePackageTurbo(turbo, isCloudflareAstro) {
  const tasks = { ...(turbo.tasks ?? {}) };
  if (tasks.lint?.dependsOn) {
    tasks.lint = { ...tasks.lint, dependsOn: replaceDep(tasks.lint.dependsOn, '^lint', 'transit') };
  }
  if (tasks['check-types']?.dependsOn) {
    tasks['check-types'] = {
      ...tasks['check-types'],
      dependsOn: replaceDep(tasks['check-types'].dependsOn, '^check-types', 'transit'),
    };
  }
  if (isCloudflareAstro) {
    const currentOutputs = tasks.build?.outputs;
    if (!Array.isArray(currentOutputs)) {
      tasks.build = { ...tasks.build, outputs: CLOUDFLARE_BUILD_OUTPUTS };
    } else if (!currentOutputs.includes('.cloudflare/output/**')) {
      tasks.build = { ...tasks.build, outputs: [...currentOutputs, '.cloudflare/output/**'] };
    }
  }
  return { ...turbo, tasks };
}

async function readJsonFile(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return undefined;
  }
}

async function migrateRootTurbo(root, dryRun) {
  const file = path.join(root, 'turbo.json');
  const raw = await readFile(file, 'utf8').catch(() => undefined);
  if (raw === undefined) return [];
  let turbo;
  try {
    turbo = JSON.parse(raw);
  } catch {
    return [];
  }
  const nextText = `${formatJson(upgradeRootTurbo(turbo, inferTeamSlug(root)))}\n`;
  if (nextText === raw) return [];
  if (!dryRun) await writeFile(file, nextText);
  return ['turbo.json'];
}

async function migrateOnePackageTurbo(root, directory, dryRun) {
  const manifest = await readJsonFile(path.join(root, directory, 'package.json'));
  if (!manifest) return [];
  const isCloudflareAstro =
    isAstroProject(root, directory, manifest) && hasCloudflareBuild(manifest);
  const relative = `${directory}/turbo.json`;
  const file = path.join(root, relative);
  const raw = await readFile(file, 'utf8').catch(() => undefined);
  if (raw === undefined) {
    if (!isCloudflareAstro) return [];
    const created = {
      $schema: 'https://turborepo.dev/schema.json',
      extends: ['//'],
      tasks: { build: { outputs: CLOUDFLARE_BUILD_OUTPUTS } },
    };
    if (!dryRun) await writeFile(file, `${formatJson(created)}\n`);
    return [relative];
  }
  let turbo;
  try {
    turbo = JSON.parse(raw);
  } catch {
    return [];
  }
  const nextText = `${formatJson(upgradePackageTurbo(turbo, isCloudflareAstro))}\n`;
  if (nextText === raw) return [];
  if (!dryRun) await writeFile(file, nextText);
  return [relative];
}

async function migratePackageTurbos(root, dryRun) {
  if (!existsSync(path.join(root, 'pnpm-workspace.yaml'))) return [];
  const changed = [];
  for (const directory of packageDirectories(root)) {
    changed.push(...(await migrateOnePackageTurbo(root, directory, dryRun)));
  }
  return changed;
}

/** Modernizes root and package turbo.json files to Transit Nodes and signed remote caching. */
export async function modernizeTurboConfig(root, dryRun) {
  return [...(await migrateRootTurbo(root, dryRun)), ...(await migratePackageTurbos(root, dryRun))];
}
