const L = require('./_lib');
module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') return L.send(res, 200, { ok: true });
  if (req.method !== 'POST') return L.send(res, 405, { ok: false, error: 'method' });
  try {
    const b = await L.readBody(req);
    const id = String(b.d || '').slice(0, 64);
    if (!id) return L.send(res, 400, { ok: false, error: 'no_device' });
    const name = String(b.n || '').slice(0, 40);
    if (/robolectric/i.test(name) || /robolectric/i.test(id)) {
      return L.send(res, 200, { ok: true, ignored: true, token: L.deviceToken(id), serverTime: new Date().toISOString() });
    }
    await L.touchDevice(id, Number(b.v) || 0, name);
    L.send(res, 200, { ok: true, token: L.deviceToken(id), serverTime: new Date().toISOString() });
  } catch (e) { L.send(res, 500, { ok: false, error: String(e.message || e).slice(0, 200) }); }
};
