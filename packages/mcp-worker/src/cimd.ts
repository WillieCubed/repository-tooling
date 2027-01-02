import type { WorkerCimdFetchOptions } from './types.ts';

const DEFAULT_CIMD_TIMEOUT_MS = 10_000;

const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal'] as const;

const BLOCKED_IPV4_RANGES: ReadonlyArray<readonly [number, number]> = [
  // RFC 6890 / IANA special-purpose IPv4 prefixes as [networkInt, mask].
  [0x00000000, 0xff000000], // 0.0.0.0/8
  [0x0a000000, 0xff000000], // 10.0.0.0/8
  [0x64400000, 0xffc00000], // 100.64.0.0/10
  [0x7f000000, 0xff000000], // 127.0.0.0/8
  [0xa9fe0000, 0xffff0000], // 169.254.0.0/16
  [0xac100000, 0xfff00000], // 172.16.0.0/12
  [0xc0000000, 0xffffff00], // 192.0.0.0/24
  [0xc0000200, 0xffffff00], // 192.0.2.0/24
  [0xc0a80000, 0xffff0000], // 192.168.0.0/16
  [0xc6120000, 0xfffe0000], // 198.18.0.0/15
  [0xc6336400, 0xffffff00], // 198.51.100.0/24
  [0xcb007100, 0xffffff00], // 203.0.113.0/24
  [0xe0000000, 0xe0000000], // 224.0.0.0/3 (multicast + reserved)
];

function isBlockedIpv4(host: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;
  const octets = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
  if (octets.some((octet) => octet > 255)) return true;
  const value =
    (((octets[0] ?? 0) << 24) |
      ((octets[1] ?? 0) << 16) |
      ((octets[2] ?? 0) << 8) |
      (octets[3] ?? 0)) >>>
    0;
  return BLOCKED_IPV4_RANGES.some(([network, mask]) => (value & mask) >>> 0 === network);
}

function isBlockedIpv6(host: string): boolean {
  if (!host.includes(':')) return false;
  const lower = host.toLowerCase();
  if (
    lower === '::' ||
    lower === '::1' ||
    lower === '0:0:0:0:0:0:0:0' ||
    lower === '0:0:0:0:0:0:0:1'
  ) {
    return true;
  }
  if (lower.startsWith('::ffff:')) return true;
  const firstHextet = lower.split(':')[0] ?? '';
  if (!/^[0-9a-f]{1,4}$/.test(firstHextet)) return true;
  const value = Number.parseInt(firstHextet, 16);
  // fc00::/7 (unique local), fe80::/10 (link-local), ff00::/8 (multicast).
  if ((value & 0xfe00) === 0xfc00) return true;
  if ((value & 0xffc0) === 0xfe80) return true;
  if ((value & 0xff00) === 0xff00) return true;
  return false;
}

function assertPublicHttpsUrl(url: URL): void {
  if (url.protocol !== 'https:') {
    throw new TypeError('CIMD metadata URL must use HTTPS.');
  }
  if (url.username || url.password) {
    throw new TypeError('CIMD metadata URL must not contain credentials.');
  }
  const rawHost = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!rawHost) {
    throw new TypeError('CIMD metadata URL must include a hostname.');
  }
  if (rawHost === 'localhost' || BLOCKED_HOST_SUFFIXES.some((suffix) => rawHost.endsWith(suffix))) {
    throw new TypeError(`CIMD metadata host "${rawHost}" is not allowed.`);
  }
  if (isBlockedIpv4(rawHost) || isBlockedIpv6(rawHost)) {
    throw new TypeError(`CIMD metadata address "${rawHost}" is not public-routable.`);
  }
}

function combineSignals(
  callerSignal: AbortSignal | null | undefined,
  timeoutMs: number,
): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!callerSignal) return timeoutSignal;
  return AbortSignal.any([callerSignal, timeoutSignal]);
}

/**
 * SSRF-hardened CIMD metadata fetch transport for Cloudflare Workers.
 *
 * Cloudflare Workers MUST pair this helper with the `global_fetch_strictly_public`
 * compatibility flag so Cloudflare enforces DNS-resolved public routing at the
 * network boundary alongside these URL, method, credential, and redirect checks.
 */
export function createWorkerCimdFetch(
  options: WorkerCimdFetchOptions = {},
): (input: string | URL | Request, init?: RequestInit) => Promise<Response> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_CIMD_TIMEOUT_MS;

  return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const method = request.method.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      throw new TypeError('CIMD metadata fetch supports only GET and HEAD.');
    }

    const url = new URL(request.url);
    assertPublicHttpsUrl(url);

    const callerSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const signal = combineSignals(callerSignal, timeoutMs);

    return fetchImpl(url.toString(), {
      method,
      headers: request.headers,
      redirect: 'manual',
      signal,
    });
  };
}
