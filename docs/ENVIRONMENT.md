# Environment variables

Set these in Coolify for the app. Secrets are read at runtime only and never reach the browser. The server refuses to start when a required value is missing or invalid, and the log line names every bad variable.

## Core

| Variable | Required | What it does |
| --- | --- | --- |
| `ORIGIN` | Yes | Public HTTPS origin, such as `https://iq.example.com`. Also the start of the links `user:invite` prints. |
| `HOST` | Yes in Coolify | `0.0.0.0` in the container. |
| `PORT` | Yes in Coolify | `3000`. |
| `ADDRESS_HEADER` | Yes in Coolify | `X-Forwarded-For`, where Coolify's proxy puts the visitor's address. Sign-in attempts and browser error reports are limited by address; without this, all visitors share the proxy's address and one limit. Leave it unset when no proxy is in front, since a visitor could then write the header. |
| `LOG_LEVEL` | No | `fatal`, `error`, `warn`, `info`, `debug` or `trace`. Unset means `debug`, so every request and error is logged. |
| `SOURCE_COMMIT` | Yes | Full Git commit SHA the build came from, or `local` on a developer machine. A build argument of the Docker image, which sets it at runtime too; Coolify supplies it once **Advanced > Build > Source commit availability** is **Available during build**. Shown at `/build.json` and in the startup log. |

## Database

See [DATABASE.md](DATABASE.md) for the format each URL must have.

| Variable | Required | What it does |
| --- | --- | --- |
| `DATABASE_URL` | Yes | The connection of the web server, `user:invite` and `report`, as the app role. |
| `MIGRATION_DATABASE_URL` | Yes in Coolify, and for `db:setup` and `db:migrate` | The owner role's connection, which runs the migrations. The container removes it before the web server starts. In Coolify, set it for production only, not for previews. |
| `COOLIFY_BRANCH` | Yes in the container | The deployed branch. Coolify supplies it. Only on `main` does the container run the migrations. |
| `DATABASE_SETUP_URL` | Yes for `db:setup` | A superuser connection. Remove it once setup has run. |

## Tests

These are read only by the test tooling, never by the app. `npm run test:e2e` also needs the `ORIGIN` and `DATABASE_URL` of the running app and a build in `build/`, because it invites its own users.

| Variable | Required | What it does |
| --- | --- | --- |
| `TEST_DATABASE_SETUP_URL` | Yes for `npm test` | A superuser connection to a test Postgres. Each run creates its own database and roles there and drops them afterwards. |
| `APP_URL` | Yes for `npm run test:e2e` | Address of the running app the Playwright suite tests, such as `http://127.0.0.1:4330`. |
| `EXPECTED_COMMIT` | Yes for `npm run test:e2e` | Commit the image was built from; the suite checks `/build.json` against it. |
| `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` | No | Path to a Chromium binary to use instead of the one Playwright installs. |
