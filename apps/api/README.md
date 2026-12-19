# ShieldLint API

Express API behind the ShieldLint website. It scans code with `@shieldlint/core` and stores shared
reports in PostgreSQL. `websec-kit` adds security headers, the CORS allow-list and rate limiting.

| Route                  | Body                             | Answer                                                        |
| ---------------------- | -------------------------------- | ------------------------------------------------------------- |
| `POST /api/scan`       | `{ code, filename? }`            | `{ score, grade, counts, incomplete, hasSecrets, findings }`  |
| `POST /api/reports`    | `{ code, filename?, saveCode? }` | `201 { id, codeSaved }`                                       |
| `GET /api/reports/:id` |                                  | the scan answer plus `id`, `createdAt`, `codeHash`, `code`    |
| `GET /api/rules`       |                                  | `{ rules }` with id, name, severity, description, explanation |
| `GET /api/health`      |                                  | `{ ok: true }`, for the hosting platform                      |

- Code can be at most 200 KB. `incomplete` is true when the code has syntax errors, so problems
  may have been missed. Text that isn't JavaScript at all gets a 422.
- `code` is stored only with `saveCode: true`. Otherwise it is `null`, and the findings are stored
  without their edits, because edits can quote the code. Messages are kept; they can name short
  pieces of it, such as a variable or a route path.
- Code with a hard-coded secret (SL003) is never stored, even with `saveCode: true`; the report is
  still saved. Secret values in stored messages are masked (`abcd****`).
- Submitted code is never written to the log.
- At most 500 findings are returned; `counts` covers all of them.
- The score starts at 100. Each rule costs 15 (error), 5 (warning) or 1 (info) once; every repeat of
  the same rule costs 2 more, at most 10 per rule. Grades: A 90+, B 75+, C 60+, D 40+, F below 40.
- Scans run in worker threads and are stopped after 5 seconds, so one crafted file can't block the
  API.

## Run it locally

```sh
# From the repository root
npm install
createdb -U postgres shieldlint
cp apps/api/.env.example apps/api/.env     # then fill in DATABASE_URL

cd apps/api
npm run db:migrate
npm run dev                                # http://localhost:4000/api/rules
```

## Deploy

`render.yaml` in the repository root describes the Render service. Create it with **New > Blueprint**;
Render asks only for `DATABASE_URL`. Use a direct (not pooled) connection string, because the build
also runs the migrations.

## Tests

`npm test` needs no database: it uses an in-memory store and skips `test/database.test.ts`. To run
that one too, point `TEST_DATABASE_URL` at an empty throwaway database:

```sh
createdb -U postgres shieldlint_test
export DATABASE_URL=postgresql://postgres:PASSWORD@localhost:5432/shieldlint_test
export TEST_DATABASE_URL=$DATABASE_URL
npm run db:migrate && npm test
```
