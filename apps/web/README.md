# ShieldLint website

Paste or upload an Express file, scan it, and share the report. Built with React, Vite, Tailwind CSS
and the Monaco editor. Scans run in the [API](../api/README.md).

| Page         | What it shows                                                                     |
| ------------ | --------------------------------------------------------------------------------- |
| `/`          | Editor, score and grade, findings with explanation and fix to apply, share button |
| `/r/:id`     | A shared report. The code is there only if it was saved with the report           |
| `/rules`     | All rules                                                                         |
| `/rules/:id` | One rule: what is wrong, why, an example attack, the fix                          |

## Run it locally

Start the API first (see its README), then from the repository root:

```sh
npm run dev -w @shieldlint/web      # http://localhost:5173
```

The dev server forwards `/api` to `http://localhost:4000`. Set the `API_URL` environment variable if
your API runs somewhere else.

## Build and test

```sh
npm test -w @shieldlint/web
npm run build -w @shieldlint/web    # writes dist/
npm run preview -w @shieldlint/web  # serves dist/ with the headers from vercel.json
```

On Vercel, the build uses the hosted API, `https://shieldlint-api.onrender.com`. To use another one,
set `VITE_API_URL` there, change `connect-src` in `vercel.json`, and add the address of the website to
the API's `WEB_ORIGINS`.

## Good to know

- Nothing is loaded from other servers: the editor and the fonts are part of the build. The editor is
  a large separate file that only pages with code load.
- `vercel.json` holds the Content-Security-Policy. Run `npm run preview` after changing it.
- Code that contains a hard-coded secret can't be saved with a report. The API enforces this; the
  website only explains it.
