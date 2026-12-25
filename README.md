# IQ Training App

A web app that trains adult reasoning in one adaptive program of 12 weeks, or up to 36 while no gain is clear, and measures progress on question types the user has not practiced. So far people can sign in, take the checks that measure progress and train in daily sessions. Of a session, the rule lessons and the mixed problems are built so far.

Built on SvelteKit with adapter-node, Node 24.19.0 and npm 11.9.0.

## Develop

```sh
cp .env.example .env
npm ci --ignore-scripts
npm run check
npm run build
npm run db:setup
npm run db:migrate
npm run user:invite -- someone@example.com
npm run dev
```

Open the link that `user:invite` prints to choose a password and sign in.

This needs a local Postgres; see [docs/DATABASE.md](docs/DATABASE.md). Set the superuser connection in `TEST_DATABASE_SETUP_URL`, then run `npm test`. `npm run test:mutation` runs Stryker over `src`. Tests cover functionality, properties and mutation only.

## Build and run

```sh
npm run build
npm start
```

```sh
docker build --build-arg SOURCE_COMMIT=$(git rev-parse HEAD) -t iq-training-app .
docker run --rm --network host -e HOST=127.0.0.1 -e ORIGIN=http://localhost:3000 -e COOLIFY_BRANCH=local -e DATABASE_URL iq-training-app
```

Every environment variable is listed in [docs/ENVIRONMENT.md](docs/ENVIRONMENT.md).

## Logs

The server writes JSON lines to stdout. Each request gets an `x-request-id` header and the same `requestId` in its log lines. Every error is logged with its stack and cause chain; error pages show the request id so a report can be matched to its log line.

## Licence

[PolyForm Shield 1.0.0](LICENSE); see [COMMERCIAL.md](COMMERCIAL.md).
