# Changelog

Notable changes to ShieldLint. Versions follow [Semantic Versioning](https://semver.org).

## 0.1.1 (2026-12-19)

- New Quick Fixes for SQL injection (SL004): move the values out of the query and into a
  placeholder, for PostgreSQL (`$1`) or MySQL (`?`). They are offered for simple queries; for the
  others the hover still shows an example.

## 0.1.0 (2026-12-19)

First version.

- 15 rules for Express.js, including SQL, NoSQL and command injection, hard-coded secrets, missing
  rate limits, unsafe cookies and open CORS.
- Squiggles while you type, with an explanation on hover.
- Quick Fixes, some of them with `websec-kit`, and **Fix All** for the safe ones, also on save.
- Scan Workspace, a report page, and an issue count in the status bar.
- Settings to turn rules off, change their severity and add your own login route names.
- Comments that turn a rule off for one line or for the rest of a file.
- Website with a grade from A to F, shared reports and a page for every rule.
