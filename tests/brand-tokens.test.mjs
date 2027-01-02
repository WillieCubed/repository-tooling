import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { checkBrandTokens } from '../packages/cli/src/lib/check/brand-tokens.mjs';

function makeRepo(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'cube-brand-tokens-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeFile(root, rel, content) {
  const full = join(root, rel);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content);
}

test('passes when @williecubed/brand is not installed', () => {
  makeRepo((dir) => {
    writeFile(dir, 'apps/site/src/style.css', '.a { border-radius: var(--wc-radius-md); }\n');
    const result = checkBrandTokens({ cwd: dir, staged: false });
    assert.equal(result.ok, true);
    assert.deepEqual(result.lines, []);
  });
});

test('accepts known, local, and fallback tokens and rejects undefined --wc-* lookups', () => {
  makeRepo((dir) => {
    writeFile(
      dir,
      'apps/site/node_modules/@williecubed/brand/styles/tokens.css',
      ':root { --wc-radius-lg: 8px; --wc-space-inline: 0.5rem; }\n',
    );
    writeFile(
      dir,
      'apps/site/src/style.css',
      [
        ':root { --wc-local-gap: 4px; }',
        '.ok { border-radius: var(--wc-radius-lg); gap: var(--wc-local-gap); padding: var(--wc-missing, 4px); }',
        '.bad { border-radius: var(--wc-radius-md); }',
        '',
      ].join('\n'),
    );
    const result = checkBrandTokens({ cwd: dir, staged: false });
    assert.equal(result.ok, false);
    assert.deepEqual(result.lines, [
      'apps/site/src/style.css:3: undefined brand token --wc-radius-md',
    ]);
  });
});
