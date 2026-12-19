# ShieldLint API

Express API behind the ShieldLint website. It scans code with `@shieldlint/core` and stores shared
reports in PostgreSQL. `websec-kit` adds security headers, the CORS allow-list and rate limiting.

| Route                  | Body                             | Answer                                                        |
| ---------------------- | -------------------------------- | ------------------------------------------------------------- |
| `POST /api/scan`       | `{ code, filename? }`            | `{ score, counts, incomplete, findings }`                     |
| `POST /api/reports`    | `{ code, filename?, saveCode? }` | `201 { id }`                                                  |
| `GET /api/reports/:id` |                                  | the scan answer plus `id`, `createdAt`, `codeHash`, `code`    |
| `GET /api/rules`       |                                  | `{ rules }` with id, name, severity, description, explanation |
| `GET /api/health`      |                                  | `{ ok: true }`, for the hosting platform                      |

- Code can be at most 200 KB. `incomplete` is true when the code has syntax errors, so problems
  may have been missed. Text that isn't JavaScript at all gets a 422.
- `code` is stored only with `saveCode: true`. Otherwise it is `null`, and the findings are stored
  without their edits, because edits can quote the code. Messages are kept; they can name short
  pieces of it, such as a variable or a route path.
- At most 500 findings are returned; `counts` covers all of them.
- The score starts at 100 and loses 15 per error, 5 per warning and 1 per info.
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

## Tests

`npm test` needs no database: it uses an in-memory store and skips `test/database.test.ts`. To run
that one too, point `TEST_DATABASE_URL` at an empty throwaway database:

```sh
createdb -U postgres shieldlint_test
export DATABASE_URL=postgresql://postgres:PASSWORD@localhost:5432/shieldlint_test
export TEST_DATABASE_URL=$DATABASE_URL
npm run db:migrate && npm test
```
