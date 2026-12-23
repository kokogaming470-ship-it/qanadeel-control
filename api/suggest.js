const crypto = require('node:crypto');
const L = require('./_lib');

const MAX_AUDIO = 2 * 1024 * 1024; // 2 MB

// User suggestions: text and/or a voice note.
// POST { d, text?, audioBase64?, mime?, v }        -> { ok, id }
// GET                                              -> admin: list
// GET ?audio=<id>                                  -> admin: streams the voice note
// POST { op:"seen", id } / { op:"status", id, status }
module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') return L.send(res, 200, { ok: true });
  try {
    if (req.method === 'GET') {
      const q = req.query || {};
      if (q.audio) {
        // an <audio> element cannot send an Authorization header, so a session token in ?t= is accepted too
        if (!L.checkSession(L.bearer(req)) && !L.checkSession(String(q.t || ''))) {
          return L.send(res, 401, { ok: false, error: 'auth' });
        }
        const rows = (await L.rest(`suggestions?id=eq.${encodeURIComponent(String(q.audio))}&select=*`)) || [];
        if (!rows.length || !rows[0].audio_path) return L.send(res, 404, { ok: false, error: 'not_found' });
        const bytes = await L.storageGet(rows[0].audio_path);
        res.statusCode = 200;
        res.setHeader('content-type', rows[0].audio_mime || 'audio/mp4');
        res.setHeader('cache-control', 'no-store');
        return res.end(bytes);
      }
      if (!L.requireAdmin(req, res)) return;
      const rows = (await L.rest('suggestions?select=*&order=created_at.desc&limit=200')) || [];
      return L.send(res, 200, {
        ok: true,
        count: rows.length,
        suggestions: rows.map((s) => ({
          id: s.id,
          device: s.device,
          text: s.text || '',
          audioUrl: s.audio_path ? `/api/suggest?audio=${s.id}` : null,
          createdAt: s.created_at,
          seen: !!s.seen,
          status: s.status || 'new',
        })),
      });
    }
    if (req.method !== 'POST') return L.send(res, 405, { ok: false, error: 'method' });
    const b = await L.readBody(req);

    if (String(b.op || '') === 'seen') {
      if (!L.requireAdmin(req, res)) return;
      const id = String(b.id || '');
      if (!id) return L.send(res, 400, { ok: false, error: 'bad_input' });
      await L.rest(`suggestions?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ seen: true }),
      });
      return L.send(res, 200, { ok: true });
    }
    if (String(b.op || '') === 'status') {
      if (!L.requireAdmin(req, res)) return;
      const id = String(b.id || '');
      const status = String(b.status || '').slice(0, 40);
      if (!id || !status) return L.send(res, 400, { ok: false, error: 'bad_input' });
      await L.rest(`suggestions?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ status, seen: true }),
      });
      return L.send(res, 200, { ok: true, status });
    }

    const id = String(b.d || '').slice(0, 64);
    if (!id) return L.send(res, 400, { ok: false, error: 'no_device' });
    const text = String(b.text || '').slice(0, 2000);
    const audio = String(b.audioBase64 || '').replace(/^data:[^,]*,/, '');
    let audioPath = null;
    let audioMime = null;
    if (audio) {
      const bytes = Buffer.from(audio, 'base64');
      if (!bytes.length) return L.send(res, 400, { ok: false, error: 'bad_audio' });
      if (bytes.length > MAX_AUDIO) {
        return L.send(res, 413, { ok: false, error: 'audio_too_large', maxBytes: MAX_AUDIO, bytes: bytes.length });
      }
      audioMime = String(b.mime || 'audio/mp4').slice(0, 80);
      audioPath = `suggestions/${id}-${Date.now()}.${audioMime.includes('mpeg') ? 'mp3' : 'm4a'}`;
      await L.storagePut(audioPath, audioMime, bytes);
    }
    if (!text && !audioPath) return L.send(res, 400, { ok: false, error: 'empty' });

    const rowId = crypto.randomUUID();
    await L.rest('suggestions', {
      method: 'POST', headers: { Prefer: 'return=minimal' },
      body: JSON.stringify([{
        id: rowId,
        device: id,
        text,
        audio_path: audioPath,
        audio_mime: audioMime,
        seen: false,
        status: 'new',
        created_at: new Date().toISOString(),
      }]),
    });
    return L.send(res, 200, { ok: true, id: rowId });
  } catch (e) {
    L.send(res, 500, { ok: false, error: String(e.message || e).slice(0, 200) });
  }
};
