# Database

The app uses one Postgres database with two roles:

- **Owner** (`MIGRATION_DATABASE_URL`) owns the schema and runs migrations.
- **App** (`DATABASE_URL`) is what the web server uses. It can read, insert, update and delete rows, and nothing else: it can't create, alter, drop or empty tables, and it can't read the migration history.

A connection to another machine must use TLS with the server's certificate checked against a CA file (`sslmode=verify-full&sslrootcert=<CA file>`). A plain connection is allowed only to a database on the same machine.

## Setup

1. Set `DATABASE_SETUP_URL` to a superuser connection, and choose the role, password and database names in `MIGRATION_DATABASE_URL` and `DATABASE_URL`. Passwords are at least 24 letters and digits, for example from `openssl rand -hex 32`.
2. Run `npm run build`, then `npm run db:setup`. It creates both roles and the database and sets every privilege. It is safe to run again, and a rerun sets the roles' passwords to the ones in the URLs.
3. Run `npm run db:migrate`. In production, skip this: the deploy does it.
4. Remove `DATABASE_SETUP_URL`.

The web server refuses to start if `DATABASE_URL` is missing or invalid, or the database does not answer. `/healthz` returns 503 and logs the error whenever the database stops answering.

## Migrations

Migrations live in `drizzle/`. A migration is never edited, renamed or deleted once it exists; a correction is a new migration.

In production they run by themselves. When Coolify deploys `main`, the new container applies the pending migrations and only then starts the web server. If one fails, all pending ones are rolled back and the container exits with the error in its log. Each statement may take 15 seconds. Two containers that start at once take turns, and one that has waited 10 minutes fails.

With a rolling update, the version that is running stays up until the new container is healthy, so a migration must work with that version too. Coolify stops the old version first, and a failed migration then means downtime, when the app has a published host port, a fixed container name or a custom IP address.

A container of any other branch, such as a pull request preview, runs no migrations and logs a warning. It still reads and writes the database in its `DATABASE_URL`, so give previews a database of their own.

The tables are described in `src/lib/server/db/schema.ts`. After changing it, write the next migration from a scratch folder that has `drizzle-kit@0.31.11`, `drizzle-orm` and `pg` installed:

```sh
<scratch folder>/node_modules/.bin/drizzle-kit generate --dialect postgresql --schema src/lib/server/db/schema.ts --out drizzle --name <what it does>
```

## Accounts

There is no sign-up page. An account is made by inviting an email address, which prints a link where that person chooses a password:

```sh
npm run user:invite -- someone@example.com
```

In the container, run `node build/cli/invite.js someone@example.com`. A link works once, for 7 days, and a new link replaces the one before it. For a forgotten password, run the same command again: the old password works until a new one is chosen, and then every device is signed out.

`users` holds the email address and an Argon2id hash of the password. `password_links` and `sessions` hold only the SHA-256 hash of each link's and each session's token, so neither can be used from a copy of the database. A session lasts 90 days.

## Practice

`practice_questions` has one row for every question a user was given. A row without an answer is the open question, and a user has at most one for the mixed problems and one for each lesson, so each of them always resumes there. The type, level and seed give the same question again, so scores can be worked out from the rows at any time. `time_taken_ms` counts from the last time the question was shown; `times_shown` above 1 marks the ones that were shown more than once. `option_count` sets the chance of a lucky guess. It is empty for questions asked before it was stored, and is then counted from the question drawn again.

## Lessons

`lesson` on `practice_questions` names the lesson a question was asked in, and is empty for the mixed problems. Lesson questions leave the difficulty of the mixed problems and the time per area as they are. Every 8 answers in a lesson finish it once, so its progress is worked out from the rows. The lessons, the rules each one teaches and its worked example are in `src/lib/server/lessons/lessons.ts`, and its words in `src/lib/lessons/lessons.json`. When a question type gets a new rule, a lesson has to teach it: the tests fail until one does.

## Vocabulary

`vocabulary_cards` has one row for every time a word was asked, with the four options in the order shown. `choice` 4 is "I don't know". A user has at most one open card for each word. No schedule is stored: when a word is due again follows from its answers, by the gaps in `docs/VOCABULARY.md`.

## Experimental exercises

`n_back_rounds` has one row for every round of n-back a user was given, and `relational_questions` one for every relational question. A user has at most one open row in each. The level and seed give the same round or question again, so mistakes and right answers can be worked out again too. An open round gets a new seed each time it is shown, so nobody sees its start twice, and only the round that was shown last can be finished.

The two exercises take turns, two weeks each, counted from the start of the user's first check. `experimental_orders` gives every user a place at their first session, and every second user begins with the other exercise. `exercise` on `training_sessions` records which one was up in each session, whether the user did it or not. The rule is in `src/lib/server/experimental/rotation.ts`.

Neither exercise touches the score, the plan or the difficulty of practice. The app gives users no verdict on them, since only the results of many users together can tell whether one helps. The report below compares them.

## Outside IQ tests

`outside_tests` has one row for each result of an IQ test that a user took outside the app: the test, the day and the full scale score, as they entered it. The page never shows the score again. The same test and day replaces the row. `other` stands for any test that is not in the list, and those are left out of the report, because their scale and quality are not known. When a query on this table fails, its values are left out of the logs.

## Report on all users

```sh
npm run report
```

In the container, run `node build/cli/report.js`. It reads the database and changes nothing. It has two parts:

- **Experimental exercises.** It compares n-back with relational reasoning over the checks up to the first long one from week 12 on, for the first 300 users who took that check, and again for the first 1,000. It gives no numbers before that, because looking early finds differences that are only chance. Each user is compared with their own steady gain, and users who began with n-back count as much as those who began with the other one. The time of each check counts, so one taken days after it opened is compared fairly. In a simulation with 300 users who took their checks up to 6 days late, a difference of 6 points was found in 49 of 60 groups and one of 3 points in 19 of 60. With no difference, 2 of 60 groups showed one. Users who never started a session or have fewer than three checks up to then are left out, and the log names each one with the reason.
- **Outside IQ tests.** From 100 people on, it gives the line from the level in the first check to the outside score, for tests taken within 28 days of that check. From 100 people who took the same test twice, it sets the average gain in the app next to the average gain outside. The second test has to be within 28 days of a check from week 12 on. Taking the same IQ test again raises the score by itself, so part of the gain outside comes from that.

## Sessions

`training_sessions` has one row for every daily session a user started, and the next one can start 16 hours after that. What was done in a session is worked out from the practice questions answered since it started, with at most 5 minutes for each. Rule coaching is done when one lesson was finished since then. Vocabulary counts the time on each word and up to half a minute of reading after it, and is also done when no word that was due at the start and no new word is left. The experimental slot counts the time on the rounds or questions of the session's own exercise, at most 5 minutes for each. A session with an empty `exercise` is from before there was one, and has three parts.

The plan is not stored either. The minutes a day for each area are worked out from the finished checks and the answers to the mixed problems up to each look: the first check from week 4 on and the first from week 8 on can each move up to 5 minutes a day to the area that gained more than the other three. Time moves only if that area gained at all and the difference is bigger than its error. It also has to gain in the checks alone, and more than each other area does there, because people get better at a type of question just by repeating it. The answers to the mixed problems of an area count once they cover at least half of the time since the first check. Lessons don't count. When one check is the first for both weeks, it counts once. Practice picks its questions so that the time spent since the last move follows those minutes.

## Sleep and exercise

`daily_logs` has one row for every day a user logged: the sleep in the night before it and the exercise on it, in minutes. `day` is the day where the user is, and `utc_offset_minutes` how far their clock was ahead of UTC when it was first logged. The time zone of a check is not stored, so the weeks begin with the day of the first check in the time zone of the first log from that check on. Sending a day again replaces it, except for `utc_offset_minutes`. A day can be logged for a week after it. When a query on this table fails, its values are left out of the logs.

The progress page stores nothing. The weekly averages, the minutes practiced in each area and the latest change of the plan are worked out from the rows each time.

## Checks

`checks` has one row for every check a user started, at most one a week, and `check_questions` its questions in order. All of them are set when the check starts, so nothing about the next question depends on an answer. `week` counts from the start of the user's first check. Every sixth week, from week 0 on, the check is long (`is_long`) and has the four sealed types, which appear nowhere else. The ones of weeks 0, 12, 24 and 36 have 100 questions, because they say the most about a gain, and the ones between them have 60. One that was missed is made up for in a later week, so other weeks can have a long check too. The others have 20. From week 12 on, the program ends with the first long check after which the whole range of the gain lies above 0, and at the latest with the one of week 36. That is not stored: it follows from the finished checks.

No score is stored. It is worked out from `level`, `option_count` and `is_right` of all finished checks each time it is shown, and the type, level, seed and choice are enough to work out `is_right` again. Ten points are one level: the user would do as well on questions one level harder.
