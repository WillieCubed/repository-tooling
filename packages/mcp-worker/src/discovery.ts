import type {
  ProtectedResourceMetadataDocument,
  ProtectedResourceMetadataOptions,
} from './types.ts';

export const DEFAULT_MCP_PATH = '/mcp';

const METADATA_PREFIX = '/.well-known/oauth-protected-resource';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, MCP-Protocol-Version',
  'Access-Control-Max-Age': '86400',
};

function stripSingleTrailingSlash(value: string): string {
  return value.length > 1 && value.endsWith('/') ? value.slice(0, -1) : value;
}

export function normalizeResourceUrl(input: string | URL): URL {
  const url = input instanceof URL ? new URL(input.href) : new URL(input);
  if (url.hash) {
    throw new Error('MCP resource URL must not include a fragment.');
  }
  url.pathname = stripSingleTrailingSlash(url.pathname);
  return url;
}

export function resourceUrlsMatch(expected: URL, actual: URL): boolean {
  const left = normalizeResourceUrl(expected);
  const right = normalizeResourceUrl(actual);
  return left.href === right.href;
}

export function getProtectedResourceMetadataPath(resourceUrl: string | URL): string {
  const normalized = normalizeResourceUrl(resourceUrl);
  return normalized.pathname === '/' ? METADATA_PREFIX : `${METADATA_PREFIX}${normalized.pathname}`;
}

export function getProtectedResourceMetadataUrl(resourceUrl: string | URL): string {
  const normalized = normalizeResourceUrl(resourceUrl);
  return `${normalized.origin}${getProtectedResourceMetadataPath(normalized)}`;
}

export function buildProtectedResourceMetadata(
  options: ProtectedResourceMetadataOptions,
): ProtectedResourceMetadataDocument {
  if (options.authorizationServers.length === 0) {
    throw new Error('At least one authorization server URL is required.');
  }
  const resource = normalizeResourceUrl(options.resourceUrl);
  const document: ProtectedResourceMetadataDocument = {
    resource: resource.href,
    authorization_servers: options.authorizationServers.map((server) => server.replace(/\/+$/, '')),
    bearer_methods_supported: ['header'],
  };
  if (options.scopesSupported && options.scopesSupported.length > 0) {
    document.scopes_supported = [...options.scopesSupported];
  }
  if (options.resourceName) {
    document.resource_name = options.resourceName;
  }
  if (options.documentationUrl) {
    document.resource_documentation = options.documentationUrl;
  }
  return document;
}

function matchesMetadataPath(pathname: string, options: ProtectedResourceMetadataOptions): boolean {
  const expectedPath = getProtectedResourceMetadataPath(options.resourceUrl);
  if (pathname === expectedPath) return true;
  if (options.serveRootAlias !== false && pathname === METADATA_PREFIX) return true;
  return false;
}

export function protectedResourceMetadataResponse(
  request: Request,
  options: ProtectedResourceMetadataOptions,
): Response | undefined {
  const url = new URL(request.url);
  if (!matchesMetadataPath(url.pathname, options)) return undefined;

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

  const document = buildProtectedResourceMetadata(options);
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
