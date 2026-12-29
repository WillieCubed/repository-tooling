# Repository tooling 0.0.6

CI runs now actually mint a short-lived GitHub Actions OIDC token for
`https://turbo-cache.willie.page` instead of skipping the step.

- Fixed the `Request Turbo remote cache token` step in `.github/actions/setup-node-pnpm/action.yml`
  to check `ACTIONS_ID_TOKEN_REQUEST_URL` and `TURBO_TOKEN` inside `bash` rather than in a YAML
  `if: env.*` expression, where GitHub Actions does not expose the OIDC request variables.
- Logged a confirmation line when a short-lived OIDC token is minted (without revealing the token)
  so CI logs make remote cache authentication explicit.
