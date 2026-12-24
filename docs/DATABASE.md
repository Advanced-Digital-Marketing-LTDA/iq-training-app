# Database

The app uses one Postgres database with two roles:

- **Owner** (`MIGRATION_DATABASE_URL`) owns the schema and runs migrations.
- **App** (`DATABASE_URL`) is what the web server uses. It can read, insert, update and delete rows, and nothing else: it can't create, alter, drop or empty tables, and it can't read the migration history.

A connection to another machine must use TLS with the server's certificate checked against a CA file (`sslmode=verify-full&sslrootcert=<CA file>`). A plain connection is allowed only to a database on the same machine.

## Setup

1. Set `DATABASE_SETUP_URL` to a superuser connection, and choose the role, password and database names in `MIGRATION_DATABASE_URL` and `DATABASE_URL`. Passwords are at least 24 letters and digits, for example from `openssl rand -hex 32`.
2. Run `npm run build`, then `npm run db:setup`. It creates both roles and the database and sets every privilege. It is safe to run again, and a rerun sets the roles' passwords to the ones in the URLs.
3. Run `npm run db:migrate`.
4. Remove `DATABASE_SETUP_URL`.

The web server refuses to start if `DATABASE_URL` is missing or invalid, or the database does not answer. `/healthz` returns 503 and logs the error whenever the database stops answering.

## Migrations

Migrations live in `drizzle/`. There are none yet; the first arrives with the first table. A migration is never edited, renamed or deleted once it exists; a correction is a new migration.
