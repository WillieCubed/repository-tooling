import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.ts';
import type { CacheEnv } from '../src/types.ts';

const AUDIENCE = 'https://turbo-cache.willie.page';
const ISSUER = 'https://token.actions.githubusercontent.com';
const JWKS_URL = 'https://token.actions.githubusercontent.com/.well-known/jwks';
const OWNER_ID = '16641570';
const LOCAL_TOKEN = 'local-dev-secret-token-value-1234';

interface StoredEntry {
  bytes: Uint8Array;
  uploaded: Date;
  customMetadata: Record<string, string>;
}

function createMemoryR2() {
  const store = new Map<string, StoredEntry>();
  const getSpy = vi.fn((key: string) => {
    const entry = store.get(key);
    if (!entry) return Promise.resolve(null);
    return Promise.resolve({
      key,
      uploaded: entry.uploaded,
      customMetadata: entry.customMetadata,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(entry.bytes);
          controller.close();
        },
      }),
      text: () => Promise.resolve(new TextDecoder().decode(entry.bytes)),
    });
  });
  const putSpy = vi.fn(
    async (
      key: string,
      value: string | ReadableStream | ArrayBuffer,
      options?: { customMetadata?: Record<string, string> },
    ) => {
      const buffer = await new Response(value).arrayBuffer();
      store.set(key, {
        bytes: new Uint8Array(buffer),
        uploaded: new Date(),
        customMetadata: { ...options?.customMetadata },
      });
    },
  );
  const deleteSpy = vi.fn((key: string | string[]) => {
    const keys = Array.isArray(key) ? key : [key];
    for (const item of keys) store.delete(item);
    return Promise.resolve();
  });
  const listSpy = vi.fn((options?: { prefix?: string; limit?: number; cursor?: string }) => {
    const prefix = options?.prefix ?? '';
    const keys = [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
    return Promise.resolve({
      objects: keys.map((key) => ({
        key,
        uploaded: store.get(key)?.uploaded ?? new Date(),
        customMetadata: store.get(key)?.customMetadata ?? {},
      })),
      truncated: false,
      cursor: undefined,
    });
  });
  return {
    store,
    getSpy,
    putSpy,
    bucket: {
      get: getSpy,
      put: putSpy,
      delete: deleteSpy,
      list: listSpy,
    } as unknown as R2Bucket,
  };
}

let signingKey: CryptoKey;
let unrelatedKey: CryptoKey;
let r2: ReturnType<typeof createMemoryR2>;

const executionContext = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
  props: {},
} as unknown as ExecutionContext;

function makeEnv(overrides: Partial<CacheEnv> = {}): CacheEnv {
  return {
    OIDC_AUDIENCE: AUDIENCE,
    ALLOWED_OWNER_ID: OWNER_ID,
    R2_STORE: r2.bucket,
    LOCAL_TURBO_TOKEN: LOCAL_TOKEN,
    ...overrides,
  };
}

async function mintOidc(claims: Record<string, unknown> = {}, key = signingKey): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    iss: ISSUER,
    aud: AUDIENCE,
    sub: 'repo:WillieCubed/metrics:ref:refs/heads/main',
    repository: 'WillieCubed/metrics',
    repository_owner_id: OWNER_ID,
    iat: now,
    exp: now + 300,
    ...claims,
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'gh-test-key' })
    .sign(key);
}

async function call(
  path: string,
  options: RequestInit = {},
  bearer?: string,
  env: CacheEnv = makeEnv(),
): Promise<Response> {
  const headers = new Headers(options.headers);
  if (bearer !== undefined) headers.set('Authorization', `Bearer ${bearer}`);
  return worker.fetch(new Request(AUDIENCE + path, { ...options, headers }), env, executionContext);
}

const artifact = (name = 'abcdef123456', team = 'metrics') =>
  `/v8/artifacts/${name}?teamId=${team}`;
const upload = (body = 'signed archive', tag = 'opaque-client-hmac') => ({
  method: 'PUT',
  body,
  headers: {
    'content-type': 'application/octet-stream',
    'x-artifact-tag': tag,
  },
});

beforeAll(async () => {
  r2 = createMemoryR2();
  const keys = await generateKeyPair('RS256', { extractable: true });
  signingKey = keys.privateKey;
  unrelatedKey = (await generateKeyPair('RS256')).privateKey;
  const publicJwk = await exportJWK(keys.publicKey);
  vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== JWKS_URL) return Promise.reject(new Error(`Unexpected external fetch: ${url}`));
    return Promise.resolve(
      new Response(
        JSON.stringify({ keys: [{ ...publicJwk, kid: 'gh-test-key', alg: 'RS256', use: 'sig' }] }),
        {
          headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=3600' },
        },
      ),
    );
  });
});

afterAll(() => {
  vi.restoreAllMocks();
});

describe('public health and auth enforcement', () => {
  it('serves a public ping response and omits administrative endpoints', async () => {
    const ping = await call('/ping');
    expect(ping.status).toBe(200);
    expect(await ping.text()).toBe('pong');
    expect((await call('/internal/cleanup', { method: 'POST' })).status).toBe(404);
  });

  it('rejects missing authorization without touching R2', async () => {
    r2.getSpy.mockClear();
    expect((await call(artifact())).status).toBe(401);
    expect((await call(artifact(), {}, '')).status).toBe(401);
    expect(r2.getSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['issuer', { iss: 'https://attacker.example' }],
    ['audience', { aud: 'https://wrong-audience.example' }],
    ['owner id', { repository_owner_id: '99999999' }],
    ['expired', { iat: 1, exp: 2 }],
    ['future issue time', { iat: Math.floor(Date.now() / 1000) + 300 }],
    ['missing repository', { repository: undefined }],
    ['malformed repository', { repository: 'WillieCubed/nested/repo' }],
  ])('rejects invalid GitHub OIDC %s claim', async (_label, claims) => {
    const token = await mintOidc(claims);
    const response = await call(artifact(), {}, token);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
  });

  it('rejects unrelated RSA keys and HS256 JWTs', async () => {
    expect((await call(artifact(), {}, await mintOidc({}, unrelatedKey))).status).toBe(401);
    const now = Math.floor(Date.now() / 1000);
    const hs256 = await new SignJWT({
      iss: ISSUER,
      aud: AUDIENCE,
      sub: 'repo:WillieCubed/metrics:ref:refs/heads/main',
      repository: 'WillieCubed/metrics',
      repository_owner_id: OWNER_ID,
      iat: now,
      exp: now + 300,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .sign(new Uint8Array(32));
    expect((await call(artifact(), {}, hs256)).status).toBe(401);
  });

  it('enforces per-repository namespace isolation before touching R2', async () => {
    r2.getSpy.mockClear();
    r2.putSpy.mockClear();
    const token = await mintOidc({ repository: 'WillieCubed/metrics' });
    expect((await call(artifact('secret-hash', 'finances'), {}, token)).status).toBe(403);
    expect(
      (await call(artifact('secret-hash', 'finances'), upload('overwrite'), token)).status,
    ).toBe(403);
    expect(
      (await call('/v8/artifacts/status?teamId=metrics&slug=finances', {}, token)).status,
    ).toBe(403);
    expect((await call('/v8/artifacts/status', {}, token)).status).toBe(403);
    expect((await call('/v8/artifacts/status?teamId=metrics&teamId=other', {}, token)).status).toBe(
      403,
    );
    expect(r2.getSpy).not.toHaveBeenCalled();
    expect(r2.putSpy).not.toHaveBeenCalled();
  });

  it('supports numeric repository_owner_id and case-insensitive repo slug matching', async () => {
    const token = await mintOidc({
      repository: 'WillieCubed/Lattice-Email-Bot',
      repository_owner_id: Number(OWNER_ID),
    });
    const response = await call('/v8/artifacts/status?slug=lattice-email-bot', {}, token);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'enabled' });
  });
});

describe('local developer bearer token', () => {
  it('allows valid local token for explicit namespaces and rejects invalid tokens', async () => {
    expect((await call('/v8/artifacts/status?slug=policy', {}, 'wrong-local-token')).status).toBe(
      401,
    );
    const noSecretEnv = makeEnv();
    delete noSecretEnv.LOCAL_TURBO_TOKEN;
    expect(
      (await call('/v8/artifacts/status?slug=policy', {}, LOCAL_TOKEN, noSecretEnv)).status,
    ).toBe(401);
    expect((await call('/v8/artifacts/status?slug=policy', {}, LOCAL_TOKEN)).status).toBe(200);
    expect((await call('/v8/artifacts/status', {}, LOCAL_TOKEN)).status).toBe(403);
  });
});

describe('Turbo HTTP v8 artifacts protocol', () => {
  it('stores and returns signed artifacts with private no-store headers', async () => {
    const token = await mintOidc();
    const put = await call(artifact('signed-hash'), upload('cached bytes', 'tag-123'), token);
    expect(put.status).toBe(202);
    expect(await put.json()).toEqual({ urls: [AUDIENCE + artifact('signed-hash')] });

    const get = await call(artifact('signed-hash'), {}, token);
    expect(get.status).toBe(200);
    expect(await get.text()).toBe('cached bytes');
    expect(get.headers.get('x-artifact-tag')).toBe('tag-123');
    expect(get.headers.get('cache-control')).toBe('private, no-store');
    expect(get.headers.get('x-content-type-options')).toBe('nosniff');

    const head = await call(artifact('signed-hash'), { method: 'HEAD' }, token);
    expect(head.status).toBe(200);
    expect(head.headers.get('x-artifact-tag')).toBe('tag-123');
  });

  it('rejects unsigned uploads and invalid artifact ids', async () => {
    const token = await mintOidc();
    const unsigned = await call(
      artifact('unsigned-put'),
      { method: 'PUT', body: 'data', headers: { 'content-type': 'application/octet-stream' } },
      token,
    );
    expect(unsigned.status).toBe(400);
    expect((await call('/v8/artifacts/bad.id?teamId=metrics', upload(), token)).status).toBe(400);
    expect(
      (
        await call(
          artifact('wrong-type'),
          {
            method: 'PUT',
            body: 'data',
            headers: { 'content-type': 'text/plain', 'x-artifact-tag': 't' },
          },
          token,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await call(
          artifact('empty-body'),
          {
            method: 'PUT',
            headers: { 'content-type': 'application/octet-stream', 'x-artifact-tag': 't' },
          },
          token,
        )
      ).status,
    ).toBe(400);
  });

  it('treats missing and unsigned stored objects as cache misses', async () => {
    const token = await mintOidc();
    expect((await call(artifact('missing-hash'), {}, token)).status).toBe(404);
    r2.store.set('metrics/unsigned-stored', {
      bytes: new TextEncoder().encode('raw'),
      uploaded: new Date(),
      customMetadata: {},
    });
    expect((await call(artifact('unsigned-stored'), {}, token)).status).toBe(404);
  });

  it('accepts batch discovery and event payloads and rejects malformed bodies', async () => {
    const token = await mintOidc();
    expect(
      (
        await call(
          '/v8/artifacts/?teamId=metrics',
          {
            method: 'POST',
            body: JSON.stringify({ hashes: ['abc'] }),
            headers: { 'content-type': 'application/json' },
          },
          token,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await call(
          '/v8/artifacts/events?teamId=metrics',
          {
            method: 'POST',
            body: JSON.stringify([{ sessionId: 's', source: 'REMOTE', event: 'HIT', hash: 'abc' }]),
            headers: { 'content-type': 'application/json' },
          },
          token,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await call(
          '/v8/artifacts/?teamId=metrics',
          { method: 'POST', body: '{', headers: { 'content-type': 'application/json' } },
          token,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await call(
          '/v8/artifacts/events?teamId=metrics',
          { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } },
          token,
        )
      ).status,
    ).toBe(400);
  });

  it('masks storage errors behind a generic 503 response', async () => {
    const token = await mintOidc();
    r2.getSpy.mockRejectedValueOnce(new Error('sensitive internal detail'));
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await call(artifact('failure-hash'), {}, token);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Cache temporarily unavailable' });
    errorLog.mockRestore();
  });
});
