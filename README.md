# ShieldLint

**Catch security bugs in Express.js code while people type, not after hackers find them.**

ShieldLint is a security linter for Express.js, as a VS Code extension and as a website. Both use the
same scanner.

![Typing a route with an SQL injection: ShieldLint underlines it, explains it on hover, and adds missing cookie flags with one click](packages/vscode/media/demo.gif)

- **In VS Code:** squiggles while you type, an explanation on hover, and one-click fixes. It works
  offline and never uploads your code.
- **On the web:** paste or upload a file at
  [getshieldlint.vercel.app](https://getshieldlint.vercel.app), get a grade from A to F, apply fixes,
  and share the report with a link.

## Install

In VS Code, open Extensions (`Ctrl+Shift+X`), search for **ShieldLint** and click Install, or run:

```sh
code --install-extension rubaakrishnan.shieldlint
```

It is on the
[VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=rubaakrishnan.shieldlint).

Then open an Express file in VS Code. Commands and settings are described in the
[extension's README](packages/vscode/README.md). To run the website yourself, follow the READMEs of the
[API](apps/api/README.md) and the [web app](apps/web/README.md).

## Rules

| Rule  | What it finds                                        | Default | Fix                             |
| ----- | ---------------------------------------------------- | ------- | ------------------------------- |
| SL001 | No security headers middleware                       | warning | Quick Fix                       |
| SL002 | Login, signup, reset or OTP route without rate limit | error   | Quick Fix                       |
| SL003 | Hard-coded secret                                    | error   | Quick Fix                       |
| SL004 | SQL injection                                        | error   | Example code                    |
| SL005 | NoSQL injection                                      | error   | Example code                    |
| SL006 | Request data run as code (`eval`, `new Function`)    | error   | Example code                    |
| SL007 | Command injection                                    | error   | Example code                    |
| SL008 | Path traversal                                       | error   | Example code                    |
| SL009 | CORS open to every site, with cookies                | error   | Quick Fix                       |
| SL010 | Security middleware registered after the routes      | warning | Quick Fix, Fix All              |
| SL011 | Cookie without `httpOnly`, `secure`, `sameSite`      | warning | Quick Fix, Fix All              |
| SL012 | `jwt.verify` without `algorithms`, weak JWT secret   | warning | Quick Fix, Fix All (algorithms) |
| SL013 | Error details sent to the client                     | warning | Quick Fix, Fix All              |
| SL014 | Record loaded by id without an owner check (IDOR)    | info    | Example code                    |
| SL015 | `express.json()` without a size limit                | info    | Quick Fix, Fix All              |

**Fix All** applies only fixes that are safe to make together. Fixes that change how your app behaves
(SL001, SL002, SL009) and secrets (SL003) are always applied one at a time, by you.

Turn a rule off with a comment:

```js
// shieldlint-disable-next-line SL003 -- test key, not a real secret
const apiKey = "test-key-for-docs";

/* shieldlint-disable SL014 */ // from here to the end of the file
```

## How it works

```mermaid
flowchart LR
  subgraph core["packages/core: the scanner"]
    parse["Parse<br/>(Babel)"] --> model["Build context<br/>apps, routes, middleware,<br/>request data"]
    model --> rules["Run 15 rules"] --> findings["Findings<br/>and fixes"]
  end
  ext["packages/vscode<br/>VS Code extension"] --> core
  web["apps/web<br/>React + Monaco"] -- "HTTPS" --> api["apps/api<br/>Express + websec-kit"]
  api -- "worker threads" --> core
  api --> db[("PostgreSQL<br/>shared reports")]
```

1. **Parse.** Babel turns the code into a syntax tree. Error recovery is on, so half-typed code can
   still be scanned.
2. **Build the context.** One walk over the tree collects the Express apps and routers, the order of
   the middleware, the routes, and which variables hold request data. If `req.query.id` is copied into
   `id`, then `id` counts as request data too. This is called taint tracking.
3. **Run the rules.** Each rule asks one question about that context, for example "does request data
   end up in an SQL string?".
4. **Fix.** A fix is a list of small text edits, so the rest of the file keeps its formatting. The
   tests check that a fixed file no longer has the finding.

The scanner doesn't import anything from VS Code. That is why the extension, the API and the tests can
share it.

**Limits:** it reads one file at a time and follows request data only inside one function. No findings
doesn't mean that the code is safe.

## Develop

| Folder                             | What it is                             |
| ---------------------------------- | -------------------------------------- |
| [packages/core](packages/core)     | Scanner, rules and fixes               |
| [packages/vscode](packages/vscode) | VS Code extension                      |
| [apps/api](apps/api)               | API that scans code and stores reports |
| [apps/web](apps/web)               | Website                                |

```sh
npm install
npm test                    # unit and API tests
npm run test:integration    # extension tests in a real VS Code
npm run lint && npm run typecheck
npm run bench               # scan time for a 1,000-line file; the median must be under 100 ms
npm run package             # build the .vsix (needs Node.js 22 or newer)
npm run build && npm run dogfood    # ShieldLint scans its own API
```

Press F5 in VS Code to try the extension from source. GitHub Actions runs all these checks on every
push and pull request.

## License

[MIT](LICENSE). See the [changelog](packages/vscode/CHANGELOG.md) for what changed.
