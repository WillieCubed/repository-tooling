import {
  getProtectedResourceMetadataUrl,
  normalizeResourceUrl,
  resourceUrlsMatch,
} from './discovery.ts';
import { validateMcpHostHeader, validateMcpOriginHeader } from './headers.ts';
import type { McpAuthInfo, McpBearerGateOptions, McpBearerGateResult } from './types.ts';

function escapeQuoted(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
}

export function extractBearerToken(authorizationHeader: string | null | undefined): string | null {
  if (!authorizationHeader) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(authorizationHeader.trim());
  return match?.[1] ?? null;
}

export function formatWwwAuthenticateBearer(params: {
  resourceMetadataUrl: string;
  scopes?: readonly string[];
  error?: 'invalid_token' | 'insufficient_scope';
  errorDescription?: string;
}): string {
  const parts: string[] = [];
  if (params.error) {
    parts.push(`error="${params.error}"`);
  }
  if (params.errorDescription) {
    parts.push(`error_description="${escapeQuoted(params.errorDescription)}"`);
  }
  if (params.scopes && params.scopes.length > 0) {
    parts.push(`scope="${escapeQuoted(params.scopes.join(' '))}"`);
  }
  parts.push(`resource_metadata="${escapeQuoted(params.resourceMetadataUrl)}"`);
  return `Bearer ${parts.join(', ')}`;
}

export function bearerChallengeResponse(params: {
  status: 401 | 403;
  error: 'invalid_token' | 'insufficient_scope';
  errorDescription: string;
  resourceMetadataUrl: string;
  scopes?: readonly string[];
}): Response {
  const header = formatWwwAuthenticateBearer({
    resourceMetadataUrl: params.resourceMetadataUrl,
    ...(params.scopes ? { scopes: params.scopes } : {}),
    error: params.error,
    errorDescription: params.errorDescription,
  });
  return new Response(
    JSON.stringify({
      error: params.error,
      error_description: params.errorDescription,
    }),
    {
      status: params.status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'WWW-Authenticate': header,
      },
    },
  );
}

function checkHeaderGuards(request: Request, options: McpBearerGateOptions): Response | undefined {
  if (options.allowedHosts && options.allowedHosts.length > 0) {
    const hostRejected = validateMcpHostHeader(request, options.allowedHosts);
    if (hostRejected) return hostRejected;
  }
  if (options.allowedOrigins && options.allowedOrigins.length > 0) {
    const originRejected = validateMcpOriginHeader(request, options.allowedOrigins);
    if (originRejected) return originRejected;
  }
  return undefined;
}

function invalidToken(
  resourceMetadataUrl: string,
  description: string,
  scopes?: readonly string[],
): McpBearerGateResult {
  return {
    ok: false,
    response: bearerChallengeResponse({
      status: 401,
      error: 'invalid_token',
      errorDescription: description,
      resourceMetadataUrl,
      ...(scopes ? { scopes } : {}),
    }),
  };
}

function validateAuthInfo(
  authInfo: McpAuthInfo,
  expectedResource: URL,
  options: McpBearerGateOptions,
  resourceMetadataUrl: string,
): McpBearerGateResult {
  const nowSeconds = (options.nowSeconds ?? (() => Math.floor(Date.now() / 1000)))();
  if (
    typeof authInfo.expiresAt !== 'number' ||
    !Number.isFinite(authInfo.expiresAt) ||
    authInfo.expiresAt <= nowSeconds
  ) {
    return invalidToken(resourceMetadataUrl, 'Access token is expired or lacks an expiration.');
  }
  if (!authInfo.resource || !resourceUrlsMatch(expectedResource, authInfo.resource)) {
    return invalidToken(resourceMetadataUrl, 'Access token audience does not match this resource.');
  }
  const required = options.requiredScopes ?? [];
  const missing = required.filter((scope) => !authInfo.scopes.includes(scope));
  if (missing.length > 0) {
    return {
      ok: false,
      response: bearerChallengeResponse({
        status: 403,
        error: 'insufficient_scope',
        errorDescription: `Missing required scope: ${missing.join(' ')}.`,
        resourceMetadataUrl,
        scopes: required,
      }),
    };
  }
  return { ok: true, authInfo };
}

export async function verifyMcpBearerRequest(
  request: Request,
  options: McpBearerGateOptions,
): Promise<McpBearerGateResult> {
  const headerRejected = checkHeaderGuards(request, options);
  if (headerRejected) return { ok: false, response: headerRejected };

  const expectedResource = normalizeResourceUrl(options.resourceUrl);
  const resourceMetadataUrl = getProtectedResourceMetadataUrl(expectedResource);
  const challengeScopes = options.defaultChallengeScopes ?? options.requiredScopes;
  const token = extractBearerToken(request.headers.get('authorization'));
  if (!token) {
    return invalidToken(resourceMetadataUrl, 'Bearer access token is required.', challengeScopes);
  }

  let authInfo: McpAuthInfo | null;
  try {
    authInfo = await options.verifyToken(token, request);
  } catch {
    return invalidToken(resourceMetadataUrl, 'Access token verification failed.', challengeScopes);
  }
  if (!authInfo) {
    return invalidToken(resourceMetadataUrl, 'Access token is invalid.', challengeScopes);
  }
  return validateAuthInfo(authInfo, expectedResource, options, resourceMetadataUrl);
}
