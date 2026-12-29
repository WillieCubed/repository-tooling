import { Hono } from 'hono/tiny';
import { z } from 'zod';
import { authorize } from '../../../auth.ts';
import type { CacheEnv, CacheHonoEnv } from '../../../types.ts';
import { R2Storage } from '../../storage/r2-storage.ts';

/** Maintained Turbo HTTP v8 artifact protocol scoped to a verified WillieCubed namespace. */
export const artifactRouter = new Hono<CacheHonoEnv>();

artifactRouter.use('*', authorize);

const getActiveStorage = (env: CacheEnv) => new R2Storage(env.R2_STORE);

const artifactIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,256}$/);
const artifactTagSchema = z.string().min(1).max(256);
const batchHashesSchema = z.object({ hashes: z.array(z.string()) });
const eventsSchema = z.array(
  z.object({
    sessionId: z.string(),
    source: z.enum(['LOCAL', 'REMOTE']),
    event: z.enum(['HIT', 'MISS']),
    hash: z.string(),
    duration: z.number().optional(),
  }),
);

async function parseJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

artifactRouter.post('/', async (c) => {
  const parsed = batchHashesSchema.safeParse(await parseJsonBody(c.req.raw));
  if (!parsed.success) return c.json({ error: 'Invalid request body' }, 400);
  // Individual reads determine cache hits without batch discovery.
  return c.json({});
});

artifactRouter.get('/status', (c) => {
  return c.json({ status: 'enabled' as const }, 200);
});

artifactRouter.put('/:artifactId', async (c) => {
  const idResult = artifactIdSchema.safeParse(c.req.param('artifactId'));
  if (!idResult.success) return c.json({ error: 'Invalid artifact id' }, 400);

  if (c.req.header('content-type') !== 'application/octet-stream') {
    return c.json({ error: 'Invalid content-type' }, 400);
  }
  const tagResult = artifactTagSchema.safeParse(c.req.header('x-artifact-tag'));
  if (!tagResult.success) return c.json({ error: 'Missing or invalid x-artifact-tag' }, 400);

  const body = c.req.raw.body;
  if (!body) return c.json({ error: 'Artifact body required' }, 400);

  const artifactId = idResult.data;
  const teamId = c.get('cacheTeam');
  const storage = getActiveStorage(c.env);
  await storage.write(`${teamId}/${artifactId}`, body, { artifactTag: tagResult.data });

  const uploadUrl = new URL(`${artifactId}?teamId=${teamId}`, c.req.raw.url).toString();
  return c.json({ urls: [uploadUrl] }, 202);
});

// Hono's .get() route handles both GET and HEAD requests.
artifactRouter.get('/:artifactId', async (c) => {
  const idResult = artifactIdSchema.safeParse(c.req.param('artifactId'));
  if (!idResult.success) return c.json({ error: 'Invalid artifact id' }, 400);

  const teamId = c.get('cacheTeam');
  const storage = getActiveStorage(c.env);
  const storedObject = await storage.readWithMetadata(`${teamId}/${idResult.data}`);
  if (!storedObject.data) return c.json({}, 404);

  const tag = storedObject.metadata.customMetadata.artifactTag;
  if (!tag) return c.json({}, 404);

  return c.body(storedObject.data, 200, {
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Type': 'application/octet-stream',
    'x-artifact-tag': tag,
  });
});

artifactRouter.post('/events', async (c) => {
  const parsed = eventsSchema.safeParse(await parseJsonBody(c.req.raw));
  if (!parsed.success) return c.json({ error: 'Invalid events payload' }, 400);
  return c.json({});
});
