import * as fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rateLimiter } from './rate-limit.js';

/** A limiter on a clock the test sets. */
function limiterAt(limits: { perClient: number; total: number; windowMs: number }) {
  const clock = { now: 5_000 };
  return { clock, allow: rateLimiter(limits, () => clock.now) };
}

const perClient = fc.integer({ min: 1, max: 10 });
const windowMs = fc.integer({ min: 2, max: 100_000 });
const anyGroup = fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 0xffff }));
const anyGroups = fc.array(anyGroup, { minLength: 4, maxLength: 4 });
// A network of zeros is where IPv4 addresses are written.
const anyNetwork = anyGroups.filter(groups => groups.some(group => group !== 0));
const anyHost = anyGroups;
const ipv6 = (groups: number[]) => groups.map(group => group.toString(16)).join(':');
/** The same address, written in other ways. */
const written = (address: string) => [address, address.toUpperCase(), new URL(`http://[${address}]`).hostname.slice(1, -1), address.split(':').map(group => group.padStart(4, '0')).join(':')];
const times = (allow: (address: string) => boolean, address: string, count: number) => Array.from({ length: count }, () => allow(address));

describe('rateLimiter', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts a new window by the real clock when it is given none', async () => {
    await fc.assert(
      fc.property(windowMs, fc.ipV4(), (window, address) => {
        vi.useFakeTimers({ toFake: ['performance'] });
        const allow = rateLimiter({ perClient: 1, total: 100, windowMs: window });
        expect(times(allow, address, 2)).toEqual([true, false]);
        vi.advanceTimersByTime(window - 1);
        expect(allow(address)).toBe(false);
        vi.advanceTimersByTime(1);
        expect(allow(address)).toBe(true);
        vi.useRealTimers();
      })
    );
  });

  it('allows each client its limit, and again once the window that began with the first request after the last one ends', async () => {
    await fc.assert(
      fc.property(perClient, windowMs, fc.nat(1_000_000), fc.uniqueArray(fc.ipV4(), { minLength: 2, maxLength: 2 }), (limit, window, idle, [one, other]) => {
        const { clock, allow } = limiterAt({ perClient: limit, total: 1000, windowMs: window });
        const allowedAll = [...new Array<boolean>(limit).fill(true), false];
        for (const wait of [idle, window + idle]) {
          clock.now += wait;
          expect(times(allow, one!, limit + 1)).toEqual(allowedAll);
          expect(allow(other!)).toBe(true);
          clock.now += window - 1;
          expect(allow(one!)).toBe(false);
          clock.now -= window - 1;
        }
        clock.now += window;
        expect(allow(one!)).toBe(true);
      })
    );
  });

  it('counts the addresses that one IPv6 network gives out as one client, and IPv4 addresses each on their own', async () => {
    const sameClient = (one: string, other: string) => {
      const { allow } = limiterAt({ perClient: 1, total: 100, windowMs: 1_000 });
      return allow(one) && !allow(other);
    };
    const inOneForm = (address: string) => written(address)[2]!;
    await fc.assert(
      fc.property(anyNetwork, anyNetwork, anyHost, anyHost, fc.nat(3), fc.uniqueArray(fc.ipV4(), { minLength: 2, maxLength: 2 }), (network, otherNetwork, host, otherHost, form, [ip, otherIp]) => {
        expect(sameClient(ipv6([...network, ...host]), written(ipv6([...network, ...otherHost]))[form]!)).toBe(true);
        // ffff where an IPv4 address would have it, in an address that is none.
        expect(sameClient(ipv6([...network, 0, 0xffff, ...host.slice(2)]), ipv6([...network, ...otherHost]))).toBe(true);
        expect(sameClient(ipv6([...network, ...host]), written(ipv6([...otherNetwork, ...host]))[form]!)).toBe(inOneForm(ipv6([...network, 0, 0, 0, 0])) === inOneForm(ipv6([...otherNetwork, 0, 0, 0, 0])));
        for (const mapped of [`::ffff:${ip}`, `::FFFF:${ip}`, new URL(`http://[::ffff:${ip}]`).hostname.slice(1, -1), `0:0:0:0:0:ffff:${ip}`]) {
          expect(sameClient(ip!, mapped)).toBe(true);
          expect(sameClient(mapped, `::ffff:${otherIp}`)).toBe(false);
        }
        expect(sameClient(ip!, otherIp!)).toBe(false);
      })
    );
  });

  it('refuses every client once the total is used, and lets a refused client use none of it', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 2, max: 20 }), windowMs, fc.integer({ min: 1, max: 30 }), (total, window, extra) => {
        const { clock, allow } = limiterAt({ perClient: 1, total, windowMs: window });
        expect(times(allow, 'first', 1 + extra)).toEqual([true, ...new Array<boolean>(extra).fill(false)]);
        const others = Array.from({ length: total }, (_, i) => allow(`client ${i}`));
        expect(others).toEqual([...new Array<boolean>(total - 1).fill(true), false]);
        clock.now += window;
        expect(allow(`client ${total - 1}`)).toBe(true);
      })
    );
  });

  it('never allows more than either limit in one window, for any order of clients', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 5 }), fc.integer({ min: 1, max: 20 }), fc.array(fc.constantFrom('a', 'b', 'c', 'd', 'e')), (limit, total, clients) => {
        const { allow } = limiterAt({ perClient: limit, total, windowMs: 1_000 });
        const allowed = clients.filter(client => allow(client));
        const wanted = ['a', 'b', 'c', 'd', 'e'].map(name => Math.min(limit, clients.filter(client => client === name).length));
        expect(allowed).toHaveLength(Math.min(total, wanted.reduce((sum, count) => sum + count, 0)));
        for (const name of ['a', 'b', 'c', 'd', 'e']) expect(allowed.filter(client => client === name).length).toBeLessThanOrEqual(limit);
      })
    );
  });
});
