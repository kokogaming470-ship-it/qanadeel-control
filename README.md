# Qanadeel control panel (قناديل — لوحة التحكم)

One page he opens on his phone, one password only he has, and every switch works for every
user of the app at once. Free tier only: Vercel Hobby for the site and the server side,
Supabase free plan for the database.

- `index.html` — the panel (static, no build step)
- `api/*.js` — Vercel serverless functions: config, update, heartbeat, ai, login, state, action
- `api/_lib.js` — database access (Supabase PostgREST, service role key from env), session tokens
- `schema.sql` — tables: app_state, devices, versions, ai_usage (RLS on, no public policies)

The AI key is stored server-side and never reaches the app or the browser. The app calls
`/api/ai`, the function calls the model provider.

## Environment variables (Vercel project settings)

- `SUPABASE_URL` — https://<project>.supabase.co
- `SUPABASE_SERVICE_ROLE_KEY` — service role key (server only, never in the page)
- `ADMIN_PASSWORD` — the panel password
- `SESSION_SECRET` — random 32+ chars, signs the 12 hour session token

## Endpoints

Public: `GET /api/config?v=<versionCode>`, `GET /api/update`,
`POST /api/heartbeat` `{d,v,n}`, `POST /api/ai` `{d,t,prompt}`.

Admin (authorization: Bearer <session token>): `POST /api/login` `{password}`,
`GET /api/state`, `POST /api/action` `{type: music|announce|version.add|version.deleteLast|ai.set|ai.clear|ai.cap}`.

<!-- redeploy trigger 2026-12-23T18:05Z -->
