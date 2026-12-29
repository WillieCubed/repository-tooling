export {
  bearerChallengeResponse,
  extractBearerToken,
  formatWwwAuthenticateBearer,
  verifyMcpBearerRequest,
} from './bearer.ts';
export {
  buildProtectedResourceMetadata,
  getProtectedResourceMetadataPath,
  getProtectedResourceMetadataUrl,
  normalizeResourceUrl,
  protectedResourceMetadataResponse,
  resourceUrlsMatch,
} from './discovery.ts';
export { validateMcpHostHeader, validateMcpOriginHeader } from './headers.ts';
export type {
  McpAuthInfo,
  McpBearerGateOptions,
  McpBearerGateResult,
  ProtectedResourceMetadataDocument,
  ProtectedResourceMetadataOptions,
} from './types.ts';
