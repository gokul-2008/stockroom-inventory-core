# Staging on Render: step by step (Roberto C Kakui)

The file `render.yaml` at the repository root describes three things: a PostgreSQL database, the backend API and the frontend site. Render creates them from that file.

## 1. Before you start
- A Render account, connected to GitHub.
- Choose an admin email and a strong password for the staging login. Keep them in a password manager, not in the repository.

## 2. Create the Blueprint
1. In Render, choose **New > Blueprint** and select `gokul-2008/stockroom-inventory-core`, branch `main` (or the branch that contains `render.yaml`).
2. Render shows the three resources. When it asks for `STAGING_ADMIN_EMAIL` and `STAGING_ADMIN_PASSWORD`, enter them.
3. Apply. The first build takes a few minutes.

## 3. Check that it works
- API: open `https://stockroom-api-iadc.onrender.com/health`. It should return `{"ok":true}`.
- Login: `POST https://stockroom-api-iadc.onrender.com/api/auth/login` with the admin email and password returns a token and the user.
- Site: open the `stockroom-web` URL and sign in with the same email and password. The first screen should show the staging company.

## 4. If something fails
- **Build fails on the frontend:** the build uses `npm ci --legacy-peer-deps` because of a peer-version conflict between `vite` and `@vitejs/plugin-react`. Fixing the versions in `frontend/package.json` removes the need for that flag.
- **API does not start:** read the logs. `prisma migrate deploy` stops the start if a migration fails. A seed failure does not stop the API; it is logged as `Staging seed failed`.
- **Site loads but login says "Failed to fetch" or shows 404 on `/api`:** the rewrite in `render.yaml` points to `https://stockroom-api-iadc.onrender.com`. Render adds a suffix when the plain name is taken; if the API address is different, change the `destination` to the real one and redeploy the site.

## 5. Notes
- The free plan sleeps after inactivity. The first request after a pause can take about a minute.
- Staging data is for testing only. The seed creates one company ("Zenmark Digital (staging)") with one admin, three locations and 25 units of demo stock. It does not create real client data.
- `AUTH_DEV_HEADER` is `false` on staging, so only a real login token is accepted.
