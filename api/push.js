const crypto = require('node:crypto');
const L = require('./_lib');

// Push + key-status endpoint.
// POST { title, body }                 -> FCM v1 push to every device with a token -> { ok, sent, failed }
// POST { op:'autonotify', on:true }    -> app_state.aiAutoNotify
// POST { op:'register', d, t, ft }     -> store a device's FCM token
// GET                                  -> { ok, aiAutoNotify, tokens, keys }

const b64url = (buf) => Buffer.from(buf).toString('base64url');

function serviceAccount() {
  const raw = process.env.FCM_SERVICE_ACCOUNT || process.env.FCM_SERVICE_ACCOUNT_JSON || '';
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

async function accessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  const assertion = `${header}.${claim}.${signer.sign(sa.private_key).toString('base64url')}`;
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${assertion}`,
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || !j.access_token) throw new Error('fcm_auth ' + String((j && j.error) || r.status));
  return j.access_token;
}

async function pushSend(title, body, data) {
  const sa = serviceAccount();
  if (!sa) return { ok: false, error: 'push_not_configured', sent: 0, failed: 0 };
  const token = await accessToken(sa);
  const url = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;
  const rows = (await L.rest('devices?select=id,fcm_token&fcm_token=not.is.null')) || [];
  const targets = rows.map((r) => r.fcm_token).filter(Boolean);
  let sent = 0;
  let failed = 0;
  const errors = [];
  for (const t of targets) {
    const message = { token: t, notification: { title: String(title || '').slice(0, 120), body: String(body || '').slice(0, 400) } };
    if (data && typeof data === 'object') message.data = Object.fromEntries(Object.entries(data).map(([k, v]) => [String(k), String(v)]));
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ message }),
      });
      if (r.ok) sent++;
      else {
        failed++;
        const j = await r.json().catch(() => null);
        errors.push(String((j && j.error && j.error.status) || r.status));
      }
    } catch (e) {
      failed++;
      errors.push(String(e.message || e).slice(0, 60));
    }
  }
  return { ok: true, sent, failed, errors: errors.slice(0, 5), devices: targets.length };
}

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') return L.send(res, 200, { ok: true });
  try {
    const b = req.method === 'POST' ? await L.readBody(req) : {};
    // Device registration is the ONLY branch a device may call without an admin
    // session: it is authorised by the device token that /api/heartbeat returned.
    if (req.method === 'POST' && String(b.op || '') === 'register') {
      const id = String(b.d || '').slice(0, 64);
      const dt = String(b.t || '');
      if (!id || !dt || !L.checkDeviceToken(id, dt)) return L.send(res, 401, { ok: false, error: 'bad_device' });
      const ft = String(b.ft || b.fcmToken || '').trim().slice(0, 400);
      if (!ft) return L.send(res, 400, { ok: false, error: 'no_token' });
      await L.rest(`devices?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ fcm_token: ft }),
      });
      return L.send(res, 200, { ok: true });
    }
    if (!L.requireAdmin(req, res)) return;
    if (req.method === 'GET') {
      const rows = (await L.rest('devices?select=id,fcm_token&fcm_token=not.is.null')) || [];
      const keys = (await L.listAiKeys(null)).map((k) => ({
        provider: k.provider, label: k.label,
        masked: String(k.key || '').slice(0, 6) + '...',
        dailyCap: k.daily_limit, todayUsage: k.used_today, state: k.state,
      }));
      return L.send(res, 200, {
        ok: true,
        pushConfigured: !!serviceAccount(),
        aiAutoNotify: await L.getState('aiAutoNotify', false),
        tokens: rows.length,
        keys,
      });
    }
    if (req.method !== 'POST') return L.send(res, 405, { ok: false, error: 'method' });

    if (String(b.op || '') === 'autonotify') {
      const on = b.on === true || b.on === 'true';
      await L.setState('aiAutoNotify', on);
      return L.send(res, 200, { ok: true, aiAutoNotify: on });
    }

    const title = String(b.title || '').slice(0, 120);
    const body = String(b.body || '').slice(0, 400);
    if (!title && !body) return L.send(res, 400, { ok: false, error: 'bad_input' });
    const r = await pushSend(title, body, b.data);
    return L.send(res, r.ok ? 200 : 503, r);
  } catch (e) {
    L.send(res, 500, { ok: false, error: String(e.message || e).slice(0, 200) });
  }
};
