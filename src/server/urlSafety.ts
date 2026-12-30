import dns from 'node:dns/promises';
import net from 'node:net';

export type DnsLookupFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'ip6-localhost',
  'ip6-loopback',
]);

export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  const zoneIdx = normalized.indexOf('%');
  const cleanIp = zoneIdx >= 0 ? normalized.slice(0, zoneIdx) : normalized;

  if (cleanIp.startsWith('::ffff:')) {
    const mappedV4 = cleanIp.slice('::ffff:'.length);
    if (net.isIPv4(mappedV4)) {
      return isPrivateOrReservedIpv4(mappedV4);
    }
  }

  if (net.isIPv4(cleanIp)) return isPrivateOrReservedIpv4(cleanIp);
  if (net.isIPv6(cleanIp)) return isPrivateOrReservedIpv6(cleanIp);
  return true;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && parts[2] === 0) return true;
  if (a === 192 && b === 0 && parts[2] === 2) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  if (ip === '::' || ip === '::1') return true;
  if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
  if (
    ip.startsWith('fe8') ||
    ip.startsWith('fe9') ||
    ip.startsWith('fea') ||
    ip.startsWith('feb')
  ) {
    return true;
  }
  if (ip.startsWith('ff')) return true;
  return false;
}

const defaultDnsLookup: DnsLookupFn = async (hostname: string) => {
  return dns.lookup(hostname, { all: true });
};

export async function validateRemoteUrl(
  rawUrl: string,
  lookupFn: DnsLookupFn = defaultDnsLookup,
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Enter a valid URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are supported.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Access to local or internal hostnames is not permitted.');
  }
  const strippedIp =
    hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  if (net.isIP(strippedIp)) {
    if (isPrivateOrReservedIp(strippedIp)) {
      throw new Error('Access to private, loopback, or link-local IP addresses is not permitted.');
    }
    return parsed;
  }
  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookupFn(hostname);
  } catch {
    throw new Error(`Could not resolve remote host "${hostname}".`);
  }
  if (!records || records.length === 0) {
    throw new Error(`Could not resolve remote host "${hostname}".`);
  }
  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error('Remote host resolved to a private or reserved network address.');
    }
  }
  return parsed;
}

export async function fetchWithSafeRedirects(
  initialUrl: string,
  options: {
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    lookupFn?: DnsLookupFn;
    maxRedirects?: number;
  } = {},
): Promise<{ response: Response; finalUrl: string }> {
  const fetchFn = options.fetchImpl ?? fetch;
  const maxRedirects = options.maxRedirects ?? 5;
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const validated = await validateRemoteUrl(currentUrl, options.lookupFn);
    const response = await fetchFn(validated.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: options.signal,
    });
    if (
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308
    ) {
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => {});
      if (!location) {
        throw new Error(`Remote server returned redirect ${response.status} without a Location header.`);
      }
      if (hop === maxRedirects) {
        throw new Error('Too many redirects when fetching remote URL.');
      }
      currentUrl = new URL(location, validated).toString();
      continue;
    }
    return { response, finalUrl: validated.toString() };
  }
  throw new Error('Too many redirects when fetching remote URL.');
}
