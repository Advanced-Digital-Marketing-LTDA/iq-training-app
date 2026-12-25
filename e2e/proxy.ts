import { createServer, request } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

/** A proxy in front of the running app that passes everything on, but answers posts to one path itself, with a redirect that leads nowhere. */
export async function brokenProxy(path: string) {
  let broken = 0;
  const server = createServer((incoming, outgoing) => {
    if (incoming.method === 'POST' && incoming.url === path) {
      broken += 1;
      outgoing.setHeader('content-type', 'application/json').end(JSON.stringify({ type: 'redirect', status: 303, location: 'https://[' }));
      return;
    }
    const { method, headers } = incoming;
    const passedOn = request(new URL(incoming.url!, process.env.APP_URL), { method, headers }, answer => {
      outgoing.writeHead(answer.statusCode!, answer.headers);
      answer.pipe(outgoing);
    });
    passedOn.on('error', err => outgoing.destroy(err));
    incoming.pipe(passedOn);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    broken: () => broken,
    close: async () => {
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
    }
  };
}
