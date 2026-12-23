const L = require('./_lib');
const crypto = require('node:crypto');

module.exports = async (req, res) => {
  const t0 = Date.now();
  const dev = String((req.headers && req.headers['x-device']) || '').slice(0, 64);
  let mime = '';
  let bytes = 0;
  const log = (status, err) => {
    try {
      console.log(JSON.stringify({ fn: 'upload', d: dev.slice(0, 8), ms: Date.now() - t0, status, err: err || null, mime, bytes }));
    } catch {}
  };
  const reply = (status, data, err) => { log(status, err); return L.send(res, status, data); };
  if (req.method === 'OPTIONS') return reply(200, { ok: true });
  if (req.method !== 'POST') return reply(405, { ok: false, error: 'method' }, 'method');
  try {
    const tok = String(req.headers['x-token'] || '');
    if (!L.checkDeviceToken(dev, tok)) return reply(403, { ok: false, error: 'bad_device' }, 'bad_device');
    mime = String(req.headers['x-mime'] || 'application/octet-stream').toLowerCase().split(';')[0].trim();
    if (!L.ALLOWED_MIME.includes(mime)) return reply(415, { ok: false, error: 'unsupported_media' }, 'unsupported_media');
    const name = String(req.headers['x-name'] || 'file').slice(0, 120);
    const buf = await L.rawBody(req);
    if (!buf || !buf.length) return reply(400, { ok: false, error: 'empty' }, 'empty');
    bytes = buf.length;
    if (buf.length > L.MAX_UPLOAD) return reply(413, { ok: false, error: 'too_large' }, 'too_large');
    const id = crypto.randomUUID();
    const path = `${dev}/${id}`;
    await L.storagePut(path, mime, buf);
    await L.rest('uploads', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify([{ id, device: dev, name, mime, size: buf.length, path, created_at: new Date().toISOString(), used: false }]),
    });
    return reply(200, { ok: true, id });
  } catch (e) {
    return reply(500, { ok: false, error: String(e.message || e).slice(0, 200) }, String(e.message || e).slice(0, 120));
  }
};
