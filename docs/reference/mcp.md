# MCP edge contract

Every WillieCubed Cloudflare Worker that exposes a Model Context Protocol (MCP) endpoint over
Streamable HTTP uses `@williecubed/mcp-worker` for discovery, authorization checks, and header
validation. Keeping these rules in one package prevents individual repositories from drifting into
weak token validation or broken OAuth discovery paths.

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

- `GET`: HTTP `200` JSON with `resource`, `authorization_servers`, `bearer_methods_supported`, and
  minimal `scopes_supported` (plus optional `resource_name` and `resource_documentation`),
  `Cache-Control: public, max-age=300`, and permissive CORS headers.
- `OPTIONS`: HTTP `204` CORS preflight allowing `GET, OPTIONS` and the `Authorization`,
  `Content-Type`, and `MCP-Protocol-Version` headers.
- All other methods: HTTP `405` with `Allow: GET, OPTIONS`.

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
