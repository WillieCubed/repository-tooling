# Repository tooling documentation

This documentation follows [Diátaxis](https://diataxis.fr): how-to guides complete one task,
reference pages record facts and contracts, and explanation gives the reasoning.

## How-to guides

- [Create a repository](how-to/create-a-repository.md)
- [Adopt the standard in an existing repository](how-to/adopt-in-an-existing-repository.md)
- [Set up a repository's production platform](how-to/set-up-production.md)
- [Move an app to cf](how-to/move-an-app-to-cf.md)
- [Verify a personal web app](how-to/verify-a-personal-web-app.md)
- [Publish a tooling release](how-to/publish-a-release.md)

## Reference

- [Admin](reference/admin.md)
- [Data handling](reference/data-handling.md)
- [Documentation standard](reference/documentation-standard.md)
- [Engineering rules](reference/engineering-rules.md)
- [Identity](reference/identity.md)
- [MCP edge contract](reference/mcp.md)
- [GitHub personal accounts](reference/github-personal-accounts.md)
- [Infrastructure conventions](reference/infrastructure-conventions.md)
- [Personal web apps](reference/personal-web-apps.md)
- [Resource usage](reference/resource-usage.md)
- [Standard configuration](reference/standard-config.md)
- [Command reference](reference/cli.md)
- [Installation and updates](reference/installation.md)
- [Platform manifest reference](reference/platform-manifest.md)
- [The shared packages](reference/packages.md)
- [The example repositories](reference/examples.md)

## Explanation

- [Where a project runs](explanation/hosting.md)
- [Rebuilding and recovery](explanation/continuity.md)
- [Why admin sits behind two checks](explanation/security-model.md)
- [Why packages and examples](explanation/packages-and-examples.md)
- [Why production is declared in a platform manifest](explanation/production-platform.md)

### Decisions

- [Fork, not a shared engine](explanation/decisions/fork-not-engine.md)
- [One version catalog](explanation/decisions/one-catalog.md)
- [Install the standard from GitHub Packages](explanation/decisions/install-from-github-packages.md)
- [ESLint and Prettier](explanation/decisions/eslint-and-prettier.md)
- [Vercel apps keep admin on Workers](explanation/decisions/vercel-admin-on-workers.md)
- [Recover credentials according to their purpose](explanation/decisions/issue-credentials-again.md)
- [Publish the brand package from willie.page](explanation/decisions/brand-from-website.md)
- [Zone-wide settings belong to the zone](explanation/decisions/zone-settings-belong-to-the-zone.md)
- [Workers Paid for the personal account](explanation/decisions/workers-paid.md)

## Design records

- [Personal repository standard](superpowers/specs/2026-09-28-personal-repository-standard-design.md)
- [Identity, infrastructure, and resource standards](superpowers/specs/2026-09-28-identity-and-resources-design.md)
