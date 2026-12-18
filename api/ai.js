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
    const cap = Number(cfg.dailyCap || 300);
    if ((await L.usageToday()) >= cap) return L.send(res, 429, { ok: false, error: 'daily_cap' });
    const text = await L.callModel(cfg, prompt);
    await L.bumpUsage(new Date().toISOString().slice(0, 10), id);
    L.send(res, 200, { ok: true, text });
  } catch (e) { L.send(res, 500, { ok: false, error: String(e.message || e).slice(0, 200) }); }
};
