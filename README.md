# FixMySite

Free website UX audit tool. Zero-dependency Node.js app: serves the site and a real server-side audit endpoint.

## Run locally

```bash
npm start
# open http://localhost:3000
```

Endpoints:

- `GET /` — the website
- `GET /health` — health check
- `POST /api/audit` with JSON body `{"url":"https://example.com"}` — fetches the page server-side and returns `{score, color, checks, responseMs, hostname}`. Score colors: red below 50, yellow 50–65, green above 65.

## Deploy free on Render

1. Push this folder to a GitHub repository (account: furqan-shabir).
2. On [render.com](https://render.com), sign in with GitHub.
3. New → Blueprint, select the repository. Render reads `render.yaml` and creates a free web service named `fixmysite`.
4. Wait for the deploy; the site goes live at `https://fixmysite.onrender.com` (or similar).
5. Later, connect the custom domain `getfixmysite.com` in Render → Settings → Custom Domains after buying it.

Notes: Render's free tier sleeps after inactivity, so the first visit after a break can take ~30–60 seconds to wake.

## What is real vs preview

- Real: the audit tool (`/api/audit` fetches and checks the submitted website server-side).
- Preview only: login/signup, admin panel and subscription/payment are front-end placeholders from the design preview — there is no user database or payment gateway yet.

<!-- redeploy for Web Analytics -->
