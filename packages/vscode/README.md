# ShieldLint

**Catch security bugs in Express.js code while you type**, like a spell-checker for security.

![Typing a route with an SQL injection: ShieldLint underlines it, explains it on hover, and adds missing cookie flags with one click](media/demo.gif)

- **Squiggles** under risky code, half a second after you stop typing.
- **Hover** to read what is wrong, why it is dangerous, and how an attack would look.
- **Quick Fixes** (`Ctrl+.` / `Cmd+.`). Where it fits, they use
  [`websec-kit`](https://www.npmjs.com/package/websec-kit).
- **Private:** works offline, sends no telemetry and never uploads your code.

## Rules

| Rule  | What it finds                                        | Default | Fix                             |
| ----- | ---------------------------------------------------- | ------- | ------------------------------- |
| SL001 | No security headers middleware                       | warning | Quick Fix                       |
| SL002 | Login, signup, reset or OTP route without rate limit | error   | Quick Fix                       |
| SL003 | Hard-coded secret                                    | error   | Quick Fix                       |
| SL004 | SQL injection                                        | error   | Quick Fix (PostgreSQL or MySQL) |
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

## Commands

Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and type "ShieldLint":

| Command                                 | What it does                                             |
| --------------------------------------- | -------------------------------------------------------- |
| ShieldLint: Scan Workspace              | Scans all JavaScript and TypeScript files in the folder  |
| ShieldLint: Show Report                 | Opens a summary of the workspace                         |
| ShieldLint: Fix All Auto-Fixable Issues | Applies the safe fixes to the current file               |
| ShieldLint: Install websec-kit          | Runs `npm i websec-kit` in a terminal, after you confirm |

## Settings

| Setting                      | Default   | What it does                                                    |
| ---------------------------- | --------- | --------------------------------------------------------------- |
| `shieldlint.rules.SL001` …   | `default` | Turn a rule `off`, or report it as `error`, `warning` or `info` |
| `shieldlint.extraAuthRoutes` | `[]`      | More route names that need a rate limiter, such as `magic-link` |
| `shieldlint.fixAllOnSave`    | `false`   | Apply the safe fixes when you save a file                       |

## Turn a rule off in code

```js
// shieldlint-disable-next-line SL003 -- test key, not a real secret
const apiKey = "test-key-for-docs";

/* shieldlint-disable SL014 */ // from here to the end of the file
```

## Limits

ShieldLint looks at one file at a time. It can't see middleware or a check that lives in another file,
and it doesn't follow request data from one function into another. No findings doesn't mean that the
code is safe: use it next to code review and tests, not instead of them.
