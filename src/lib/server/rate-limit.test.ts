import * as fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rateLimiter } from './rate-limit.js';

/** A limiter on a clock the test sets. */
function limiterAt(limits: { perClient: number; total: number; windowMs: number }) {
  const clock = { now: 5_000 };
  return { clock, allow: rateLimiter(limits, () => clock.now) };
}

describe('rateLimiter', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts a new window by the real clock when it is given none', () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    const allow = rateLimiter({ perClient: 1, total: 100, windowMs: 60_000 });
    expect([allow('a'), allow('a')]).toEqual([true, false]);
    vi.advanceTimersByTime(59_999);
    expect(allow('a')).toBe(false);
    vi.advanceTimersByTime(1);
    expect(allow('a')).toBe(true);
  });

  it('allows each client its limit, then refuses it until the window ends', () => {
    const { clock, allow } = limiterAt({ perClient: 2, total: 100, windowMs: 1_000 });
    expect([allow('a'), allow('a'), allow('a'), allow('b')]).toEqual([true, true, false, true]);
    clock.now += 999;
    expect(allow('a')).toBe(false);
    clock.now += 1;
    expect([allow('a'), allow('a'), allow('a')]).toEqual([true, true, false]);
  });

  it('counts the addresses that one IPv6 network gives out as one client, and IPv4 addresses each on their own', () => {
    const sameClient = (one: string, other: string) => {
      const { allow } = limiterAt({ perClient: 1, total: 100, windowMs: 1_000 });
      return allow(one) && !allow(other);
    };
    expect(sameClient('2001:db8:1:2::1', '2001:0DB8:1:2:aaaa:bbbb:cccc:dddd')).toBe(true);
    expect(sameClient('2001:db8:1:2::1', '2001:db8:1:3::1')).toBe(false);
    expect(sameClient('2001:db8::1', '2001:db8:0:0:5::')).toBe(true);
    expect(sameClient('2001:db8::1:0:0:0:1', '2001:db8:0:1::1')).toBe(true);
    expect(sameClient('2001:db8::1', '2001:db8:0:1::1')).toBe(false);
    expect(sameClient('::ffff:192.0.2.1', '::ffff:192.0.2.2')).toBe(false);
    expect(sameClient('::FFFF:192.0.2.1', '192.0.2.1')).toBe(true);
    expect(sameClient('192.0.2.1', '192.0.2.2')).toBe(false);
    expect(sameClient('::ffff:c000:201', '192.0.2.1')).toBe(true);
    expect(sameClient('::ffff:198.51.100.1', '::ffff:c633:6401')).toBe(true);
    expect(sameClient('::ffff:c000:201', '::ffff:c000:202')).toBe(false);
    expect(sameClient('0:0:0:0:0:ffff:192.0.2.1', '192.0.2.1')).toBe(true);
    expect(sameClient('::ffff:1:0:0:0:0', '::ffff:2:0:0:0:0')).toBe(false);
  });

  it('starts the next window when the first request after the last one arrives', () => {
    const { clock, allow } = limiterAt({ perClient: 1, total: 100, windowMs: 1_000 });
    expect(allow('a')).toBe(true);
    clock.now += 2_500;
    expect(allow('a')).toBe(true);
    clock.now += 999;
    expect(allow('a')).toBe(false);
  });

  it('starts the first window at the first request, however long after the limiter was made', () => {
    const { clock, allow } = limiterAt({ perClient: 1, total: 100, windowMs: 1_000 });
    clock.now += 900;
    expect(allow('a')).toBe(true);
    clock.now += 999;
    expect(allow('a')).toBe(false);
    clock.now += 1;
    expect(allow('a')).toBe(true);
  });

  it('refuses every client once the total is used, and lets a refused client use none of it', () => {
    const { clock, allow } = limiterAt({ perClient: 1, total: 2, windowMs: 1_000 });
    expect([allow('a'), allow('a'), allow('b'), allow('c')]).toEqual([true, false, true, false]);
    clock.now += 1_000;
    expect(allow('c')).toBe(true);
  });

  it('never allows more than either limit in one window, for any order of clients', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 5 }), fc.integer({ min: 1, max: 20 }), fc.array(fc.constantFrom('a', 'b', 'c', 'd', 'e')), (perClient, total, clients) => {
        const { allow } = limiterAt({ perClient, total, windowMs: 1_000 });
        const allowed = clients.filter(client => allow(client));
        const wanted = ['a', 'b', 'c', 'd', 'e'].map(name => Math.min(perClient, clients.filter(client => client === name).length));
        expect(allowed).toHaveLength(Math.min(total, wanted.reduce((sum, count) => sum + count, 0)));
        for (const name of ['a', 'b', 'c', 'd', 'e']) expect(allowed.filter(client => client === name).length).toBeLessThanOrEqual(perClient);
      })
    );
  });
});
