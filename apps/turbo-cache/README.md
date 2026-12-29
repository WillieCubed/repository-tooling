# Willie Turbo Remote Cache

Private Turborepo HTTP v8 remote cache backed by Cloudflare Workers and a private R2 bucket
(`willie-turbo-cache`) at `https://turbo-cache.willie.page`.

## Security model

- **CI authentication**: GitHub Actions OIDC RS256 JWTs issued for `https://turbo-cache.willie.page`
  by `WillieCubed` (`repository_owner_id: 16641570`). Each repository may access only its own
  lowercase `<repo>` namespace.
- **Local authentication**: Optional `LOCAL_TURBO_TOKEN` Worker secret compared via constant-time
  SHA-256 digest check.
- **Artifact signatures**: Turborepo signs artifacts client-side with each repository's
  `TURBO_REMOTE_CACHE_SIGNATURE_KEY`. Uploads without `x-artifact-tag` are rejected with `400`, and
  stored objects without a tag return `404`.
- **Storage privacy**: R2 public access (`r2.dev` and custom domains) is disabled. Objects expire
  after 14 days, and incomplete multipart uploads abort after 7 days (`r2-lifecycle.json`).

## Deploy

Run from `apps/turbo-cache`:

```sh
cf --profile williecubed deploy
```

Set or rotate the optional local developer token:

```sh
openssl rand -hex 32 | cf --profile williecubed workers secrets put LOCAL_TURBO_TOKEN --name willie-turbo-cache
```

Verify the live endpoint:

```sh
curl -fsS https://turbo-cache.willie.page/ping
curl -s -o /dev/null -w '%{http_code}\n' 'https://turbo-cache.willie.page/v8/artifacts/status?slug=metrics'
```
