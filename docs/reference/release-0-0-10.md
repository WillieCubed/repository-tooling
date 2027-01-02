# Repository tooling 0.0.10

Adds shared CIMD and RFC 8414 discovery helpers to `@williecubed/mcp-worker` and adds
`cube check mcp-oauth` and `cube check brand-tokens` to `cube check`.

- `@williecubed/mcp-worker` exports `createWorkerCimdFetch` for SSRF-hardened Cloudflare Workers
  CIMD metadata fetching (pair with `global_fetch_strictly_public`).
- `@williecubed/mcp-worker` exports `oauthAuthorizationServerMetadataResponse` and
  `getAuthorizationServerMetadataPaths` for RFC 8414 and OpenID Connect path-insertion discovery.
- `cube check mcp-oauth` rejects vendored copies of `@williecubed/mcp-worker`, requires
  `@better-auth/cimd` (`metadataProfile: 'mcp-2026-07-28'`) and RFC 8414 discovery on Better Auth
  OAuth Authorization Servers, and checks PRM `scopesSupported`, `documentationUrl`, and
  `new McpServer(...)` `websiteUrl` and `icons`.
- `cube check brand-tokens` fails when CSS references undefined `--wc-*` tokens without a fallback.
