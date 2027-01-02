import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const WORKSPACE_PKG_RE = /^(?:apps|packages)\/[^/]+\/package\.json$/;
const SRC_CODE_RE = /\.(?:ts|tsx|mts|js|mjs|astro)$/;
const REQUIRE_SCOPES_RE = /requireScopes\(\s*([^)]*?)\s*\)/g;
const STRING_LITERAL_RE = /['"]([^'"]+)['"]/g;
const PRM_CALL_RE = /(?:protectedResourceMetadataResponse|buildProtectedResourceMetadata)\s*\(/;
const SCOPES_ARRAY_RE = /scopesSupported\s*:\s*\[([^\]]*)\]/;
const SCOPES_IDENT_RE = /scopesSupported\s*:\s*([A-Za-z_$][A-Za-z0-9_$]*)/;
const MCP_SERVER_CALL_RE = /new\s+McpServer\s*\(/g;

function readJsonIfExists(filePath) {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function listTrackedFiles(cwd, staged) {
  const args = staged
    ? ['ls-files', '--cached', '-z']
    : ['ls-files', '--cached', '--others', '--exclude-standard', '-z'];
  return execFileSync('git', args, { cwd, encoding: 'utf8' })
    .split('\0')
    .filter((file) => file && existsSync(resolve(cwd, file)));
}

function hasDependency(pkg, name) {
  return Boolean(pkg?.dependencies?.[name]);
}

function extractMatchingParens(text, openIndex) {
  let depth = 0;
  let quote = null;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];
    const prev = text[i - 1];
    if (quote) {
      if (ch === quote && prev !== '\\') quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return text.slice(openIndex + 1, i);
    }
  }
  return '';
}

function extractStringLiterals(snippet) {
  const values = [];
  for (const match of snippet.matchAll(STRING_LITERAL_RE)) {
    values.push(match[1]);
  }
  return values;
}

function findNamedStringArray(text, identifier) {
  const escaped = identifier.replaceAll('$', '\\$');
  const re = new RegExp(`const\\s+${escaped}(?:\\s*:[^=]+)?\\s*=\\s*\\[([^\\]]*)\\]`);
  const match = re.exec(text);
  return match ? extractStringLiterals(match[1]) : null;
}

function checkNoVendoredMcpWorker(cwd, lines) {
  const rootPkg = readJsonIfExists(resolve(cwd, 'package.json'));
  if (rootPkg?.name === '@williecubed/repository-tooling') return;
  const vendored = readJsonIfExists(resolve(cwd, 'packages/mcp-worker/package.json'));
  if (vendored?.name === '@williecubed/mcp-worker') {
    lines.push(
      'packages/mcp-worker/package.json: vendored copy of @williecubed/mcp-worker is disallowed; install the published package instead',
    );
  }
}

function checkAuthorizationServer({ workspaceDir, pkg, srcFiles, cwd, lines }) {
  if (!hasDependency(pkg, '@better-auth/oauth-provider')) return;

  if (!hasDependency(pkg, '@better-auth/cimd')) {
    lines.push(
      `${workspaceDir}/package.json: @better-auth/oauth-provider requires @better-auth/cimd for MCP CIMD support`,
    );
  }

  const joined = srcFiles.map((file) => readFileSync(resolve(cwd, file), 'utf8')).join('\n');
  if (!/\bcimd\s*\(/.test(joined)) {
    lines.push(`${workspaceDir}/src: missing cimd(...) plugin registration`);
  } else if (!/metadataProfile\s*:\s*['"]mcp-2026-07-28['"]/.test(joined)) {
    lines.push(
      `${workspaceDir}/src: cimd(...) must set metadataProfile: 'mcp-2026-07-28' for MCP compatibility`,
    );
  }

  const hasRfc8414 =
    /\boauthAuthorizationServerMetadataResponse\b/.test(joined) ||
    /\boauthProviderAuthServerMetadata\b/.test(joined) ||
    joined.includes('/.well-known/oauth-authorization-server');
  if (!hasRfc8414) {
    lines.push(
      `${workspaceDir}/src: missing RFC 8414 discovery route (use oauthAuthorizationServerMetadataResponse from @williecubed/mcp-worker)`,
    );
  }
}

function collectRequiredScopes(entries) {
  const scopes = new Set();
  for (const { text } of entries) {
    for (const match of text.matchAll(REQUIRE_SCOPES_RE)) {
      for (const scope of extractStringLiterals(match[1])) {
        scopes.add(scope);
      }
    }
  }
  return scopes;
}

function extractAdvertisedScopes(text) {
  const inlineMatch = SCOPES_ARRAY_RE.exec(text);
  if (inlineMatch) return extractStringLiterals(inlineMatch[1]);
  const identMatch = SCOPES_IDENT_RE.exec(text);
  if (!identMatch) return null;
  return findNamedStringArray(text, identMatch[1]);
}

function checkPrmMetadata(workspaceDir, prmEntries, requiredScopes, lines) {
  const advertisedScopes = new Set();
  let foundScopesSupported = false;
  let foundDocumentationUrl = false;
  for (const { text } of prmEntries) {
    if (/\bdocumentationUrl\s*:/.test(text)) foundDocumentationUrl = true;
    const scopes = extractAdvertisedScopes(text);
    if (!scopes) continue;
    foundScopesSupported = true;
    for (const scope of scopes) advertisedScopes.add(scope);
  }

  if (requiredScopes.size > 0 && !foundScopesSupported) {
    lines.push(
      `${workspaceDir}/src: Protected Resource Metadata must declare scopesSupported covering ${[...requiredScopes].join(', ')}`,
    );
  } else {
    const missing = [...requiredScopes].filter((scope) => !advertisedScopes.has(scope));
    if (missing.length > 0) {
      lines.push(
        `${workspaceDir}/src: scopesSupported omits scopes enforced by requireScopes(...): ${missing.join(', ')}`,
      );
    }
  }

  if (!foundDocumentationUrl) {
    lines.push(
      `${workspaceDir}/src: Protected Resource Metadata must set documentationUrl (resource_documentation)`,
    );
  }
}

function checkMcpServerCalls(entries, lines) {
  for (const { file, text } of entries) {
    for (const match of text.matchAll(MCP_SERVER_CALL_RE)) {
      const openParen = (match.index ?? 0) + match[0].length - 1;
      const args = extractMatchingParens(text, openParen);
      if (!/\bwebsiteUrl\b/.test(args)) {
        lines.push(`${file}: new McpServer(...) serverInfo must include websiteUrl`);
      }
      if (!/\bicons\b/.test(args)) {
        lines.push(`${file}: new McpServer(...) serverInfo must include icons`);
      }
    }
  }
}

function checkMcpServerWorkspace({ workspaceDir, pkg, srcFiles, cwd, lines }) {
  if (!hasDependency(pkg, '@modelcontextprotocol/server')) return;

  const entries = srcFiles.map((file) => ({
    file,
    text: readFileSync(resolve(cwd, file), 'utf8'),
  }));
  const prmEntries = entries.filter(({ text }) => PRM_CALL_RE.test(text));
  if (prmEntries.length === 0) return;

  const requiredScopes = collectRequiredScopes(entries);
  checkPrmMetadata(workspaceDir, prmEntries, requiredScopes, lines);
  checkMcpServerCalls(entries, lines);
}

/**
 * Enforces the shared MCP and OAuth 2.1 discovery contract across workspaces:
 * no vendored `@williecubed/mcp-worker`, CIMD + RFC 8414 on Better Auth OAuth
 * Authorization Servers, and complete PRM + 2026-07-28 server metadata on MCP
 * servers that expose RFC 9728 Protected Resource Metadata.
 */
export function checkMcpOauth({ cwd, staged }) {
  const lines = [];
  checkNoVendoredMcpWorker(cwd, lines);

  const files = listTrackedFiles(cwd, staged);
  const workspacePkgFiles = files.filter((file) => WORKSPACE_PKG_RE.test(file));

  for (const pkgFile of workspacePkgFiles) {
    const workspaceDir = pkgFile.slice(0, -'/package.json'.length);
    const pkg = readJsonIfExists(resolve(cwd, pkgFile));
    if (!pkg) continue;
    const srcPrefix = `${workspaceDir}/src/`;
    const srcFiles = files.filter((file) => file.startsWith(srcPrefix) && SRC_CODE_RE.test(file));
    checkAuthorizationServer({ workspaceDir, pkg, srcFiles, cwd, lines });
    checkMcpServerWorkspace({ workspaceDir, pkg, srcFiles, cwd, lines });
  }

  return {
    name: 'mcp-oauth',
    ok: lines.length === 0,
    lines,
    fix: 'use @williecubed/mcp-worker and @better-auth/cimd (metadataProfile: "mcp-2026-07-28"), mount RFC 8414 discovery, advertise every requireScopes(...) scope and documentationUrl in PRM, and include websiteUrl and icons on new McpServer(...)',
  };
}
