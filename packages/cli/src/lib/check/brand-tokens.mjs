import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const TOKEN_DEF_RE = /(--wc-[a-z0-9-]+)\s*:/g;
const TOKEN_VAR_RE = /var\(\s*(--wc-[a-z0-9-]+)\s*\)/g;
const SOURCE_FILE_RE = /^(?:apps|packages)\/[^/]+\/src\/.+\.(?:css|astro|ts|tsx|jsx)$/;

function childDirectories(root, parent) {
  const dir = resolve(root, parent);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `${parent}/${entry.name}`);
}

function findBrandTokenFiles(cwd) {
  const candidates = [
    resolve(cwd, 'node_modules/@williecubed/brand/styles/tokens.css'),
    ...childDirectories(cwd, 'apps').map((dir) =>
      resolve(cwd, dir, 'node_modules/@williecubed/brand/styles/tokens.css'),
    ),
    ...childDirectories(cwd, 'packages').map((dir) =>
      resolve(cwd, dir, 'node_modules/@williecubed/brand/styles/tokens.css'),
    ),
    resolve(cwd, 'packages/brand/styles/tokens.css'),
  ];
  return [...new Set(candidates.filter((file) => existsSync(file)))];
}

function collectDefinedTokens(contents) {
  const tokens = new Set();
  for (const content of contents) {
    for (const match of content.matchAll(TOKEN_DEF_RE)) {
      tokens.add(match[1]);
    }
  }
  return tokens;
}

function sourceFiles(root, staged) {
  const args = staged
    ? ['ls-files', '--cached', '-z']
    : ['ls-files', '--cached', '--others', '--exclude-standard', '-z'];
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter((file) => file && SOURCE_FILE_RE.test(file) && existsSync(resolve(root, file)));
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

/**
 * Ensures every `var(--wc-*)` lookup without a fallback resolves to a token
 * published by `@williecubed/brand/styles/tokens.css` or declared locally in
 * the repository. Repositories that do not install `@williecubed/brand` pass.
 */
export function checkBrandTokens({ cwd, staged }) {
  const tokenFiles = findBrandTokenFiles(cwd);
  if (tokenFiles.length === 0) {
    return { name: 'brand-tokens', ok: true, lines: [], fix: '' };
  }

  const files = sourceFiles(cwd, staged);
  const fileContents = files.map((file) => ({
    file,
    text: readFileSync(resolve(cwd, file), 'utf8'),
  }));
  const known = collectDefinedTokens([
    ...tokenFiles.map((file) => readFileSync(file, 'utf8')),
    ...fileContents.map((entry) => entry.text),
  ]);

  const lines = [];
  for (const { file, text } of fileContents) {
    for (const match of text.matchAll(TOKEN_VAR_RE)) {
      const token = match[1];
      if (!known.has(token)) {
        const line = lineNumberAt(text, match.index ?? 0);
        lines.push(`${file}:${line}: undefined brand token ${token}`);
      }
    }
  }

  return {
    name: 'brand-tokens',
    ok: lines.length === 0,
    lines,
    fix: 'replace undefined --wc-* tokens with valid tokens from @williecubed/brand/styles/tokens.css or supply a fallback',
  };
}
