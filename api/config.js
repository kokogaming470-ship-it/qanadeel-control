const L = require('./_lib');
module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') return L.send(res, 200, { ok: true });
  if (req.method !== 'GET') return L.send(res, 405, { ok: false, error: 'method' });
  try {
    const v = Number((req.query && req.query.v) || 0);
    const [music, ann, versions, maintenance] = await Promise.all([
      L.getMusic(), L.getAnnouncement(), L.getVersions(),
      L.getState('maintenance', { on: false, until: null, message: '' }),
    ]);
    const latest = versions && versions.length ? versions[0] : null;
    const update = latest && Number(latest.version_code) > v
      ? { versionCode: latest.version_code, versionName: latest.version_name, size: latest.size, sha256: latest.sha256, url: latest.url }
      : null;
    L.send(res, 200, {
      ok: true, music, announcement: ann,
      maintenance: { on: !!(maintenance && maintenance.on), until: (maintenance && maintenance.until) || null, message: (maintenance && maintenance.message) || '' },
      update, serverTime: new Date().toISOString(),
    });
  } catch (e) { L.send(res, 500, { ok: false, error: String(e.message || e).slice(0, 200) }); }
};
