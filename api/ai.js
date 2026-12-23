const L = require('./_lib');
module.exports = async (req, res) => {
  const t0 = Date.now();
  let devId = '';
  // one structured line per call so latency and failures are measurable from the logs
  const reply = (status, body) => {
    try {
      console.log(JSON.stringify({
        fn: 'ai',
        d: devId,
        ms: Date.now() - t0,
        status,
        err: (body && body.error) || null,
        textChars: (body && body.text) ? String(body.text).length : 0,
      }));
    } catch {}
    return L.send(res, status, body);
  };
  if (req.method === 'OPTIONS') return reply(200, { ok: true });
  if (req.method !== 'POST') return reply(405, { ok: false, error: 'method' });
  try {
    const b = await L.readBody(req);
    const id = String(b.d || '').slice(0, 64);
    devId = id.slice(0, 8);
    if (!L.checkDeviceToken(id, String(b.t || ''))) return reply(403, { ok: false, error: 'bad_device' });
    const prompt = String(b.prompt || '').slice(0, 4000);
    if (!prompt) return reply(400, { ok: false, error: 'empty' });
    const cfg = (await L.getAi()) || {};
    const provider = String(cfg.provider || 'gemini');
    let pool = await L.listAiKeys(provider);
    if (!pool.length && cfg.key) {
      // legacy single-key config, still honoured
      pool = [{ id: null, provider, key: cfg.key, label: 'legacy', daily_limit: cfg.dailyCap || 300, used_today: 0, state: 'active' }];
    }
    if (!pool.length) return reply(503, { ok: false, error: 'ai_not_configured' });

    let att = null;
    const attId = String(b.attachment || '').trim();
    if (attId) {
      const rows = await L.rest(`uploads?id=eq.${encodeURIComponent(attId)}&select=*`);
      if (!rows || !rows.length) return reply(400, { ok: false, error: 'bad_attachment' });
      const row = rows[0];
      if (row.used || row.device !== id) return reply(400, { ok: false, error: 'bad_attachment' });
      if (Date.now() - Date.parse(row.created_at) > 3600 * 1000) return reply(400, { ok: false, error: 'bad_attachment' });
      await L.rest(`uploads?id=eq.${encodeURIComponent(attId)}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ used: true }),
      });
      const bytes = await L.storageGet(row.path);
      att = { mime: row.mime, name: row.name || 'file', b64: bytes.toString('base64') };
      L.storageDel(row.path);
    }

    const cap = Number(cfg.dailyCap || 300);
    if ((await L.usageToday()) >= cap) return reply(429, { ok: false, error: 'daily_cap' });

    // rotate across every key of this provider; a key that answers 429/quota is parked
    let text = null;
    let lastErr = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      const k = pool.some((x) => x.id) ? await L.pickAiKey(provider) : (attempt === 0 ? pool[0] : null);
      if (!k) break;
      try {
        text = await L.callModel({ ...cfg, provider, key: k.key }, prompt, att);
        if (k.id) await L.bumpKeyUsage(k, 1);
        lastErr = null;
        break;
      } catch (e) {
        lastErr = e;
        const msg = String((e && e.message) || e);
        const quota = /\b429\b|quota|exceeded|rate.?limit|RESOURCE_EXHAUSTED|insufficient_quota/i.test(msg);
        if (quota) {
          if (k.id) await L.markKeyExhausted(k, msg);
          continue;
        }
        throw e;
      }
    }
    if (text == null) {
      const detail = String((lastErr && lastErr.message) || '').slice(0, 160);
      return reply(503, { ok: false, error: detail ? 'ai_unavailable' : 'ai_not_configured', detail });
    }
    await L.bumpUsage(new Date().toISOString().slice(0, 10), id);
    reply(200, { ok: true, text });
  } catch (e) { reply(500, { ok: false, error: String(e.message || e).slice(0, 200) }); }
};
