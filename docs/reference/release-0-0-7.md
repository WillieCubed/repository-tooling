# Repository tooling 0.0.7

The shared catalog and transitive security overrides now match the current releases used across
WillieCubed web apps, and `apps/turbo-cache` deploys automatically from `main`.

- Updated `catalog.json` and all example workspaces to `@cloudflare/vite-plugin` `2.0.3`, `astro`
  `7.5.3`, `cf` `1.4.0`, `vite` `8.3.8`, and `wrangler` `4.173.1`, clearing catalog drift warnings
  in consumer repositories.
- Added shared transitive overrides for `@emnapi/runtime` `1.11.3`, `cross-spawn` `7.1.1`,
  `domutils` `4.1.2`, `re2js` `2.12.0`, and `ws` `8.23.4` alongside the existing pins.
- Added `.github/workflows/deploy-turbo-cache.yml` to verify and deploy `willie-turbo-cache` on
  pushes to `main` touching `apps/turbo-cache/**`, `pnpm-lock.yaml`, or `pnpm-workspace.yaml`.
