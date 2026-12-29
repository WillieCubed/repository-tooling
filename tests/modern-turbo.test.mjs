import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { modernizeTurboConfig } from '../packages/cli/src/lib/update/modern-turbo.mjs';

async function fixture(run) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'standard-modern-turbo-'));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const legacyTurbo = {
  $schema: 'https://turborepo.dev/schema.json',
  ui: 'tui',
  globalEnv: ['CI'],
  globalPassThroughEnv: ['NODE_AUTH_TOKEN'],
  tasks: {
    build: {
      dependsOn: ['^build'],
      inputs: ['$TURBO_DEFAULT$', '.env*'],
      outputs: ['dist/**'],
    },
    sync: { outputs: ['.astro/**'] },
    lint: { dependsOn: ['^lint', 'sync'] },
    'check-types': { dependsOn: ['^check-types'] },
    test: { dependsOn: ['^build'] },
    'test:e2e': {
      dependsOn: ['build'],
      cache: false,
      passThroughEnv: ['PLAYWRIGHT_BROWSERS_PATH'],
    },
    dev: {
      cache: false,
      persistent: true,
      with: ['@williecubed/sw#dev'],
    },
  },
};

test('modernizes root turbo.json with transit nodes, remote cache, and inferred teamSlug', () =>
  fixture(async (root) => {
    execFileSync('git', ['init', '--quiet', root]);
    execFileSync('git', [
      '-C',
      root,
      'remote',
      'add',
      'origin',
      'git@github.com:WillieCubed/Metrics.git',
    ]);
    await writeFile(path.join(root, 'turbo.json'), `${JSON.stringify(legacyTurbo, null, 2)}\n`);

    assert.deepEqual(await modernizeTurboConfig(root, true), ['turbo.json']);
    assert.deepEqual(
      JSON.parse(await readFile(path.join(root, 'turbo.json'), 'utf8')),
      legacyTurbo,
    );

    assert.deepEqual(await modernizeTurboConfig(root, false), ['turbo.json']);
    const upgraded = JSON.parse(await readFile(path.join(root, 'turbo.json'), 'utf8'));
    assert.equal(upgraded.envMode, 'strict');
    assert.deepEqual(upgraded.remoteCache, {
      apiUrl: 'https://turbo-cache.willie.page',
      teamSlug: 'metrics',
      signature: true,
    });
    assert.deepEqual(upgraded.tasks.transit, { dependsOn: ['^transit'] });
    assert.deepEqual(upgraded.tasks.build.inputs, [
      '$TURBO_DEFAULT$',
      '.env*',
      '!tests/**',
      '!**/*.md',
    ]);
    assert.deepEqual(upgraded.tasks.lint.dependsOn, ['transit', 'sync']);
    assert.deepEqual(upgraded.tasks['check-types'].dependsOn, ['transit']);
    assert.deepEqual(upgraded.tasks.dev.dependsOn, ['^build']);
    assert.deepEqual(upgraded.tasks.dev.with, ['@williecubed/sw#dev']);
    assert.deepEqual(upgraded.tasks['test:e2e'].passThroughEnv, ['PLAYWRIGHT_BROWSERS_PATH']);
    assert.deepEqual(await modernizeTurboConfig(root, false), []);
  }));

test('modernizes existing package turbo.json and creates one for Cloudflare Astro apps', () =>
  fixture(async (root) => {
    await writeFile(
      path.join(root, 'pnpm-workspace.yaml'),
      'packages:\n  - apps/*\n  - packages/*\n',
    );
    await mkdir(path.join(root, 'apps/site'), { recursive: true });
    await writeFile(path.join(root, 'apps/site/astro.config.mjs'), 'export default {};\n');
    await writeFile(
      path.join(root, 'apps/site/package.json'),
      JSON.stringify({
        name: '@example/site',
        dependencies: { astro: 'catalog:' },
        devDependencies: { '@cloudflare/vite-plugin': 'catalog:' },
      }),
    );
    await writeFile(
      path.join(root, 'apps/site/turbo.json'),
      `${JSON.stringify(
        {
          $schema: 'https://turborepo.dev/schema.json',
          extends: ['//'],
          tasks: {
            'check-types': { dependsOn: ['^check-types', 'check-types:worker'] },
            'check-types:worker': { outputs: ['.cloudflare/types/**'] },
          },
        },
        null,
        2,
      )}\n`,
    );

    assert.deepEqual(await modernizeTurboConfig(root, false), ['apps/site/turbo.json']);
    const siteTurbo = JSON.parse(await readFile(path.join(root, 'apps/site/turbo.json'), 'utf8'));
    assert.deepEqual(siteTurbo.tasks['check-types'].dependsOn, ['transit', 'check-types:worker']);
    assert.deepEqual(siteTurbo.tasks.build.outputs, ['dist/**', '.cloudflare/output/**']);
    assert.deepEqual(await modernizeTurboConfig(root, false), []);

    await rm(path.join(root, 'apps/site/turbo.json'));
    assert.deepEqual(await modernizeTurboConfig(root, false), ['apps/site/turbo.json']);
    const created = JSON.parse(await readFile(path.join(root, 'apps/site/turbo.json'), 'utf8'));
    assert.deepEqual(created.tasks.build.outputs, ['dist/**', '.cloudflare/output/**']);
  }));

test('preserves custom remoteCache settings when already configured', () =>
  fixture(async (root) => {
    const custom = {
      ...legacyTurbo,
      remoteCache: { apiUrl: 'https://custom.example', teamSlug: 'custom-team', signature: true },
    };
    await writeFile(path.join(root, 'turbo.json'), `${JSON.stringify(custom, null, 2)}\n`);
    await modernizeTurboConfig(root, false);
    const upgraded = JSON.parse(await readFile(path.join(root, 'turbo.json'), 'utf8'));
    assert.deepEqual(upgraded.remoteCache, custom.remoteCache);
  }));
