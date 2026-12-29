import type { MiddlewareHandler } from 'hono';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { CacheEnv, CacheHonoEnv } from './types.ts';

const GITHUB_ISSUER = 'https://token.actions.githubusercontent.com';
const githubKeys = createRemoteJWKSet(
  new URL('https://token.actions.githubusercontent.com/.well-known/jwks'),
);
const NAMESPACE_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const encoder = new TextEncoder();

/** Return the single validated namespace requested by query params, or undefined if invalid. */
function readRequestedNamespace(url: string): string | undefined {
  const params = new URL(url).searchParams;
  const teamIds = params.getAll('teamId');
  const slugs = params.getAll('slug');
  if (teamIds.length > 1 || slugs.length > 1) return undefined;
  const teamId = teamIds[0];
  const slug = slugs[0];
  if (teamId !== undefined && slug !== undefined && teamId !== slug) return undefined;
  const candidate = (teamId ?? slug)?.toLowerCase();
  if (!candidate || !NAMESPACE_PATTERN.test(candidate)) return undefined;
  return candidate;
}

/** Constant-time equality check over SHA-256 digests so token length and bytes do not leak. */
async function tokensEqual(provided: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(provided)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ]);
  const bytesA = new Uint8Array(a);
  const bytesB = new Uint8Array(b);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
  }
  return diff === 0;
}

function ownerIdClaim(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  return undefined;
}

function repoNamespaceClaim(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const parts = value.split('/');
  if (parts.length !== 2) return undefined;
  const repo = parts[1]?.toLowerCase();
  if (!repo || !NAMESPACE_PATTERN.test(repo)) return undefined;
  return repo;
}

async function verifyGithubOidc(token: string, env: CacheEnv): Promise<string | undefined> {
  const { payload } = await jwtVerify(token, githubKeys, {
    algorithms: ['RS256'],
    issuer: GITHUB_ISSUER,
    audience: env.OIDC_AUDIENCE,
    requiredClaims: ['iss', 'aud', 'sub', 'iat', 'exp', 'repository_owner_id', 'repository'],
    maxTokenAge: '1h',
    clockTolerance: 5,
  });
  if (ownerIdClaim(payload.repository_owner_id) !== env.ALLOWED_OWNER_ID) return undefined;
  return repoNamespaceClaim(payload.repository);
}

type AuthResult = { kind: 'oidc'; namespace: string } | { kind: 'local' } | { kind: 'denied' };

async function authenticateBearer(token: string, env: CacheEnv): Promise<AuthResult> {
  if (token.split('.').length === 3) {
    try {
      const namespace = await verifyGithubOidc(token, env);
      return namespace ? { kind: 'oidc', namespace } : { kind: 'denied' };
    } catch {
      return { kind: 'denied' };
    }
  }
  const localToken = env.LOCAL_TURBO_TOKEN;
  if (localToken && (await tokensEqual(token, localToken))) {
    return { kind: 'local' };
  }
  return { kind: 'denied' };
}

/** Authenticate GitHub Actions OIDC or optional local bearer tokens and enforce repo isolation. */
export const authorize: MiddlewareHandler<CacheHonoEnv> = async (c, next) => {
  const header = c.req.header('Authorization');
  if (!header?.startsWith('Bearer ')) return c.json({ error: 'Unauthorized' }, 401);
  const token = header.slice(7);
  if (!token) return c.json({ error: 'Unauthorized' }, 401);

  const auth = await authenticateBearer(token, c.env);
  if (auth.kind === 'denied') return c.json({ error: 'Unauthorized' }, 401);

  const requestedTeam = readRequestedNamespace(c.req.url);
  if (!requestedTeam) return c.json({ error: 'Forbidden' }, 403);
  if (auth.kind === 'oidc' && requestedTeam !== auth.namespace) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  c.set('cacheTeam', requestedTeam);
  await next();
  return undefined;
};
