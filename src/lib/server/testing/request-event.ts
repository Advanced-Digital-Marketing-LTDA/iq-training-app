import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { isActionFailure, isHttpError, isRedirect } from '@sveltejs/kit';
import type { Logger } from 'pino';
import type { User } from '../accounts/sessions.js';

/** The parts of a SvelteKit RequestEvent that this app's hooks and handlers read, built from a real Request. */
export function requestEvent(request: Request, routeId: string | null, locals: Partial<App.Locals> = {}, address = '127.0.0.1', params: Record<string, string> = {}): RequestEvent & { cookies: CookieJar } {
  return { request, url: new URL(request.url), route: { id: routeId }, locals, params, cookies: cookieJar(), getClientAddress: () => address, setHeaders: () => {} } as unknown as RequestEvent & { cookies: CookieJar };
}

export function localsFor(logger: Logger, requestId = '00000000-0000-4000-8000-000000000000', user: User | null = null): App.Locals {
  return { requestId, log: logger.child({ requestId }), user };
}

type CookieJar = Cookies & { options: Map<string, Parameters<Cookies['set']>[2]> };

/** A browser's cookies, with the options that each one was set with. */
function cookieJar(): CookieJar {
  const values = new Map<string, string>();
  const options: CookieJar['options'] = new Map();
  const jar: Pick<CookieJar, 'get' | 'set' | 'delete' | 'options'> = {
    options,
    get: name => values.get(name),
    set: (name, value, set) => {
      values.set(name, value);
      options.set(name, set);
    },
    delete: name => {
      values.delete(name);
      options.delete(name);
    }
  };
  return jar as CookieJar;
}

/** What a load function or form action led to: its data, a redirect, or an error page. */
export async function outcomeOf(run: () => unknown): Promise<{ data?: unknown; status?: number; location?: string; message?: string }> {
  try {
    const result = await run();
    return isActionFailure(result) ? { status: result.status, data: result.data } : { data: result };
  } catch (thrown) {
    if (isRedirect(thrown)) return { status: thrown.status, location: thrown.location };
    if (isHttpError(thrown)) return { status: thrown.status, message: thrown.body.message };
    throw thrown;
  }
}

/** A form as the browser sends it. */
export function formPost(url: string, fields: Record<string, string>): Request {
  return new Request(url, { method: 'POST', body: new URLSearchParams(fields) });
}
