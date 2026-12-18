const L = require('./_lib');
module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') return L.send(res, 200, { ok: true });
  if (req.method !== 'POST') return L.send(res, 405, { ok: false, error: 'method' });
  try {
    const b = await L.readBody(req);
    const id = String(b.d || '').slice(0, 64);
    if (!L.checkDeviceToken(id, String(b.t || ''))) return L.send(res, 403, { ok: false, error: 'bad_device' });
    const prompt = String(b.prompt || '').slice(0, 4000);
    if (!prompt) return L.send(res, 400, { ok: false, error: 'empty' });
    const cfg = await L.getAi();
    if (!cfg || !cfg.key) return L.send(res, 503, { ok: false, error: 'ai_not_configured' });

    let att = null;
    const attId = String(b.attachment || '').trim();
    if (attId) {
      const rows = await L.rest(`uploads?id=eq.${encodeURIComponent(attId)}&select=*`);
      if (!rows || !rows.length) return L.send(res, 400, { ok: false, error: 'bad_attachment' });
      const row = rows[0];
      if (row.used || row.device !== id) return L.send(res, 400, { ok: false, error: 'bad_attachment' });
      if (Date.now() - Date.parse(row.created_at) > 3600 * 1000) return L.send(res, 400, { ok: false, error: 'bad_attachment' });
      await L.rest(`uploads?id=eq.${encodeURIComponent(attId)}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ used: true }),
      });
      const bytes = await L.storageGet(row.path);
      att = { mime: row.mime, name: row.name || 'file', b64: bytes.toString('base64') };
      L.storageDel(row.path);
    }

    const cap = Number(cfg.dailyCap || 300);
    if ((await L.usageToday()) >= cap) return L.send(res, 429, { ok: false, error: 'daily_cap' });
    const text = await L.callModel(cfg, prompt, att);
    await L.bumpUsage(new Date().toISOString().slice(0, 10), id);
    L.send(res, 200, { ok: true, text });
  } catch (e) { L.send(res, 500, { ok: false, error: String(e.message || e).slice(0, 200) }); }
};
