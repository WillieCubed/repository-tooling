# Repository tooling 0.0.5

Repositories on the standard now share modern Turborepo 2.11 task graphs, a WebWorker TypeScript
configuration, and private remote caching backed by Cloudflare Workers and R2 at
`https://turbo-cache.willie.page`.

- Added `@williecubed/typescript-config/webworker.json` for service worker packages that target
  `ESNext` and `WebWorker`.
- Updated the `basic`, `with-astro`, and `with-vite-react` templates to strict env mode, Transit
  Nodes (`transit`), fine-grained build/lint/type/test inputs, `dev` `^build` dependencies, and
  signed remote caching against `https://turbo-cache.willie.page`.
- Added an idempotent `cube update` migration that upgrades existing root and package `turbo.json`
  files to Transit Nodes, fine-grained inputs, `.cloudflare/output/**` outputs for Cloudflare Astro
  apps, and signed remote cache configuration with repository namespace inference from `origin`.
- Updated the shared `setup-node-pnpm` action to mint a short-lived GitHub Actions OIDC token for
  `https://turbo-cache.willie.page` when `id-token: write` is granted, falling back gracefully to
  local caching when OIDC is unavailable.
- Added `apps/turbo-cache`, the private WillieCubed Turbo HTTP v8 remote cache Worker backed by the
  private `willie-turbo-cache` R2 bucket with 14-day object expiration.
- Added `jose` `6.2.3` to the organization catalog.
