import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { checkMcpOauth } from '../packages/cli/src/lib/check/mcp-oauth.mjs';

function makeRepo(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'cube-mcp-oauth-'));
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

test('rejects vendored @williecubed/mcp-worker outside repository-tooling', () => {
  makeRepo((dir) => {
    writeFile(dir, 'package.json', JSON.stringify({ name: 'consumer-repo' }));
    writeFile(
      dir,
      'packages/mcp-worker/package.json',
      JSON.stringify({ name: '@williecubed/mcp-worker', version: '0.0.4' }),
    );
    const result = checkMcpOauth({ cwd: dir, staged: false });
    assert.equal(result.ok, false);
    assert.match(result.lines.join('\n'), /vendored copy of @williecubed\/mcp-worker/);
  });
});

test('passes when @better-auth/oauth-provider configures CIMD and RFC 8414 discovery', () => {
  makeRepo((dir) => {
    writeFile(dir, 'package.json', JSON.stringify({ name: 'friends-repo' }));
    writeFile(
      dir,
      'apps/site/package.json',
      JSON.stringify({
        name: '@test/friends',
        dependencies: {
          '@better-auth/oauth-provider': '1.7.31',
          '@better-auth/cimd': '1.7.31',
        },
      }),
    );
    writeFile(
      dir,
      'apps/site/src/lib/auth.ts',
      [
        "import { cimd } from '@better-auth/cimd';",
        "export const plugins = [cimd({ metadataProfile: 'mcp-2026-07-28' })];",
      ].join('\n'),
    );
    writeFile(
      dir,
      'apps/site/src/worker.ts',
      'export default { fetch: (req) => oauthAuthorizationServerMetadataResponse(req, {}) };\n',
    );
    const result = checkMcpOauth({ cwd: dir, staged: false });
    assert.equal(result.ok, true);
    assert.deepEqual(result.lines, []);
  });
});

test('fails when @better-auth/oauth-provider lacks @better-auth/cimd, profile, or RFC 8414', () => {
  makeRepo((dir) => {
    writeFile(dir, 'package.json', JSON.stringify({ name: 'friends-repo' }));
    writeFile(
      dir,
      'apps/site/package.json',
      JSON.stringify({
        name: '@test/friends',
        dependencies: {
          '@better-auth/oauth-provider': '1.7.31',
        },
      }),
    );
    writeFile(dir, 'apps/site/src/lib/auth.ts', 'export const plugins = [];\n');
    const result = checkMcpOauth({ cwd: dir, staged: false });
    assert.equal(result.ok, false);
    const text = result.lines.join('\n');
    assert.match(text, /requires @better-auth\/cimd/);
    assert.match(text, /missing cimd\(\.\.\.\)/);
    assert.match(text, /missing RFC 8414 discovery route/);
  });
});

test('validates PRM scopesSupported, documentationUrl, and McpServer websiteUrl/icons', () => {
  makeRepo((dir) => {
    writeFile(dir, 'package.json', JSON.stringify({ name: 'metrics-repo' }));
    writeFile(
      dir,
      'apps/site/package.json',
      JSON.stringify({
        name: '@test/metrics',
        dependencies: {
          '@modelcontextprotocol/server': '2.6.0',
        },
      }),
    );
    writeFile(
      dir,
      'apps/site/src/lib/mcp/auth.ts',
      [
        "export const SCOPES = ['metrics:read', 'metrics:write'] as const;",
        'export const meta = (req) => protectedResourceMetadataResponse(req, {',
        '  resourceUrl: "https://metrics.example/mcp",',
        '  authorizationServers: ["https://auth.example/api/auth"],',
        '  scopesSupported: SCOPES,',
        '  documentationUrl: "https://metrics.example/manage",',
        '});',
      ].join('\n'),
    );
    writeFile(
      dir,
      'apps/site/src/lib/mcp/server.ts',
      [
        "const READ = requireScopes('metrics:read');",
        "const WRITE = requireScopes('metrics:write');",
        "new McpServer({ name: 'metrics', version: '2.0.0', websiteUrl: 'https://metrics.example', icons: [] });",
      ].join('\n'),
    );
    const pass = checkMcpOauth({ cwd: dir, staged: false });
    assert.equal(pass.ok, true);
    assert.deepEqual(pass.lines, []);

    writeFile(
      dir,
      'apps/site/src/lib/mcp/admin.ts',
      "const ADMIN = requireScopes('metrics:admin');\n",
    );
    writeFile(
      dir,
      'apps/site/src/lib/mcp/auth.ts',
      [
        'export const meta = (req) => protectedResourceMetadataResponse(req, {',
        '  resourceUrl: "https://metrics.example/mcp",',
        '  authorizationServers: ["https://auth.example/api/auth"],',
        "  scopesSupported: ['metrics:read'],",
        '});',
      ].join('\n'),
    );
    writeFile(
      dir,
      'apps/site/src/lib/mcp/server.ts',
      [
        "const WRITE = requireScopes('metrics:write');",
        "new McpServer({ name: 'metrics', version: '2.0.0' });",
      ].join('\n'),
    );
    const fail = checkMcpOauth({ cwd: dir, staged: false });
    assert.equal(fail.ok, false);
    const text = fail.lines.join('\n');
    assert.match(text, /metrics:write/);
    assert.match(text, /metrics:admin/);
    assert.match(text, /documentationUrl/);
    assert.match(text, /websiteUrl/);
    assert.match(text, /icons/);
  });
});
