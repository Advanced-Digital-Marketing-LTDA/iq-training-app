import { isIPv6 } from 'node:net';

export interface RateLimits {
  /** Requests one client may make in a window. */
  perClient: number;
  /** Requests all clients together may make in a window. It also bounds the memory, so changing address does not get past it. */
  total: number;
  windowMs: number;
}

/**
 * What to count an address under. One IPv6 network hands out more addresses than can be counted, so its first four groups
 * stand for all of them. An IPv4 address stands for itself, also when it is written as an IPv6 one.
 */
function networkOf(address: string): string {
  if (!isIPv6(address)) return address;
  const mapped = /^::ffff:([\d.]+)$/i.exec(address);
  if (mapped) return mapped[1]!;
  const [before, after] = address.split('::').map(part => part.split(':').filter(group => group !== '')) as [string[], string[]?];
  const zeros = after ? new Array<string>(8 - before.length - after.length).fill('0') : [];
  return [...before, ...zeros, ...(after ?? [])]
    .slice(0, 4)
    .map(group => Number.parseInt(group, 16).toString(16))
    .join(':');
}

/** Counts requests in memory, in windows that start with a request. The returned function says whether to allow one from this address. */
export function rateLimiter({ perClient, total, windowMs }: RateLimits, now: () => number = () => performance.now()): (address: string) => boolean {
  const counts = new Map<string, number>();
  let allowed = 0;
  let windowStart = Number.NEGATIVE_INFINITY;
  return address => {
    const client = networkOf(address);
    if (now() - windowStart >= windowMs) {
      counts.clear();
      allowed = 0;
      windowStart = now();
    }
    const count = counts.get(client) ?? 0;
    if (count >= perClient || allowed >= total) return false;
    counts.set(client, count + 1);
    allowed += 1;
    return true;
  };
}
