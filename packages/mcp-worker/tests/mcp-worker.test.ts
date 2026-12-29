import { describe, expect, it } from 'vitest';

import {
  getProtectedResourceMetadataPath,
  getProtectedResourceMetadataUrl,
  protectedResourceMetadataResponse,
  validateMcpHostHeader,
  validateMcpOriginHeader,
  verifyMcpBearerRequest,
  type McpAuthInfo,
} from '../src/index.ts';

const RESOURCE_URL = 'https://metrics.example/mcp';
const ISSUER_URL = 'https://friends.example/api/auth';
const NOW = 1_800_000_000;

function validAuth(overrides: Partial<McpAuthInfo> = {}): McpAuthInfo {
  return {
    token: 'tok-valid',
    clientId: 'client-1',
    scopes: ['metrics:read'],
    expiresAt: NOW + 600,
    resource: new URL(RESOURCE_URL),
    ...overrides,
  };
}

describe('protectedResourceMetadataResponse', () => {
  it('builds path-aware RFC 9728 URLs', () => {
    expect(getProtectedResourceMetadataPath(RESOURCE_URL)).toBe(
      '/.well-known/oauth-protected-resource/mcp',
    );
    expect(getProtectedResourceMetadataUrl(RESOURCE_URL)).toBe(
      'https://metrics.example/.well-known/oauth-protected-resource/mcp',
    );
    expect(getProtectedResourceMetadataPath('https://example.test/v1/mcp')).toBe(
      '/.well-known/oauth-protected-resource/v1/mcp',
    );
  });

  it('serves path-aware metadata, root alias, CORS preflight, and 405 for non-GET methods', async () => {
    const options = {
      resourceUrl: RESOURCE_URL,
      authorizationServers: [`${ISSUER_URL}/`],
      scopesSupported: ['metrics:read'],
      resourceName: 'Willie Metrics MCP',
    };

    const res = protectedResourceMetadataResponse(
      new Request('https://metrics.example/.well-known/oauth-protected-resource/mcp'),
      options,
    );
    expect(res?.status).toBe(200);
    expect(await res?.json()).toEqual({
      resource: RESOURCE_URL,
      authorization_servers: [ISSUER_URL],
      bearer_methods_supported: ['header'],
      scopes_supported: ['metrics:read'],
      resource_name: 'Willie Metrics MCP',
    });

    const alias = protectedResourceMetadataResponse(
      new Request('https://metrics.example/.well-known/oauth-protected-resource'),
      options,
    );
    expect(alias?.status).toBe(200);

    const preflight = protectedResourceMetadataResponse(
      new Request('https://metrics.example/.well-known/oauth-protected-resource/mcp', {
        method: 'OPTIONS',
      }),
      options,
    );
    expect(preflight?.status).toBe(204);
    expect(preflight?.headers.get('access-control-allow-origin')).toBe('*');

    const post = protectedResourceMetadataResponse(
      new Request('https://metrics.example/.well-known/oauth-protected-resource/mcp', {
        method: 'POST',
      }),
      options,
    );
    expect(post?.status).toBe(405);
    expect(post?.headers.get('allow')).toBe('GET, OPTIONS');

    const miss = protectedResourceMetadataResponse(
      new Request('https://metrics.example/mcp'),
      options,
    );
    expect(miss).toBeUndefined();
  });
});

describe('verifyMcpBearerRequest', () => {
  it('returns 401 with resource_metadata and minimal scope when token is missing', async () => {
    const result = await verifyMcpBearerRequest(new Request(RESOURCE_URL, { method: 'POST' }), {
      resourceUrl: RESOURCE_URL,
      requiredScopes: ['metrics:read'],
      verifyToken: () => Promise.resolve(null),
      nowSeconds: () => NOW,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.response.status).toBe(401);
    const challenge = result.response.headers.get('www-authenticate') ?? '';
    expect(challenge).toContain('scope="metrics:read"');
    expect(challenge).toContain(
      'resource_metadata="https://metrics.example/.well-known/oauth-protected-resource/mcp"',
    );
  });

  it('rejects tokens that are expired, lack expiresAt, or target another resource', async () => {
    const cases = [
      validAuth({ expiresAt: NOW - 1 }),
      validAuth({ expiresAt: undefined }),
      validAuth({ resource: undefined }),
      validAuth({ resource: new URL('https://other.example/mcp') }),
    ];
    for (const auth of cases) {
      const result = await verifyMcpBearerRequest(
        new Request(RESOURCE_URL, { headers: { Authorization: 'Bearer tok' } }),
        {
          resourceUrl: RESOURCE_URL,
          verifyToken: () => Promise.resolve(auth),
          nowSeconds: () => NOW,
        },
      );
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.response.status).toBe(401);
    }
  });

  it('returns 403 insufficient_scope when valid token lacks required scope', async () => {
    const result = await verifyMcpBearerRequest(
      new Request(RESOURCE_URL, { headers: { Authorization: 'Bearer tok' } }),
      {
        resourceUrl: RESOURCE_URL,
        requiredScopes: ['metrics:write'],
        verifyToken: () => Promise.resolve(validAuth({ scopes: ['metrics:read'] })),
        nowSeconds: () => NOW,
      },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.response.status).toBe(403);
    const challenge = result.response.headers.get('www-authenticate') ?? '';
    expect(challenge).toContain('error="insufficient_scope"');
    expect(challenge).toContain('scope="metrics:write"');
  });

  it('accepts valid audience-bound token matching trailing-slash normalization', async () => {
    const result = await verifyMcpBearerRequest(
      new Request(RESOURCE_URL, { headers: { Authorization: 'Bearer tok' } }),
      {
        resourceUrl: `${RESOURCE_URL}/`,
        requiredScopes: ['metrics:read'],
        verifyToken: () => Promise.resolve(validAuth()),
        nowSeconds: () => NOW,
      },
    );
    expect(result.ok).toBe(true);
  });
});

describe('host and origin validation', () => {
  it('allows absent Origin and extension scheme wildcards while rejecting null and unlisted hosts', () => {
    expect(validateMcpOriginHeader(new Request(RESOURCE_URL), ['metrics.example'])).toBeUndefined();
    expect(
      validateMcpOriginHeader(
        new Request(RESOURCE_URL, { headers: { Origin: 'moz-extension://abc123' } }),
        ['moz-extension://*'],
      ),
    ).toBeUndefined();
    expect(
      validateMcpOriginHeader(new Request(RESOURCE_URL, { headers: { Origin: 'null' } }), [
        'metrics.example',
      ])?.status,
    ).toBe(403);
    expect(
      validateMcpOriginHeader(
        new Request(RESOURCE_URL, { headers: { Origin: 'https://evil.example' } }),
        ['https://*'],
      )?.status,
    ).toBe(403);
  });

  it('validates Host headers ignoring ports and preserves IPv6 brackets', () => {
    expect(
      validateMcpHostHeader(
        new Request(RESOURCE_URL, { headers: { Host: 'metrics.example:443' } }),
        ['metrics.example'],
      ),
    ).toBeUndefined();
    expect(
      validateMcpHostHeader(new Request(RESOURCE_URL, { headers: { Host: '[::1]:4321' } }), [
        '[::1]',
      ]),
    ).toBeUndefined();
    expect(
      validateMcpHostHeader(new Request(RESOURCE_URL, { headers: { Host: 'attacker.example' } }), [
        'metrics.example',
      ])?.status,
    ).toBe(403);
  });
});
