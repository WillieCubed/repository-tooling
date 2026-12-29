function jsonRpcForbidden(message: string): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      error: { code: -32000, message },
      id: null,
    }),
    {
      status: 403,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  );
}

function parseHostname(hostHeader: string): string | null {
  const trimmed = hostHeader.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('[')) {
    const closeBracket = trimmed.indexOf(']');
    if (closeBracket <= 1) return null;
    const suffix = trimmed.slice(closeBracket + 1);
    if (suffix && !/^:\d+$/.test(suffix)) return null;
    return trimmed.slice(0, closeBracket + 1).toLowerCase();
  }
  const colon = trimmed.indexOf(':');
  if (colon === -1) return trimmed.toLowerCase();
  if (trimmed.includes(':', colon + 1)) return null;
  const port = trimmed.slice(colon + 1);
  if (!/^\d+$/.test(port)) return null;
  const hostname = trimmed.slice(0, colon).trim().toLowerCase();
  return hostname || null;
}

function originHostnameAllowed(origin: URL, allowedOrigins: readonly string[]): boolean {
  const schemeWildcard = `${origin.protocol.toLowerCase()}//*`;
  const hostname = origin.hostname.toLowerCase();
  for (const entry of allowedOrigins) {
    const normalized = entry.trim().toLowerCase();
    if (!normalized) continue;
    if (normalized === 'http://*' || normalized === 'https://*') continue;
    if (normalized === schemeWildcard) return true;
    if (normalized === hostname) return true;
  }
  return false;
}

export function validateMcpHostHeader(
  request: Request,
  allowedHosts: readonly string[],
): Response | undefined {
  const rawHost = request.headers.get('host');
  if (!rawHost) {
    return jsonRpcForbidden('Missing Host header.');
  }
  const hostname = parseHostname(rawHost);
  if (!hostname) {
    return jsonRpcForbidden('Invalid Host header.');
  }
  const allowed = new Set(allowedHosts.map((host) => host.trim().toLowerCase()));
  if (!allowed.has(hostname)) {
    return jsonRpcForbidden(`Disallowed Host header: ${hostname}.`);
  }
  return undefined;
}

export function validateMcpOriginHeader(
  request: Request,
  allowedOrigins: readonly string[],
): Response | undefined {
  const rawOrigin = request.headers.get('origin');
  if (!rawOrigin || rawOrigin.trim().length === 0) return undefined;
  if (rawOrigin.trim().toLowerCase() === 'null') {
    return jsonRpcForbidden('Opaque null Origin header is not allowed.');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    return jsonRpcForbidden('Invalid Origin header.');
  }
  if (!originHostnameAllowed(parsed, allowedOrigins)) {
    return jsonRpcForbidden(`Disallowed Origin header: ${parsed.hostname}.`);
  }
  return undefined;
}
