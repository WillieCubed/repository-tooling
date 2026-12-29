# Upstream provenance

Protocol routes and the R2 storage adapter derive from
[AdiRishi/turborepo-remote-cache-cloudflare](https://github.com/AdiRishi/turborepo-remote-cache-cloudflare/tree/b0aaab5c3063dd5f8d15e38e69398a0c040edcda),
commit `b0aaab5c3063dd5f8d15e38e69398a0c040edcda` (upstream package version 4.0.0). The upstream MIT
license is preserved in `UPSTREAM-LICENSE`.

Personal adaptations for `https://turbo-cache.willie.page`:

- GitHub Actions OIDC RS256 verification replaces static CI secrets. Tokens must be issued by
  `https://token.actions.githubusercontent.com` for `https://turbo-cache.willie.page` and carry
  WillieCubed's immutable numeric `repository_owner_id` (`16641570`).
- Each repository maps automatically to its own lowercase namespace (`<repo>`). Cross-repo GET and
  PUT requests are denied before storage access with zero per-repo enrollment.
- An optional Worker secret (`LOCAL_TURBO_TOKEN`) permits scoped local developer access using
  constant-time SHA-256 digest comparison while preserving namespace validation.
- Signed artifact tags (`x-artifact-tag`) are required on upload, and unsigned stored objects are
  treated as cache misses.
- R2 reads and writes stream directly with `Cache-Control: private, no-store` and no edge cache
  layer.
- Native R2 lifecycle rules expire objects after 14 days and abort incomplete multipart uploads
  after 7 days.
- Request validation uses Zod v4 from the organization catalog.
- Provider failures return a generic retryable `503` response without storage details.
