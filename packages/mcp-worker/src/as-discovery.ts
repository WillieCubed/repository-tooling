import type { AuthorizationServerDiscoveryOptions } from './types.ts';

const OAUTH_AS_METADATA_ROOT = '/.well-known/oauth-authorization-server';
const OPENID_CONFIG_ROOT = '/.well-known/openid-configuration';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, MCP-Protocol-Version',
  'Access-Control-Max-Age': '86400',
};

function normalizeIssuerPath(issuerPath?: string): string {
  if (!issuerPath) return '';
  const trimmed = issuerPath.trim();
  if (!trimmed || trimmed === '/') return '';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.replace(/\/+$/, '');
}

export interface AuthorizationServerMetadataPaths {
  oauthPath: string;
  openIdPath: string;
  oauthRootAlias: string;
  openIdRootAlias: string;
}

export function getAuthorizationServerMetadataPaths(
  issuerPath?: string,
): AuthorizationServerMetadataPaths {
  const normalized = normalizeIssuerPath(issuerPath);
  return {
    oauthPath: `${OAUTH_AS_METADATA_ROOT}${normalized}`,
    openIdPath: `${OPENID_CONFIG_ROOT}${normalized}`,
    oauthRootAlias: OAUTH_AS_METADATA_ROOT,
    openIdRootAlias: OPENID_CONFIG_ROOT,
  };
}

function matchMetadataKind(
  pathname: string,
  options: AuthorizationServerDiscoveryOptions,
): 'oauth' | 'openid' | undefined {
  const paths = getAuthorizationServerMetadataPaths(options.issuerPath);
  if (pathname === paths.oauthPath) return 'oauth';
  if (pathname === paths.openIdPath) return 'openid';
  if (options.serveRootAlias !== false) {
    if (pathname === paths.oauthRootAlias) return 'oauth';
    if (pathname === paths.openIdRootAlias) return 'openid';
  }
  return undefined;
}

/**
 * Serves RFC 8414 and OpenID Connect Discovery metadata at path-insertion
 * addresses (and optional root aliases) for Authorization Servers mounted
 * under a sub-path such as `/api/auth`.
 */
export async function oauthAuthorizationServerMetadataResponse(
  request: Request,
  options: AuthorizationServerDiscoveryOptions,
): Promise<Response | undefined> {
  const url = new URL(request.url);
  const kind = matchMetadataKind(url.pathname, options);
  if (!kind) return undefined;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed.' }), {
      status: 405,
      headers: {
        ...CORS_HEADERS,
        Allow: 'GET, OPTIONS',
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  const document =
    kind === 'openid' && options.getOpenIdConfig
      ? await options.getOpenIdConfig()
      : await options.getOAuthServerConfig();

  return new Response(JSON.stringify(document), {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
