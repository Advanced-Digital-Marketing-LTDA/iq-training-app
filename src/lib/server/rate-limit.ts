export interface RateLimits {
  /** Requests one client may make in a window. */
  perClient: number;
  /** Requests all clients together may make in a window. It also bounds the memory, so changing address does not get past it. */
  total: number;
  windowMs: number;
}

/** Counts requests in memory, in windows that start with a request. The returned function says whether to allow one from this client. */
export function rateLimiter({ perClient, total, windowMs }: RateLimits, now: () => number = () => performance.now()): (client: string) => boolean {
  const counts = new Map<string, number>();
  let allowed = 0;
  let windowStart = Number.NEGATIVE_INFINITY;
  return client => {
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
