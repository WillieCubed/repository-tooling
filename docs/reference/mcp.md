# MCP edge contract

Every WillieCubed Cloudflare Worker that exposes a Model Context Protocol (MCP) endpoint over
Streamable HTTP installs `@williecubed/mcp-worker` for discovery, authorization checks, and header
validation. Never vendor a local copy of `packages/mcp-worker` outside `repository-tooling`. Keeping
these rules in one package prevents individual repositories from drifting into weak token validation
or broken OAuth discovery paths.

## OAuth 2.1 Authorization Server contract (CIMD + RFC 8414)

Every WillieCubed Worker that runs `@better-auth/oauth-provider` as an OAuth 2.1 Authorization
Server for MCP clients enables Client ID Metadata Documents (CIMD) and RFC 8414 path-insertion
discovery:

- Install `@better-auth/cimd` matching the `better-auth` catalog version and register
  `cimd({ fetchClientMetadataResource: createWorkerCimdFetch(), metadataProfile: 'mcp-2026-07-28' })`.
- Pair `createWorkerCimdFetch` with Cloudflare's `global_fetch_strictly_public` compatibility flag
  so DNS-resolved public routing is enforced at the Worker network boundary alongside URL, method,
  credential, and redirect checks.
- Mount `oauthAuthorizationServerMetadataResponse` from `@williecubed/mcp-worker` in the Worker
  `fetch` handler so sub-path issuers (such as `/api/auth`) answer RFC 8414 and OpenID Connect
  path-insertion probes (`/.well-known/oauth-authorization-server/api/auth` and
  `/.well-known/openid-configuration/api/auth`) as well as root aliases.

## Protected Resource Metadata (RFC 9728)

WillieCubed Workers mount their MCP Streamable HTTP endpoint at `/mcp` (`DEFAULT_MCP_PATH`), as a
top-level sibling to `/api`. Each MCP server serves OAuth 2.0 Protected Resource Metadata at the
path-aware RFC 9728 address:

```text
/.well-known/oauth-protected-resource/<resource-path>
```

For an MCP endpoint at `https://app.example/mcp`, discovery responds at
`/.well-known/oauth-protected-resource/mcp`. A root alias at `/.well-known/oauth-protected-resource`
may also respond for older clients.

Responses handle:

- `GET`: HTTP `200` JSON with `resource`, `authorization_servers`, `bearer_methods_supported`,
  `scopes_supported`, and `resource_documentation` (plus optional `resource_name`),
  `Cache-Control: public, max-age=300`, and permissive CORS headers.
- `OPTIONS`: HTTP `204` CORS preflight allowing `GET, OPTIONS` and the `Authorization`,
  `Content-Type`, and `MCP-Protocol-Version` headers.
- All other methods: HTTP `405` with `Allow: GET, OPTIONS`.

`scopes_supported` must advertise every scope enforced by `requireScopes(...)` in the server.
Unauthenticated HTTP `401` challenges still request only the minimal baseline scope (such as
`metrics:read`), and higher-privilege operations trigger HTTP `403` `insufficient_scope` step-up
challenges. `documentationUrl` is required so discovery publishes `resource_documentation`.

The discovery document exposes no application data. It exists so unauthenticated clients learn where
to obtain an access token.

## Mandatory authentication and step-up challenges

MCP endpoints never serve unauthenticated data, and every cacheable MCP response marks its cache
scope as `private`.

- Missing, malformed, expired, revoked, or wrong-audience tokens receive HTTP `401 Unauthorized`
  with `WWW-Authenticate: Bearer resource_metadata="<metadata-url>", scope="<minimal-scope>"` and
  `Cache-Control: no-store`. Returning `403` on missing credentials breaks OAuth 2.1 clients, which
  rely on `401` to start discovery and login.
- Authenticated tokens whose claims are valid for this resource but lack one or more scopes required
  by an operation receive HTTP `403 Forbidden` with
  `WWW-Authenticate: Bearer error="insufficient_scope", scope="<required-scopes>", resource_metadata="<metadata-url>"`.

## Audience binding (RFC 8707)

Token verifiers must populate `authInfo.resource` from the token's audience (`aud`) claim and
`authInfo.expiresAt` from its expiration (`exp`) claim. `verifyMcpBearerRequest` rejects any token
without a finite future expiration or whose `resource` does not match the normalized MCP endpoint
URL (ignoring a single trailing slash). This blocks confused-deputy replay of tokens issued by the
same authorization server for a different relying party.

## DNS rebinding and browser CSRF guards

When `allowedHosts` is provided, `validateMcpHostHeader` checks the incoming `Host` hostname
(port-agnostic, preserving IPv6 brackets) and rejects missing, malformed, or unlisted values with
HTTP `403`. When `allowedOrigins` is provided, `validateMcpOriginHeader` allows requests with no
`Origin` header (standard for CLI, server, and `stdio` bridge callers), rejects opaque `null` and
unparseable origins, and allows only listed hostnames or explicit `<scheme>://*` extension patterns.

## MCP App brand contract (SEP-1865)

Every WillieCubed `ui://` resource served with `text/html;profile=mcp-app` builds its shell and
inline styles from `@williecubed/brand` rather than hand-authoring colors, type scales, or control
shapes.

- Build the `<head>` with `mcpAppHeadHtml({ title, siteOrigin, extraCss })` so the document embeds
  `BRAND_TOKENS_CSS` and `BRAND_EMBED_CSS` and loads `Atkinson Hyperlegible Next` and
  `Atkinson Hyperlegible Mono`.
- Declare `_meta.ui.csp` with `mcpAppResourceCsp({ siteUrl })` so hosts permit loading fonts from
  Google Fonts and optional same-origin `/fonts` assets.
- Render icons with `brandIconSvg(name, options)` so badges, notices, and actions use the canonical
  24x24 icon registry.
- Switch light and dark schemes by setting `document.documentElement.dataset.theme` to `'light'` or
  `'dark'`, allowing CSS `light-dark()` tokens to update without letting host CSS variables
  overwrite `--wc-*` color roles.
- Use sentence case for labels, chips, badges, and headings. Never introduce raw hex palettes,
  framework defaults, or `text-transform: uppercase`.

## Protocol `2026-07-28` server metadata and capabilities

- Declare `websiteUrl` and `icons` on `new McpServer(...)` and attach `icons` to registered tools,
  resources, resource templates, and prompts.
- Use URL-mode elicitation (`inputRequired.elicitUrl`) whenever a workflow requires out-of-band
  browser authorization or credentials that must not pass through the model context. Check that
  `clientCapabilities.elicitation.url` is declared before returning a URL elicitation request; empty
  `elicitation: {}` indicates form elicitation only.
- Emit `notifications/progress` via `ctx.mcpReq.notify(...)` when a synchronous caller supplies
  `_meta.progressToken` on multi-step batch operations, and update task `statusMessage` for async
  task execution.
- Support resumable `TaskStore.update` for durable tasks that transition through `input_required`.
- Do not wire MCP protocol logging (`logging/setLevel` or `ctx.mcpReq.log`). It is deprecated in MCP
  `2026-07-28` (SEP-2577); use Cloudflare Worker observability logs instead.

## Verification

`cube check mcp-oauth` runs inside `pnpm check` and enforces the shared rules above:

- Rejects vendored copies of `packages/mcp-worker` outside `WillieCubed/repository-tooling`.
- Requires `@better-auth/cimd` with `metadataProfile: 'mcp-2026-07-28'` and RFC 8414 discovery in
  any workspace depending on `@better-auth/oauth-provider`.
- Requires `scopesSupported` (covering every `requireScopes(...)` literal), `documentationUrl`, and
  `new McpServer(...)` `websiteUrl` and `icons` in any workspace serving Protected Resource Metadata
  alongside `@modelcontextprotocol/server`.
