/** Runtime bindings for the personal Turborepo remote cache Worker. */
export interface CacheEnv {
  OIDC_AUDIENCE: string;
  ALLOWED_OWNER_ID: string;
  R2_STORE: R2Bucket;
  LOCAL_TURBO_TOKEN?: string;
}

/** Hono context variables populated after authentication succeeds. */
export interface CacheHonoVariables {
  cacheTeam: string;
}

/** Request-scoped Hono environment carrying validated namespace context. */
export interface CacheHonoEnv {
  Bindings: CacheEnv;
  Variables: CacheHonoVariables;
}
