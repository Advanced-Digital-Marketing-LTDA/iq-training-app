import { isIPv6 } from 'node:net';

export interface RateLimits {
  /** Requests one client may make in a window. */
  perClient: number;
  /** Requests all clients together may make in a window. It also bounds the memory, so changing address does not get past it. */
  total: number;
  windowMs: number;
}

function groupsOfIPv4(address: string): string {
  const [a, b, c, d] = address.split('.').map(Number) as [number, number, number, number];
  return `${(a * 256 + b).toString(16)}:${(c * 256 + d).toString(16)}`;
}

/** The eight numbers of an IPv6 address, however it is written. */
function groupsOf(address: string): number[] {
  // The last two can be written as an IPv4 address.
  const lastAt = address.lastIndexOf(':') + 1;
  const last = address.slice(lastAt);
  const inGroups = last.includes('.') ? address.slice(0, lastAt) + groupsOfIPv4(last) : address;
  const [before, after = []] = inGroups.split('::').map(part => part.split(':').filter(group => group !== '').map(group => Number.parseInt(group, 16))) as [number[], number[]?];
  return [...before, ...new Array<number>(8 - before.length - after.length).fill(0), ...after];
}

/**
 * What to count an address under. One IPv6 network hands out more addresses than can be counted, so its first four groups
 * stand for all of them. An IPv4 address stands for itself, also when it is written as an IPv6 one.
 */
function networkOf(address: string): string {
  if (!isIPv6(address)) return address;
  const groups = groupsOf(address);
  const isIPv4 = groups.slice(0, 6).join() === [0, 0, 0, 0, 0, 0xffff].join();
  if (isIPv4) return groups.slice(6).flatMap(group => [Math.floor(group / 256), group % 256]).join('.');
  return groups.slice(0, 4).map(group => group.toString(16)).join(':');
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
