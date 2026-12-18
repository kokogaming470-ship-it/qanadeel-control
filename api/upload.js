const L = require('./_lib');
const crypto = require('node:crypto');

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') return L.send(res, 200, { ok: true });
  if (req.method !== 'POST') return L.send(res, 405, { ok: false, error: 'method' });
  try {
    const dev = String(req.headers['x-device'] || '').slice(0, 64);
    const tok = String(req.headers['x-token'] || '');
    if (!L.checkDeviceToken(dev, tok)) return L.send(res, 403, { ok: false, error: 'bad_device' });
    const mime = String(req.headers['x-mime'] || 'application/octet-stream').toLowerCase().split(';')[0].trim();
    if (!L.ALLOWED_MIME.includes(mime)) return L.send(res, 415, { ok: false, error: 'unsupported_media' });
    const name = String(req.headers['x-name'] || 'file').slice(0, 120);
    const buf = await L.rawBody(req);
    if (!buf || !buf.length) return L.send(res, 400, { ok: false, error: 'empty' });
    if (buf.length > L.MAX_UPLOAD) return L.send(res, 413, { ok: false, error: 'too_large' });
    const id = crypto.randomUUID();
    const path = `${dev}/${id}`;
    await L.storagePut(path, mime, buf);
    await L.rest('uploads', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify([{ id, device: dev, name, mime, size: buf.length, path, created_at: new Date().toISOString(), used: false }]),
    });
    L.send(res, 200, { ok: true, id });
  } catch (e) {
    L.send(res, 500, { ok: false, error: String(e.message || e).slice(0, 200) });
  }
};
