# Qanadeel control panel (قناديل — لوحة التحكم)

One page he opens on his phone, one password only he has, and every switch works for
every user of the app at once.

- Panel (static, GitHub Pages): `index.html`
- API + AI proxy (Supabase edge function): `supabase/functions/panel/index.ts`
- Database schema: `schema.sql` (tables `app_state`, `devices`, `versions`, `ai_usage`, RLS on, no public policies)

The AI key is stored server-side in the database and never sent to the app or the browser.
The app asks the edge function; the edge function calls the model.

## API

Base: `https://encqpfuozuuafrjazyka.supabase.co/functions/v1/panel`

Public (no auth):

- `GET /config?v=<versionCode>` -> `{ ok, music, announcement, update, serverTime }`
- `POST /heartbeat` `{d, v, n}` -> `{ ok, token }` (token is what the app sends to /ai)
- `GET /update` -> `{versionCode, versionName, size, sha256, url}` (same shape the app's updater parses; versionCode 0 = none)
- `POST /ai` `{d, t, prompt}` -> `{ ok, text }` or `{ ok:false, error }`

Admin (authorization: Bearer <session token>):

- `POST /login` `{password}` -> `{ ok, token }`
- `GET /state` -> music, announcement, versions, devices, counts, ai status
- `POST /action` `{type: music|announce|version.add|version.deleteLast|ai.set|ai.clear|ai.cap, ...}`

## Notes

- Free tier only: GitHub Pages for the page, Supabase free plan for the database and the function.
- `ADMIN_PASSWORD` and `SESSION_SECRET` live in Supabase secrets, not in this repo.
