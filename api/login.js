const L = require('./_lib');
module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') return L.send(res, 200, { ok: true });
  if (req.method !== 'POST') return L.send(res, 405, { ok: false, error: 'method' });
  const b = await L.readBody(req);
  if (!L.checkPassword(String(b.password || ''))) {
    await new Promise((r) => setTimeout(r, 600));
    return L.send(res, 401, { ok: false, error: 'bad_password' });
  }
  L.send(res, 200, { ok: true, token: L.issueSession() });
};
