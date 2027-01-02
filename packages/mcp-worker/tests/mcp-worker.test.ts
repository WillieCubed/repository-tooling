import { describe, expect, it, vi } from 'vitest';

import {
  createWorkerCimdFetch,
  getAuthorizationServerMetadataPaths,
  getProtectedResourceMetadataPath,
  getProtectedResourceMetadataUrl,
  oauthAuthorizationServerMetadataResponse,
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

describe('createWorkerCimdFetch', () => {
  it('allows public HTTPS GET/HEAD with redirect manual and propagates abort signals', async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(JSON.stringify({ client_id: 'https://client.example/meta.json' }), {
          status: 200,
        }),
      ),
    );
    const cimdFetch = createWorkerCimdFetch({ fetchImpl: fetchMock, timeoutMs: 5_000 });
    const controller = new AbortController();

    const getRes = await cimdFetch('https://client.example/meta.json', {
      signal: controller.signal,
    });
    expect(getRes.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const firstCall = fetchMock.mock.calls[0];
    expect(firstCall).toBeDefined();
    const [urlArg, initArg] = firstCall ?? [];
    expect(urlArg).toBe('https://client.example/meta.json');
    expect(initArg?.method).toBe('GET');
    expect(initArg?.redirect).toBe('manual');
    expect(initArg?.signal).toBeDefined();

    await cimdFetch('https://client.example/meta.json', { method: 'HEAD' });
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe('HEAD');

    controller.abort(new Error('cancelled'));
    expect(initArg?.signal?.aborted).toBe(true);
  });

  it('rejects non-HTTPS, credentials, non-GET/HEAD methods, and private/local addresses', async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(new Response('ok')));
    const cimdFetch = createWorkerCimdFetch({ fetchImpl: fetchMock });

    const blockedUrls = [
      'http://client.example/meta.json',
      'https://user:pass@client.example/meta.json',
      'https://localhost/meta.json',
      'https://foo.localhost/meta.json',
      'https://service.local/meta.json',
      'https://service.internal/meta.json',
      'https://0.0.0.1/meta.json',
      'https://10.0.0.1/meta.json',
      'https://100.64.0.1/meta.json',
      'https://127.0.0.1/meta.json',
      'https://169.254.169.254/latest/meta-data',
      'https://172.16.0.1/meta.json',
      'https://192.0.0.1/meta.json',
      'https://192.0.2.1/meta.json',
      'https://192.168.1.1/meta.json',
      'https://198.18.0.1/meta.json',
      'https://198.51.100.1/meta.json',
      'https://203.0.113.1/meta.json',
      'https://224.0.0.1/meta.json',
      'https://[::]/meta.json',
      'https://[::1]/meta.json',
      'https://[fc00::1]/meta.json',
      'https://[fd12::1]/meta.json',
      'https://[fe80::1]/meta.json',
      'https://[ff02::1]/meta.json',
      'https://[::ffff:127.0.0.1]/meta.json',
    ];

    for (const url of blockedUrls) {
      await expect(cimdFetch(url), url).rejects.toThrow(TypeError);
    }

    await expect(cimdFetch('https://client.example/meta.json', { method: 'POST' })).rejects.toThrow(
      TypeError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('oauthAuthorizationServerMetadataResponse', () => {
  it('computes RFC 8414 and OIDC path-insertion and root alias paths', () => {
    expect(getAuthorizationServerMetadataPaths('/api/auth')).toEqual({
      oauthPath: '/.well-known/oauth-authorization-server/api/auth',
      openIdPath: '/.well-known/openid-configuration/api/auth',
      oauthRootAlias: '/.well-known/oauth-authorization-server',
      openIdRootAlias: '/.well-known/openid-configuration',
    });
    expect(getAuthorizationServerMetadataPaths('/')).toEqual({
      oauthPath: '/.well-known/oauth-authorization-server',
      openIdPath: '/.well-known/openid-configuration',
      oauthRootAlias: '/.well-known/oauth-authorization-server',
      openIdRootAlias: '/.well-known/openid-configuration',
    });
  });

  it('serves path-insertion, root aliases, CORS preflight, 405, and undefined for unrelated paths', async () => {
    const getOAuthServerConfig = vi.fn(() =>
      Promise.resolve({ issuer: ISSUER_URL, client_id_metadata_document_supported: true }),
    );
    const getOpenIdConfig = vi.fn(() =>
      Promise.resolve({ issuer: ISSUER_URL, userinfo_endpoint: `${ISSUER_URL}/oauth2/userinfo` }),
    );
    const options = {
      issuerPath: '/api/auth',
      getOAuthServerConfig,
      getOpenIdConfig,
    };

    const oauthRes = await oauthAuthorizationServerMetadataResponse(
      new Request('https://friends.example/.well-known/oauth-authorization-server/api/auth'),
      options,
    );
    expect(oauthRes?.status).toBe(200);
    expect(oauthRes?.headers.get('cache-control')).toBe('public, max-age=300');
    expect(oauthRes?.headers.get('access-control-allow-origin')).toBe('*');
    expect(await oauthRes?.json()).toEqual({
      issuer: ISSUER_URL,
      client_id_metadata_document_supported: true,
    });

    const openIdRes = await oauthAuthorizationServerMetadataResponse(
      new Request('https://friends.example/.well-known/openid-configuration/api/auth'),
      options,
    );
    expect(openIdRes?.status).toBe(200);
    expect(await openIdRes?.json()).toEqual({
      issuer: ISSUER_URL,
      userinfo_endpoint: `${ISSUER_URL}/oauth2/userinfo`,
    });

    const oauthAlias = await oauthAuthorizationServerMetadataResponse(
      new Request('https://friends.example/.well-known/oauth-authorization-server'),
      options,
    );
    expect(oauthAlias?.status).toBe(200);

    const openIdAlias = await oauthAuthorizationServerMetadataResponse(
      new Request('https://friends.example/.well-known/openid-configuration'),
      options,
    );
    expect(openIdAlias?.status).toBe(200);

    const fallbackOpenId = await oauthAuthorizationServerMetadataResponse(
      new Request('https://friends.example/.well-known/openid-configuration/api/auth'),
      { issuerPath: '/api/auth', getOAuthServerConfig },
    );
    expect(fallbackOpenId?.status).toBe(200);
    expect(await fallbackOpenId?.json()).toEqual({
      issuer: ISSUER_URL,
      client_id_metadata_document_supported: true,
    });

    const preflight = await oauthAuthorizationServerMetadataResponse(
      new Request('https://friends.example/.well-known/oauth-authorization-server/api/auth', {
        method: 'OPTIONS',
      }),
      options,
    );
    expect(preflight?.status).toBe(204);
    expect(preflight?.headers.get('access-control-allow-origin')).toBe('*');

    const post = await oauthAuthorizationServerMetadataResponse(
      new Request('https://friends.example/.well-known/oauth-authorization-server/api/auth', {
        method: 'POST',
      }),
      options,
    );
    expect(post?.status).toBe(405);
    expect(post?.headers.get('allow')).toBe('GET, OPTIONS');

    const miss = await oauthAuthorizationServerMetadataResponse(
      new Request('https://friends.example/api/auth/session'),
      options,
    );
    expect(miss).toBeUndefined();
  });
});
