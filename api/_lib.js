'use strict';
// Shared helpers. Database is the Supabase Postgres project, reached over PostgREST
// with the service role key, which lives only in Vercel environment variables.
const crypto = require('node:crypto');

const SB_URL = process.env.SUPABASE_URL || '';
const SRK = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const SECRET = process.env.SESSION_SECRET || '';

async function rest(path, init = {}) {
  if (!SB_URL || !SRK) throw new Error('no_db');
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SRK,
      Authorization: `Bearer ${SRK}`,
      'content-type': 'application/json',
      ...(init.headers || {}),
    },
    cache: 'no-store',
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`db ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

const sha256hex = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
function eqConst(a, b) {
  const A = Buffer.from(String(a)), B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}
const checkPassword = (pw) => !!ADMIN_PASSWORD && eqConst(sha256hex(pw), sha256hex(ADMIN_PASSWORD));

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const hmac = (data) => b64url(crypto.createHmac('sha256', SECRET).update(data).digest());
const issueSession = () => {
  const payload = b64url(JSON.stringify({ exp: Date.now() + 12 * 3600 * 1000 }));
  return `${payload}.${hmac(payload)}`;
};
function checkSession(tok) {
  if (!tok || !tok.includes('.')) return false;
  const [payload, sig] = tok.split('.');
  if (!eqConst(sig, hmac(payload))) return false;
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString()).exp > Date.now();
  } catch { return false; }
}
const deviceToken = (id) => hmac(`dev|${id}`).slice(0, 32);
const checkDeviceToken = (id, tok) => !!id && !!tok && eqConst(tok, deviceToken(id));
function bearer(req) {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
}

// ---------- state ----------
async function getState(k, fallback) {
  const rows = await rest(`app_state?k=eq.${encodeURIComponent(k)}&select=v`);
  return rows && rows.length ? rows[0].v : fallback;
}
async function setState(k, v) {
  await rest('app_state?on_conflict=k', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify([{ k, v, updated_at: new Date().toISOString() }]),
  });
}
const getMusic = async () => (await getState('music', { on: true })).on !== false;
const getAnnouncement = () => getState('announcement', null);
const getAi = () => getState('ai', null);
const getVersions = () => rest('versions?select=*&order=version_code.desc&limit=50');

async function touchDevice(id, version, name) {
  const now = new Date().toISOString();
  const rows = await rest(`devices?id=eq.${encodeURIComponent(id)}&select=first_seen`);
  if (rows && rows.length) {
    await rest(`devices?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ version: version || 0, name: name || null, last_seen: now }),
    });
  } else {
    await rest('devices', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify([{ id, version: version || 0, name: name || null, first_seen: now, last_seen: now }]),
    });
  }
}
async function bumpUsage(day, device) {
  const rows = await rest(`ai_usage?day=eq.${day}&device_id=eq.${encodeURIComponent(device)}&select=count`);
  if (rows && rows.length) {
    await rest(`ai_usage?day=eq.${day}&device_id=eq.${encodeURIComponent(device)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ count: rows[0].count + 1 }),
    });
  } else {
    await rest('ai_usage', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify([{ day, device_id: device, count: 1 }]),
    });
  }
}
async function usageToday() {
  const day = new Date().toISOString().slice(0, 10);
  const rows = await rest(`ai_usage?day=eq.${day}&select=count`);
  return (rows || []).reduce((a, r) => a + r.count, 0);
}

// ---------- http ----------
function send(res, status, data) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', 'content-type, authorization');
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
  res.end(JSON.stringify(data));
}
function readBody(req) {
  return new Promise((resolve) => {
    if (req.body && typeof req.body === 'object') return resolve(req.body);
    if (typeof req.body === 'string') { try { return resolve(JSON.parse(req.body)); } catch { return resolve({}); } }
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}
function requireAdmin(req, res) {
  if (!checkSession(bearer(req))) { send(res, 401, { ok: false, error: 'auth' }); return false; }
  return true;
}
async function callModel(cfg, prompt) {
  const provider = String(cfg.provider || 'gemini').toLowerCase();
  if (provider === 'gemini') {
    const model = cfg.model || 'gemini-2.5-flash';
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.key)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 900 } }),
      },
    );
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`gemini ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
    return (j && j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts || [])
      .map((p) => p.text || '').join('');
  }
  const bases = {
    openrouter: 'https://openrouter.ai/api/v1',
    openai: 'https://api.openai.com/v1',
    groq: 'https://api.groq.com/openai/v1',
    deepseek: 'https://api.deepseek.com/v1',
    together: 'https://api.together.xyz/v1',
  };
  const base = bases[provider] || bases.openai;
  const r = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.key}` },
    body: JSON.stringify({
      model: cfg.model || 'gpt-4o-mini',
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 900,
    }),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${provider} ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  return (j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
}

module.exports = {
  rest, getState, setState, getMusic, getAnnouncement, getAi, getVersions,
  touchDevice, bumpUsage, usageToday, callModel,
  checkPassword, issueSession, checkSession, deviceToken, checkDeviceToken, bearer,
  send, readBody, requireAdmin,
};
