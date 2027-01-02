export interface McpAuthInfo {
  token: string;
  clientId: string;
  scopes: string[];
  expiresAt?: number;
  resource?: URL;
  extra?: Record<string, unknown>;
}

export interface ProtectedResourceMetadataOptions {
  resourceUrl: string | URL;
  authorizationServers: readonly string[];
  scopesSupported?: readonly string[];
  resourceName?: string;
  documentationUrl?: string;
  serveRootAlias?: boolean;
}

export interface ProtectedResourceMetadataDocument {
  resource: string;
  authorization_servers: string[];
  bearer_methods_supported: ['header'];
  scopes_supported?: string[];
  resource_name?: string;
  resource_documentation?: string;
}

export interface McpBearerGateOptions {
  resourceUrl: string | URL;
  verifyToken: (token: string, request: Request) => Promise<McpAuthInfo | null>;
  requiredScopes?: readonly string[];
  defaultChallengeScopes?: readonly string[];
  allowedHosts?: readonly string[];
  allowedOrigins?: readonly string[];
  nowSeconds?: () => number;
}

export interface AuthorizationServerDiscoveryOptions {
  issuerPath?: string;
  getOAuthServerConfig: () => Promise<unknown>;
  getOpenIdConfig?: () => Promise<unknown>;
  serveRootAlias?: boolean;
}

export interface WorkerCimdFetchOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export type McpBearerGateResult =
  { ok: true; authInfo: McpAuthInfo } | { ok: false; response: Response };
