export {
  getAuthorizationServerMetadataPaths,
  oauthAuthorizationServerMetadataResponse,
  type AuthorizationServerMetadataPaths,
} from './as-discovery.ts';
export {
  bearerChallengeResponse,
  extractBearerToken,
  formatWwwAuthenticateBearer,
  verifyMcpBearerRequest,
} from './bearer.ts';
export { createWorkerCimdFetch } from './cimd.ts';
export {
  DEFAULT_MCP_PATH,
  buildProtectedResourceMetadata,
  getProtectedResourceMetadataPath,
  getProtectedResourceMetadataUrl,
  normalizeResourceUrl,
  protectedResourceMetadataResponse,
  resourceUrlsMatch,
} from './discovery.ts';
export { validateMcpHostHeader, validateMcpOriginHeader } from './headers.ts';
export type {
  AuthorizationServerDiscoveryOptions,
  McpAuthInfo,
  McpBearerGateOptions,
  McpBearerGateResult,
  ProtectedResourceMetadataDocument,
  ProtectedResourceMetadataOptions,
  WorkerCimdFetchOptions,
} from './types.ts';
